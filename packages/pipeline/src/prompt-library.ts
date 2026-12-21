import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import path from 'node:path'

export const promptCatalog = [
  {
    name: '00-YouTube简介预筛选.md',
    label: 'YouTube 简介预筛选',
    stage: '预筛选',
  },
  {
    name: '01-中文总结与内容判定.md',
    label: '内容分类与垃圾判断',
    stage: '分类',
  },
  { name: '04-AIHOT长文总结.md', label: '长文理解与中文总结', stage: '摘要' },
  { name: '08-视频金字塔摘要.md', label: '视频金字塔摘要', stage: '摘要' },
  { name: '02-内容分析与评分.md', label: '内容分析与评分', stage: '评分' },
  { name: '06-AIHOT-X短帖.md', label: 'X 短帖中文文案', stage: 'X 文案' },
  { name: '06-AIHOT-X短帖引用.md', label: 'X 短帖引用片段', stage: 'X 文案' },
  { name: '06-AIHOT-X长帖.md', label: 'X 长帖中文文案', stage: 'X 文案' },
  { name: '06-AIHOT-X长帖引用.md', label: 'X 长帖引用片段', stage: 'X 文案' },
  { name: '07-AIHOT-X措辞修订.md', label: 'X 文案检查后修订', stage: '修订' },
  { name: '05-AIHOT-X帖子翻译.md', label: 'X 帖子全文翻译', stage: '翻译' },
  { name: '03-英文内容意译.md', label: '正文与字幕全文翻译', stage: '翻译' },
] as const

export type PromptSnapshot = Record<string, string>
type Version = {
  id: string
  createdAt: string
  content: string
  action: string
}
type StoredPrompt = { versions: Version[] }
const queues = new Map<string, Promise<unknown>>()

export class PromptLibraryError extends Error {
  constructor(
    message: string,
    readonly status = 400
  ) {
    super(message)
  }
}

function descriptor(name: string) {
  const item = promptCatalog.find((entry) => entry.name === name)
  if (!item) throw new PromptLibraryError('提示词文件不存在。', 404)
  return item
}
function revision(content: string) {
  return createHash('sha256').update(content).digest('hex')
}
function variables(content: string) {
  return [
    ...new Set([...content.matchAll(/\{\{([a-z_]+)\}\}/gu)].map((m) => m[1]!)),
  ].sort()
}

// Validate the same sections and text fence consumed by renderPromptMarkdown.
export function validatePrompt(
  name: string,
  content: string,
  baseline: string
) {
  descriptor(name)
  if (!content.trim() || Buffer.byteLength(content) > 200_000)
    throw new PromptLibraryError('提示词不能为空，且不能超过 200 KB。')
  const clean = content.replaceAll('\r\n', '\n')
  const required = variables(baseline)
  const actual = variables(clean)
  const missing = required.filter((v) => !actual.includes(v))
  const extra = actual.filter((v) => !required.includes(v))
  if (missing.length || extra.length)
    throw new PromptLibraryError(
      [
        missing.length
          ? `缺少必要变量：${missing.map((v) => `{{${v}}}`).join('、')}`
          : '',
        extra.length
          ? `程序不支持这些变量：${extra.map((v) => `{{${v}}}`).join('、')}`
          : '',
      ]
        .filter(Boolean)
        .join('；')
    )
  if (name.endsWith('引用.md')) return
  const headings = [
    '发给模型的系统提示词',
    '发给模型的用户提示词模板',
    '输出与写入',
  ]
  const positions = headings.map((h) => clean.indexOf(`## ${h}\n`))
  if (
    positions.some((p) => p < 0) ||
    positions[0]! >= positions[1]! ||
    positions[1]! >= positions[2]!
  )
    throw new PromptLibraryError(
      `必须依次保留这些二级标题：${headings.join('、')}。`
    )
  const template = /```text\n([\s\S]*?)\n```/u.exec(
    clean.slice(positions[1], positions[2])
  )?.[1]
  if (!template?.trim())
    throw new PromptLibraryError(
      '用户提示词模板必须保留非空的 ```text 代码块。'
    )
  // A variable moved into documentation no longer reaches the model.
  const sent = clean.slice(positions[0], positions[1]) + template
  const unsent = required.filter((v) => !variables(sent).includes(v))
  if (unsent.length)
    throw new PromptLibraryError(
      `这些变量必须位于实际发送给模型的提示词中：${unsent.join('、')}。`
    )
  const fields: Record<string, string[]> = {
    '00': ['exclude', 'reason'],
    '01': ['category', 'themes', 'keywords', 'isJunk', 'reason'],
    '02': ['attentionScore'],
    '03': ['chineseTitle', 'chineseBody'],
    '04': ['titleZh', 'summaryZh', 'editorialJudgment'],
    '05': ['chineseTitle', 'chineseBody'],
    '06': ['title_zh', 'body_zh'],
    '07': ['titleZh', 'summaryZh', 'reasonZh'],
    '08': ['summaryZh'],
  }
  // Only enforce fields present in the shipped contract; model output is still validated at runtime.
  const absent = (fields[name.slice(0, 2)] ?? []).filter(
    (field) =>
      new RegExp(`\\b${field}\\b`, 'u').test(baseline) &&
      !new RegExp(`\\b${field}\\b`, 'u').test(sent)
  )
  if (absent.length)
    throw new PromptLibraryError(
      `必须保留程序读取的输出字段：${absent.join('、')}。`
    )
}

