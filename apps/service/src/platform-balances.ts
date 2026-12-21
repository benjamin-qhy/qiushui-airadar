import { createHash, randomUUID } from 'node:crypto'
import {
  createFileSecretReader,
  type SingleTableConfig,
} from '@qiushui-airadar/config'
import {
  createFileModelCredentialStore,
  normalizeSingleTableProviderId,
} from '@qiushui-airadar/pipeline'
import path from 'node:path'
import type {
  BalanceSnapshot,
  CostEntry,
  PlatformPrice,
} from './run-billing.js'
export const activeBalanceRefreshes = new Map<
  string,
  (providers: string[]) => Promise<BalanceSnapshot[]>
>()

export function plannedBillingProviders(
  config: SingleTableConfig,
  enabledPlatforms: string[]
) {
  const providers = new Set<string>([
    normalizeSingleTableProviderId(config.analysis.model.provider),
  ])
  for (const route of Object.values(config.analysis.model.stages ?? {}))
    if (typeof route !== 'string')
      providers.add(normalizeSingleTableProviderId(route.provider))
  const routes = config.providers.routes
  for (const route of [
    ...(enabledPlatforms.includes('x')
      ? [...routes.x_list, ...routes.x_article]
      : []),
    ...(enabledPlatforms.includes('youtube')
      ? [...routes.youtube_list, ...routes.youtube_captions]
      : []),
  ])
    if (!route.startsWith('native-'))
      providers.add(route.startsWith('tikhub-') ? 'tikhub' : route)
  return [...providers].sort()
}
export function createBalanceReader(options: {
  dataRoot: string
  secretFile?: string
  fetcher?: typeof fetch
  onRequest?: (entry: CostEntry) => Promise<void>
  prices?: () => Record<string, PlatformPrice> | undefined
}) {
  const secrets = createFileSecretReader(
    options.secretFile ?? path.join(options.dataRoot, '.env')
  )
  const credentials = createFileModelCredentialStore(
    path.join(options.dataRoot, 'model-auth.json')
  )
  const fetcher = options.fetcher ?? fetch
  async function key(provider: string) {
    const names: Record<string, string> = {
      tikhub: 'TIKHUB_API_KEY',
      deepseek: 'DEEPSEEK_API_KEY',
      openrouter: 'OPENROUTER_API_KEY',
    }
    if (provider === 'deepseek' || provider === 'openrouter') {
      const auth = await credentials.read(provider)
      if (auth?.type === 'api_key') return auth.key
    }
    const name = names[provider]
    if (!name) return
    try {
      return await secrets.get(name)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
  }
  async function attempt(provider: string): Promise<BalanceSnapshot> {
    const result: BalanceSnapshot = {
      provider,
      at: new Date().toISOString(),
      status: 'unavailable',
      values: [],
    }
    if (provider === 'youtube-data-api')
      return {
        ...result,
        status: 'unsupported',
        note: 'Google 项目配额；普通 API key 无法查询剩余额度，尚未接入 Cloud 配额监控。',
      }
    const endpoints: Record<string, string> = {
      deepseek: 'https://api.deepseek.com/user/balance',
      openrouter: 'https://openrouter.ai/api/v1/credits',
      tikhub: 'https://api.tikhub.io/api/v1/tikhub/user/get_user_info',
    }
    const endpoint = endpoints[provider]
    if (!endpoint)
      return {
        ...result,
        status: 'unsupported',
        note:
          provider === 'openai-codex'
            ? 'ChatGPT 订阅额度暂无可用余额接口。'
            : '该平台尚无已接入的余额接口。',
      }
    let apiKey: string | undefined
    try {
      apiKey = await key(provider)
    } catch {
      return { ...result, note: '凭证读取失败。' }
    }
    if (!apiKey) return { ...result, note: '未配置该平台的可用查询凭证。' }
    result.account = createHash('sha256')
      .update(apiKey)
      .digest('hex')
      .slice(0, 16)
    let status: number | undefined
    const started = Date.now()
    try {
      const response = await fetcher(endpoint, {
        headers: { Authorization: `Bearer ${apiKey}` },
        signal: AbortSignal.timeout(10000),
        redirect: 'error',
      })
      status = response.status
      if (!response.ok)
        return {
          ...result,
          note:
            response.status === 401 || response.status === 403
              ? `HTTP ${response.status}：当前密钥无余额查询权限或认证失败。`
              : `HTTP ${response.status}：平台未返回余额。`,
        }
      const json = (await response.json()) as Record<string, unknown>
      const object = (v: unknown): Record<string, unknown> =>
        v && typeof v === 'object' ? (v as Record<string, unknown>) : {}
      const numeric = (v: unknown) =>
        (typeof v === 'number' || (typeof v === 'string' && v.trim())) &&
        Number.isFinite(Number(v))
          ? Number(v)
          : undefined
      function value(label: string, raw: unknown, unit: string) {
        const amount = numeric(raw)
        if (amount !== undefined) result.values.push({ label, amount, unit })
      }
      if (provider === 'deepseek') {
        for (const item of Array.isArray(json.balance_infos)
          ? json.balance_infos
          : []) {
          const info = object(item)
          if (info.currency === 'USD' || info.currency === 'CNY')
            value('可用余额', info.total_balance, info.currency)
        }
      } else if (provider === 'openrouter') {
        const data = object(json.data),
          credits = numeric(data.total_credits),
          used = numeric(data.total_usage)
        if (credits !== undefined && used !== undefined)
          value('账户余额', credits - used, 'USD')
      } else if (provider === 'tikhub') {
        const data = object(object(json.data).user_data ?? json.user_data)
        value('付费余额', data.balance, 'USD')
        value('赠额', data.free_credit, 'USD')
      }
      if (result.values.length) {
        result.status = 'available'
        return result
      }
      return { ...result, note: '平台未返回可识别的余额字段。' }
    } catch {
      return { ...result, note: '余额查询超时或网络异常，本次未取得余额。' }
    } finally {
      const quote =
        provider === 'tikhub'
          ? options.prices?.()?.['/api/v1/tikhub/user/get_user_info']
          : undefined
      await options.onRequest?.({
        id: randomUUID(),
        at: result.at,
        kind: 'platform',
        provider,
        endpoint,
        status: status && status < 400 ? 'succeeded' : 'failed',
        durationMs: Date.now() - started,
        basis:
          provider === 'tikhub' && status !== undefined && status >= 400
            ? 'not_charged'
            : status && status < 400 && quote
              ? quote.unitUsd === 0
                ? 'free'
                : 'estimated'
              : 'unknown',
        amountUsd: status && status < 400 ? quote?.unitUsd : undefined,
        note:
          provider === 'tikhub' && status !== undefined && status >= 400
            ? '余额查询失败；TikHub 官方规则确认失败不收费，不计入费用。'
            : quote
              ? '余额查询，按官方端点单价估算。'
              : '余额查询，官方未明确此查询单次费用。',
        source: quote?.source,
        account: result.account,
      })
    }
  }
  async function one(provider: string): Promise<BalanceSnapshot> {
    for (let retry = 0; ; retry++) {
      const result = await attempt(provider)
      const transient =
        result.note?.includes('网络异常') ||
        /^HTTP (429|5\d\d)：/u.test(result.note ?? '')
      if (result.status !== 'unavailable' || !transient || retry >= 2)
        return result
      await new Promise((resolve) => setTimeout(resolve, 250 * (retry + 1)))
    }
  }
  return async (providers: string[]) =>
    Promise.all([...new Set(providers)].map(one))
}
