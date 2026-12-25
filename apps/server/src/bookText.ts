import { WORKSPACE_DOC, encryptedFolderOf, listFolders, noteDocName, sealedBy } from '@nodaro/core'
import type { Store } from './store'
import type { SyncEngine } from './sync'
import { unlockedFilter } from './access'

/**
 * The words of your books, for Ask and flash cards
 * ================================================
 *
 * The app reads every book format, so it takes the text out and sends it the first time something
 * is asked about a book (web: lib/bookText.ts). It's kept here, not in the note: there it would sync
 * to every device, and be searched as if you had written it.
 *
 * Kept per note, and only ever read through that note: whoever may read the note may ask about its
 * book. A note in an encrypted folder never has any: it's refused here too, and what was kept is
 * deleted when its note is encrypted or deleted, or the book is taken out of it.
 */

/** A piece of the book, about a paragraph or a few. */
export interface BookPassage {
  /** which entry of `chapters`; -1: before the first */
  chapter: number
  /** its place in the book (an EPUB CFI) */
  cfi: string
  text: string
}
export interface BookText {
  title: string
  author: string
  /** the table of contents, flat and in order; `depth`: how far in */
  chapters: { label: string; depth: number }[]
  passages: BookPassage[]
}

/** Bigger than any book: an encyclopedia is some 20 MB of text. */
export const MAX_BOOK_BYTES = 48 * 1024 * 1024
const MAX_PASSAGE = 4000

function table(store: Store) {
  store.db.exec(`CREATE TABLE IF NOT EXISTS book_texts (
    note_id TEXT NOT NULL,
    book TEXT NOT NULL,
    attachment_id TEXT NOT NULL,
    data TEXT NOT NULL,
    at INTEGER NOT NULL,
    PRIMARY KEY (note_id, book)
  )`)
}

/** Why a note's book can't be read by the AI; null when it can. */
export function bookRefusal(sync: SyncEngine, noteId: string, unlocked: string[] = []): string | null {
  const meta = sync.noteMeta().get(noteId)
  if (!meta || meta.trashedAt) return 'The note with that book was deleted.'
  const ws = sync.getDoc(WORKSPACE_DOC)
  const doc = sync.getDoc(noteDocName(noteId))
  if ((ws && encryptedFolderOf(meta, listFolders(ws))) || (doc && sealedBy(doc))) return 'This book is in an encrypted folder, so its text never leaves your devices.'
  if (!unlockedFilter(sync, unlocked)(noteId)) return 'This book is in a locked folder: unlock it first.'
  return null
}

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '')

/** What the app sent, checked; null when there's nothing readable in it. */
export function bookTextFrom(v: unknown): BookText | null {
  const o = (v ?? {}) as Record<string, unknown>
  const chapters = (Array.isArray(o.chapters) ? o.chapters : []).map((c: { label?: unknown; depth?: unknown } | null) => ({
    label: str(c?.label, 300).replace(/\s+/g, ' ').trim(),
    depth: Math.max(0, Math.min(20, Math.floor(Number(c?.depth) || 0))),
  }))
  const passages: BookPassage[] = []
  for (const p of Array.isArray(o.passages) ? (o.passages as (Record<string, unknown> | null)[]) : []) {
    const text = str(p?.text, MAX_PASSAGE).trim()
    if (!text) continue
    const c = Number(p?.chapter)
    passages.push({ chapter: Number.isInteger(c) && c >= 0 && c < chapters.length ? c : -1, cfi: str(p?.cfi, 1000), text })
  }
  return passages.length ? { title: str(o.title, 300).trim(), author: str(o.author, 300).trim(), chapters, passages } : null
}

export function saveBookText(store: Store, noteId: string, book: string, attachmentId: string, text: BookText) {
  table(store)
  store.db
    .prepare('INSERT INTO book_texts (note_id, book, attachment_id, data, at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (note_id, book) DO UPDATE SET attachment_id = excluded.attachment_id, data = excluded.data, at = excluded.at')
    .run(noteId, book, attachmentId, JSON.stringify(text), Date.now())
}

