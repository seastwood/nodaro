import * as Y from 'yjs'
import { BOOK_INK, getContent } from './schema'

/** Which files are books the reader opens, told by name or type, and which notes are a book. */

export interface BookType {
  ext: RegExp
  mime: string
  label: string
}
const TYPES: BookType[] = [
  { ext: /\.epub$/i, mime: 'application/epub+zip', label: 'EPUB' },
  { ext: /\.(azw3|kf8)$/i, mime: 'application/vnd.amazon.mobi8-ebook', label: 'Kindle' },
  { ext: /\.(mobi|azw|prc)$/i, mime: 'application/x-mobipocket-ebook', label: 'Mobi' },
  // (not text/xml: the server would take it for a text and copy all of it into the note)
  { ext: /\.fb2$/i, mime: 'application/x-fictionbook+xml', label: 'FB2' },
  { ext: /\.(fbz|fb2\.zip)$/i, mime: 'application/x-zip-compressed-fb2', label: 'FB2' },
  { ext: /\.cbz$/i, mime: 'application/vnd.comicbook+zip', label: 'Comic' },
]

export const bookType = (name: string, mime = ''): BookType | null => TYPES.find((t) => t.ext.test(name)) ?? TYPES.find((t) => t.mime === mime) ?? null
export const isBookFile = (name: string, mime = '') => Boolean(bookType(name, mime))

/**
 * Is this note a book: a book file at its top, with nothing before it but a title and "by <author>"
 * (as imported books are kept)? A note with a book attached further down isn't one.
 */
export function isBookNote(doc: Y.Doc): boolean {
  let titled = false
  let author = false
  for (const el of getContent(doc).toArray()) {
    if (!(el instanceof Y.XmlElement)) return false
    if (el.nodeName === 'file') return Boolean(el.getAttribute('attachmentId')) && isBookFile(String(el.getAttribute('name') ?? ''), String(el.getAttribute('mime') ?? ''))
    if (el.nodeName !== 'heading' && el.nodeName !== 'paragraph') return false
    const inside = el.toArray()
    const text = inside
      .map((c) => (c instanceof Y.XmlText ? (c.toDelta() as { insert: unknown }[]).map((d) => (typeof d.insert === 'string' ? d.insert : '')).join('') : ''))
      .join('')
      .trim()
    // (an empty line, or only line breaks)
    if (!text && !inside.some((c) => c instanceof Y.XmlElement && c.nodeName !== 'hardBreak')) continue
    if (!titled) titled = true
    else if (!author && el.nodeName === 'paragraph' && /^by\s/i.test(text)) author = true
    else return false
  }
  return false
}

/** What a note that is a book has of yours besides the book: something under it, or highlights, bookmarks and ink in the book. */
export function besidesBook(doc: Y.Doc): { written: boolean; marks: boolean } {
  const all = getContent(doc).toArray()
  const at = all.findIndex((el) => el instanceof Y.XmlElement && el.nodeName === 'file')
  const written = all.slice(at + 1).some((el) => !(el instanceof Y.XmlElement) || el.nodeName !== 'paragraph' || el.toArray().some((c) => (c instanceof Y.XmlText ? c.toDelta().some((d: { insert: unknown }) => typeof d.insert !== 'string' || d.insert.trim()) : !(c instanceof Y.XmlElement) || c.nodeName !== 'hardBreak')))
  const names = [...doc.share.keys()]
  const marks = ['highlights', 'bookmarks'].some((n) => names.includes(n) && doc.getMap(n).size > 0) || names.some((n) => n.startsWith(`ink:${BOOK_INK}`) && doc.getArray(n).length > 0)
  return { written, marks }
}

// --- which book ----------------------------------------------------------------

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
/** How much of a book's start and end its key is made from. */
export const BOOK_KEY_PART = 64 * 1024
/** A book's key: the same for the same file, on every device and on the server. */
export const bookKeyOf = (size: number, head: Uint8Array, tail: Uint8Array) => `${size.toString(36)}-${hash(head)}-${hash(tail, 7)}`

// --- the books in a note, for the Books page ------------------------------------

