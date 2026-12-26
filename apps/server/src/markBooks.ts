import { WORKSPACE_DOC, isBookNote, listBooks, noteDocName, sealedBy, updateNote, type NoteData, type ShelfBook } from '@nodaro/core'
import type { Store } from './store'
import type { SyncEngine } from './sync'
import { log } from './log'

/** (another name than when only the mark was kept: the books in each note are looked for once more) */
const KEY = 'booksListed'

/**
 * A note that is a book says so in the workspace (`book`), and every note says which books are in
 * it (`books`, for the Books page), kept by the app as the note changes. Notes from before that get
 * both here, once. Notes themselves aren't changed, nor their time of last edit; encrypted ones are
 * skipped (the app does those as it opens them). Returns how many notes got something.
 */
export async function markBooks(store: Store, sync: SyncEngine): Promise<number> {
  if (store.getSetting<boolean>(KEY)) return 0
  const notes = [...sync.noteMeta().values()]
  if (!notes.length) return 0
  const found = new Map<string, Partial<Pick<NoteData, 'book' | 'books'>>>()
  for (const n of notes) {
    if (n.sealedMeta) continue
    const doc = sync.getDoc(noteDocName(n.id))
    if (doc && !sealedBy(doc)) {
      const books: ShelfBook[] = n.books.length ? [] : listBooks(doc)
      const book = !n.book && isBookNote(doc)
      if (book || books.length) found.set(n.id, { ...(book ? { book } : {}), ...(books.length ? { books } : {}) })
    }
    // a big library: let requests through in between
    await new Promise((r) => setImmediate(r))
  }
  if (found.size)
    await sync.change(WORKSPACE_DOC, (ws) => {
      const now = sync.noteMeta()
      // (not one encrypted meanwhile, or that the app did meanwhile)
      for (const [id, patch] of found) {
        const n = now.get(id)
        if (n && !n.sealedMeta && !n.books.length) updateNote(ws, id, patch)
      }
    })
  store.setSetting(KEY, true)
  if (found.size) log.info(`listed the books in ${found.size} note${found.size === 1 ? '' : 's'}`)
  return found.size
}
