import { createHash, randomUUID } from 'node:crypto'
import { readFile, writeFile, rename } from 'node:fs/promises'
import path from 'node:path'
import { createFileSecretReader } from '@qiushui-airadar/config'
import type { CostEntry, PlatformPrice } from './run-billing.js'

const lookup = '/api/v1/tikhub/user/get_endpoint_info'
export const tikHubBalanceEndpoint = '/api/v1/tikhub/user/get_user_info'
/** Price metadata is itself an API call; account for it and cache it for 24 hours. */
export async function loadTikHubPrices(options: {
  dataRoot: string
  secretFile?: string
  fetcher?: typeof fetch
  endpoints: string[]
  onCost: (entry: CostEntry) => Promise<void>
}): Promise<Record<string, PlatformPrice>> {
  const file = path.join(options.dataRoot, 'billing-tikhub-prices.json')
  let key: string | undefined
  try {
    key = await createFileSecretReader(
      options.secretFile ?? path.join(options.dataRoot, '.env')
    ).get('TIKHUB_API_KEY')
  } catch {
    return {}
  }
  if (!key) return {}
  const account = createHash('sha256').update(key).digest('hex').slice(0, 16)
  const prices: Record<string, PlatformPrice> = {}
  try {
    const cached = JSON.parse(await readFile(file, 'utf8')) as Record<
      string,
      PlatformPrice
    >
    for (const [endpoint, quote] of Object.entries(cached))
      if (
        quote.account === account &&
        Date.now() - Date.parse(quote.verifiedAt) < 24 * 3600_000
      )
        prices[endpoint] = quote
  } catch {
    /* No cached price snapshot. */
  }
  for (const endpoint of [
    ...new Set([lookup, tikHubBalanceEndpoint, ...options.endpoints]),
  ]) {
    if (prices[endpoint]) continue
    const at = new Date().toISOString(),
      started = Date.now()
    let status: number | undefined
    try {
      const response = await (options.fetcher ?? fetch)(
        'https://api.tikhub.io' +
          lookup +
          '?endpoint=' +
          encodeURIComponent(endpoint),
        {
          headers: { Authorization: `Bearer ${key}` },
          signal: AbortSignal.timeout(6000),
          redirect: 'error',
        }
      )
      status = response.status
      if (response.ok) {
        const payload = (await response.json()) as {
          data?: {
            endpoint_uri?: string
            endpoint_cost?: number
            allow_discount?: boolean
            allow_free_credit?: boolean
          }
        }
        const data = payload.data
        if (
          data?.endpoint_uri === endpoint &&
          typeof data.endpoint_cost === 'number' &&
          Number.isFinite(data.endpoint_cost) &&
          data.endpoint_cost >= 0
        )
          prices[endpoint] = {
            unitUsd: data.endpoint_cost,
            discountEligible: data.allow_discount === true,
            freeCreditEligible: data.allow_free_credit === true,
            verifiedAt: at,
            source: 'TikHub 官方 get_endpoint_info',
            account,
          }
      }
    } catch {
      /* Leave failed metadata queries unknown; they do not block collection. */
    }
    const price = prices[lookup]
    await options.onCost({
      id: randomUUID(),
      at,
      kind: 'platform',
      provider: 'tikhub',
      endpoint: 'https://api.tikhub.io' + lookup,
      durationMs: Date.now() - started,
      status: status && status < 400 ? 'succeeded' : 'failed',
      basis:
        status && status >= 400
          ? 'not_charged'
          : status && status < 400 && price
            ? price.unitUsd === 0
              ? 'free'
              : 'estimated'
            : 'unknown',
      amountUsd: status && status < 400 ? price?.unitUsd : undefined,
      note:
        status && status >= 400
          ? '元数据查询失败，按 TikHub 规则不收费。'
          : '端点价格元数据查询，按官方返回的单价估算。',
      source: price?.source,
      account,
    })
    if (status === 401 || status === 403 || status === undefined) break
  }
  const temporary = file + '.' + randomUUID() + '.tmp'
  await writeFile(temporary, JSON.stringify(prices), { mode: 0o600 })
  await rename(temporary, file)
  return prices
}