/**
 * What's known of the books in a note is kept in its own document, in the map `books`, so it goes
 * where the note goes and is encrypted with it: per book file its details ("f:<attachment id>"),
 * and per book (its key: what's in the file) your stars ("stars:<key>"), whether you marked it
 * finished ("done:<key>"), which way you read a comic ("rtl:<key>"), whether you're asked about each chapter
 * once you've read it ("check:<key>") and the chapters whose quiz waits for you ("later:<key>:<chapter>").
 * The note list has a short copy of it (`books`, see `listBooks`).
 *
 * Covers are the note's files (noteFileIds in sealed.ts): they're sealed with it.
 */
export const BOOKS_FIELD = 'books'
const FILE = 'f:'
const STARS = 'stars:'
const DONE = 'done:'
const RTL = 'rtl:'
const CHECK = 'check:'
const LATER = 'later:'

/** The origin of changes to these: they don't count as editing the note. */
export const BOOK_DETAILS = Symbol('book-details')

export interface BookDetails {
  /** the same for the same file (lib/books.ts bookKey in the app) */
  key: string
  title: string
  author: string
  genres: string[]
  series: string
  /** its number in the series */
  seriesNo: number | null
  /** a small picture (an attachment) */
  cover: string | null
  /** stars it came with (from Calibre), 1 to 5 */
  rating: number | null
  /** when it was imported */
  added: number | null
}

/** A book in a note, as the note list has it: what isn't known is left out. */
export type ShelfBook = { file: string; name: string; mime: string; finished?: boolean } & { [K in keyof BookDetails]?: NonNullable<BookDetails[K]> }

const booksMap = (doc: Y.Doc) => doc.getMap<unknown>(BOOKS_FIELD)
const isDetails = (v: unknown): v is BookDetails => Boolean(v) && typeof v === 'object' && typeof (v as BookDetails).key === 'string'

export function getBookDetails(doc: Y.Doc, file: string): BookDetails | null {
  const v = doc.share.has(BOOKS_FIELD) ? booksMap(doc).get(FILE + file) : null
  return isDetails(v) ? v : null
}
export const setBookDetails = (doc: Y.Doc, file: string, d: BookDetails) => doc.transact(() => booksMap(doc).set(FILE + file, d), BOOK_DETAILS)

/** Your stars (0: none, also not the ones it came with), whether you finished it (null: goes by how far you are), and whether it's read from right to left. */
export function markBook(doc: Y.Doc, key: string, m: { rating?: number; finished?: boolean | null; rtl?: boolean }) {
  doc.transact(() => {
    if (m.rating !== undefined) booksMap(doc).set(STARS + key, Math.min(5, Math.max(0, Math.round(m.rating))))
    if (m.finished === null) booksMap(doc).delete(DONE + key)
    else if (m.finished !== undefined) booksMap(doc).set(DONE + key, m.finished)
    if (m.rtl !== undefined) booksMap(doc).set(RTL + key, m.rtl)
  }, BOOK_DETAILS)
}

/** Which way you chose to read a comic (null: you didn't). */
export function readsRightToLeft(doc: Y.Doc, key: string): boolean | null {
  const v = doc.share.has(BOOKS_FIELD) ? booksMap(doc).get(RTL + key) : null
  return typeof v === 'boolean' ? v : null
}

/** Whether you're offered a quiz after each chapter of a book, and the chapters (their places in its contents) whose quiz waits for you. */
export function chapterChecks(doc: Y.Doc, key: string): { on: boolean; later: number[] } {
  if (!doc.share.has(BOOKS_FIELD)) return { on: false, later: [] }
  const from = `${LATER}${key}:`
  const later = [...booksMap(doc).entries()].flatMap(([k, v]) => (v === true && k.startsWith(from) ? [Number(k.slice(from.length))] : []))
  return { on: booksMap(doc).get(CHECK + key) === true, later: later.filter(Number.isInteger).sort((a, b) => a - b) }
}
export const checkChapters = (doc: Y.Doc, key: string, on: boolean) => doc.transact(() => booksMap(doc).set(CHECK + key, on), BOOK_DETAILS)
export function quizLater(doc: Y.Doc, key: string, chapter: number, later: boolean) {
  const k = `${LATER}${key}:${chapter}`
  if (booksMap(doc).has(k) === later) return
  doc.transact(() => (later ? booksMap(doc).set(k, true) : booksMap(doc).delete(k)), BOOK_DETAILS)
}

