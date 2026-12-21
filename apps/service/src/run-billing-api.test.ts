import { mkdtemp, rm, writeFile, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { expect, it } from 'vitest'
import { initializeSingleTableConfig } from '@qiushui-airadar/config'
import { SingleTableRepository } from '@qiushui-airadar/runtime'
import {
  beginCollectionRun,
  readCollectionHistory,
  readCollectionRun,
} from './collection-run.js'
import { createSingleTableServiceApp } from './single-table-service.js'
import {
  addCost,
  newRunBilling,
  recordCost,
  saveBilling,
  readBilling,
  modelCost,
} from './run-billing.js'

it('backfills only verifiable historical costs and does not replace missing historical balances with current balances', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'airadar-legacy-cost-api-'))
  const configRoot = await initializeSingleTableConfig(
    path.resolve('config'),
    root
  )
  const repo = await SingleTableRepository.open(root)
  const tracker = await beginCollectionRun(root)
  tracker.run.startedAt = new Date(Date.now() - 1000).toISOString()
  tracker.run.sources = [
    {
      sourceId: 'test',
      name: 'Test',
      status: 'completed',
      discovered: 1,
      completed: 1,
      failed: 0,
      skipped: 0,
    },
  ]
  const row = await repo.saveOriginal({
    platform: 'x',
    sourceType: 'x',
    sourceAccountId: 'test',
    sourceAccountName: 'Test',
    externalContentId: 'item',
    title: 'Test',
    body: 'AI content',
    kind: 'short_post',
    format: 'plain_text',
    language: 'en',
  })
  const event = {
    action: 'classify',
    stage: 'classifying',
    status: 'succeeded' as const,
    processor: 'deepseek/deepseek-v4-flash',
  }
  const usage = { input: 100, output: 100, cost: { total: 0.001 } }
  await repo.appendLog(row.id, {
    ...event,
    processor: undefined,
    response: { provider: 'deepseek', model: 'deepseek-v4-flash', usage },
  })
  await repo.appendLog(row.id, {
    ...event,
    response: { content: 'x'.repeat(40_000), usage },
  })
  const metric = {
    at: new Date().toISOString(),
    sourceId: 'test',
    endpoint: 'https://api.tikhub.io/api/v1/twitter/web/fetch_user_post_tweet',
    status: 200,
    durationMs: 10,
    returnedCount: 2,
    estimatedCostUsd: 0.0003,
  }
  await writeFile(
    path.join(root, 'collection-runs', tracker.run.id + '-requests.jsonl'),
    JSON.stringify(metric) +
      '\n' +
      JSON.stringify({ ...metric, status: 400, estimatedCostUsd: undefined }) +
      '\n'
  )
  tracker.run.status = 'completed'
  tracker.run.endedAt = new Date().toISOString()
  await tracker.save()
  await tracker.release()
  repo.close()
  const service = createSingleTableServiceApp({
    dataRoot: root,
    configRoot,
    billingFetch: async () => Response.json({}),
  })
  try {
    const { port } = await service.start({ host: '127.0.0.1', port: 0 }),
      base = `http://127.0.0.1:${port}`
    const url =
      base + `/api/collection-runs/${tracker.run.id}/billing?details=1`
    const result = await (await fetch(url)).json()
    expect(result.report.tracking).toBe('legacy')
    expect(result.report.estimatedUsd).toBeCloseTo(0.0013, 8)
    expect(result.report.calls).toBe(4)
    expect(result.report.unknown, JSON.stringify(result)).toBe(1)
    expect(result.report.before).toEqual([])
    expect(result.report.after).toEqual([])
    expect(result.entries).toHaveLength(4)
    expect((await (await fetch(url)).json()).entries).toHaveLength(4)
    const before = await readFile(
      path.join(root, 'collection-runs', tracker.run.id + '-billing.json'),
      'utf8'
    )
    const refresh =
      base + `/api/collection-runs/${tracker.run.id}/balances/refresh`
    expect(
      (
        await fetch(refresh, {
          method: 'POST',
          headers: { origin: 'https://evil.example' },
        })
      ).status
    ).toBe(403)
    expect((await fetch(refresh, { method: 'POST' })).status).toBe(200)
    expect(
      await readFile(
        path.join(root, 'collection-runs', tracker.run.id + '-billing.json'),
        'utf8'
      )
    ).toBe(before)
    expect(await readCollectionHistory(root)).toHaveLength(1)
    expect((await readCollectionRun(root))!.billing!.tracking).toBe('legacy')
  } finally {
    await service.stop()
    await rm(root, { recursive: true, force: true })
  }
})

it('keeps the original starting balance and accumulated costs when resuming an interrupted round', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'airadar-cost-resume-'))
  try {
    const tracker = await beginCollectionRun(root)
    const report = newRunBilling(tracker.run.startedAt)
    report.before = [
      {
        provider: 'deepseek',
        status: 'available',
        at: tracker.run.startedAt,
        values: [{ label: '余额', amount: 10, unit: 'USD' }],
      },
    ]
    const entry = modelCost({
      at: tracker.run.startedAt,
      provider: 'openrouter',
      model: 'test',
      stage: 'classify',
      durationMs: 1,
      response: { billing: { reportedCostUsd: 0.001 } },
    })
    await recordCost(root, tracker.run.id, entry)
    addCost(report, entry)
    await saveBilling(root, tracker.run.id, report)
    tracker.run.status = 'interrupted'
    await tracker.save()
    await tracker.release()
    const resumed = await beginCollectionRun(root, true)
    expect(resumed.run.id).toBe(tracker.run.id)
    expect(resumed.run.billing!.before).toEqual(report.before)
    expect((await readBilling(root, resumed.run.id))!.actualUsd).toBe(0.001)
    await resumed.release()
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
