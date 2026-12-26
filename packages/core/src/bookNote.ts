import * as Y from 'yjs'
import { getContent } from './schema'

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
