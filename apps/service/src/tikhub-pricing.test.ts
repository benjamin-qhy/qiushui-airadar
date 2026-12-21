import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { expect, it } from 'vitest'
import { loadTikHubPrices } from './tikhub-pricing.js'
import { platformCost, type CostEntry } from './run-billing.js'
import { createBalanceReader } from './platform-balances.js'

it('uses verified endpoint prices, accounts for price and balance queries, and reuses the account cache', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'airadar-platform-prices-'))
  try {
    await writeFile(path.join(root, '.env'), 'TIKHUB_API_KEY="test-secret"\n', {
      mode: 0o600,
    })
    let calls = 0
    const costs: CostEntry[] = [],
      endpoint = '/api/v1/youtube/web_v2/get_video_captions'
    const fetcher: typeof fetch = async (input) => {
      calls++
      const url = new URL(String(input)),
        wanted = url.searchParams.get('endpoint')!
      return Response.json({
        code: 200,
        data: {
          endpoint_uri: wanted,
          endpoint_cost: wanted.endsWith('get_endpoint_info')
            ? 0.0001
            : wanted.endsWith('get_user_info')
              ? 0.0002
              : 0.008,
          allow_discount: false,
          allow_free_credit: false,
        },
      })
    }
    const options = {
      dataRoot: root,
      endpoints: [endpoint],
      fetcher,
      onCost: async (entry: CostEntry) => {
        costs.push(entry)
      },
    }
    const prices = await loadTikHubPrices(options)
    expect(calls).toBe(3)
    expect(costs).toHaveLength(3)
    expect(
      costs.every((c) => c.basis === 'estimated' && c.amountUsd === 0.0001)
    ).toBe(true)
    expect((await loadTikHubPrices(options))[endpoint]!.unitUsd).toBe(0.008)
    expect(calls).toBe(3)
    const metric = {
      at: new Date().toISOString(),
      sourceId: 'test',
      endpoint: 'https://api.tikhub.io' + endpoint,
      status: 200,
      durationMs: 1,
      estimatedCostUsd: 99,
    }
    expect(platformCost(metric, prices).amountUsd).toBe(0.008)
    expect(platformCost({ ...metric, status: 500 }, prices).basis).toBe(
      'not_charged'
    )
    await createBalanceReader({
      dataRoot: root,
      prices: () => prices,
      fetcher: async () =>
        Response.json({ user_data: { balance: 5, free_credit: 0.05 } }),
      onRequest: async (entry) => {
        costs.push(entry)
      },
    })(['tikhub'])
    expect(costs.at(-1)!.amountUsd).toBe(0.0002)
    expect(JSON.stringify(costs)).not.toContain('test-secret')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it('stops price metadata requests after a permissions failure and does not charge that failure', async () => {
  const root = await mkdtemp(
    path.join(tmpdir(), 'airadar-platform-prices-denied-')
  )
  try {
    await writeFile(path.join(root, '.env'), 'TIKHUB_API_KEY="test-secret"\n', {
      mode: 0o600,
    })
    const costs: CostEntry[] = []
    const prices = await loadTikHubPrices({
      dataRoot: root,
      endpoints: ['/a', '/b'],
      fetcher: async () => new Response(null, { status: 403 }),
      onCost: async (entry) => {
        costs.push(entry)
      },
    })
    expect(prices).toEqual({})
    expect(costs).toHaveLength(1)
    expect(costs[0]!.basis).toBe('not_charged')
    expect(costs[0]!.amountUsd).toBeUndefined()
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