/** A name for what's made from a chapter (cards, a quiz), its own in that book: many have a "Chapter 1" in every part. */
export function chapterDeckTitle(book: { title: string; chapters: { label: string; depth: number }[] }, chapter: number | null, longest = 80): string {
  const all = book.chapters
  const c = chapter === null ? undefined : all[chapter]
  if (chapter === null || !c) return book.title.slice(0, longest)
  const titled = (name: string) => [name, book.title].filter(Boolean).join(' – ').slice(0, longest)
  const plain = (i: number) => titled(all[i].label)
  if (all.every((_, i) => i === chapter || plain(i) !== plain(chapter))) return plain(chapter)
  const inPart = (i: number) => {
    const up = all.slice(0, i).reverse().find((x) => x.depth < all[i].depth)
    return titled(up ? `${up.label.slice(0, 30)} › ${all[i].label}` : all[i].label)
  }
  const same = all.map((_, i) => i).filter((i) => inPart(i) === inPart(chapter))
  if (same.length === 1) return inPart(chapter)
  const n = ` (${same.indexOf(chapter) + 1})`
  return inPart(chapter).slice(0, longest - n.length) + n
}
/** The name of the quiz about a chapter: it's found again by it. */
export const chapterQuizTitle = (book: { title: string; chapters: { label: string; depth: number }[] }, chapter: number) => `Quiz: ${chapterDeckTitle(book, chapter, 74)}`

/** Every book in a note, wherever it is in it: the files the reader opens, and others kept as a book (a PDF from Calibre). */
export function listBooks(doc: Y.Doc): ShelfBook[] {
  const kept = doc.share.has(BOOKS_FIELD) ? booksMap(doc) : null
  const out: ShelfBook[] = []
  const seen = new Set<string>()
  const walk = (parent: Y.XmlFragment | Y.XmlElement) => {
    for (const el of parent.toArray()) {
      if (!(el instanceof Y.XmlElement)) continue
      if (el.nodeName !== 'file') {
        walk(el)
        continue
      }
      const file = String(el.getAttribute('attachmentId') ?? '')
      const name = String(el.getAttribute('name') ?? '')
      const mime = String(el.getAttribute('mime') ?? '')
      const d = kept?.get(FILE + file)
      const known = isDetails(d) ? d : null
      // (the same book twice in a note is one book)
      if (!file || (!known && !isBookFile(name, mime)) || seen.has(file) || (known && seen.has(known.key))) continue
      seen.add(file)
      const b: ShelfBook = { file, name, mime }
      if (known) {
        seen.add(known.key)
        const stars = kept!.get(STARS + known.key)
        const done = kept!.get(DONE + known.key)
        b.key = known.key
        if (known.title) b.title = known.title
        if (known.author) b.author = known.author
        if (known.genres?.length) b.genres = known.genres
        if (known.series) b.series = known.series
        if (known.series && typeof known.seriesNo === 'number') b.seriesNo = known.seriesNo
        if (known.cover) b.cover = known.cover
        const rating = typeof stars === 'number' ? stars : known.rating
        if (rating) b.rating = rating
        if (known.added) b.added = known.added
        if (typeof done === 'boolean') b.finished = done
      }
      out.push(b)
    }
  }
  walk(getContent(doc))
  return out
}

/** The covers of a note's books. */
export function bookCovers(doc: Y.Doc): string[] {
  if (!doc.share.has(BOOKS_FIELD)) return []
  const out: string[] = []
  booksMap(doc).forEach((v, k) => k.startsWith(FILE) && isDetails(v) && v.cover && out.push(v.cover))
  return out
}

/** Point the details at other copies of the books and their covers. */
export function swapBookFiles(doc: Y.Doc, swap: (id: string) => string) {
  if (!doc.share.has(BOOKS_FIELD)) return
  const m = booksMap(doc)
  for (const [k, v] of [...m.entries()]) {
    if (!k.startsWith(FILE) || !isDetails(v)) continue
    const file = swap(k.slice(FILE.length))
    const cover = v.cover && swap(v.cover)
    if (FILE + file === k && cover === v.cover) continue
    if (FILE + file !== k) m.delete(k)
    m.set(FILE + file, { ...v, cover })
  }
}
