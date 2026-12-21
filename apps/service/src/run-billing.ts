import {
  appendFile,
  mkdir,
  readFile,
  rename,
  writeFile,
} from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import type {
  SingleTableModelGateway,
  SingleTableModelResponse,
} from '@qiushui-airadar/pipeline'
import type { ProviderRequestMetric } from './single-table-provider.js'

export type CostBasis =
  | 'reported'
  | 'estimated'
  | 'unknown'
  | 'free'
  | 'quota'
  | 'subscription'
  | 'not_charged'
export interface CostEntry {
  id: string
  at: string
  kind: 'model' | 'platform'
  provider: string
  model?: string
  endpoint?: string
  stage?: string
  status: 'succeeded' | 'failed'
  durationMs: number
  basis: CostBasis
  amountUsd?: number
  inputTokens?: number
  outputTokens?: number
  cacheReadTokens?: number
  cacheWriteTokens?: number
  returnedCount?: number
  note?: string
  source?: string
  requestId?: string
  account?: string
}
export interface PlatformPrice {
  unitUsd: number
  discountEligible: boolean
  freeCreditEligible: boolean
  verifiedAt: string
  source: string
  account: string
}
export interface BalanceSnapshot {
  provider: string
  at: string
  status: 'available' | 'unavailable' | 'unsupported'
  values: Array<{ label: string; amount: number; unit: string }>
  note?: string
  account?: string
}
export interface FxSnapshot {
  rateUsdCny?: number
  rateDate?: string
  fetchedAt: string
  source: string
  status: 'available' | 'unavailable' | 'cached'
  note?: string
}
export interface CostGroup {
  provider: string
  model?: string
  kind: 'model' | 'platform'
  calls: number
  failed: number
  actualUsd: number
  estimatedUsd: number
  actualCalls: number
  estimatedCalls: number
  unknown: number
  free: number
  quota: number
  subscription: number
  not_charged: number
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
}
export interface RunBilling {
  platformPrices?: Record<string, PlatformPrice>
  version: 1
  tracking: 'complete' | 'legacy'
  startedAt: string
  updatedAt: string
  groups: CostGroup[]
  actualUsd: number
  estimatedUsd: number
  unknown: number
  calls: number
  fx?: FxSnapshot
  before: BalanceSnapshot[]
  after: BalanceSnapshot[]
  plannedProviders: string[]
  note?: string
  backfilledAt?: string
  backfillVersion?: number
}
export const providerLabels: Record<string, string> = {
  deepseek: 'DeepSeek',
  openrouter: 'OpenRouter',
  tikhub: 'TikHub',
  'youtube-data-api': 'YouTube Data API',
  'native-http': '原生网页 / RSS',
}
const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' ? (value as Record<string, unknown>) : {}
const number = (value: unknown) =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? value
    : undefined

