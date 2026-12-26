import { makeBook, type Book } from './foliate/view.js'
import { safeBook } from './safeBook'
import { asBookFile } from '../lib/bookFile'
import { tidyGenres } from '../lib/bookShelf'

/** Why a book can't be shown, in words for the reader. */
export class BookError extends Error {}

const PROTECTED = 'This book is copy-protected (DRM), so only the shop’s own app can open it. A copy without protection opens here.'

/** Fonts scrambled the way EPUB allows: not a protected book. */
const FONT_ONLY = new Set(['http://www.idpf.org/2008/embedding', 'http://ns.adobe.com/pdf/enc#RC'])
export function isProtected(encryptionXml: string | null): boolean {
  if (!encryptionXml) return false
  const doc = new DOMParser().parseFromString(encryptionXml, 'application/xml')
  return [...doc.getElementsByTagNameNS('http://www.w3.org/2001/04/xmlenc#', 'EncryptedData')].some((d) => {
    const how = d.getElementsByTagNameNS('http://www.w3.org/2001/04/xmlenc#', 'EncryptionMethod')[0]?.getAttribute('Algorithm')
    return !how || !FONT_ONLY.has(how)
  })
}

/** Kindle files say in their first record whether they're encrypted. */
export async function mobiProtected(file: Blob): Promise<boolean> {
  const head = new DataView(await file.slice(0, 82).arrayBuffer())
  if (head.byteLength < 82 || new TextDecoder().decode(new Uint8Array(head.buffer, 60, 8)) !== 'BOOKMOBI') return false
  const at = head.getUint32(78)
  const rec = new DataView(await file.slice(at, at + 14).arrayBuffer())
  return rec.byteLength >= 14 && rec.getUint16(12) !== 0
}

/** Read a book file. Throws a BookError that says why if it can't be shown. */
export async function openBookFile(blob: Blob, name: string): Promise<Book> {
  // (the engine tells formats by lower-case endings)
  const file = asBookFile(new File([blob], name.toLowerCase(), { type: blob.type }))
  if (await mobiProtected(file)) throw new BookError(PROTECTED)
  let book: Book
  try {
    book = await makeBook(file)
  } catch (e) {
    console.warn('Couldn’t open the book', e)
    throw new BookError('This file couldn’t be read as a book: it may be damaged, or a format the reader doesn’t know.')
  }
  if (isProtected((await book.loadText?.('META-INF/encryption.xml')) ?? null)) {
    book.destroy?.()
    throw new BookError(PROTECTED)
  }
  if (!book.sections?.length) throw new BookError('There are no pages in this book.')
  return safeBook(book)
}

/** A text of a book's details: plain, or one per language. */
export function plain(v: unknown): string {
  if (!v) return ''
  if (typeof v === 'string') return v.trim()
  if (Array.isArray(v)) return v.map(plain).filter(Boolean).join(', ')
  if (typeof v === 'object') return 'name' in v ? plain((v as { name: unknown }).name) : plain(Object.values(v)[0])
  return ''
}

export interface BookInfo {
  title: string
  author: string
  cover: Blob | null
  genres: string[]
  series: string
  /** its number in the series */
  seriesNo: number | null
}

const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : v ? [v] : [])

/** What an open book says of itself: title, author, genres, series and cover. */
export async function infoOf(book: Book, fileName: string): Promise<BookInfo> {
  const title = plain(book.metadata?.title)
  const series = list(book.metadata?.belongsTo?.series)[0] as { name?: unknown; position?: unknown } | undefined
  const no = parseFloat(String(series?.position ?? ''))
  return {
    // (a comic has no details: the engine gives its file's name)
    title: title === fileName.toLowerCase() ? '' : title,
    author: plain(book.metadata?.author),
    cover: (await Promise.resolve(book.getCover?.()).catch(() => null)) ?? null,
    genres: tidyGenres(list(book.metadata?.subject).map(plain)),
    series: plain(series?.name),
    seriesNo: Number.isFinite(no) ? no : null,
  }
}

export async function bookInfo(file: File): Promise<BookInfo> {
  const book = await openBookFile(file, file.name)
  try {
    return await infoOf(book, file.name)
  } finally {
    book.destroy?.()
  }
}
