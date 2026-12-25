import * as Y from 'yjs'
import { noteDocName, updateNote } from '@nodaro/core'
import { discardCopies, releaseCopies } from './attachments'
import { folderKey } from './folderKeys'
import { encryptedFolder, fillNewNote, placeFor, type SealedPlace } from './newItem'
import { ownFiles } from './sealFiles'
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
 * One that goes into or out of an encrypted folder gets files of its own; the original's are only read.
 */

/** Wait until a note's content is on this device (downloading it if needed). */
async function loadNoteDoc(noteId: string) {
  const opened = sync.open(noteDocName(noteId))
  await opened.handle.loaded
  const start = Date.now()
  while (!opened.handle.doc.share.size && !opened.handle.synced && Date.now() - start < 8000) await new Promise((r) => setTimeout(r, 150))
  return opened
}

type OpenNote = Awaited<ReturnType<typeof loadNoteDoc>>['handle']

/** Make a copy of a note's content for a place, with its own files, and have `write` put it in its note. */
async function withCopy<T>(from: OpenNote, place: SealedPlace, fill: Date | boolean, write: (update: Uint8Array) => Promise<T>): Promise<T> {
  const copy = new Y.Doc()
  let made: string[] = []
  let out: T
  try {
    Y.applyUpdate(copy, Y.encodeStateAsUpdate(from.doc))
    if (fill) fillPlaceholders(copy, fill === true ? undefined : fill)
    made = await ownFiles(copy, from.mode.kind === 'sealed' ? from.mode.folder : null, place)
    out = await write(Y.encodeStateAsUpdate(copy))
  } catch (e) {
    await discardCopies(made).catch(() => undefined)
    throw e
  } finally {
    copy.destroy()
  }
  // (the note points at them now, so they stay whatever happens: one not released is when it's next read)
  await releaseCopies(made).catch(() => undefined)
  return out
}

/** Copy one note's content into another (empty) note. */
export async function copyContent(fromId: string, toId: string, fill: boolean, day?: Date) {
  const from = await loadNoteDoc(fromId)
  try {
    const mode = sync.modeFor(noteDocName(toId))
    const key = mode.kind === 'sealed' ? folderKey(mode.folder) : null
    // in a locked folder: nothing would seal what's written, and it would be lost
    if (mode.kind === 'sealed' && !key) return
    await withCopy(from.handle, mode.kind === 'sealed' ? { folder: mode.folder, key: key! } : null, fill && (day ?? true), async (update) => {
      const to = sync.open(noteDocName(toId))
      try {
        await to.handle.loaded
        Y.applyUpdate(to.handle.doc, update)
      } finally {
        to.close()
      }
    })
  } finally {
    from.close()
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
    return await withCopy(from.handle, place, Boolean(opts.fill), (update) =>
      fillNewNote({ folderId, title, place, file }, (content) => Y.applyUpdate(content.doc!, update)),
    )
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
