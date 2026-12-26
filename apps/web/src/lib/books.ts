import * as Y from 'yjs'
import { BOOK_INK, getDrawingMeta, getNotes, getStrokes, noteDocName, setBookDetails } from '@nodaro/core'
import { asBookFile } from './bookFile'
import { detailsFor, type FromLibrary } from './bookDetails'
import { attachTo, fillNewNote, placeFor } from './newItem'
import { Store, safeLocalGet, safeLocalSet } from './store'
import { keepPlace, latestPlaces, placesIn, readingMap } from './readingPlaces'
import { sync, syncStatus } from './sync'

export type { ReadingPlace } from './readingPlaces'

/**
 * Books
 * =====
 *
 * A book is a file in a note (the same `file` block as any other file, so every version of the
 * app, and the AI, leaves it alone). The reader (src/reader) opens it over that note.
 *
 * - Where you are: lib/readingPlaces.ts (outside the note, so turning a page isn't an edit).
 * - Bookmarks and highlights: in the note's own document (`bookmarks`, `highlights`), so they go
 *   where the note goes, and are encrypted with it.
 * - Ink: there too, like any other ink: about a highlight, or on a page of a comic or a laid-out
 *   book. Its id follows from the highlight or the page, so two devices share one drawing.
 *
 * Both name the book by what's in the file (`bookKey`), not by its attachment id: that changes
 * when a note moves into or out of an encrypted folder.
 */

// --- open in the reader, per note (on this device) -----------------------------

const OPEN = 'nodaro.reading'
/** note id → the book (attachment) open over it */
export const openBooks = new Store<{ open: Record<string, string> }>({ open: safeLocalGet<Record<string, string>>(OPEN, {}) })
export function setOpenBook(noteId: string, attachmentId: string | null) {
  const { [noteId]: _was, ...rest } = openBooks.get().open
  // the last few: a note you left at its book opens at it again
  const open = Object.fromEntries(Object.entries(attachmentId ? { ...rest, [noteId]: attachmentId } : rest).slice(-30))
  openBooks.set({ open })
  safeLocalSet(OPEN, open)
}

/** A place in a book a link points to (lib/itemJump.ts): which book, and where in it. */
export interface Passage {
  book: string
  cfi: string
}
/** the place to show in the book open over a note (the reader takes it) */
export const passageToShow = new Store<{ at: (Passage & { noteId: string }) | null }>({ at: null })

// --- which book ---------------------------------------------------------------

/** 53-bit hash (cyrb53): crypto.subtle isn't there on a plain http address. */
function hash(bytes: Uint8Array, seed = 0): string {
  let a = 0xdeadbeef ^ seed
  let b = 0x41c6ce57 ^ seed
  for (const c of bytes) {
    a = Math.imul(a ^ c, 2654435761)
    b = Math.imul(b ^ c, 1597334677)
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909)
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909)
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36)
}

/** The same for the same file, whatever its name or id: from its size, start and end. */
export async function bookKey(file: Blob): Promise<string> {
  const part = 64 * 1024
  const head = new Uint8Array(await file.slice(0, part).arrayBuffer())
  const tail = new Uint8Array(await file.slice(Math.max(0, file.size - part)).arrayBuffer())
  return `${file.size.toString(36)}-${hash(head)}-${hash(tail, 7)}`
}

// --- where you are (lib/readingPlaces.ts) ---------------------------------------

const ws = () => sync.workspace.doc
const sealedFolder = (noteId: string) => {
  const m = sync.modeFor(noteDocName(noteId))
  return m.kind === 'sealed' ? m.folder : null
}
export const readPlaces = (noteId: string, book: string) => placesIn(ws(), noteId, book)
/** The latest place in every book, by `placeKey(note, book)`; those of locked folders are left out. */
export const allPlaces = () => latestPlaces(ws())
export const savePlace = (noteId: string, book: string, p: { cfi: string; fraction: number }, at?: number) => keepPlace(ws(), noteId, sealedFolder(noteId), book, p, at)

/** Waits (a moment at most) for the places kept on other devices to come in. */
export async function placesArrived(ms = 2500) {
  const until = Date.now() + ms
  while (syncStatus.get().state === 'connecting' && Date.now() < until) await new Promise((r) => setTimeout(r, 50))
  await sync.workspace.settle(Math.max(0, until - Date.now()))
}

/** Called when a place changes, here or on another device. */
export function onPlaces(fn: () => void): () => void {
  const map = readingMap(ws())
  map.observe(fn)
  return () => map.unobserve(fn)
}

// --- bookmarks ----------------------------------------------------------------

export interface Bookmark {
  id: string
  book: string
  cfi: string
  fraction: number
  /** the chapter */
  label: string
  /** the first words of the page */
  text: string
  at: number
}
export const bookmarksOf = (doc: Y.Doc) => doc.getMap<Omit<Bookmark, 'id'>>('bookmarks')
export const listBookmarks = (doc: Y.Doc, book: string): Bookmark[] =>
  [...bookmarksOf(doc).entries()]
    .map(([id, b]) => ({ ...b, id }))
    .filter((b) => b.book === book)
    .sort((a, b) => a.fraction - b.fraction)

