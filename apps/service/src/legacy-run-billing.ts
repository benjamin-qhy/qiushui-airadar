import { readFile, writeFile, rename } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import type { SingleTableRepository } from '@qiushui-airadar/runtime'
import type { CollectionRun } from './collection-run.js'
import {
  addCost,
  modelCost,
  newRunBilling,
  platformCost,
  readBilling,
  saveBilling,
  type FxSnapshot,
  type PlatformPrice,
  type CostEntry,
} from './run-billing.js'
import type { ProviderRequestMetric } from './single-table-provider.js'

const tasks = new Map<string, Promise<ReturnType<typeof newRunBilling>>>()
/** Historical costs are partial, attributed by timestamp; no model or provider API calls. */
export function legacyRunBilling(
  root: string,
  run: CollectionRun,
  repository: SingleTableRepository
) {
  const key = path.join(root, run.id)
  const pending = tasks.get(key)
  if (pending) return pending
  const task = (async () => {
    const existing = await readBilling(root, run.id)
    if (
      existing &&
      !(
        existing.tracking === 'legacy' &&
        existing.backfilledAt &&
        existing.backfillVersion !== 2
      )
    )
      return existing
    const report = newRunBilling(run.startedAt, 'legacy')
    report.note =
      '历史费用统计不完整：按执行时间窗口回填可验证日志，可能缺少内部重试或预筛选调用；执行前后余额未记录，无法追溯。'
    const entries: CostEntry[] = []
    let prices: Record<string, PlatformPrice> = {}
    try {
      prices = JSON.parse(
        await readFile(path.join(root, 'billing-tikhub-prices.json'), 'utf8')
      ) as Record<string, PlatformPrice>
    } catch {
      /* No historical price evidence. */
    }
    try {
      const text = await readFile(
        path.join(root, 'collection-runs', `${run.id}-requests.jsonl`),
        'utf8'
      )
      for (const [index, line] of text.split('\n').filter(Boolean).entries()) {
        try {
          const metric = JSON.parse(line) as ProviderRequestMetric
          const price = prices[new URL(metric.endpoint).pathname]
          const entry = platformCost(
            metric,
            price && price.verifiedAt.slice(0, 10) === metric.at.slice(0, 10)
              ? prices
              : undefined
          )
          entry.id = `legacy-platform-${index}`
          entries.push(entry)
        } catch {
          report.unknown++
        }
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
    const end = run.endedAt ?? run.updatedAt
    const summaries = (await repository.readRuntimeLogSummaries()).filter(
      (event) =>
        ['classify', 'score', 'translate'].includes(event.action) &&
        event.timestamp >= run.startedAt &&
        event.timestamp <= end &&
        event.trigger === 'scheduled' &&
        run.sources.some((s) => s.sourceId === event.sourceId)
    )
    const ids = [...new Set(summaries.map((event) => event.contentId))]
    for (const id of ids) {
      let log: string | undefined
      try {
        log = await repository.readLog(id)
      } catch {
        /* Missing historical file. */
      }
      const headings = [...(log ?? '').matchAll(/^## .+$/gmu)]
      for (const event of summaries.filter((entry) => entry.contentId === id)) {
        const header = `## ${event.timestamp} | ${event.action} | ${event.status}`
        const indexed = headings[event.index]
        const start = indexed?.[0] === header ? indexed.index! : -1
        const next = start >= 0 ? (headings[event.index + 1]?.index ?? -1) : -1
        const section =
          start >= 0 ? log!.slice(start, next >= 0 ? next : undefined) : ''
        const match = /### response\s*\n```json\n([\s\S]*?)\n```/u.exec(section)
        let response: unknown
        try {
          response = match ? JSON.parse(match[1]!) : undefined
        } catch {
          /* Truncated response cannot establish a fee. */
        }
        const processor = event.processor ?? 'unknown/unknown',
          slash = processor.indexOf('/')
        const metadata =
          response && typeof response === 'object'
            ? (response as Record<string, unknown>)
            : {}
        const entry = modelCost({
          at: event.timestamp,
          durationMs: Number.parseFloat(event.duration ?? '') || 0,
          stage: event.action,
          provider:
            typeof metadata.provider === 'string'
              ? metadata.provider
              : slash >= 0
                ? processor.slice(0, slash)
                : processor,
          model:
            typeof metadata.model === 'string'
              ? metadata.model
              : slash >= 0
                ? processor.slice(slash + 1)
                : 'unknown',
          response,
          failed: event.status === 'failed',
          legacy: true,
        })
        entry.id = `legacy-model-${event.contentId}-${event.index}`
        entry.note = '历史日志按时间窗口归属，非完整调用账本。'
        entries.push(entry)
      }
    }
    for (const entry of entries) {
      addCost(report, entry)
    }
    const ledger = path.join(root, 'collection-runs', `${run.id}-costs.jsonl`)
    const temporary = ledger + '.' + randomUUID() + '.tmp'
    await writeFile(
      temporary,
      entries.map((entry) => JSON.stringify(entry) + '\n').join(''),
      { mode: 0o600 }
    )
    await rename(temporary, ledger)
    report.plannedProviders = [
      ...new Set(
        report.groups
          .map((group) => group.provider)
          .filter((p) => p !== 'native-http')
      ),
    ]
    report.backfilledAt = new Date().toISOString()
    report.backfillVersion = 2
    try {
      const fx = JSON.parse(
        await readFile(path.join(root, 'billing-fx.json'), 'utf8')
      ) as FxSnapshot
      if (
        typeof fx.rateUsdCny === 'number' &&
        Number.isFinite(fx.rateUsdCny) &&
        fx.rateUsdCny > 0
      )
        report.fx = {
          ...fx,
          note: '历史轮次按回填时的参考汇率折算，执行当日结算汇率未记录。',
        }
    } catch {
      /* Historical FX cannot be reconstructed without a recorded reference rate. */
    }
    if (!entries.length && !run.requests)
      report.note += ' 本轮无可验证的调用费用记录。'
    if (!entries.some((entry) => entry.kind === 'model'))
      report.note += ' 未找到可核实的大模型用量记录。'
    await saveBilling(root, run.id, report)
    return report
  })()
  tasks.set(key, task)
  void task
    .finally(() => {
      tasks.delete(key)
    })
    .catch(() => undefined)
  return task
}
