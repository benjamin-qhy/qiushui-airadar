import { expect, it, vi } from 'vitest'

import {
  createSingleTableSourceProvider,
  type ProviderRequestMetric,
} from './single-table-provider.js'

it('paces parallel API requests using the configured rate rather than a fixed four requests per second', async () => {
  vi.useFakeTimers()
  vi.setSystemTime(0)
  const started: number[] = []
  try {
    const provider = createSingleTableSourceProvider({
      tikHubToken: 'test',
      requestsPerSecond: 20,
      fetch: async () => {
        started.push(Date.now())
        return Response.json({ code: 200, data: { timeline: [] } })
      },
    })
    const source = {
      id: 'test',
      platform: 'x',
      account_name: 'Test',
      external_identity: 'test',
      language: 'en' as const,
      enabled: true,
    }
    const window = {
      mode: 'timeline' as const,
      since: '2026-11-01T00:00:00.000Z',
      until: '2026-11-02T00:00:00.000Z',
    }
    const requests = Promise.all([
      provider.discover(source, undefined, window),
      provider.discover(source, undefined, window),
    ])
    await vi.advanceTimersByTimeAsync(100)
    await requests
    expect(started).toEqual([0, 50])
  } finally {
    vi.useRealTimers()
  }
})

it('requests the TikHub timeline with the caller cursor and bills the raw page', async () => {
  const urls: string[] = []
  const metrics: ProviderRequestMetric[] = []
  const provider = createSingleTableSourceProvider({
    tikHubToken: 'fixture-secret',
    fetch: async (input) => {
      urls.push(String(input))
      return Response.json({
        code: 200,
        data: {
          timeline: [
            {
              tweet_id: '123',
              text: 'A practical AI workflow.',
              created_at: 'Mon Nov 02 00:00:00 +0000 2026',
            },
          ],
        },
      })
    },
    onRequest: async (metric) => {
      metrics.push(metric)
    },
  })
  const page = await provider.discover(
    {
      id: 'x_openai',
      platform: 'x',
      account_name: 'OpenAI',
      external_identity: 'OpenAI',
      language: 'en',
      enabled: true,
    },
    undefined,
    {
      mode: 'timeline',
      since: '2026-11-01T00:00:00.000Z',
      until: '2026-11-02T01:00:00.000Z',
      cursor: 'previous-page',
    }
  )
  expect(urls).toHaveLength(1)
  const query = new URL(urls[0]!)
  expect(query.pathname).toBe('/api/v1/twitter/web/fetch_user_post_tweet')
  expect(query.searchParams.get('screen_name')).toBe('OpenAI')
  expect(query.searchParams.get('cursor')).toBe('previous-page')
  expect(page.providerId).toBe('tikhub-x')
  expect(page.nextCursor).toBeUndefined()
  expect(page.rawCount).toBe(1)
  expect(page.items).toHaveLength(1)
  expect(metrics[0]).toMatchObject({ status: 200 })
  expect(JSON.stringify(page.request)).not.toContain('fixture-secret')
})

it('surfaces a TikHub business failure instead of declaring the window complete', async () => {
  const provider = createSingleTableSourceProvider({
    tikHubToken: 'test',
    fetch: async () =>
      Response.json({ code: 429, message: 'upstream busy' }),
  })
  await expect(
    provider.discover(
      {
        id: 'test',
        platform: 'x',
        account_name: 'Test',
        external_identity: 'test',
        language: 'en',
        enabled: true,
      },
      undefined,
      {
        mode: 'timeline',
        since: '2026-11-01T00:00:00.000Z',
        until: '2026-11-02T00:00:00.000Z',
      }
    )
  ).rejects.toThrow('upstream busy')
})

it('requires a TikHub token for X discovery', async () => {
  const provider = createSingleTableSourceProvider({})
  await expect(
    provider.discover({
      id: 'test',
      platform: 'x',
      account_name: 'Test',
      external_identity: 'test',
      language: 'en',
      enabled: true,
    })
  ).rejects.toThrow('credential is not configured')
})

it('uses local X video transcription only when a transcriber is supplied', async () => {
  const source = {
    id: 'x-example',
    platform: 'x',
    account_name: 'X / Example',
    external_identity: 'Example',
    language: 'en' as const,
    enabled: true,
  }
  const item = {
    externalId: 'video-1',
    url: 'https://x.com/Example/status/video-1',
    title: 'Video',
    kind: 'video' as const,
  }
  await expect(
    createSingleTableSourceProvider({}).resolve(source, item)
  ).rejects.toThrow('Video captions provider is unavailable')
  const transcribe = vi.fn(async () => 'Complete spoken content of the video.')
  const resolved = await createSingleTableSourceProvider({
    xVideoTranscriber: transcribe,
  }).resolve(source, item)
  expect(transcribe).toHaveBeenCalledWith(item.url)
  expect(resolved.original).toMatchObject({
    body: 'Complete spoken content of the video.',
    format: 'subtitle',
  })
})

