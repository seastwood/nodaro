import { WORKSPACE_DOC, isBookNote, noteDocName, sealedBy, updateNote } from '@nodaro/core'
import type { Store } from './store'
import type { SyncEngine } from './sync'
import { log } from './log'

const KEY = 'booksMarked'

/**
 * A note that is a book says so in the workspace (`book`), kept by the app as the note changes.
 * Books from before that get the mark here, once. Notes themselves aren't changed, nor their time
 * of last edit; encrypted ones are skipped (the app marks those as it opens them).
 */
export async function markBooks(store: Store, sync: SyncEngine): Promise<number> {
  if (store.getSetting<boolean>(KEY)) return 0
  const notes = [...sync.noteMeta().values()]
  if (!notes.length) return 0
  const books: string[] = []
  for (const n of notes) {
    if (n.book || n.sealedMeta) continue
    const doc = sync.getDoc(noteDocName(n.id))
    if (doc && !sealedBy(doc) && isBookNote(doc)) books.push(n.id)
    // a big library: let requests through in between
    await new Promise((r) => setImmediate(r))
  }
  if (books.length)
    await sync.change(WORKSPACE_DOC, (ws) => {
      const now = sync.noteMeta()
      // (not one encrypted meanwhile)
      for (const id of books) if (!now.get(id)?.sealedMeta) updateNote(ws, id, { book: true })
    })
  store.setSetting(KEY, true)
  if (books.length) log.info(`marked ${books.length} note${books.length === 1 ? '' : 's'} as books`)
  return books.length
}