export function hasBookText(store: Store, noteId: string, book: string): boolean {
  table(store)
  return Boolean(store.db.prepare('SELECT 1 FROM book_texts WHERE note_id = ? AND book = ?').get(noteId, book))
}

export function loadBookText(store: Store, noteId: string, book: string): BookText | null {
  table(store)
  const row = store.db.prepare('SELECT data FROM book_texts WHERE note_id = ? AND book = ?').get(noteId, book) as { data: string } | undefined
  return row ? (JSON.parse(row.data) as BookText) : null
}

/** Delete what's kept for a note's books. `keep`: the files still in the note (their books stay). */
export function forgetBookTexts(store: Store, noteId: string, keep: string[] = []) {
  table(store)
  const rows = store.db.prepare('SELECT book, attachment_id FROM book_texts WHERE note_id = ?').all(noteId) as { book: string; attachment_id: string }[]
  for (const r of rows) if (!keep.includes(r.attachment_id)) store.db.prepare('DELETE FROM book_texts WHERE note_id = ? AND book = ?').run(noteId, r.book)
}

/** Books of notes that were deleted or went into an encrypted folder (the workspace changed). */
export function pruneBookTexts(store: Store, sync: SyncEngine) {
  table(store)
  const ids = (store.db.prepare('SELECT DISTINCT note_id FROM book_texts').all() as { note_id: string }[]).map((r) => r.note_id)
  if (!ids.length) return
  const ws = sync.getDoc(WORKSPACE_DOC)
  if (!ws) return
  const meta = sync.noteMeta()
  const folders = listFolders(ws)
  for (const id of ids) {
    const m = meta.get(id)
    if (!m || m.trashedAt || encryptedFolderOf(m, folders)) forgetBookTexts(store, id)
  }
}

/** A chapter and what's in it (its own sub-chapters), or the whole book. In the book's order. */
export function passagesOf(b: BookText, chapter?: number | null): BookPassage[] {
  if (chapter === undefined || chapter === null) return b.passages
  const top = b.chapters[chapter]
  if (!top) return []
  let end = chapter + 1
  while (end < b.chapters.length && b.chapters[end].depth > top.depth) end++
  return b.passages.filter((p) => p.chapter >= chapter && p.chapter < end)
}

/** Text in parts of at most `max` characters, cut between passages. */
export function textParts(passages: BookPassage[], max: number): string[] {
  const out: string[] = []
  for (const p of passages) {
    const last = out[out.length - 1]
    if (last !== undefined && last.length + p.text.length + 2 <= max) out[out.length - 1] = `${last}\n\n${p.text}`
    else out.push(p.text)
  }
  return out
}

/** A name for the cards from a chapter, its own in that book: many have a "Chapter 1" in every part. */
export function chapterDeckTitle(book: BookText, chapter: number | null): string {
  const LONGEST = 80
  const all = book.chapters
  const c = chapter === null ? undefined : all[chapter]
  if (chapter === null || !c) return book.title.slice(0, LONGEST)
  const titled = (name: string) => [name, book.title].filter(Boolean).join(' – ').slice(0, LONGEST)
  const plain = (i: number) => titled(all[i].label)
  if (all.every((_, i) => i === chapter || plain(i) !== plain(chapter))) return plain(chapter)
  const inPart = (i: number) => {
    const up = all.slice(0, i).reverse().find((x) => x.depth < all[i].depth)
    return titled(up ? `${up.label.slice(0, 30)} › ${all[i].label}` : all[i].label)
  }
  const same = all.map((_, i) => i).filter((i) => inPart(i) === inPart(chapter))
  if (same.length === 1) return inPart(chapter)
  const n = ` (${same.indexOf(chapter) + 1})`
  return inPart(chapter).slice(0, LONGEST - n.length) + n
}