it('uses video description as body for a YouTube video discovered from X', async () => {
  const calls: string[] = []
  const provider = createSingleTableSourceProvider({
    tikHubToken: 'test-only',
    fetch: async (url) => {
      calls.push(String(url))
      return Response.json({
        code: 200,
        data: { text: 'Should not be called — resolve no longer fetches captions.' },
      })
    },
  })
  const resolved = await provider.resolve(
    {
      id: 'x-example',
      platform: 'x',
      account_name: 'X / Example',
      external_identity: 'Example',
      language: 'en',
      enabled: true,
    },
    {
      externalId: 'tweet-id',
      url: 'https://www.youtube.com/watch?v=oVKGKdIAgtg',
      title: 'Linked video',
      kind: 'video',
      body: 'YouTube video description text used as analysis body.',
    }
  )
  // YouTube 视频 resolve 阶段只用简介，不再调字幕 API
  expect(resolved.original.body).toBe(
    'YouTube video description text used as analysis body.'
  )
  expect(resolved.original.format).toBe('plain_text')
  // 不再触发任何 TikHub 字幕请求
  expect(calls).toHaveLength(0)
})

it('discovers one RSS page, fetches article body, and records both requests and responses', async () => {
  const requested: string[] = []
  const articleText =
    'This article explains a practical AI agent workflow with a concrete example and useful limitations. '.repeat(
      8
    )
  const fetcher: typeof fetch = async (input) => {
    const url = String(input)
    requested.push(url)
    if (url.endsWith('feed.xml')) {
      return new Response(
        `<rss><channel><item><guid>one</guid><title>Example</title><link>https://example.com/article</link><pubDate>${new Date().toUTCString()}</pubDate></item></channel></rss>`,
        {
          status: 200,
          headers: { 'content-type': 'application/xml' },
        }
      )
    }
    return new Response(
      `<html><head><title>Example Article</title></head><body><article><h1>Example Article</h1><p>${articleText}</p></article></body></html>`,
      {
        status: 200,
        headers: { 'content-type': 'text/html' },
      }
    )
  }
  const provider = createSingleTableSourceProvider({ fetch: fetcher })
  const source = {
    id: 'feed',
    platform: 'rss',
    account_name: 'Example',
    external_identity: 'https://example.com/feed.xml',
    language: 'en' as const,
    enabled: true,
  }
  const page = await provider.discover(source, 20)
  expect(page.items).toHaveLength(1)
  expect(requested).toEqual(['https://example.com/feed.xml'])
  expect(JSON.stringify(page.response)).toContain('Example')
  const resolved = await provider.resolve(source, page.items[0]!)
  expect(requested).toEqual([
    'https://example.com/feed.xml',
    'https://example.com/article',
  ])
  expect(resolved.original.body).toContain('practical AI agent workflow')
  expect(resolved.original.originalTitle).toBe('Example Article')
  expect(resolved.calls?.[0]?.request).toMatchObject({
    method: 'GET',
    url: 'https://example.com/article',
  })
  expect(JSON.stringify(resolved.calls?.[0]?.response)).toContain(
    'Example Article'
  )
})

it('uses the native article request path for live RSS and keeps an audit event', async () => {
  const originalFetch = globalThis.fetch
  const feedUrl = 'https://example.com/feed.xml'
  const articleUrl = 'https://example.com/article'
  globalThis.fetch = vi.fn(
    async () =>
      new Response(
        `<rss><channel><item><guid>one</guid><title>Example</title><link>${articleUrl}</link><pubDate>${new Date().toUTCString()}</pubDate></item></channel></rss>`,
        { status: 200, headers: { 'content-type': 'application/xml' } }
      )
  ) as typeof fetch
  try {
    const articleEnricher = vi.fn(
      async (_url: string, fetcher?: typeof fetch) => {
        if (fetcher) throw new Error('Wrapped article request used')
        return {
          title: 'Example Article',
          body: 'Complete article body. '.repeat(20),
          canonicalUrl: articleUrl,
          images: [],
        }
      }
    )
    const provider = createSingleTableSourceProvider({ articleEnricher })
    const source = {
      id: 'feed',
      platform: 'rss',
      account_name: 'Example',
      external_identity: feedUrl,
      language: 'en' as const,
      enabled: true,
    }
    const page = await provider.discover(source, 1)
    const resolved = await provider.resolve(source, page.items[0]!)
    expect(articleEnricher).toHaveBeenCalledWith(articleUrl)
    expect(resolved.original.body).toContain('Complete article body')
    expect(resolved.calls?.[0]).toMatchObject({
      request: { method: 'GET', url: articleUrl },
      response: { title: 'Example Article' },
    })
  } finally {
    globalThis.fetch = originalFetch
  }
})

