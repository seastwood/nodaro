import * as Y from 'yjs'
import { noteDocName, updateNote } from '@nodaro/core'
import { encryptedFolder, fillNewNote, placeFor } from './newItem'
import { unsealFiles } from './sealFiles'
import { sync } from './sync'
import { showToast } from './toast'
import { noteDetails } from './workspace'

/**
 * Templates
 * =========
 *
 * A template is an ordinary note marked `template` – edited like any note,
 * listed under Templates. A new note from a template gets a full copy of it
 * (text, drawings, pictures), with {{date}} and {{time}} filled in.
 *
 * A copy of an encrypted note stays in its encrypted folder unless you choose another one.
 */

/** Wait until a note's content is on this device (downloading it if needed). */
async function loadNoteDoc(noteId: string) {
  const opened = sync.open(noteDocName(noteId))
  await opened.handle.loaded
  const start = Date.now()
  while (!opened.handle.doc.share.size && !opened.handle.synced && Date.now() - start < 8000) await new Promise((r) => setTimeout(r, 150))
  return opened
}

/** Copy one note's content into another (empty) note. */
export async function copyContent(fromId: string, toId: string, fill: boolean, day?: Date) {
  const from = await loadNoteDoc(fromId)
  const to = sync.open(noteDocName(toId))
  try {
    await to.handle.loaded
    Y.applyUpdate(to.handle.doc, Y.encodeStateAsUpdate(from.handle.doc))
    if (fill) fillPlaceholders(to.handle.doc, day)
  } finally {
    from.close()
    to.close()
  }
}

/** {{date}}, {{time}} and {{weekday}} → today's values (or `day`'s date and weekday, for another day's daily note). */
export function fillPlaceholders(doc: Y.Doc, day?: Date) {
  const now = new Date()
  const when = day ?? now
  const values: Record<string, string> = {
    date: when.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }),
    time: now.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }),
    weekday: when.toLocaleDateString(undefined, { weekday: 'long' }),
  }
  const walk = (node: Y.XmlFragment | Y.XmlElement | Y.XmlText) => {
    if (node instanceof Y.XmlText) {
      for (;;) {
        const text = node.toString().replace(/<[^>]+>/g, '') // toString() includes formatting tags
        const plain = node.toDelta().map((d: { insert: unknown }) => (typeof d.insert === 'string' ? d.insert : '￼')).join('')
        const m = /\{\{\s*(date|time|weekday)\s*\}\}/i.exec(plain)
        if (!m || !text) break
        node.delete(m.index, m[0].length)
        node.insert(m.index, values[m[1].toLowerCase()])
      }
      return
    }
    node.toArray().forEach((c) => walk(c as Y.XmlElement | Y.XmlText))
  }
  doc.transact(() => walk(doc.getXmlFragment('content')))
}

/** A new note in a folder with a copy of another's content; returns its id. */
async function copyToNew(fromId: string, folderId: string | null, title: string, opts: { file?: boolean; fill?: boolean } = {}): Promise<string> {
  const place = placeFor(folderId)
  const from = await loadNoteDoc(fromId)
  try {
    if (from.handle.mode.kind === 'sealed' && !from.handle.sealed) throw new Error('This note is in a locked folder. Unlock it first.')
    const file = opts.file ? noteDetails(fromId)?.file : null
    const id = await fillNewNote({ folderId, title, place, file }, (content) => {
      Y.applyUpdate(content.doc!, Y.encodeStateAsUpdate(from.handle.doc))
      if (opts.fill) fillPlaceholders(content.doc!)
    })
    // from an encrypted note into a folder you chose that isn't: its files readable too, like its text
    if (!place && from.handle.sealed) {
      const { handle, close } = sync.open(noteDocName(id))
      await unsealFiles(handle.doc).finally(close)
    }
    return id
  } finally {
    from.close()
  }
}

/** A new note from a template; returns its id. (With no folder chosen, one from an encrypted template goes next to it.) */
export async function newNoteFromTemplate(templateId: string, folderId: string | null): Promise<string> {
  const t = noteDetails(templateId)
  const encrypted = t && (t.sealedMeta || encryptedFolder(t.folderId))
  return copyToNew(templateId, folderId ?? (encrypted ? t.folderId : null), t?.title ?? '', { fill: true })
}

/** Save a copy of a note as a template; returns the template's id. One of an encrypted note stays in its folder, encrypted. */
export async function saveAsTemplate(noteId: string): Promise<string> {
  const n = noteDetails(noteId)
  // (its folder says so too: a note there may not be sealed yet)
  const encrypted = n && (n.sealedMeta || encryptedFolder(n.folderId))
  const id = await copyToNew(noteId, encrypted ? n.folderId : null, n?.title ?? 'Template')
  updateNote(sync.workspace.doc, id, { template: true })
  if (encrypted) showToast('Saved as a template. It’s encrypted like the note, so it’s only listed while that folder is unlocked.', undefined, 9000)
  return id
}

/** A copy of a note (text, drawings, pictures, recordings) next to it; returns the copy's id. */
export async function duplicateNote(noteId: string): Promise<string> {
  const n = noteDetails(noteId)
  const id = await copyToNew(noteId, n?.folderId ?? null, n?.title ?? '', { file: true })
  if (n?.color) updateNote(sync.workspace.doc, id, { color: n.color })
  return id
}
