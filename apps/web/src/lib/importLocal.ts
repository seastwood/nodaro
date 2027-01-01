import * as Y from 'yjs'
import type { JSONContent } from '@tiptap/core'
import { createFolder, listFolders, listNotes, newId, noteDocName } from '@nodaro/core'
import { flushUploads } from './attachments'
import { metaDb } from './db'
import { EXACT_DIR } from './exportLocal'
import { isBookFile } from './bookFile'
import { openFolder } from './folderFold'
import { addFilesToFolder } from './files'
import { isMarkdownFile, noteFromMarkdown } from './markdownNotes'
import { attachTo, placeFor } from './newItem'
import { sync } from './sync'

/**
 * Import with no server
 * =====================
 *
 * Markdown, or a zip of it (Nodaro' own "Export everything", Obsidian,
 * Bear…), read on this device: the zip's folders become folders, each .md a
 * note, and the pictures, recordings and files it links to come along as
 * attachments. So a backup made on one device (in iCloud Drive, say) can be
 * restored on another without a server. Other documents are kept as files
 * (reading Word or PDF as a note needs the server).
 */
export async function importLocal(files: File[], folderId: string | null): Promise<{ notes: number; noteIds: string[]; skipped: string[] }> {
  const out = { notes: 0, noteIds: [] as string[], skipped: [] as string[] }
  for (const f of files) {
    if (await isZip(f)) {
      const entries = await readZip(f)
      const ids = exactCopyIn(entries) !== null ? await restoreExact(entries) : await importZip(entries, folderId, out.skipped)
      out.notes += ids.length
      out.noteIds.push(...ids)
    } else if (isMarkdownFile(f.name, f.type)) {
      out.noteIds.push(await noteFromMarkdown(await f.text(), f.name, folderId))
      out.notes++
    } else {
      out.noteIds.push(...(await addFilesToFolder([f], folderId)))
      out.skipped.push(f.name)
    }
  }
  return out
}

/** A zip of files to import – also one without an extension, by how it starts (the server unpacks those too). */
export async function isZip(f: File): Promise<boolean> {
  if (/\.zip$/i.test(f.name) || f.type === 'application/zip') return true
  if (/\.[a-z0-9]{1,8}$/i.test(f.name)) return false
  const [a, b, c, d] = new Uint8Array(await f.slice(0, 4).arrayBuffer())
  return a === 0x50 && b === 0x4b && c === 3 && d === 4
}

/** Where a Nodaro backup's exact copy sits in the zip ("Nodaro/_nodaro/"), or null: not one. */
export function exactCopyIn(entries: Map<string, Blob>): string | null {
  for (const p of entries.keys()) {
    const tail = `${EXACT_DIR}/manifest.json`
    if (!p.endsWith(tail)) continue
    const at = p.slice(0, -tail.length)
    if ((at === '' || at.endsWith('/')) && entries.has(`${at}${EXACT_DIR}/workspace.bin`)) return `${at}${EXACT_DIR}/`
  }
  return null
}

/**
 * Restore a Nodaro backup exactly: the workspace (folders, trackers, decks, settings) and every
 * note merged into what's here, and its files put back under their own ids. Merging (Yjs) means
 * nothing is duplicated: on a new device everything comes back; on one that has some of it, what
 * was missing is added (a note deleted here after the backup stays deleted). With a server, it all
 * syncs up from here like any change. Returns the ids of the notes it holds.
 */
export async function restoreExact(entries: Map<string, Blob>): Promise<string[]> {
  const dir = exactCopyIn(entries)
  if (dir === null) throw new Error('That isn’t a Nodaro backup.')
  const root = dir.slice(0, -`${EXACT_DIR}/`.length)
  const manifest = JSON.parse(await entries.get(`${dir}manifest.json`)!.text()) as {
    version: number
    files?: Record<string, { path: string; name: string; type: string }>
  }
  if (manifest.version > 1) throw new Error('That backup is from a newer Nodaro: update the app first.')
  const bytes = async (p: string) => new Uint8Array(await entries.get(p)!.arrayBuffer())

  // files first, so the notes find their pictures when they appear
  const db = await metaDb()
  for (const [id, f] of Object.entries(manifest.files ?? {})) {
    const blob = entries.get(`${root}${f.path}`)
    if (!blob || (await db.get('blobs', id))) continue
    await db.put('blobs', { id, blob: new Blob([blob], { type: f.type || mimeOf(f.path) }), name: f.name, uploaded: false })
  }
  void flushUploads()

  // each update is checked before anything is changed: a damaged zip restores nothing rather than half
  const notes: [string, Uint8Array][] = []
  for (const p of entries.keys()) {
    const id = p.startsWith(`${dir}notes/`) && p.endsWith('.bin') ? p.slice(dir.length + 6, -4) : ''
    if (id && !id.includes('/')) notes.push([id, await bytes(p)])
  }
  const ws = await bytes(`${dir}workspace.bin`)
  for (const u of [ws, ...notes.map(([, u]) => u)]) Y.applyUpdate(new Y.Doc(), u)

  await sync.workspace.loaded
  for (const [id, u] of notes) {
    const { handle, close } = sync.open(noteDocName(id))
    try {
      await handle.loaded
      Y.applyUpdate(handle.stored, u) // as stored (an encrypted note stays sealed)
    } finally {
      close()
    }
  }
  Y.applyUpdate(sync.workspace.doc, ws)
  const known = new Set(notes.map(([id]) => id))
  return listNotes(sync.workspace.doc)
    .filter((n) => known.has(n.id) && !n.trashedAt)
    .map((n) => n.id)
}

