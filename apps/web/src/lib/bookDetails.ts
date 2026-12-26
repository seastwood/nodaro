import { besidesBook, getBookDetails, isBookFile, listBooks, markBook, noteDocName, setBookDetails, type BookDetails, type ShelfBook } from '@nodaro/core'
import type { Doc } from 'yjs'
import type { BookInfo } from '../reader/openBook'
import { attachmentBlob } from './attachments'
import { tidyGenres } from './bookShelf'
import { folderKey } from './folderKeys'
import { attachTo, type SealedPlace } from './newItem'
import { isSyncConfigured } from './settings'
import { safeLocalGet, safeLocalSet } from './store'
import { sync } from './sync'
import { getWorkspace } from './workspace'

/**
 * What the Books page shows of a book (title, author, genres, cover…), kept in the book's note (see
 * bookNote.ts in core) so other devices needn't download the book for it. It's filled in when a book
 * is imported or opened, and for older books one at a time while the page is open.
 */

/** What your Calibre library says of a book. */
export interface FromLibrary {
  title: string
  author: string
  genres: string[]
  series: string
  seriesNo: number | null
  rating: number | null
  cover: () => Promise<Blob | null>
}

const COVER = { width: 360, height: 560 }
const COVER_WAIT = 8000

/** A cover as a small JPEG; null when it can't be shown. */
async function smallCover(blob: Blob | null): Promise<Blob | null> {
  if (!blob?.size) return null
  const url = URL.createObjectURL(blob)
  try {
    const img = new Image()
    await new Promise<void>((done, no) => {
      const late = setTimeout(() => no(new Error('timeout')), COVER_WAIT)
      img.onload = () => (clearTimeout(late), done())
      img.onerror = () => (clearTimeout(late), no(new Error('not a picture')))
      img.src = url
    })
    // (an SVG can have no size of its own)
    const w = img.naturalWidth || COVER.width
    const h = img.naturalHeight || COVER.height
    const by = Math.min(COVER.width / w, COVER.height / h, blob.type.includes('svg') ? Infinity : 1)
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(w * by))
    canvas.height = Math.max(1, Math.round(h * by))
    const g = canvas.getContext('2d')
    if (!g) return null
    // (a see-through picture would turn black)
    g.fillStyle = 'white'
    g.fillRect(0, 0, canvas.width, canvas.height)
    g.drawImage(img, 0, 0, canvas.width, canvas.height)
    return await new Promise((done) => canvas.toBlob(done, 'image/jpeg', 0.84))
  } catch {
    return null
  } finally {
    URL.revokeObjectURL(url)
  }
}

/** The details to keep of a book, its cover added to the note's files (`place`: sealed for its folder). */
export async function detailsFor(key: string, info: BookInfo | null, place: SealedPlace, from?: FromLibrary, added: number | null = null): Promise<BookDetails> {
  const cover = (await smallCover(info?.cover ?? null)) ?? (from ? await smallCover(await from.cover()) : null)
  return {
    key,
    title: info?.title || from?.title || '',
    author: info?.author || from?.author || '',
    // (your library's are the ones you chose)
    genres: tidyGenres(from?.genres.length ? from.genres : (info?.genres ?? [])),
    series: info?.series || from?.series || '',
    seriesNo: info?.series ? info.seriesNo : (from?.seriesNo ?? null),
    cover: cover && (await attachTo(place, cover, 'cover.jpg')),
    rating: from?.rating ?? null,
    added,
  }
}

/** The books in an open note, once `ready`: a note not on this device yet is empty until it has come from the server. */
async function booksWhen(doc: Doc, ready: (books: ShelfBook[]) => boolean, wait = 8000): Promise<boolean> {
  for (const start = Date.now(); ; await new Promise((r) => setTimeout(r, 200))) {
    if (doc.isDestroyed) return false
    if (ready(listBooks(doc))) return true
    if (Date.now() - start > wait || !sync.online) return false
  }
}

type Read = () => Promise<{ key: string; info: BookInfo | null }>
const busy = new Set<string>()