export function newRunBilling(
  startedAt: string,
  tracking: RunBilling['tracking'] = 'complete'
): RunBilling {
  return {
    version: 1,
    tracking,
    startedAt,
    updatedAt: new Date().toISOString(),
    groups: [],
    actualUsd: 0,
    estimatedUsd: 0,
    unknown: 0,
    calls: 0,
    before: [],
    after: [],
    plannedProviders: [],
  }
}
export function addCost(report: RunBilling, entry: CostEntry) {
  let group = report.groups.find(
    (g) =>
      g.provider === entry.provider &&
      g.model === entry.model &&
      g.kind === entry.kind
  )
  if (!group) {
    group = {
      provider: entry.provider,
      model: entry.model,
      kind: entry.kind,
      calls: 0,
      failed: 0,
      actualUsd: 0,
      estimatedUsd: 0,
      actualCalls: 0,
      estimatedCalls: 0,
      unknown: 0,
      free: 0,
      quota: 0,
      subscription: 0,
      not_charged: 0,
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
    }
    report.groups.push(group)
  }
  group.calls++
  report.calls++
  if (entry.status === 'failed') group.failed++
  if (entry.basis === 'reported' && entry.amountUsd !== undefined) {
    group.actualCalls++
    group.actualUsd += entry.amountUsd
    report.actualUsd += entry.amountUsd
  } else if (entry.basis === 'estimated' && entry.amountUsd !== undefined) {
    group.estimatedCalls++
    group.estimatedUsd += entry.amountUsd
    report.estimatedUsd += entry.amountUsd
  } else if (entry.basis === 'unknown') {
    group.unknown++
    report.unknown++
  } else if (
    entry.basis === 'free' ||
    entry.basis === 'quota' ||
    entry.basis === 'subscription' ||
    entry.basis === 'not_charged'
  )
    group[entry.basis]++
  group.inputTokens += entry.inputTokens ?? 0
  group.outputTokens += entry.outputTokens ?? 0
  group.cacheReadTokens += entry.cacheReadTokens ?? 0
  group.cacheWriteTokens += entry.cacheWriteTokens ?? 0
  report.updatedAt = new Date().toISOString()
}
export function platformCost(
  metric: ProviderRequestMetric,
  prices?: Record<string, PlatformPrice>
): CostEntry {
  const host = new URL(metric.endpoint).hostname
  const provider =
    host === 'api.tikhub.io'
      ? 'tikhub'
      : host === 'www.googleapis.com'
        ? 'youtube-data-api'
        : 'native-http'
  const quote =
    provider === 'tikhub'
      ? prices?.[new URL(metric.endpoint).pathname]
      : undefined
  const estimatedCost =
    metric.status !== undefined && metric.status < 400 && quote
      ? quote.unitUsd
      : metric.estimatedCostUsd
  const confirmedUncharged =
    provider === 'tikhub' && metric.status !== undefined && metric.status >= 400
  const basis: CostBasis = confirmedUncharged
    ? 'not_charged'
    : provider === 'native-http'
      ? 'free'
      : provider === 'youtube-data-api'
        ? 'quota'
        : quote?.unitUsd === 0 &&
            metric.status !== undefined &&
            metric.status < 400
          ? 'free'
          : estimatedCost === undefined
            ? 'unknown'
            : 'estimated'
  return {
    id: randomUUID(),
    at: metric.at,
    kind: 'platform',
    provider,
    endpoint: metric.endpoint,
    status: metric.status && metric.status < 400 ? 'succeeded' : 'failed',
    durationMs: metric.durationMs,
    basis,
    amountUsd: confirmedUncharged ? undefined : estimatedCost,
    note: confirmedUncharged
      ? '平台官方规则确认此类失败不收费，已排除在费用合计之外。'
      : quote
        ? `官方端点单价核实于 ${quote.verifiedAt}${quote.discountEligible ? '；未含阶梯优惠' : ''}${quote.freeCreditEligible ? '；可用赠额抵扣' : ''}`
        : undefined,
    returnedCount: metric.returnedCount,
    source:
      basis === 'estimated'
        ? (quote?.source ?? '接口标价与返回条数估算，非账户实扣')
        : undefined,
  }
}

