import type * as Y from 'yjs'
import { encryptedFolderOf, getContent, noteDocName, updateFolder, type BookCover, type FolderBook, type FolderData, type OrderEntry } from '@nodaro/core'
import { attachmentBlob } from './attachments'
import { metaDb } from './db'
import { makeEpub, type EpubChapter, type EpubPicture } from './epub'
import { saveBlob } from './files'
import { drawingPng, safeFileName } from './noteBundle'
import { inkSvg, noteSection } from './printNote'
import { withNote } from './readOrderExport'
import { sync } from './sync'
import { getWorkspace, workspaceDoc } from './workspace'

/**
 * Notes read in order as an EPUB, made on this device (so also offline, and from encrypted notes):
 * each note a chapter, each subfolder a part. Pictures and drawings become pictures every reader
 * shows; a link to a note in the book goes to its chapter.
 */

/** the longest side of a picture in the book: sharp on any e-reader, without a photo's full 12 megapixels */
const MAX_SIDE = 2400

async function loadImage(blob: Blob): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(blob)
  try {
    const img = new Image()
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve()
      img.onerror = () => reject(new Error('This device can’t open that picture'))
      img.src = url
    })
    return img
  } finally {
    // (it's loaded: the picture keeps its own data)
    URL.revokeObjectURL(url)
  }
}

const seeThrough = (g: CanvasRenderingContext2D, w: number, h: number) => {
  const { data } = g.getImageData(0, 0, w, h)
  for (let i = 3; i < data.length; i += 4) if (data[i] < 250) return true
  return false
}

/**
 * A picture as a JPEG or PNG (or GIF, as it is). Painted anew, so it's the right way up in readers
 * that don't turn photos themselves, and a photo's place and camera aren't in the book. `ink`: drawn
 * over it. `jpeg`: always that (a cover).
 */
export async function bookPicture(blob: Blob, opts: { ink?: (aspect: number) => string; jpeg?: boolean } = {}): Promise<Omit<EpubPicture, 'name'>> {
  if (blob.type === 'image/gif' && !opts.ink && !opts.jpeg) return { mime: 'image/gif', data: new Uint8Array(await blob.arrayBuffer()) }
  const img = await loadImage(blob)
  // (an SVG may not say how big it is)
  const [iw, ih] = [img.naturalWidth || 1000, img.naturalHeight || 1000]
  const k = Math.min(1, MAX_SIDE / Math.max(iw, ih))
  const c = document.createElement('canvas')
  c.width = Math.max(1, Math.round(iw * k))
  c.height = Math.max(1, Math.round(ih * k))
  try {
    const g = c.getContext('2d')
    if (!g) throw new Error('Not enough memory for a picture')
    if (opts.jpeg) {
      g.fillStyle = '#fff'
      g.fillRect(0, 0, c.width, c.height)
    }
    g.drawImage(img, 0, 0, c.width, c.height)
    const svg = opts.ink?.(ih / iw)
    if (svg) g.drawImage(await loadImage(new Blob([svg.replace('<svg ', `<svg width="${c.width}" height="${c.height}" `)], { type: 'image/svg+xml' })), 0, 0, c.width, c.height)
    const photo = opts.jpeg || blob.type === 'image/jpeg' || (blob.type !== 'image/png' && !seeThrough(g, c.width, c.height))
    const mime = photo ? 'image/jpeg' : 'image/png'
    const out = await new Promise<Blob | null>((resolve) => c.toBlob(resolve, mime, 0.9))
    if (!out) throw new Error('Not enough memory for a picture')
    return { mime, data: new Uint8Array(await out.arrayBuffer()) }
  } finally {
    // (iPads give a page little canvas memory: given back at once)
    c.width = c.height = 0
  }
}

const EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif' } as const

// ---------------------------------------------------------------------------
// What the book says of itself

/** a cover of your own stays on this device, beside its other files; from an encrypted folder it isn't kept */
const ownKey = (folderId: string) => `cover:${folderId}`
/** (what's typed for an encrypted folder isn't written down readable either) */
export const keepsBook = (folderId: string) => !encryptedFolderOf({ folderId }, getWorkspace().folders)
export const ownCover = async (folderId: string): Promise<Blob | null> => (await (await metaDb()).get('blobs', ownKey(folderId)).catch(() => undefined))?.blob ?? null

/** Remember the title, author and cover for the next export. A cover that isn't on this device stays chosen. */
export async function keepBook(folder: FolderData, book: FolderBook, own: Blob | null) {
  if (!keepsBook(folder.id)) return
  const cover = book.cover ?? null
  // (the folder's name isn't written down: a new name goes in the next export)
  const kept: FolderBook = { ...(book.title && book.title !== folder.name ? { title: book.title } : {}), ...(book.author ? { author: book.author } : {}), ...(cover ? { cover } : {}) }
  if (JSON.stringify(kept) !== JSON.stringify(folder.book ?? {})) updateFolder(workspaceDoc, folder.id, { book: kept })
  const db = await metaDb()
  // (`uploaded`: nothing to send)
  if (cover && 'own' in cover && own) await db.put('blobs', { id: ownKey(folder.id), blob: own, name: 'Cover', uploaded: true })
  else if (!cover || !('own' in cover)) await db.delete('blobs', ownKey(folder.id))
}

// ---------------------------------------------------------------------------
// The book

async function coverPicture(cover: BookCover, own: Blob | null): Promise<EpubPicture | null> {
  let blob: Blob | null = null
  if ('own' in cover) blob = own
  else if ('picture' in cover) blob = await attachmentBlob(cover.picture)
  else {
    const { handle, close } = sync.open(noteDocName(cover.note))
    try {
      await handle.loaded
      blob = await drawingPng(handle.doc, cover.drawing)
    } finally {
      close()
    }
  }
  return blob && { ...(await bookPicture(blob, { jpeg: true })), name: 'cover.jpg' }
}

