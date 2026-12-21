import type { SourceItem } from '@/types'

export const sourceAudienceLabels = [
  '企业老板',
  '大众用户',
  '技术人员',
] as const

type SearchableSource = Pick<
  SourceItem,
  'name' | 'externalIdentity' | 'status' | 'metadata'
>

export function sourceAudiences(source: SearchableSource) {
  return sourceAudienceLabels.filter((label) =>
    source.metadata?.audiences.includes(label)
  )
}

export function filterSources<T extends SearchableSource>(
  sources: T[],
  filters: { status: string; audience: string; query: string }
): T[] {
  const query = filters.query.trim().toLowerCase()
  return sources.filter((source) => {
    if (filters.status !== 'all' && source.status !== filters.status)
      return false
    if (
      filters.audience !== 'all' &&
      !source.metadata?.audiences.includes(filters.audience)
    )
      return false
    const metadata = source.metadata
    return [
      source.name,
      source.externalIdentity,
      metadata?.category,
      metadata?.secondaryCategory,
      ...(metadata?.tags ?? []),
      ...(metadata?.audiences ?? []),
    ]
      .join(' ')
      .toLowerCase()
      .includes(query)
  })
}