const MIME: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  heic: 'image/heic',
  svg: 'image/svg+xml',
  m4a: 'audio/mp4',
  mp3: 'audio/mpeg',
  webm: 'audio/webm',
  wav: 'audio/wav',
  pdf: 'application/pdf',
  ogg: 'audio/ogg',
  mp4: 'video/mp4',
  mov: 'video/quicktime',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  csv: 'text/csv',
  txt: 'text/plain',
  json: 'application/json',
}
const mimeOf = (name: string) => MIME[/\.([a-z0-9]+)$/i.exec(name)?.[1].toLowerCase() ?? ''] ?? 'application/octet-stream'
const baseName = (p: string) => p.slice(p.lastIndexOf('/') + 1)

/** The files to import from a zip, and how much of their paths to leave out. */
function zipPaths(entries: Map<string, Blob>) {
  const paths = [...entries.keys()].filter((p) => !/(^|\/)(__MACOSX|\.[^/]+)(\/|$)/.test(p))
  // one folder around everything (the zip's own name, or "Nodaro"): not a folder of its own
  const tops = new Set(paths.map((p) => (p.includes('/') ? p.slice(0, p.indexOf('/')) : '')))
  return { paths, strip: tops.size === 1 && !tops.has('') ? [...tops][0].length + 1 : 0 }
}
const dirOf = (p: string) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '')
/** The live folders of this name in `parentId`: what's in the zip's folder goes into the first. */
const foldersNamed = (name: string, parentId: string | null) =>
  listFolders(sync.workspace.doc)
    .filter((x) => !x.trashedAt && (x.parentId ?? null) === parentId && x.name.toLowerCase() === name.toLowerCase())
    .map((x) => x.id)

/**
 * Whether anything in a zip would go into an encrypted folder: `folderId`, or one inside it with
 * the name of a folder in the zip. Throws when one of them is locked (before anything is imported).
 */
export function zipIsPrivate(entries: Map<string, Blob>, folderId: string | null): boolean {
  let sealed = placeFor(folderId) !== null
  const { paths, strip } = zipPaths(entries)
  for (const dir of new Set(paths.map((p) => dirOf(p.slice(strip))))) {
    // (every one of a name: the server may pick another of them than we would)
    let at = [folderId]
    for (const name of dir ? dir.split('/') : []) {
      at = at.flatMap((id) => foldersNamed(name, id))
      for (const id of at) if (placeFor(id)) sealed = true
    }
  }
  return sealed
}

