import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { WORKSPACE_DOC, listFolders, updateFolder, workspaceFolderId } from '@nodaro/core'
import { loadConfig } from '../src/config'
import { createApp, type App } from '../src/app'
import { Projects } from '../src/projects'

let app: App
let dir: string
beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-wsfolder-'))
  app = createApp(loadConfig({ NODARO_TOKEN: 'test-token-0123456789abcdef', NODARO_DATA_DIR: dir }), { backups: false })
})
afterAll(async () => {
  await app.close()
  fs.rmSync(dir, { recursive: true, force: true })
})

it('the Workspace folder is known by its id: renamed, recoloured or moved, projects still use it', async () => {
  let known: unknown
  const store = { getSetting: () => known, setSetting: (_k: string, v: unknown) => void (known = v) }
  const projects = new Projects({ store, sync: app.sync } as never)
  await app.sync.change(WORKSPACE_DOC, () => {}) // a new library: make its document
  const id = await projects.parentFolder()
  const doc = () => app.sync.getDoc(WORKSPACE_DOC)!
  expect(workspaceFolderId(doc())).toBe(id)
  await app.sync.change(WORKSPACE_DOC, (ws) => updateFolder(ws, id, { name: 'My code', color: 'var(--tc-red)', icon: 'rocket' }))
  const count = listFolders(doc()).length
  expect(await projects.parentFolder()).toBe(id)
  expect(listFolders(doc())).toHaveLength(count)
  expect(listFolders(doc()).find((f) => f.id === id)).toMatchObject({ name: 'My code', color: 'var(--tc-red)', icon: 'rocket' })
})