export function createPromptLibrary(defaultRoot: string, dataRoot: string) {
  const root = path.join(dataRoot, 'prompt-overrides')
  async function read(name: string) {
    descriptor(name)
    const baseline = await readFile(path.join(defaultRoot, name), 'utf8')
    let stored: StoredPrompt = { versions: [] }
    try {
      stored = JSON.parse(
        await readFile(path.join(root, name + '.json'), 'utf8')
      ) as StoredPrompt
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
    const current = stored.versions.at(-1)
    const content = current?.content ?? baseline
    return {
      ...descriptor(name),
      content,
      revision: revision(content),
      customized: !!current,
      variables: variables(baseline),
      updatedAt: current?.createdAt ?? null,
      versions: stored.versions.map(({ content: text, ...v }) => ({
        ...v,
        revision: revision(text),
      })),
      baseline,
      stored,
    }
  }
  async function publicRead(name: string) {
    const { baseline: _baseline, stored: _stored, ...result } = await read(name)
    return result
  }
  async function mutate(
    name: string,
    content: string | undefined,
    expected: string,
    restoreId?: string
  ) {
    descriptor(name)
    const key = path.join(root, name)
    const run = (queues.get(key) ?? Promise.resolve())
      .catch(() => undefined)
      .then(async () => {
        const state = await read(name)
        if (state.revision !== expected)
          throw new PromptLibraryError(
            '该文件已被其他窗口修改，请重新打开后再保存。',
            409
          )
        const restored = restoreId
          ? state.stored.versions.find((v) => v.id === restoreId)
          : undefined
        if (restoreId && !restored)
          throw new PromptLibraryError('历史版本不存在。', 404)
        const next = restored?.content ?? content
        if (typeof next !== 'string')
          throw new PromptLibraryError('缺少提示词内容。')
        validatePrompt(name, next, state.baseline)
        if (next === state.content) return publicRead(name)
        const versions = [...state.stored.versions]
        if (!versions.length)
          versions.push({
            id: randomUUID(),
            createdAt: new Date().toISOString(),
            content: state.content,
            action: '初始版本',
          })
        versions.push({
          id: randomUUID(),
          createdAt: new Date().toISOString(),
          content: next,
          action: restoreId ? '恢复历史版本' : '手动保存',
        })
        await mkdir(root, { recursive: true })
        const target = path.join(root, name + '.json')
        const temp = target + '.' + randomUUID() + '.tmp'
        await writeFile(temp, JSON.stringify({ versions }), { mode: 0o600 })
        await rename(temp, target)
        return publicRead(name)
      })
    queues.set(key, run)
    try {
      return await run
    } finally {
      if (queues.get(key) === run) queues.delete(key)
    }
  }
  return {
    read: publicRead,
    async list() {
      return Promise.all(
        promptCatalog.map(async ({ name }) => {
          const {
            content: _content,
            versions: _versions,
            ...item
          } = await publicRead(name)
          return item
        })
      )
    },
    save: (name: string, content: string, expected: string) =>
      mutate(name, content, expected),
    restore: (name: string, id: string, expected: string) =>
      mutate(name, undefined, expected, id),
    async snapshot(): Promise<PromptSnapshot> {
      return Object.fromEntries(
        await Promise.all(
          promptCatalog.map(async ({ name }) => [
            name,
            (await read(name)).content,
          ])
        )
      )
    },
  }
}

export async function readPrompt(
  root: string,
  name: string,
  snapshot?: PromptSnapshot
) {
  return snapshot?.[name] ?? readFile(path.join(root, name), 'utf8')
}
