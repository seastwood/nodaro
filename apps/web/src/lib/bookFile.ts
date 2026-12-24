/** Which files are books the reader opens (src/reader), told by name or type. Light: no reader code. */

const TYPES: { ext: RegExp; mime: string; label: string }[] = [
  { ext: /\.epub$/i, mime: 'application/epub+zip', label: 'EPUB' },
  { ext: /\.(azw3|kf8)$/i, mime: 'application/vnd.amazon.mobi8-ebook', label: 'Kindle' },
  { ext: /\.(mobi|azw|prc)$/i, mime: 'application/x-mobipocket-ebook', label: 'Mobi' },
  // (not text/xml: the server would take it for a text and copy all of it into the note)
  { ext: /\.fb2$/i, mime: 'application/x-fictionbook+xml', label: 'FB2' },
  { ext: /\.(fbz|fb2\.zip)$/i, mime: 'application/x-zip-compressed-fb2', label: 'FB2' },
  { ext: /\.cbz$/i, mime: 'application/vnd.comicbook+zip', label: 'Comic' },
]

const kindOf = (name: string, mime: string) => TYPES.find((t) => t.ext.test(name)) ?? TYPES.find((t) => t.mime === mime)

export const isBookFile = (name: string, mime = '') => Boolean(kindOf(name, mime))
export const bookLabel = (name: string, mime = '') => kindOf(name, mime)?.label ?? null

/** The file with its book type (browsers often give none); any other file as it is. */
export function asBookFile(f: File): File {
  const k = kindOf(f.name, f.type)
  return k && f.type !== k.mime ? new File([f], f.name, { type: k.mime }) : f
}

/** The formats, for texts that list them. */
export const BOOK_KINDS = 'EPUB, Kindle (MOBI, AZW3), FB2 and CBZ comics'
