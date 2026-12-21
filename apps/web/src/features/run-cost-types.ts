export interface BalanceSnapshot {
  provider: string
  at: string
  status: string
  note?: string
  account?: string
  values: Array<{ label: string; amount: number; unit: string }>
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
  version: number
  tracking: string
  updatedAt: string
  groups: CostGroup[]
  actualUsd: number
  estimatedUsd: number
  unknown: number
  calls: number
  note?: string
  fx?: {
    rateUsdCny?: number
    rateDate?: string
    fetchedAt: string
    source: string
    status: string
    note?: string
  }
  before: BalanceSnapshot[]
  after: BalanceSnapshot[]
  plannedProviders: string[]
}
export interface CostEntry {
  id: string
  at: string
  kind: string
  provider: string
  model?: string
  endpoint?: string
  stage?: string
  status: string
  basis: string
  amountUsd?: number
  durationMs: number
  inputTokens?: number
  outputTokens?: number
  cacheReadTokens?: number
  note?: string
  source?: string
}
export const providerLabels: Record<string, string> = {
  deepseek: 'DeepSeek',
  openrouter: 'OpenRouter',
  tikhub: 'TikHub',
  'youtube-data-api': 'YouTube Data API',
  'native-http': '原生网页 / RSS',
  'openai-codex': 'ChatGPT 订阅',
  ollama: 'Ollama',
}
