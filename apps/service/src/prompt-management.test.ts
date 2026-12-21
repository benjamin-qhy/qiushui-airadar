import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { expect, it } from 'vitest'
import { initializeSingleTableConfig } from '@qiushui-airadar/config'
import { createSingleTableServiceApp } from './single-table-service.js'

it('manages prompt versions through HTTP, rejects foreign writes, and survives a service restart', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'airadar-prompt-api-'))
  const configRoot = await initializeSingleTableConfig(
    path.resolve('config'),
    root
  )
  const options = {
    dataRoot: root,
    configRoot,
    promptsRoot: path.resolve('docs/prompts/single-table-content'),
  }
  let service = createSingleTableServiceApp(options)
  try {
    let address = await service.start({ host: '127.0.0.1', port: 0 })
    let base = `http://127.0.0.1:${address.port}`
    const list = await (await fetch(base + '/api/prompts')).json()
    expect(list.items).toHaveLength(12)
    const endpoint = '/api/prompts/' + encodeURIComponent(list.items[0].name)
    const original = await (await fetch(base + endpoint)).json()
    const changed = original.content.replace('根据标题、', '请根据标题、')
    const save = (content: string, revision: string, origin?: string) =>
      fetch(base + endpoint, {
        method: 'PUT',
        headers: {
          'content-type': 'application/json',
          ...(origin ? { origin } : {}),
        },
        body: JSON.stringify({ content, revision }),
      })
    expect(
      (await save(changed, original.revision, 'https://evil.example')).status
    ).toBe(403)
    expect((await save('', original.revision)).status).toBe(400)
    const saved = await (await save(changed, original.revision)).json()
    expect(saved.versions).toHaveLength(2)
    expect((await save(changed, original.revision)).status).toBe(409)
    await service.stop()
    service = createSingleTableServiceApp(options)
    address = await service.start({ host: '127.0.0.1', port: 0 })
    base = `http://127.0.0.1:${address.port}`
    expect((await (await fetch(base + endpoint)).json()).content).toBe(changed)
    const restoredResponse = await fetch(base + endpoint + '/restore', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        versionId: saved.versions[0].id,
        revision: saved.revision,
      }),
    })
    expect(restoredResponse.status).toBe(200)
    const restored = await restoredResponse.json()
    expect(restored.content).toBe(original.content)
    expect(restored.versions).toHaveLength(3)
  } finally {
    await service.stop()
    await rm(root, { recursive: true, force: true })
  }
})
