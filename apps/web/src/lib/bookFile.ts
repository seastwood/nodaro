import { bookType } from '@nodaro/core'

/** Book files in the app. Which files are books is in core (bookNote.ts). Light: no reader code. */
export { isBookFile } from '@nodaro/core'

export const bookLabel = (name: string, mime = '') => bookType(name, mime)?.label ?? null

/** The file with its book type (browsers often give none); any other file as it is. */
export function asBookFile(f: File): File {
  const k = bookType(f.name, f.type)
  return k && f.type !== k.mime ? new File([f], f.name, { type: k.mime }) : f
}

/** The formats, for texts that list them. */
export const BOOK_KINDS = 'EPUB, Kindle (MOBI, AZW3), FB2 and CBZ comics'