/** `kept` gets the names of its documents: kept as files, not read as notes. */
async function importZip(entries: Map<string, Blob>, folderId: string | null, kept: string[]): Promise<string[]> {
  zipIsPrivate(entries, folderId) // (a locked folder: nothing imported, rather than half)
  const { paths, strip } = zipPaths(entries)

  const ws = sync.workspace.doc
  const folders = new Map<string, string | null>([['', folderId]])
  const folderFor = (dir: string): string | null => {
    if (folders.has(dir)) return folders.get(dir)!
    const cut = dir.lastIndexOf('/')
    const parentId = folderFor(cut < 0 ? '' : dir.slice(0, cut))
    const name = dir.slice(cut + 1)
    // restoring onto folders of the same name: into them
    let id = foldersNamed(name, parentId)[0]
    if (!id) {
      id = createFolder(ws, { name, parentId })
      // a new subfolder of the folder imported into: show it
      if (folderId && parentId === folderId) openFolder(folderId)
    }
    folders.set(dir, id)
    return id
  }

  // path in the zip → attachment id (a copy for each encrypted folder it's used in, under its key)
  const attached = new Map<string, string>()
  const linked = new Set<string>()
  const ids: string[] = []
  // their ids first, so [[links]] can point at notes made later (and at ones whose titles are sealed)
  const noteIds = new Map(paths.filter((p) => isMarkdownFile(p)).map((p) => [p, newId()]))
  const titles = new Map([...noteIds].map(([p, id]) => [baseName(p).replace(/\.[^.]+$/, '').trim().toLowerCase(), id]))
  for (const path of paths) {
    if (!isMarkdownFile(path)) continue
    const rel = path.slice(strip)
    const into = folderFor(dirOf(rel))
    const place = placeFor(into)
    const blocks: JSONContent[] = []
    let md = await entries.get(path)!.text()
    // what it links to in the zip (a picture, recording or file): attached, as a block of its own
    const resolve = (url: string): string | null => {
      if (/^[a-z][a-z0-9+.-]*:/i.test(url)) return null
      let p: string
      try {
        p = decodeURI(url.replace(/^<|>$/g, ''))
      } catch {
        return null
      }
      const parts = path.split('/').slice(0, -1)
      for (const seg of p.split('/')) {
        if (seg === '..') parts.pop()
        else if (seg && seg !== '.') parts.push(seg)
      }
      const full = parts.join('/')
      return entries.has(full) && !isMarkdownFile(full) ? full : null
    }
    const links = [...md.matchAll(/(!?)\[([^\]\n]*)\]\((<[^>\n]+>|[^)\s]+)\)/g)]
    for (const m of links) {
      const full = resolve(m[3])
      if (!full) continue
      const blob = entries.get(full)!
      const name = baseName(full).replace(/^[a-z0-9]{8}-/, '')
      const mime = mimeOf(full)
      const copy = `${place?.folder ?? ''}:${full}`
      let id = attached.get(copy)
      if (!id) {
        id = await attachTo(place, new Blob([blob], { type: mime }), name)
        attached.set(copy, id)
      }
      linked.add(full)
      const node: JSONContent = mime.startsWith('image/')
        ? { type: 'image', attrs: { attachmentId: id, alt: m[2] || name.replace(/\.[^.]+$/, '') } }
        : mime.startsWith('audio/')
          ? { type: 'audio', attrs: { attachmentId: id, name: m[2] || name } }
          : { type: 'file', attrs: { attachmentId: id, name: m[2] || name, mime, size: blob.size } }
      blocks.push(node)
      md = md.replace(m[0], `\n\n⟦B${blocks.length - 1}⟧\n\n`)
    }
    ids.push(await noteFromMarkdown(md, baseName(rel), into, [], blocks, { id: noteIds.get(path), titles }))
  }
  // what no note links to: kept as files, as when a server reads the zip
  for (const path of paths) {
    const rel = path.slice(strip)
    if (isMarkdownFile(path) || linked.has(path) || /^_(files|drawings)\//.test(rel)) continue
    const name = baseName(rel)
    const type = mimeOf(name)
    ids.push(...(await addFilesToFolder([new File([entries.get(path)!], name, { type })], folderFor(dirOf(rel)), false)))
    if (!/^(image|audio|video)\//.test(type) && !isBookFile(name, type)) kept.push(name)
  }
  return ids
}

/** What a zip may unpack to, besides its own size: a small one made to fill up the device is stopped. */
const MAX_UNPACKED = 2 * 1024 ** 3

/** The files in a zip (stored or deflated: what zips from any app use). */
export async function readZip(file: Blob): Promise<Map<string, Blob>> {
  const buf = new Uint8Array(await file.arrayBuffer())
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength)
  // the end of central directory record, searched from the end (a comment may follow it)
  let eocd = -1
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65535); i--)
    if (dv.getUint32(i, true) === 0x06054b50) {
      eocd = i
      break
    }
  if (eocd < 0) throw new Error('That zip couldn’t be read.')
  const count = dv.getUint16(eocd + 10, true)
  let p = dv.getUint32(eocd + 16, true)
  const out = new Map<string, Blob>()
  const utf8 = new TextDecoder()
  let left = file.size + MAX_UNPACKED
  const take = (bytes: number) => {
    if ((left -= bytes) < 0) throw new Error('That zip unpacks to far more than it should, so it wasn’t opened.')
  }
  for (let n = 0; n < count; n++) {
    if (dv.getUint32(p, true) !== 0x02014b50) throw new Error('That zip couldn’t be read.')
    const method = dv.getUint16(p + 10, true)
    const size = dv.getUint32(p + 20, true)
    const nameLen = dv.getUint16(p + 28, true)
    const extraLen = dv.getUint16(p + 30, true)
    const commentLen = dv.getUint16(p + 32, true)
    const local = dv.getUint32(p + 42, true)
    // (older Windows apps write "Folder\\note.md")
    const name = utf8.decode(buf.subarray(p + 46, p + 46 + nameLen)).replace(/\\/g, '/').replace(/^\/+/, '')
    p += 46 + nameLen + extraLen + commentLen
    if (name.endsWith('/')) continue
    const start = local + 30 + dv.getUint16(local + 26, true) + dv.getUint16(local + 28, true)
    take(size)
    const data = buf.slice(start, start + size)
    if (method === 0) out.set(name, new Blob([data]))
    else if (method === 8) out.set(name, await inflate(data, take))
    // (other methods: left out)
  }
  return out
}

/** `took` is told of every piece as it's unpacked, and throws when it's too much. */
async function inflate(data: Uint8Array<ArrayBuffer>, took: (bytes: number) => void): Promise<Blob> {
  const reader = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader()
  const parts: Uint8Array<ArrayBuffer>[] = []
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) return new Blob(parts)
      took(value.length)
      parts.push(value as Uint8Array<ArrayBuffer>)
    }
  } catch (e) {
    void reader.cancel().catch(() => undefined)
    throw e
  }
}
