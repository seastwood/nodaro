import { describe, expect, it, vi } from 'vitest'
import * as Y from 'yjs'
import { createFolder, createNote, getFolders } from '@nodaro/core'

const docs = new Map<string, Y.Doc>()
const doc = (name: string) => docs.get(name) ?? docs.set(name, new Y.Doc()).get(name)!

vi.mock('./sync', () => ({
  sync: {
    workspace: { loaded: Promise.resolve(), doc: doc('workspace') },
    open: (name: string) => ({ handle: { loaded: Promise.resolve(), doc: doc(name), stored: doc(name) }, close: () => {} }),
  },
}))
vi.mock('./db', () => ({ metaDb: async () => ({}) }))
vi.mock('./attachments', () => ({ attachmentBlob: async () => null }))

const { exportAllLocal } = await import('./exportLocal')

describe('export everything, from this device', () => {
  it("puts a note's folder fields at the top of its Markdown, as the server's export does", async () => {
    const ws = doc('workspace')
    const folderId = createFolder(ws, { name: 'Books' })
    getFolders(ws).get(folderId)!.set('fields', [{ id: 'f1', name: 'Author', kind: 'text' }])
    const noteId = createNote(ws, { folderId, title: 'Dune' })
    doc(`note:${noteId}`).getMap('fields').set('f1', 'Frank Herbert')

    const { zip } = await exportAllLocal()
    // (the zip stores its files uncompressed)
    const text = new TextDecoder().decode(await new Promise<ArrayBuffer>((done) => {
      const r = new FileReader()
      r.onload = () => done(r.result as ArrayBuffer)
      r.readAsArrayBuffer(zip)
    }))
    expect(text).toContain('---\nAuthor: "Frank Herbert"\n---\n\n')
  })
})
