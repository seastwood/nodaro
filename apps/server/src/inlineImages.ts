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

/**
 * For markdownToNodes' `attach`: stores each data: picture in the Markdown as an attachment, so it shows in the note.
 * Anything else (a web link, a bad or too-big picture) gives null and stays a plain link.
 */
export function inlineImageAttacher(store: Store) {
  const done = new Map<string, { id: string; name: string; mime: string; size: number }>()
  let total = 0
  return (href: string) => {
    const m = DATA_IMAGE.exec(href.trim())
    if (!m) return null
    if (done.has(m[2])) return done.get(m[2])!
    const mime = m[1].toLowerCase()
    const data = Buffer.from(m[2].replace(/\s+/g, ''), 'base64')
    if (!data.length || data.length > INLINE_IMAGE_MAX || total + data.length > INLINE_IMAGES_TOTAL_MAX || !looksLike(mime, data)) return null
    total += data.length
    const a = { id: newId(), name: `picture.${EXT[mime]}`, mime, size: data.length }
    store.putAttachment({ id: a.id, mime, name: a.name, size: a.size, created_at: Date.now() }, data, 'skipped')
    done.set(m[2], a)
    return a
  }
}

/** The data: pictures in some Markdown, so a tool can say how many were kept. */
export const countInlineImages = (md: string) => (md.match(/!\[[^\]]*\]\(\s*data:image\//gi) ?? []).length

/** Cut Markdown to `max` characters, not counting the data: pictures in it (one picture is far longer than any text limit). */
export function clipText(md: string, max: number): string {
  let pictures = 0
  for (const m of md.matchAll(/data:image\/[a-z+.-]+;base64,[a-z0-9+/=]+/gi)) pictures += m[0].length
  return md.slice(0, max + pictures)
}
