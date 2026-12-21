import { expect, it } from 'vitest'
import { captureOpenRouterBilling } from './model-billing-capture.js'

it('captures actual OpenRouter charges from streaming chunks without changing the model response', async () => {
  const stream =
    'data: {"id":"gen-test","choices":[{"delta":{"content":"hello"}}]}\n\ndata: {"usage":{"cost":0.0023}}\n\ndata: [DONE]\n'
  const capture = captureOpenRouterBilling(
    async () =>
      new Response(stream, { headers: { 'content-type': 'text/event-stream' } })
  )
  const response = await capture.fetch(
    'https://openrouter.ai/api/v1/chat/completions'
  )
  expect(await response.text()).toBe(stream)
  expect(await capture.result()).toEqual({
    requestId: 'gen-test',
    reportedCostUsd: 0.0023,
  })
})
it('retains a reported zero fee and treats absent or malformed billing as unknown', async () => {
  for (const [body, expected] of [
    ['{"usage":{"cost":0}}', 0],
    ['{"usage":{"cost":null}}', undefined],
    ['bad json', undefined],
  ] as const) {
    const capture = captureOpenRouterBilling(async () => new Response(body))
    await (
      await capture.fetch('https://openrouter.ai/api/v1/chat/completions')
    ).text()
    expect((await capture.result()).reportedCostUsd).toBe(expected)
  }
})
