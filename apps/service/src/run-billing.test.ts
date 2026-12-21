import { mkdtemp, rm, writeFile, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, expect, it } from 'vitest'
import {
  addCost,
  modelCost,
  newRunBilling,
  platformCost,
  queryFx,
  readBilling,
  rebuildBilling,
  recordCost,
  type CostEntry,
} from './run-billing.js'
import { createBalanceReader } from './platform-balances.js'
import { initializeSingleTableConfig } from '@qiushui-airadar/config'
import {
  collectSingleTable,
  createCollectionControl,
} from './collect-single-table.js'
import { readCollectionHistory, readCollectionRun } from './collection-run.js'

const roots: string[] = []
afterEach(async () => {
  await Promise.all(
    roots.splice(0).map((root) => rm(root, { recursive: true, force: true }))
  )
})
async function directory() {
  const root = await mkdtemp(path.join(tmpdir(), 'airadar-billing-'))
  roots.push(root)
  return root
}
const usage = {
  input: 1000,
  output: 2000,
  cacheRead: 1000,
  cacheWrite: 0,
  cost: { total: 0.001 },
}
const model = (extra: object = {}) =>
  modelCost({
    at: '2026-12-17T02:00:00Z',
    durationMs: 1,
    provider: 'deepseek',
    model: 'deepseek-v4-flash',
    stage: 'classify',
    response: { usage },
    ...extra,
  })

it('separates reported costs, estimates, unknown fees, quota and confirmed uncharged failures', () => {
  const report = newRunBilling('2026-12-17T02:00:00Z')
  const estimated = model()
  expect(estimated.amountUsd).toBeCloseTo(
    (1000 * 0.3 + 2000 * 1.2 + 1000 * 0.006) / 1e6
  )
  expect(model({ at: '2026-12-17T05:00:00Z' }).amountUsd).toBeCloseTo(
    estimated.amountUsd! / 2
  )
  const actual = model({
    provider: 'openrouter',
    response: { usage, billing: { reportedCostUsd: 0.002 } },
  })
  const uncharged = model({
    failed: true,
    response: {
      usage: { ...usage, cost: { total: 999 } },
      billing: { charged: false },
    },
  })
  expect(uncharged.basis).toBe('not_charged')
  const failedUnknown = model({ failed: true, response: {} })
  const failedTikHub = platformCost({
    at: '2026-12-17T02:00:00Z',
    sourceId: 'test',
    endpoint: 'https://api.tikhub.io/api/v1/youtube/test',
    status: 500,
    durationMs: 1,
    estimatedCostUsd: 99,
  })
  expect(failedTikHub.basis).toBe('not_charged')
  for (const entry of [
    estimated,
    actual,
    uncharged,
    failedUnknown,
    failedTikHub,
  ])
    addCost(report, entry)
  expect(report.actualUsd).toBe(0.002)
  expect(report.estimatedUsd).toBe(estimated.amountUsd)
  expect(report.unknown).toBe(1)
  expect(report.calls).toBe(5)
  expect(report.groups.reduce((sum, g) => sum + g.not_charged, 0)).toBe(2)
  expect(
    model({ failed: true, response: { billing: { reportedCostUsd: 0 } } }).basis
  ).toBe('not_charged')
  const timeout = platformCost({
    // A network failure may have reached the provider; its charge stays unknown.
    at: '',
    sourceId: '',
    endpoint: 'https://api.tikhub.io/api/v1/youtube/test',
    durationMs: 1,
  })
  expect(timeout.basis).toBe('unknown')
  expect(
    model({ failed: true, response: { billing: { httpStatus: 403 } } }).basis
  ).toBe('not_charged')
  expect(
    model({
      failed: true,
      provider: 'openrouter',
      response: { billing: { reportedCostUsd: 0.002 } },
    }).basis
  ).toBe('reported')
})

it('parses real balance response shapes, preserves zero and currency units, and never leaks credentials', async () => {
  const root = await directory()
  await writeFile(
    path.join(root, '.env'),
    'TIKHUB_API_KEY=tikhub-secret\n',
    { mode: 0o600 }
  )
  await writeFile(
    path.join(root, 'model-auth.json'),
    JSON.stringify({
      deepseek: { type: 'api_key', key: 'deepseek-secret' },
      openrouter: { type: 'api_key', key: 'openrouter-secret' },
    })
  )
  const entries: CostEntry[] = []
  const fetcher: typeof fetch = async (input) => {
    const url = String(input)
    return Response.json(
      url.includes('deepseek')
        ? {
            balance_infos: [
              { currency: 'CNY', total_balance: '0' },
              { currency: 'USD', total_balance: '1.25' },
            ],
          }
        : url.includes('openrouter')
          ? { data: { total_credits: 10, total_usage: 3 } }
          : {
              code: 200,
              user_data: { balance: 2, free_credit: 0.05 },
              api_key_data: { secret: 'do-not-display' },
            }
    )
  }
  const results = await createBalanceReader({
    dataRoot: root,
    fetcher,
    onRequest: async (entry) => {
      entries.push(entry)
    },
  })(['deepseek', 'openrouter', 'tikhub', 'youtube-data-api'])
  expect(results[0]!.values).toEqual([
    { label: '可用余额', amount: 0, unit: 'CNY' },
    { label: '可用余额', amount: 1.25, unit: 'USD' },
  ])
  expect(results[1]!.values[0]!.amount).toBe(7)
  expect(results[2]!.values.map((v) => v.amount)).toEqual([2, 0.05])
  expect(results[3]!.status).toBe('unsupported')
  expect(entries).toHaveLength(3)
  expect(JSON.stringify({ results, entries })).not.toMatch(
    /twitter-secret|deepseek-secret|openrouter-secret|tikhub-secret|do-not-display/
  )
  const unavailable = await createBalanceReader({
    dataRoot: root,
    fetcher: async () => new Response(null, { status: 403 }),
  })(['openrouter'])
  expect(unavailable[0]!.values).toEqual([])
  expect(unavailable[0]!.note).toContain('403')
})