export interface LeftOut {
  /** pictures not on this device, or that it can't open */
  pictures: number
  /** recordings, videos and files: the book has their names */
  files: number
  cover: boolean
  /** notes whose text isn't on this device yet: only their titles */
  notes: number
}

/** The notes as one EPUB. `onStep`: how many notes are done. */
export async function bookOf(folder: FolderData, entries: OrderEntry[], book: { title: string; author: string; cover: BookCover | null }, own: Blob | null, onStep: (done: number) => void): Promise<{ data: Uint8Array; left: LeftOut }> {
  const left: LeftOut = { pictures: 0, files: 0, cover: false, notes: 0 }
  const chapters: EpubChapter[] = []
  const pictures: EpubPicture[] = []
  const fileOf = new Map(entries.map((e, i) => [e.kind === 'note' ? e.note.id : e.folder.id, `chapter-${i + 1}.xhtml`]))
  /** a picture used twice is in the book once (a copied note has the same drawing ids: those go by note) */
  const made = new Map<string, string | null>()
  const add = async (key: string, make: () => Promise<Omit<EpubPicture, 'name'> | null>): Promise<string | null> => {
    if (!made.has(key)) {
      const p = await make().catch(() => null)
      const name = p && `picture-${pictures.length + 1}.${EXT[p.mime]}`
      if (p && name) pictures.push({ ...p, name })
      made.set(key, name)
    }
    return made.get(key)!
  }

  let done = 0
  for (const e of entries) {
    if (e.kind === 'folder') {
      if (!e.closed) chapters.push({ file: fileOf.get(e.folder.id)!, title: e.folder.name, depth: e.depth })
      continue
    }
    chapters.push(
      await withNote(e.note.id, async (doc) => {
        const s = await noteSection(doc, e.note.title || 'Untitled', 'book')
        const body = new DOMParser().parseFromString(`<body>${s.body}</body>`, 'text/html').body
        const title = new DOMParser().parseFromString(s.title, 'text/html').body.textContent!.replace(/\s+/g, ' ').trim()
        // (its text is still to come from the server)
        if (!getContent(doc).length && e.note.snippet) left.notes++
        await finish(body, doc, e.note.id)
        return { file: fileOf.get(e.note.id)!, title: title || 'Untitled', depth: e.depth, body }
      }),
    )
    onStep(++done)
  }

  async function finish(body: HTMLElement, doc: Y.Doc, noteId: string) {
    for (const img of body.querySelectorAll('img')) {
      const diagram = img.dataset.diagram
      if (diagram) {
        // (its own size on the page, drawn bigger so it stays sharp)
        const svg = decodeURIComponent(diagram.slice(diagram.indexOf(',') + 1)).replace(/^<svg width="(\d+)" height="(\d+)"/, (_, w, h) => {
          const k = Math.min(3, MAX_SIDE / Math.max(Number(w), Number(h)))
          return `<svg width="${Math.round(w * k)}" height="${Math.round(h * k)}"`
        })
        const file = await add(`diagram:${svg}`, () => bookPicture(new Blob([svg], { type: 'image/svg+xml' })))
        img.removeAttribute('data-diagram')
        if (file) img.setAttribute('src', file)
        else (left.pictures++, img.closest('figure')?.remove())
        continue
      }
      const { picture, drawing, ink } = img.dataset
      const name = drawing
        ? await add(`drawing:${noteId}/${drawing}`, async () => {
            const png = await drawingPng(doc, drawing)
            return png && { mime: 'image/png', data: new Uint8Array(await png.arrayBuffer()) }
          })
        : await add(ink ? `ink:${noteId}/${picture}/${ink}` : `picture:${picture}`, async () => {
            const blob = picture ? await attachmentBlob(picture) : null
            return blob && bookPicture(blob, ink ? { ink: (aspect) => inkSvg(doc, ink, { overlay: { aspect } }) } : {})
          })
      if (!name) {
        left.pictures++
        ;(img.closest('figure') ?? img).remove()
        continue
      }
      for (const a of ['data-picture', 'data-drawing', 'data-ink']) img.removeAttribute(a)
      img.setAttribute('src', name)
    }
    for (const a of body.querySelectorAll('a')) {
      const to = a.dataset.note
      if (to === undefined) {
        a.removeAttribute('target')
        a.removeAttribute('rel')
        continue
      }
      const file = fileOf.get(to)
      if (file) (a.removeAttribute('data-note'), a.setAttribute('href', file))
      else a.replaceWith(...a.childNodes)
    }
    left.files += body.querySelectorAll('[data-file]').length
    for (const el of body.querySelectorAll('[data-file]')) el.removeAttribute('data-file')
    // the note's title is the page's heading: its own headings go below it
    for (let level = 5; level >= 1; level--)
      for (const h of body.querySelectorAll(`h${level}`)) {
        const lower = h.ownerDocument.createElement(`h${level + 1}`)
        lower.append(...h.childNodes)
        h.replaceWith(lower)
      }
  }

  const cover = book.cover && (await coverPicture(book.cover, own).catch(() => null))
  left.cover = Boolean(book.cover && !cover)
  const data = makeEpub({ id: `nodaro-${folder.id}`, title: book.title, author: book.author, language: navigator.language || 'en', cover: cover || null, chapters, pictures })
  return { data, left }
}

export async function exportEpub(...args: Parameters<typeof bookOf>): Promise<LeftOut> {
  const { data, left } = await bookOf(...args)
  await saveBlob(new Blob([data as Uint8Array<ArrayBuffer>], { type: 'application/epub+zip' }), `${safeFileName(args[2].title, 'Book')}.epub`)
  return left
}
