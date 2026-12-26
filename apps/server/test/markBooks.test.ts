import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import * as Y from 'yjs'
import { expect, it } from 'vitest'
import { WORKSPACE_DOC, createNote, getContent, noteDocName, updateNote } from '@nodaro/core'
import { loadConfig } from '../src/config'
import { createApp } from '../src/app'
import { markBooks } from '../src/markBooks'

it('marks and lists the books already there, once', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-books-'))
  const app = createApp(loadConfig({ NODARO_TOKEN: 'test-token-0123456789abcdef', NODARO_DATA_DIR: dir, NODARO_AUTO_HANDWRITING: 'false' }), { backups: false })
  try {
    const [book, other, sealed] = ['notebooks0000001', 'notebooks0000002', 'notebooks0000003']
    await app.sync.change(WORKSPACE_DOC, (ws) => {
      for (const id of [book, other, sealed]) createNote(ws, { id, title: id })
      updateNote(ws, book, { updatedAt: 1234 })
      updateNote(ws, sealed, { sealedMeta: { k: 'folder1', d: new Uint8Array(1) } })
    })
    for (const [id, line] of [[book, 'by Frank Herbert'], [other, 'Read this first'], [sealed, 'by Frank Herbert']])
      await app.sync.change(noteDocName(id), (d) => {
        const text = (kind: string, s: string) => {
          const el = new Y.XmlElement(kind)
          el.insert(0, [new Y.XmlText(s)])
          return el
        }
        const file = new Y.XmlElement('file')
        file.setAttribute('attachmentId', 'a1')
        file.setAttribute('name', 'dune.epub')
        getContent(d).insert(0, [text('heading', 'Dune'), text('paragraph', line), file])
      })
    expect(await markBooks(app.store, app.sync)).toBe(2)
    const meta = app.sync.noteMeta()
    expect(meta.get(book)).toMatchObject({ book: true, updatedAt: 1234, books: [{ file: 'a1', name: 'dune.epub' }] })
    expect(meta.get(other)?.book).toBe(false)
    expect(meta.get(other)?.books).toHaveLength(1)
    // nothing readable about an encrypted one
    expect(meta.get(sealed)?.book).toBe(false)
    expect(meta.get(sealed)?.books).toEqual([])
    expect(await markBooks(app.store, app.sync)).toBe(0)
  } finally {
    await app.close()
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
