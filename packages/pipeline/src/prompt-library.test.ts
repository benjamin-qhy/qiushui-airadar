import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, expect, it } from 'vitest'
import {
  createPromptLibrary,
  validatePrompt,
  promptCatalog,
} from './prompt-library.js'
import { screenYouTubeDiscovery } from './single-table-collector.js'

const roots: string[] = []
const defaults = path.resolve('docs/prompts/single-table-content')
afterEach(async () => {
  await Promise.all(
    roots.splice(0).map((r) => rm(r, { recursive: true, force: true }))
  )
})
async function fixture() {
  const root = await mkdtemp(path.join(tmpdir(), 'airadar-prompts-'))
  roots.push(root)
  return { root, library: createPromptLibrary(defaults, root) }
}

it('all shipped prompts satisfy the editing contract, including quote fragments', async () => {
  const { library } = await fixture()
  expect(await library.list()).toHaveLength(12)
  for (const { name } of promptCatalog) {
    const file = await library.read(name)
    expect(() => validatePrompt(name, file.content, file.content)).not.toThrow()
  }
})

it('persists edits and restores without destroying history; rejects stale and competing writes', async () => {
  const { root, library } = await fixture()
  const file = await library.read('00-YouTube简介预筛选.md')
  const changed = file.content.replace('根据标题、', '请仔细根据标题、')
  const saved = await library.save(file.name, changed, file.revision)
  expect(saved.versions).toHaveLength(2)
  expect(
    (await createPromptLibrary(defaults, root).read(file.name)).content
  ).toBe(changed)
  await expect(
    library.save(file.name, changed + '\nA', file.revision)
  ).rejects.toMatchObject({ status: 409 })
  const restored = await library.restore(
    file.name,
    saved.versions[0]!.id,
    saved.revision
  )
  expect(restored.content).toBe(file.content)
  expect(restored.versions).toHaveLength(3)
  const results = await Promise.allSettled([
    library.save(file.name, file.content + '\nA', restored.revision),
    library.save(file.name, file.content + '\nB', restored.revision),
  ])
  expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
})

it('rejects broken templates and path traversal without changing the saved file', async () => {
  const { library } = await fixture()
  const file = await library.read('00-YouTube简介预筛选.md')
  for (const content of [
    '',
    file.content.replace('{{discovery_json}}', ''),
    file.content.replace('{{discovery_json}}', '{{unknown}}'),
    file.content.replace('## 发给模型的用户提示词模板', '## 用户'),
    file.content.replace('```text', '```json'),
    file.content
      .replace('exclude', 'excluded')
      .replaceAll('exclude', 'excluded'),
    file.content.replace('{{discovery_json}}', '材料') + '\n{{discovery_json}}',
  ])
    await expect(
      library.save(file.name, content, file.revision)
    ).rejects.toThrow()
  await expect(library.read('../model-auth.json')).rejects.toMatchObject({
    status: 404,
  })
  expect((await library.read(file.name)).revision).toBe(file.revision)
})

it('uses edited YouTube prompts in real model calls while keeping a running snapshot unchanged', async () => {
  const { library } = await fixture()
  const file = await library.read('00-YouTube简介预筛选.md')
  const oldSnapshot = await library.snapshot()
  await library.save(
    file.name,
    file.content.replaceAll('根据标题、', '新版筛选：根据标题、'),
    file.revision
  )
  const systems: string[] = []
  const gateway = {
    async complete(input: { system: string }) {
      systems.push(input.system)
      return {
        text: '{"exclude":false,"reason":""}',
        provider: 'fake',
        model: 'fake',
        durationMs: 0,
      }
    },
  }
  const item = {
    externalId: 'video',
    url: 'https://youtube.com/watch?v=test',
    title: 'AI',
    body: 'AI tutorial',
    kind: 'video' as const,
  }
  const profile = { interests: [], goals: [], exclusions: [] }
  await screenYouTubeDiscovery(item, gateway, profile, {
    promptsRoot: defaults,
    promptSnapshot: oldSnapshot,
  })
  await screenYouTubeDiscovery(item, gateway, profile, {
    promptsRoot: defaults,
    promptSnapshot: await library.snapshot(),
  })
  expect(systems[0]).not.toContain('新版筛选')
  expect(systems[1]).toContain('新版筛选')
})
