import * as Y from 'yjs'
import { createNote, encryptedFolderOf, getContent, getNotes, listFolders, noteDocName } from '@nodaro/core'
import { addAttachment, addSealedAttachment } from './attachments'
import { asBookFile } from './bookFile'
import { folderKey } from './folderKeys'
import { Store, safeLocalGet, safeLocalSet } from './store'
import { keepPlace, placesIn, readingMap } from './readingPlaces'
import { sync } from './sync'

export type { ReadingPlace } from './readingPlaces'

/**
 * Books
 * =====
 *
 * A book is a file in a note (the same `file` block as any other file, so every version of the
 * app, and the AI, leaves it alone). The reader (src/reader) opens it over that note.
 *
 * - Where you are: lib/readingPlaces.ts (outside the note, so turning a page isn't an edit).
 * - Bookmarks: in the note's own document (`bookmarks`), so they go where the note goes, and are
 *   encrypted with it.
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
export const savePlace = (noteId: string, book: string, p: { cfi: string; fraction: number }) => keepPlace(ws(), noteId, sealedFolder(noteId), book, p)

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

// --- importing ----------------------------------------------------------------

/**
 * A book as a note: its title, who wrote it, the book, and room for your notes about it. It opens
 * in the reader the first time the note is opened (`read`).
 */
export async function importBook(f: File, folderId: string | null, read = true): Promise<string> {
  const file = asBookFile(f)
  // an encrypted folder: nothing about the book may reach the server readable, not even for a moment
  const sealed = encryptedFolderOf({ folderId }, listFolders(sync.workspace.doc))
  const sealKey = folderKey(sealed)
  if (sealed && !sealKey) throw new Error('This folder is locked. Unlock it first, then import the book.')
  const { bookInfo } = await import('../reader/openBook')
  const info = await bookInfo(file).catch(() => null)
  const title = info?.title || file.name.replace(/(\.fb2)?\.[^.]+$/i, '')
  const attachmentId = sealed && sealKey ? await addSealedAttachment(file, file.name, sealed, sealKey) : await addAttachment(file, file.name)
  // (an encrypted note's title is sealed from what's in it)
  const id = createNote(sync.workspace.doc, { folderId, title: sealed ? '' : title })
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
  const { handle, close } = sync.open(noteDocName(id))
  try {
    await handle.loaded
    // (locked meanwhile: what's written now would be lost)
    if (handle.mode.kind === 'sealed' && !handle.mode.unlocked) throw new Error('This folder was locked before the book was in it. Unlock it and import the book again.')
    getContent(handle.doc).insert(0, [heading, ...(info?.author ? [para(`by ${info.author}`)] : []), el, para('')])
  } finally {
    close()
  }
  if (read && getNotes(sync.workspace.doc).has(id)) setOpenBook(id, attachmentId)
  return id
}
