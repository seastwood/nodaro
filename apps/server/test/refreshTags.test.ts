import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import * as Y from 'yjs'
import { expect, it } from 'vitest'
import { WORKSPACE_DOC, createNote, getContent, noteDocName, updateNote } from '@nodaro/core'
import { loadConfig } from '../src/config'
import { createApp } from '../src/app'
import { refreshTags } from '../src/refreshTags'

it('takes tags the rule no longer finds off saved notes, once', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-tags-'))
  const app = createApp(loadConfig({ NODARO_TOKEN: 'test-token-0123456789abcdef', NODARO_DATA_DIR: dir, NODARO_AUTO_HANDWRITING: 'false' }), { backups: false })
  try {
    const id = 'notetags00000001'
    const away = 'notetags00000002'
    await app.sync.change(WORKSPACE_DOC, (ws) => {
      createNote(ws, { id, title: 'Theme' })
      createNote(ws, { id: away, title: 'Not synced yet' })
      updateNote(ws, id, { tags: ['0d1524', '1a', 'ai-context'], updatedAt: 1234 })
      updateNote(ws, away, { tags: ['robot'] })
    })
    await app.sync.change(noteDocName(id), (d) => {
      const p = new Y.XmlElement('paragraph')
      p.insert(0, [new Y.XmlText('#ai-context colours #0d1524 and #1a')])
      getContent(d).insert(0, [p])
    })
    expect(await refreshTags(app.store, app.sync)).toBe(1)
    const meta = app.sync.noteMeta()
    expect(meta.get(id)).toMatchObject({ tags: ['ai-context'], updatedAt: 1234 })
    expect(meta.get(away)?.tags).toEqual(['robot'])
    // done: later starts leave tags alone
    await app.sync.change(WORKSPACE_DOC, (ws) => updateNote(ws, id, { tags: ['1a'] }))
    expect(await refreshTags(app.store, app.sync)).toBe(0)
  } finally {
    await app.close()
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
