/** Preserve only OpenRouter billing metadata; never retain prompts, headers or keys. */
export function captureOpenRouterBilling(fetcher: typeof fetch = fetch) {
  const billing: { reportedCostUsd?: number; requestId?: string } = {}
  const readers: Array<Promise<void>> = []
  function inspect(line: string) {
    try {
      const text = line.trim().replace(/^data:\s*/u, '')
      const value = JSON.parse(text) as {
        id?: unknown
        usage?: { cost?: unknown }
      }
      if (typeof value.id === 'string') billing.requestId = value.id
      if (
        typeof value.usage?.cost === 'number' &&
        Number.isFinite(value.usage.cost) &&
        value.usage.cost >= 0
      )
        billing.reportedCostUsd = value.usage.cost
    } catch {
      /* Normal SSE delimiters and incomplete chunks are not metadata. */
    }
  }
  const trackedFetch: typeof fetch = async (input, init) => {
    const response = await fetcher(input, init)
    const clone = response.clone()
    readers.push(
      (async () => {
        const reader = clone.body?.getReader()
        if (!reader) return
        const decoder = new TextDecoder()
        let buffer = ''
        try {
          while (true) {
            const { done, value } = await reader.read()
            buffer += decoder.decode(value, { stream: !done })
            let end: number
            while ((end = buffer.indexOf('\n')) >= 0) {
              inspect(buffer.slice(0, end))
              buffer = buffer.slice(end + 1)
            }
            if (buffer.length > 2_000_000) {
              void reader.cancel().catch(() => undefined)
              break
            }
            if (done) {
              if (buffer) inspect(buffer)
              break
            }
          }
        } catch {
          /* Missing provider billing falls back to a labeled estimate. */
        } finally {
          reader.releaseLock()
        }
      })()
    )
    return response
  }
  return {
    fetch: trackedFetch,
    async result() {
      await Promise.all(readers)
      return billing
    },
  }
}
