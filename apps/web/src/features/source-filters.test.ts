import { describe, expect, it } from 'vitest'
import type { SourceItem } from '@/types'
import { filterSources, sourceAudiences } from './source-filters'

const sources: SourceItem[] = [
  {
    id: 'openai',
    name: 'OpenAI',
    type: 'x',
    externalIdentity: 'OpenAI',
    language: 'en',
    status: 'enabled',
    health: 'healthy',
    metadata: {
      category: '模型',
      secondaryCategory: 'API',
      tags: ['Codex'],
      audiences: ['企业老板', '大众用户', '技术人员'],
      accountType: '官方',
      official: true,
    },
    effectiveParameters: { ids: [], values: {} },
  },
  {
    id: 'paused',
    name: '已停用账号',
    type: 'x',
    externalIdentity: 'paused',
    language: 'en',
    status: 'disabled',
    health: 'disabled',
    metadata: {
      category: '模型',
      secondaryCategory: 'API',
      tags: [],
      audiences: ['技术人员'],
      accountType: '个人',
      official: false,
    },
    effectiveParameters: { ids: [], values: {} },
  },
  {
    id: 'rss',
    name: 'RSS',
    type: 'rss',
    externalIdentity: 'https://example.com/feed',
    language: 'en',
    status: 'enabled',
    health: 'healthy',
    effectiveParameters: { ids: [], values: {} },
  },
]

describe('source audience filtering', () => {
  it('includes the same multi-audience account in each applicable group', () => {
    for (const audience of ['企业老板', '大众用户', '技术人员']) {
      expect(
        filterSources(sources, { audience, status: 'enabled', query: '' }).map(
          (source) => source.id
        )
      ).toEqual(['openai'])
    }
    expect(sourceAudiences(sources[0]!)).toEqual([
      '企业老板',
      '大众用户',
      '技术人员',
    ])
  })

  it('combines status, audience and case-insensitive tag search', () => {
    expect(
      filterSources(sources, {
        audience: '技术人员',
        status: 'enabled',
        query: ' codex ',
      }).map((source) => source.id)
    ).toEqual(['openai'])
    expect(
      filterSources(sources, {
        audience: '企业老板',
        status: 'disabled',
        query: '',
      })
    ).toEqual([])
  })

  it('searches audience labels and keeps unclassified sources in the all view', () => {
    expect(
      filterSources(sources, {
        audience: 'all',
        status: 'all',
        query: '大众用户',
      }).map((source) => source.id)
    ).toEqual(['openai'])
    expect(
      filterSources(sources, { audience: 'all', status: 'all', query: '' })
    ).toEqual(sources)
    expect(sourceAudiences(sources[2]!)).toEqual([])
  })
})
