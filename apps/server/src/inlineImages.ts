import { newId } from '@nodaro/core'
import type { Store } from './store'

/** Pictures an AI may put in a note as `![alt](data:image/png;base64,…)`: raster only (no SVG, which can carry script). */
const DATA_IMAGE = /^data:(image\/(?:png|jpeg|gif|webp));base64,([a-z0-9+/=\s]+)$/i
const EXT: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' }
/** per picture, and for all the pictures in one piece of Markdown */
export const INLINE_IMAGE_MAX = 8 * 1024 * 1024
export const INLINE_IMAGES_TOTAL_MAX = 24 * 1024 * 1024

/** Is this really the picture its type says? (the first bytes of each format) */
function looksLike(mime: string, b: Buffer): boolean {
  if (mime === 'image/png') return b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  if (mime === 'image/jpeg') return b[0] === 0xff && b[1] === 0xd8
  if (mime === 'image/gif') return b.subarray(0, 4).toString('latin1') === 'GIF8'
  return b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP'
}

/** What kind of picture these bytes are, going by how they start (null: none of the four kept in notes). */
export const pictureMime = (b: Buffer): string | null => Object.keys(EXT).find((mime) => looksLike(mime, b)) ?? null
export const pictureExt = (mime: string): string => EXT[mime] ?? 'png'

/**
 * Is the whole picture there? A data: picture cut off partway (an AI's long base64 clipped) still starts right,
 * but shows a grey band where its end should be. Each format has a known end: PNG's IEND chunk, JPEG's
 * end-of-image marker (some files carry a few padding bytes after it), GIF's trailer, WebP's RIFF length.
 */
export function isComplete(mime: string, b: Buffer): boolean {
  if (mime === 'image/png') return b.length >= 20 && b.subarray(-8, -4).toString('latin1') === 'IEND'
  if (mime === 'image/jpeg') {
    const tail = b.subarray(Math.max(2, b.length - 256))
    for (let i = tail.length - 2; i >= 0; i--) if (tail[i] === 0xff && tail[i + 1] === 0xd9) return true
    return false
  }
  if (mime === 'image/gif') return b[b.length - 1] === 0x3b
  return b.length >= 12 && b.readUInt32LE(4) + 8 <= b.length
}

/**
 * For markdownToNodes' `attach`: stores each data: picture in the Markdown as an attachment, so it shows in the note.
 * Anything else (a web link, a bad, cut-off or too-big picture) gives null and stays a plain link;
 * `left` then lists the data: pictures that weren't kept, so the tool can tell the AI to send them again.
 */
export function inlineImageAttacher(store: Store) {
  const done = new Map<string, { id: string; name: string; mime: string; size: number }>()
  let total = 0
  const left: string[] = []
  const attach = (href: string) => {
    const m = DATA_IMAGE.exec(href.trim())
    if (!m) {
      if (/^\s*data:image\//i.test(href)) left.push('not a PNG, JPEG, GIF or WebP')
      return null
    }
    if (done.has(m[2])) return done.get(m[2])!
    const mime = m[1].toLowerCase()
    const data = Buffer.from(m[2].replace(/\s+/g, ''), 'base64')
    const why =
      !data.length || !looksLike(mime, data) ? `not a real ${EXT[mime].toUpperCase()}`
      : data.length > INLINE_IMAGE_MAX || total + data.length > INLINE_IMAGES_TOTAL_MAX ? 'too big'
      : !isComplete(mime, data) ? 'cut off before its end'
      : null
    if (why) {
      left.push(why)
      return null
    }
    total += data.length
    const a = { id: newId(), name: `picture.${EXT[mime]}`, mime, size: data.length }
    store.putAttachment({ id: a.id, mime, name: a.name, size: a.size, created_at: Date.now() }, data, 'skipped')
    done.set(m[2], a)
    return a
  }
  return Object.assign(attach, { left })
}

/** For a tool's reply: what became of the pictures that weren't kept ('' when all were). */
export function leftPictures(left: string[]): string {
  if (!left.length) return ''
  const n = left.length === 1 ? '1 picture was' : `${left.length} pictures were`
  return ` ${n} left out (${[...new Set(left)].join('; ')}): only its alt text and a link are in the note. Send the whole picture again (a PNG or JPEG under 8 MB).`
}

/** The data: pictures in some Markdown, so a tool can say how many were kept. */
export const countInlineImages = (md: string) => (md.match(/!\[[^\]]*\]\(\s*data:image\//gi) ?? []).length

/** Cut Markdown to `max` characters, not counting the data: pictures in it (one picture is far longer than any text limit). */
export function clipText(md: string, max: number): string {
  let pictures = 0
  for (const m of md.matchAll(/data:image\/[a-z+.-]+;base64,[a-z0-9+/=]+/gi)) pictures += m[0].length
  return md.slice(0, max + pictures)
}