/** Keep the details of a book that's in a note already, if they aren't yet. */
export async function recordBook(noteId: string, file: string, read: Read): Promise<void> {
  if (busy.has(file)) return
  busy.add(file)
  const { handle, close } = sync.open(noteDocName(noteId))
  try {
    await handle.loaded
    const sealed = handle.mode.kind === 'sealed' ? handle.mode.folder : null
    const key = folderKey(sealed)
    if (sealed && (!handle.sealed || !key)) return
    const there = () => listBooks(handle.doc).some((b) => b.file === file) && !getBookDetails(handle.doc, file)
    if (!(await booksWhen(handle.doc, (all) => all.some((b) => b.file === file))) || !there()) return
    const { key: book, info } = await read()
    if (!there()) return
    const details = await detailsFor(book, info, sealed && key ? { folder: sealed, key } : null)
    // (locked, or taken out of the note, meanwhile)
    if (handle.retired || (sealed && !folderKey(sealed)) || !there()) return
    setBookDetails(handle.doc, file, details)
  } finally {
    close()
    busy.delete(file)
  }
}

/** Your stars for a book, or whether you finished it. */
export async function changeBook(noteId: string, key: string, m: Parameters<typeof markBook>[2]): Promise<void> {
  const { handle, close } = sync.open(noteDocName(noteId))
  try {
    await handle.loaded
    if (handle.mode.kind === 'sealed' && !handle.sealed) throw new Error('This folder is locked.')
    // (changing a note that's still empty here would list it as empty everywhere)
    if (!(await booksWhen(handle.doc, (all) => all.some((b) => b.key === key)))) throw new Error('This book’s note isn’t on this device yet. Try again when you’re online.')
    markBook(handle.doc, key, m)
  } finally {
    close()
  }
}

/** What of yours goes with a book's note besides the book (see besidesBook); null when it can't be told now. */
export async function besides(noteId: string, file: string): Promise<ReturnType<typeof besidesBook> | null> {
  const { handle, close } = sync.open(noteDocName(noteId))
  try {
    await handle.loaded
    if (handle.mode.kind === 'sealed' && !handle.sealed) return null
    return (await booksWhen(handle.doc, (all) => all.some((b) => b.file === file), 4000)) ? besidesBook(handle.doc) : null
  } finally {
    close()
  }
}

// --- books from before their details were kept ----------------------------------------

const unknown = () =>
  getWorkspace()
    .notes.filter((n) => !n.trashedAt && !n.template)
    .flatMap((n) => n.books.filter((b) => !b.key && isBookFile(b.name, b.mime)).map((b) => ({ noteId: n.id, ...b })))

let last: Promise<void> = Promise.resolve()
/**
 * Look into the books nothing is known of yet, one at a time, until there are none or the page closes.
 * One that can't be had now (offline) is left for the next time this is called. `left`: how many are to come.
 */
export function readOldBooks(stopped: () => boolean, left: (n: number) => void): Promise<void> {
  // (one that was stopped is still at its last book: after that)
  const run = last.then(() => readThem(stopped, left))
  last = run.catch(() => undefined)
  return run
}

async function readThem(stopped: () => boolean, left: (n: number) => void): Promise<void> {
  if (!stopped()) await findOldBooks(stopped)
  const tried = new Set<string>()
  while (!stopped()) {
    const todo = unknown().filter((b) => !tried.has(b.file))
    left(todo.length)
    if (!todo.length) return
    const { noteId, file, name } = todo[0]
    tried.add(file)
    await recordBook(noteId, file, async () => {
      const blob = await attachmentBlob(file)
      if (!blob) throw new Error('not here now')
      const [{ bookKey }, { bookInfo }] = await Promise.all([import('./books'), import('../reader/openBook')])
      // (a damaged or protected one: known by its file's name)
      return { key: await bookKey(blob), info: await bookInfo(new File([blob], name, { type: blob.type })).catch(() => null) }
    }).catch(() => undefined)
  }
}

const LOOKED = 'nodaro.booksLooked'
const opened = new Set<string>()
/**
 * Notes the list doesn't say the books of yet: those marked as a book, and with no server (it goes
 * through them all once, and so does each device as it syncs) every note, once. Opening one lists them.
 */
async function findOldBooks(stopped: () => boolean): Promise<void> {
  const all = !isSyncConfigured() && !safeLocalGet<boolean>(LOOKED, false)
  for (const { id } of getWorkspace().notes.filter((n) => !n.trashedAt && !n.books.length && (n.book || all))) {
    if (stopped()) return
    if (opened.has(id)) continue
    opened.add(id)
    const { handle, close } = sync.open(noteDocName(id))
    await Promise.race([handle.loaded, new Promise((r) => setTimeout(r, 5000))])
    if (!all) await booksWhen(handle.doc, (books) => books.length > 0, 5000)
    close()
    sync.destroy(handle)
  }
  if (all) safeLocalSet(LOOKED, true)
}
