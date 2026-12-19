import * as Y from 'yjs'
import { HocuspocusProvider } from '@hocuspocus/provider'
import { WORKSPACE_DOC, createFolder, createNote, getNotes } from '@nodaro/core'
import { PORT, TOKEN } from '../../playwright.startup.config'

export const FOLDERS = 20
export const NOTES = 1000

const WORDS = 'site survey meeting beams permits groceries planning release sync draft review room thursday wall window corner order check notes ideas'.split(' ')
const words = (i: number, n: number) => Array.from({ length: n }, (_, k) => WORDS[(i * 7 + k * 3) % WORDS.length]).join(' ')

/** ~1,000 notes in 20 folders, written straight into the server's workspace over the sync socket */
export default async function seed() {
  const doc = new Y.Doc()
  const provider = new HocuspocusProvider({ url: `ws://127.0.0.1:${PORT}/sync`, name: WORKSPACE_DOC, token: TOKEN, document: doc })
  try {
    await new Promise<void>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('could not sync with the test server')), 15_000)
      provider.on('synced', () => (clearTimeout(t), resolve()))
    })
    const day = 24 * 3600 * 1000
    const start = Date.UTC(2025, 0, 1)
    for (let f = 0; f < FOLDERS; f++) {
      const folderId = createFolder(doc, { name: `Folder ${String(f + 1).padStart(2, '0')}` })
      doc.transact(() => {
        for (let k = 0; k < NOTES / FOLDERS; k++) {
          const i = f * (NOTES / FOLDERS) + k
          const id = createNote(doc, { folderId, title: `Note ${i + 1}: ${words(i, 3)}` })
          const m = getNotes(doc).get(id)!
          m.set('snippet', words(i + 1, 18))
          m.set('createdAt', start + i * day * 0.3)
          m.set('updatedAt', start + i * day * 0.3 + 3600_000)
          if (i % 97 === 0) m.set('pinned', true)
          if (i % 5 === 0) m.set('tags', [WORDS[i % WORDS.length]])
        }
      })
    }
    // until the server has it all
    const t0 = Date.now()
    while (provider.unsyncedChanges > 0) {
      if (Date.now() - t0 > 30_000) throw new Error('the server did not take the notes')
      await new Promise((r) => setTimeout(r, 100))
    }
    if (getNotes(doc).size < NOTES) throw new Error(`only ${getNotes(doc).size} notes were made`)
  } finally {
    provider.destroy()
  }
}