it('retries temporary balance failures, records each attempt, and stops on authentication failures', async () => {
  const root = await directory()
  await writeFile(
    path.join(root, '.env'),
    'TIKHUB_API_KEY="test-secret"\n',
    { mode: 0o600 }
  )
  let calls = 0
  const entries: CostEntry[] = []
  const balances = await createBalanceReader({
    dataRoot: root,
    fetcher: async () => {
      if (++calls === 1) throw new TypeError('temporary network failure')
      return Response.json({ code: 200, user_data: { balance: 1 } })
    },
    onRequest: async (entry) => {
      entries.push(entry)
    },
  })(['tikhub'])
  expect(calls).toBe(2)
  expect(balances[0]!.status).toBe('available')
  expect(entries.map((entry) => entry.status)).toEqual(['failed', 'succeeded'])
  calls = 0
  await createBalanceReader({
    dataRoot: root,
    fetcher: async () => {
      calls++
      return new Response(null, { status: 403 })
    },
  })(['tikhub'])
  expect(calls).toBe(1)
})

it('rebuilds a crash-recovered ledger without duplicate charges or losing a final partial line', async () => {
  const root = await directory(),
    entry = model()
  await recordCost(root, 'run', entry)
  await recordCost(root, 'run', entry)
  const rebuilt = await rebuildBilling(root, 'run', newRunBilling(entry.at))
  expect(rebuilt.calls).toBe(1)
  expect(rebuilt.estimatedUsd).toBe(entry.amountUsd)
})

it('caches a dated exchange rate and falls back visibly when the upstream fails', async () => {
  const root = await directory()
  const rate = await queryFx(root, async () =>
    Response.json({ rate: 7.1, date: '2026-12-17' })
  )
  expect(rate.rateUsdCny).toBe(7.1)
  const cached = await queryFx(root, async () => {
    throw new Error('should not call')
  })
  expect(cached.status).toBe('cached')
  const empty = await queryFx(await directory(), async () => {
    throw new Error('offline')
  })
  expect(empty.rateUsdCny).toBeUndefined()
})

it('captures before/after balances and every retry in a full collection without charging a confirmed free failure', async () => {
  const root = await directory(),
    config = await initializeSingleTableConfig(path.resolve('config'), root)
  await writeFile(
    path.join(config, 'analysis.yaml'),
    (await readFile(path.join(config, 'analysis.yaml'), 'utf8'))
      .replace('provider: codex', 'provider: deepseek')
      .replace('default: gpt-5.5', 'default: deepseek-v4-flash')
  )
  await writeFile(
    path.join(config, 'sources.yaml'),
    'sources:\n  - id: test\n    platform: x\n    account_name: Test\n    external_identity: test\n    language: en\n    enabled: true\n'
  )
  await writeFile(
    path.join(root, 'model-auth.json'),
    JSON.stringify({ deepseek: { type: 'api_key', key: 'test' } })
  )
  let balances = 0,
    calls = 0
  await collectSingleTable({
    dataRoot: root,
    templateRoot: config,
    promptsRoot: path.resolve('docs/prompts/single-table-content'),
    control: createCollectionControl(),
    billingFetch: async (input) =>
      String(input).includes('frankfurter')
        ? Response.json({ rate: 7, date: '2026-12-17' })
        : Response.json({
            balance_infos: [
              { currency: 'USD', total_balance: String(10 - balances++) },
            ],
          }),
    gateway: {
      getCapacity: () => ({
        provider: 'deepseek',
        model: 'deepseek-v4-flash',
        contextWindow: 100000,
        maxOutputTokens: 1000,
      }),
      async complete() {
        if (++calls === 1)
          throw Object.assign(new Error('temporary failure'), {
            response: {
              provider: 'deepseek',
              model: 'deepseek-v4-flash',
              usage,
              billing: { charged: false },
            },
          })
        return {
          text: '---\ncategory: null\nthemes: []\nkeywords: []\nspam:\n  isJunk: true\n  reason: test\n---',
          provider: 'deepseek',
          model: 'deepseek-v4-flash',
          durationMs: 1,
          response: { usage },
        }
      },
    },
    provider: {
      async discover() {
        return {
          items: [
            { externalId: 'one', title: 'AI', body: 'AI', kind: 'short_post' },
          ],
          request: {},
          response: {},
        }
      },
      async resolve() {
        return {
          original: {
            platform: 'x',
            sourceType: 'x',
            sourceAccountId: 'test',
            sourceAccountName: 'Test',
            externalContentId: 'one',
            title: 'AI',
            body: 'AI',
            kind: 'short_post',
            format: 'plain_text',
            language: 'en',
          },
        }
      },
    },
  })
  const run = await readCollectionRun(root),
    report = await readBilling(root, run!.id)
  expect(run!.status).toBe('completed')
  expect(
    report!.before.find((b) => b.provider === 'deepseek')!.values[0]!.amount
  ).toBe(10)
  expect(
    report!.after.find((b) => b.provider === 'deepseek')!.values[0]!.amount
  ).toBe(9)
  const group = report!.groups.find((g) => g.kind === 'model')!
  expect(group.calls).toBe(2)
  expect(group.failed).toBe(1)
  expect(group.not_charged).toBe(1)
  expect(report!.actualUsd).toBe(0)
  expect(report!.estimatedUsd).toBeGreaterThan(0)
  expect(await readCollectionHistory(root)).toHaveLength(1)
})
