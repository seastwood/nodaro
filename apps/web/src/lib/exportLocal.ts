import * as Y from 'yjs'
import { buildTree, extractNote, fieldsFor, noteFields, getContent, listFolders, listNotes, noteDocName, noteToMarkdown, type TreeNode } from '@nodaro/core'
import { frontMatter } from '@nodaro/core/fields'
import { metaDb } from './db'
import { attachmentBlob } from './attachments'
import { EXT, drawingPng, safeFileName, zipStored } from './noteBundle'
import { sync } from './sync'

/** Where the exact copy goes in the zip (next to the Markdown). */
export const EXACT_DIR = '_nodaro'

/**
 * Export everything, from this device
 * ===================================
 *
 * The same zip as the server's export (exportZip.ts on the server): every note
 * as Markdown in its folders, its pictures, recordings and files in `_files/`,
 * drawings as pictures in `_drawings/`. It's built from what's stored here, so
 * it works with no server at all: the backup for someone using the app on its
 * own (save it to iCloud Drive from the share sheet). Import reads it back.
 *
 * Markdown can't hold everything (trackers, flash card decks, handwriting you
 * can still edit, note settings), so the zip also carries an exact copy in
 * `_nodaro/`: the workspace and every note as Yjs updates, and a list of
 * the files in `_files/` by attachment id. importLocal.ts restores from that
 * when it's there (see restoreExact), merging, so restoring twice or onto a
 * device that has some of the notes doesn't make copies.
 */
export async function exportAllLocal(onProgress?: (done: number, total: number) => void): Promise<{ zip: Blob; notes: number; missing: number }> {
  await sync.workspace.loaded
  const ws = sync.workspace.doc
  const ROOT = 'Nodaro'
  const folderPath = new Map<string, string>()
  const walk = (nodes: TreeNode[], base: string) => {
    for (const n of nodes) {
      const p = `${base}/${safeFileName(n.folder.name, 'Folder')}`
      folderPath.set(n.folder.id, p)
      walk(n.children, p)
    }
  }
  const folders = listFolders(ws)
  walk(buildTree(folders.filter((f) => !f.trashedAt)), ROOT)

  const db = await metaDb()
  const enc = new TextEncoder()
  const out: { name: string; data: Uint8Array }[] = []
  const added = new Map<string, string | null>() // attachment or drawing → its path in the zip (null: not here)
  const used = new Set<string>()
  const all = listNotes(ws)
  const notes = all.filter((n) => !n.trashedAt)
  const files: Record<string, { path: string; name: string; type: string }> = {}
  const exact = (name: string, doc: Y.Doc) => out.push({ name: `${ROOT}/${EXACT_DIR}/${name}`, data: Y.encodeStateAsUpdate(doc) })
  let missing = 0
  let done = 0

  for (const note of notes) {
    const { handle, close } = sync.open(noteDocName(note.id))
    try {
      await handle.loaded
      const doc = handle.doc
      const dir = note.template ? `${ROOT}/Templates` : (note.folderId && folderPath.get(note.folderId)) || ROOT
      const up = '../'.repeat(dir.split('/').length - 1) || './'
      const title = safeFileName(note.title || extractNote(doc).title || 'Untitled', 'Untitled')
      let file = `${dir}/${title}.md`
      for (let i = 2; used.has(file.toLowerCase()); i++) file = `${dir}/${title} (${i}).md`
      used.add(file.toLowerCase())

      // what it holds, fetched first (Markdown is written in one go)
      for (const { kind, id } of contents(doc)) {
        const key = `${kind}:${id}`
        if (added.has(key)) continue
        if (kind === 'drawing') {
          const png = await drawingPng(doc, id)
          const name = `_drawings/${id}.png`
          if (png) out.push({ name: `${ROOT}/${name}`, data: new Uint8Array(await png.arrayBuffer()) })
          added.set(key, png ? name : null)
        } else {
          const blob = await attachmentBlob(id)
          if (!blob) {
            missing++
            added.set(key, null)
            continue
          }
          const known = (await db.get('blobs', id))?.name
          const name = `_files/${id.slice(0, 8)}-${safeFileName(known || id, 'file')}${known && /\.[a-z0-9]{1,5}$/i.test(known) ? '' : (EXT[blob.type] ?? '')}`
          out.push({ name: `${ROOT}/${name}`, data: new Uint8Array(await blob.arrayBuffer()) })
          added.set(key, name)
          files[id] = { path: name, name: known ?? '', type: blob.type }
        }
      }
      const md = frontMatter(fieldsFor(folders, note.folderId), noteFields(doc)) + noteToMarkdown(doc, {
        attachmentUrl: (id) => {
          const name = added.get(`file:${id}`)
          return name ? encodeURI(`${up}${name}`) : `missing:${id}`
        },
        drawingPlaceholder: (id) => {
          const name = added.get(`drawing:${id}`)
          return name ? `![Drawing](${encodeURI(`${up}${name}`)})` : ''
        },
      })
      out.push({ name: file, data: enc.encode(md) })
      // as stored: an encrypted note stays encrypted in the copy
      exact(`notes/${note.id}.bin`, handle.stored)
    } finally {
      close()
    }
    onProgress?.(++done, notes.length)
  }
  // the exact copy: notes in the trash too (their pictures aren't kept), then the workspace last
  for (const note of all.filter((n) => n.trashedAt)) {
    const { handle, close } = sync.open(noteDocName(note.id))
    try {
      await handle.loaded
      exact(`notes/${note.id}.bin`, handle.stored)
    } finally {
      close()
    }
  }
  exact('workspace.bin', ws)
  out.push({ name: `${ROOT}/${EXACT_DIR}/manifest.json`, data: enc.encode(JSON.stringify({ version: 1, exported: Date.now(), files }, null, 1)) })
  return { zip: zipStored(out), notes: notes.length, missing }
}

/** The pictures, recordings, files and drawings in a note. */
function contents(doc: Y.Doc): { kind: 'file' | 'drawing'; id: string }[] {
  const found: { kind: 'file' | 'drawing'; id: string }[] = []
  const walk = (el: Y.XmlElement | Y.XmlFragment) => {
    for (const c of el.toArray()) {
      if (!(c instanceof Y.XmlElement)) continue
      const n = c.nodeName
      if (n === 'image' || n === 'audio' || n === 'file') {
        const id = c.getAttribute('attachmentId') as string
        if (id) found.push({ kind: 'file', id })
      } else if (n === 'drawing') {
        const id = c.getAttribute('drawingId') as string
        if (id) found.push({ kind: 'drawing', id })
      }
      walk(c)
    }
  }
  walk(getContent(doc))
  return found
}