export function modelCost(input: {
  at: string
  durationMs: number
  stage: string
  provider: string
  model: string
  response?: unknown
  failed?: boolean
  legacy?: boolean
}): CostEntry {
  const response = record(input.response),
    usage = record(response.usage),
    cost = record(usage.cost)
  const entry: CostEntry = {
    id: randomUUID(),
    at: input.at,
    kind: 'model',
    provider: input.provider,
    model: input.model,
    stage: input.stage,
    status: input.failed ? 'failed' : 'succeeded',
    durationMs: input.durationMs,
    basis: 'unknown',
    inputTokens: number(usage.input),
    outputTokens: number(usage.output),
    cacheReadTokens: number(usage.cacheRead),
    cacheWriteTokens: number(usage.cacheWrite),
    requestId:
      typeof response.responseId === 'string' ? response.responseId : undefined,
  }
  const reported = number(record(response.billing).reportedCostUsd)
  const tokens =
    (entry.inputTokens ?? 0) +
    (entry.outputTokens ?? 0) +
    (entry.cacheReadTokens ?? 0) +
    (entry.cacheWriteTokens ?? 0)
  const httpStatus = number(record(response.billing).httpStatus)
  const rejectedBeforeGeneration =
    input.failed &&
    tokens === 0 &&
    reported === undefined &&
    ['deepseek', 'openrouter'].includes(input.provider) &&
    httpStatus !== undefined &&
    [400, 401, 402, 403, 404, 422, 429].includes(httpStatus)
  if (
    (input.failed && reported === 0) ||
    record(response.billing).charged === false ||
    rejectedBeforeGeneration
  ) {
    entry.basis = 'not_charged'
    entry.note = rejectedBeforeGeneration
      ? `HTTP ${httpStatus} 在生成前拒绝，未产生 token 费用，不计入合计。`
      : '平台返回未扣费，已排除在费用合计之外。'
  } else if (reported !== undefined) {
    entry.basis = 'reported'
    entry.amountUsd = reported
    entry.source = 'OpenRouter 响应 usage.cost（账户扣费）'
  } else if (
    input.provider === 'openai-codex' ||
    input.provider.includes('copilot')
  ) {
    entry.basis = 'subscription'
    entry.note = '订阅或套餐额度，不分摊订阅月费'
  } else if (input.provider === 'ollama') {
    entry.basis = 'free'
    entry.note = '本地运行，不含电费和设备费用'
  } else if (tokens > 0 && number(cost.total) !== undefined) {
    entry.basis = 'estimated'
    entry.amountUsd = number(cost.total)
    entry.source = '调用时 SDK 模型目录单价 × token，非平台账单实扣'
    // Official price snapshot, verified 2026-12-17. Holiday discounts may reduce this estimate.
    if (
      !input.legacy &&
      input.provider === 'deepseek' &&
      [
        'deepseek-flash',
        'deepseek-v4-flash',
        'deepseek-v4-flash-vision-exp',
        'deepseek-v4-pro',
      ].includes(input.model)
    ) {
      const date = new Date(input.at),
        hour = date.getUTCHours(),
        weekday = date.getUTCDay()
      const peak =
        weekday > 0 &&
        weekday < 6 &&
        ((hour >= 1 && hour < 4) || (hour >= 6 && hour < 10))
      const rates =
        input.model === 'deepseek-v4-pro'
          ? [1.32, 3.96, 0.044]
          : [0.3, 1.2, 0.006]
      entry.amountUsd =
        (((entry.inputTokens ?? 0) * rates[0]! +
          (entry.outputTokens ?? 0) * rates[1]! +
          (entry.cacheReadTokens ?? 0) * rates[2]! +
          (entry.cacheWriteTokens ?? 0) * rates[0]!) /
          1_000_000) *
        (peak ? 1 : 0.5)
      entry.source =
        'https://api-docs.deepseek.com/quick_start/pricing/；2026-12-17 价格快照'
      entry.note = `${peak ? '峰时' : '谷时'}单价估算；未计法定节假日可能额外享受的优惠`
    }
  }
  return entry
}

export function trackedModelGateway(
  base: SingleTableModelGateway,
  save: (entry: CostEntry) => Promise<void>
): SingleTableModelGateway {
  let auditFailure: Error | undefined
  const persist = async (entry: CostEntry) => {
    try {
      await save(entry)
    } catch {
      auditFailure = Object.assign(
        new Error('费用账本写入失败，已停止后续模型请求。'),
        { code: 'AUDIT_WRITE_FAILED' }
      )
      throw auditFailure
    }
  }
  return {
    supportsImages: base.supportsImages?.bind(base),
    getCapacity: base.getCapacity?.bind(base),
    async complete(input) {
      if (auditFailure) throw auditFailure
      const at = new Date().toISOString(),
        start = Date.now(),
        route = base.getCapacity?.(input.stage)
      let result: SingleTableModelResponse
      try {
        result = await base.complete(input)
      } catch (error) {
        const response = record(record(error).response)
        await persist(
          modelCost({
            at,
            durationMs: Date.now() - start,
            stage: input.stage,
            provider:
              typeof response.provider === 'string'
                ? response.provider
                : (route?.provider ?? 'unknown'),
            model:
              typeof response.model === 'string'
                ? response.model
                : (route?.model ?? 'unknown'),
            response,
            failed: true,
          })
        )
        throw error
      }
      await persist(
        modelCost({
          at,
          durationMs: result.durationMs,
          stage: input.stage,
          provider: result.provider,
          model: result.model,
          response: result.response,
        })
      )
      return result
    },
  }
}

