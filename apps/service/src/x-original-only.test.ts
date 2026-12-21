import { expect, it } from 'vitest'
import { mapXTweets } from '@qiushui-airadar/source-adapters'
import { runtimeConfigSchema } from '@qiushui-airadar/config'
import { createSingleTableSourceProvider } from './single-table-provider.js'

const source = {
  id: 'x_test',
  platform: 'x',
  account_name: 'Test',
  external_identity: 'test',
  language: 'en' as const,
  enabled: true,
}
const root = {
  id: '100',
  text: 'Original post',
  createdAt: '2026-12-15T00:00:00Z',
  author: { userName: 'TEST', id: '1' },
}
const mixed = [
  root,
  {
    ...root,
    id: '101',
    retweeted_tweet: { ...root, id: '900', author: { userName: 'other' } },
  },
  { ...root, id: '102', isRetweet: true },
  { ...root, id: '103', quoted_tweet: { ...root, id: '901' } },
  { ...root, id: '104', isQuote: true },
  { ...root, id: '105', isReply: true, inReplyToUsername: 'other' },
  { ...root, id: '106', inReplyToId: '100', inReplyToUserId: '1' },
  { ...root, id: '107', author: { userName: 'other' } },
  { ...root, id: '108', author: {} },
]

it('defaults to legacy collection when the new setting is absent', () => {
  const runtime = {
    timezone: 'Asia/Shanghai',
    collection: { schedule: 'manual', max_retries: 2 },
  }
  expect(runtimeConfigSchema.parse(runtime).collection.x_original_only).toBe(
    false
  )
  expect(
    runtimeConfigSchema.parse({
      ...runtime,
      collection: { ...runtime.collection, x_original_only: true },
    }).collection.x_original_only
  ).toBe(true)
})

it('strictly filters all non-original types before mapping, including self replies and missing/mismatched authors', () => {
  expect(
    mapXTweets(mixed, root.createdAt, {
      originalOnly: true,
      authorHandle: '@test',
    }).map((x) => x.externalId)
  ).toEqual(['100'])
  const legacy = mapXTweets(mixed, root.createdAt)
  expect(legacy.some((x) => x.repostedBy)).toBe(true)
  expect(legacy.some((x) => x.quotedPost)).toBe(true)
})

it.each([false, true])(
  'applies originalOnly=%s to the TikHub timeline without changing raw accounting',
  async (xOriginalOnly) => {
    const provider = createSingleTableSourceProvider({
      tikHubToken: 'test',
      xOriginalOnly,
      fetch: async () =>
        Response.json({
          code: 200,
          data: { timeline: mixed, next_cursor: 'next' },
        }),
    })
    const page = await provider.discover(source, undefined, {
      mode: 'timeline',
      since: '2026-12-14T00:00:00Z',
      until: '2026-12-16T00:00:00Z',
    })
    expect(page.providerId).toBe('tikhub-x')
    expect(page.rawCount).toBe(mixed.length)
    expect(page.nextCursor).toContain('next')
    if (xOriginalOnly)
      expect(page.items.map((x) => x.externalId)).toEqual(['100'])
    else expect(page.items.length).toBeGreaterThan(1)
  }
)

it('filters the TikHub timeline and preserves pagination for an entirely excluded page', async () => {
  const provider = createSingleTableSourceProvider({
    tikHubToken: 'test',
    xOriginalOnly: true,
    fetch: async () =>
      Response.json({
        code: 200,
        data: { timeline: mixed.slice(1), next_cursor: 'next' },
      }),
  })
  const page = await provider.discover(source)
  expect(page.items).toEqual([])
  expect(page.rawCount).toBe(mixed.length - 1)
  expect(page.nextCursor).toBeTruthy()
})

it('accepts a TikHub page containing only excluded replies as a successful empty page', async () => {
  const provider = createSingleTableSourceProvider({
    tikHubToken: 'test',
    xOriginalOnly: true,
    fetch: async () =>
      Response.json({
        code: 200,
        data: { timeline: [mixed[5]], next_cursor: 'next' },
      }),
  })
  const page = await provider.discover(source)
  expect(page.items).toEqual([])
  expect(page.nextCursor).toBeTruthy()
})