it('passes X timeline interaction counts through single-table discovery', async () => {
  const provider = createSingleTableSourceProvider({
    tikHubToken: 'test-only',
    fetch: async () =>
      Response.json({
        code: 200,
        data: {
          timeline: [
            {
              tweet_id: '123456789',
              text: 'A useful AI workflow update.',
              created_at: 'Fri Sep 18 01:00:00 +0000 2026',
              views: '26743',
              likes: '623',
              replies: '77',
              retweets: '21',
            },
          ],
        },
      }),
  })
  const source = {
    id: 'x-example',
    platform: 'x',
    account_name: 'X / Example',
    external_identity: 'Example',
    language: 'en' as const,
    enabled: true,
  }
  const page = await provider.discover(source, 1)
  expect(page.items[0]?.interaction).toMatchObject({
    views: 26743,
    likes: 623,
    comments: 77,
    shares: 21,
  })
})

it('keeps the provider default page size when collection does not set a limit', async () => {
  const tweets = Array.from({ length: 25 }, (_, index) => ({
    tweet_id: String(123456789 + index),
    text: `Post ${index + 1}`,
    created_at: 'Fri Sep 18 01:00:00 +0000 2026',
  }))
  const provider = createSingleTableSourceProvider({
    tikHubToken: 'test-only',
    fetch: async () => Response.json({ code: 200, data: { timeline: tweets } }),
  })
  const page = await provider.discover({
    id: 'x-example',
    platform: 'x',
    account_name: 'X / Example',
    external_identity: 'Example',
    language: 'en',
    enabled: true,
  })
  expect(page.items).toHaveLength(25)
})

it('enriches X Article content through native HTTP', async () => {
  const articleUrl = 'https://x.com/i/article/123456789'
  const articleEnricher = vi.fn(async () => ({
    title: 'Native article',
    body: 'Complete native article body. '.repeat(20),
    canonicalUrl: articleUrl,
    images: [],
  }))
  const provider = createSingleTableSourceProvider({ articleEnricher })
  const resolved = await provider.resolve(
    {
      id: 'x-example',
      platform: 'x',
      account_name: 'X / Example',
      external_identity: 'Example',
      language: 'en',
      enabled: true,
    },
    {
      externalId: '123456789',
      url: articleUrl,
      title: 'Article introduction',
      kind: 'article',
    }
  )
  expect(articleEnricher).toHaveBeenCalledWith(articleUrl)
  expect(resolved.original.title).toBe('Native article')
  expect(resolved.original.body).toContain('Complete native article body')
  expect(resolved.calls).toHaveLength(1)
})

it('YouTube video resolve uses description body and skips automatic caption fetch', async () => {
  const source = {
    id: 'yt',
    platform: 'youtube',
    account_name: 'Channel',
    external_identity: 'https://www.youtube.com/@test',
    language: 'en' as const,
    enabled: true,
  }
  const item = {
    externalId: 'oVKGKdIAgtg',
    kind: 'video' as const,
    url: 'https://www.youtube.com/watch?v=oVKGKdIAgtg',
    body: 'YouTube video description.',
  }
  let transcriptions = 0
  let apiCalls = 0
  const provider = createSingleTableSourceProvider({
    tikHubToken: 'test',
    fetch: async () => {
      apiCalls++
      return Response.json({ code: 200, data: { captions: [] } })
    },
    xVideoTranscriber: async () => {
      transcriptions++
      return 'unexpected'
    },
  })
  // resolve 阶段不再调字幕 API，直接用 item.body（简介）
  const resolved = await provider.resolve(source, item)
  expect(resolved.original.body).toBe('YouTube video description.')
  expect(resolved.original.format).toBe('plain_text')
  expect(resolved.original.language).toBe('en')
  expect(transcriptions).toBe(0)
  expect(apiCalls).toBe(0)
})
