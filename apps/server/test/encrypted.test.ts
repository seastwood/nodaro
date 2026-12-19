import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import * as Y from 'yjs'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { SealedNote, getContent, newFolderKey, noteDocName } from '@nodaro/core'
import { loadConfig } from '../src/config'
import { createApp, type App } from '../src/app'
import { maybeSnapshot } from '../src/versions'
import { EncryptedNoteError } from '../src/sync'

let app: App
let dir: string

beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-encrypted-'))
  app = createApp(loadConfig({ NODARO_TOKEN: 'test-token-0123456789abcdef', NODARO_DATA_DIR: dir }), { backups: false })
})
afterAll(async () => {
  await app.close()
  fs.rmSync(dir, { recursive: true, force: true })
})

describe('an encrypted note on the server', () => {
  it('forgets what it knew while the note was readable, and refuses to write into it', async () => {
    const id = 'encr00000000001'
    const name = noteDocName(id)
    const doc = new Y.Doc()
    const p = new Y.XmlElement('paragraph')
    p.insert(0, [new Y.XmlText('bank pin 9911')])
    getContent(doc).push([p])
    app.store.saveDocument(name, Y.encodeStateAsUpdate(doc))
    app.sync.indexNote(id, doc)
    maybeSnapshot(app.store, name, doc)
    expect(app.store.search('bank').map((h) => h.noteId)).toContain(id)
    expect(app.store.listVersions(name).length).toBe(1)

    // a device with the key encrypts it
    const s = new SealedNote(doc, new Y.Doc(), await newFolderKey(), 'folder1', id)
    await s.ready
    await s.destroy()
    app.store.saveDocument(name, Y.encodeStateAsUpdate(doc))
    app.sync.indexNote(id, doc)

    expect(app.store.search('bank')).toHaveLength(0)
    expect(app.store.listVersions(name)).toHaveLength(0)
    expect(Buffer.from(app.store.loadDocument(name)!).toString('latin1')).not.toContain('9911')
    await expect(app.sync.change(name, () => undefined)).rejects.toBeInstanceOf(EncryptedNoteError)
  })
})