const billingFile = (root: string, id: string) =>
  path.join(root, 'collection-runs', `${id}-billing.json`)
export async function saveBilling(root: string, id: string, value: RunBilling) {
  const target = billingFile(root, id),
    temp = target + '.' + randomUUID() + '.tmp'
  await mkdir(path.dirname(target), { recursive: true })
  await writeFile(temp, JSON.stringify(value), { mode: 0o600 })
  await rename(temp, target)
}
export async function readBilling(
  root: string,
  id: string
): Promise<RunBilling | undefined> {
  try {
    return JSON.parse(
      await readFile(billingFile(root, id), 'utf8')
    ) as RunBilling
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return
    throw error
  }
}
export async function recordCost(root: string, id: string, entry: CostEntry) {
  await mkdir(path.join(root, 'collection-runs'), { recursive: true })
  await appendFile(
    path.join(root, 'collection-runs', `${id}-costs.jsonl`),
    JSON.stringify(entry) + '\n',
    { mode: 0o600 }
  )
}
export async function rebuildBilling(
  root: string,
  id: string,
  report: RunBilling
) {
  const rebuilt = {
    ...report,
    groups: [],
    actualUsd: 0,
    estimatedUsd: 0,
    unknown: 0,
    calls: 0,
  } as RunBilling
  try {
    const text = await readFile(
      path.join(root, 'collection-runs', `${id}-costs.jsonl`),
      'utf8'
    )
    const seen = new Set<string>()
    for (const line of text.split('\n').filter(Boolean)) {
      try {
        const entry = JSON.parse(line) as CostEntry
        if (!seen.has(entry.id)) {
          addCost(rebuilt, entry)
          seen.add(entry.id)
        }
      } catch {
        rebuilt.unknown++
        rebuilt.note = '账本含损坏记录，统计不完整。'
      }
    }
    if (text && !text.endsWith('\n'))
      await appendFile(
        path.join(root, 'collection-runs', `${id}-costs.jsonl`),
        '\n'
      )
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
  return rebuilt
}

export async function queryFx(
  root: string,
  fetcher: typeof fetch = fetch
): Promise<FxSnapshot> {
  const cache = path.join(root, 'billing-fx.json'),
    fetchedAt = new Date().toISOString()
  let previous: FxSnapshot | undefined
  try {
    previous = JSON.parse(await readFile(cache, 'utf8')) as FxSnapshot
  } catch {
    /* No cached rate. */
  }
  if (
    previous?.rateUsdCny &&
    Date.now() - Date.parse(previous.fetchedAt) < 6 * 3600_000
  )
    return { ...previous, status: 'cached' }
  try {
    const response = await fetcher(
      'https://api.frankfurter.dev/v2/rate/usd/cny',
      { signal: AbortSignal.timeout(6000) }
    )
    if (!response.ok) throw new Error('rate unavailable')
    const data = (await response.json()) as { rate?: number; date?: string }
    if (
      !number(data.rate) ||
      !data.date ||
      !/^\d{4}-\d{2}-\d{2}$/u.test(data.date)
    )
      throw new Error('invalid rate')
    const result: FxSnapshot = {
      rateUsdCny: data.rate,
      rateDate: data.date,
      fetchedAt,
      source: 'Frankfurter 参考汇率',
      status: 'available',
    }
    await writeFile(cache, JSON.stringify(result), { mode: 0o600 })
    return result
  } catch {
    return previous?.rateUsdCny
      ? {
          ...previous,
          status: 'cached',
          note: '本次查询失败，沿用缓存参考汇率。',
        }
      : {
          status: 'unavailable',
          fetchedAt,
          source: 'Frankfurter',
          note: '汇率获取失败，暂不折算人民币。',
        }
  }
}