// --- highlights ---------------------------------------------------------------

/** the notes' own highlighter colours */
export const MARK_COLORS = ['yellow', 'green', 'blue', 'pink', 'orange', 'purple'] as const
export type MarkColor = (typeof MARK_COLORS)[number]
export interface Highlight {
  id: string
  book: string
  /** from its first to its last character */
  cfi: string
  fraction: number
  /** the chapter */
  label: string
  /** the words, a paragraph per line (the first MARK_TEXT characters) */
  text: string
  color: MarkColor
  /** what you wrote about it */
  note: string
  /** it has a small drawing (`passageInk`) */
  drawingId?: string
  at: number
}
export const MARK_TEXT = 4000
export const highlightsOf = (doc: Y.Doc) => doc.getMap<Omit<Highlight, 'id'>>('highlights')
/** A book's highlights, the oldest first. */
export const listHighlights = (doc: Y.Doc, book: string): Highlight[] =>
  [...highlightsOf(doc).entries()]
    .map(([id, h]) => ({ ...h, id }))
    .filter((h) => h.book === book)
    .sort((a, b) => a.at - b.at)

// --- ink ----------------------------------------------------------------------

export const passageInk = (highlightId: string) => `${BOOK_INK}${highlightId}`
/** (no "/" in it: the canvas keeps that for its layers) */
export const pageInk = (book: string, page: number) => `${BOOK_INK}page-${book}-${page}`
export const hasInk = (doc: Y.Doc, drawingId: string) => getStrokes(doc, drawingId).length > 0
/** A highlight's drawing, if it has one. */
export const drawingOf = (doc: Y.Doc, h: Pick<Highlight, 'id' | 'drawingId'>): string | null => h.drawingId ?? (hasInk(doc, passageInk(h.id)) ? passageInk(h.id) : null)

/** Remove a highlight and its drawing. Returns what puts both back (into the note's document, opened again if need be). */
export function removeHighlight(doc: Y.Doc, id: string): ((into: Y.Doc) => void) | null {
  const was = highlightsOf(doc).get(id)
  if (!was) return null
  const ink = drawingOf(doc, { ...was, id }) ?? passageInk(id)
  const strokes = getStrokes(doc, ink).toArray()
  const size = getDrawingMeta(doc).get(ink)
  doc.transact(() => {
    highlightsOf(doc).delete(id)
    if (strokes.length) getStrokes(doc, ink).delete(0, strokes.length)
    if (size) getDrawingMeta(doc).delete(ink)
  })
  return (into) =>
    into.transact(() => {
      highlightsOf(into).set(id, was)
      if (strokes.length && !hasInk(into, ink)) getStrokes(into, ink).push(strokes)
      if (size) getDrawingMeta(into).set(ink, size)
    })
}

const MARK = 'nodaro.markColor'
/** the colour used last, on this device */
export const lastMarkColor = (): MarkColor => {
  const c = safeLocalGet<MarkColor>(MARK, 'yellow')
  return MARK_COLORS.includes(c) ? c : 'yellow'
}
export const keepMarkColor = (c: MarkColor) => safeLocalSet(MARK, c)

// --- importing ----------------------------------------------------------------

/**
 * A book as a note: its title, who wrote it, the book, and room for your notes about it. It opens
 * in the reader the first time the note is opened (`read`). `from`: what your Calibre library says of it.
 */
export async function importBook(f: File, folderId: string | null, read = true, from?: FromLibrary): Promise<string> {
  const file = asBookFile(f)
  const place = placeFor(folderId)
  const { bookInfo } = await import('../reader/openBook')
  const info = await bookInfo(file).catch(() => null)
  const title = info?.title || file.name.replace(/(\.fb2)?\.[^.]+$/i, '')
  const attachmentId = await attachTo(place, file, file.name)
  const details = await detailsFor(await bookKey(file), info, place, from, Date.now())
  const para = (s: string) => {
    const p = new Y.XmlElement('paragraph')
    if (s) p.insert(0, [new Y.XmlText(s)])
    return p
  }
  const heading = new Y.XmlElement('heading')
  heading.setAttribute('level', 1 as unknown as string)
  heading.insert(0, [new Y.XmlText(title)])
  const el = new Y.XmlElement('file')
  el.setAttribute('attachmentId', attachmentId)
  el.setAttribute('name', file.name)
  el.setAttribute('mime', file.type)
  el.setAttribute('size', file.size as unknown as string)
  const id = await fillNewNote({ folderId, title, place }, (content) => {
    content.insert(0, [heading, ...(info?.author ? [para(`by ${info.author}`)] : []), el, para('')])
    setBookDetails(content.doc!, attachmentId, { ...details, title: details.title || title })
  })
  if (read && getNotes(sync.workspace.doc).has(id)) setOpenBook(id, attachmentId)
  return id
}
