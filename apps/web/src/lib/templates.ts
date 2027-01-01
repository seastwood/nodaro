import * as Y from 'yjs'
import { getContent, getSealed, noteDocName, updateNote } from '@nodaro/core'
import { discardCopies, releaseCopies } from './attachments'
import { encryptedFolder, fillNewNote, placeFor, type SealedPlace } from './newItem'
import { ownFiles } from './sealFiles'
import { isSyncConfigured } from './settings'
import { sync, syncStatus } from './sync'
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
export async function loadNoteDoc(noteId: string) {
  const opened = sync.open(noteDocName(noteId))
  await opened.handle.loaded
  const start = Date.now()
  const { handle } = opened
  // (an encrypted one's text shows once its pieces, which come first, are opened)
  const coming = () =>
    !getContent(handle.doc).length &&
    ((handle.sealed && getSealed(handle.stored).length > 0) || (isSyncConfigured() && !handle.synced && syncStatus.get().state !== 'offline'))
  while (coming() && Date.now() - start < 8000) await new Promise((r) => setTimeout(r, 150))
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

/**
 * A new note in a folder with a copy of another's content; returns its id. `fill`: with the placeholders
 * filled in (for that day). `write`: puts the copy somewhere else than in a new note.
 */
async function copyToNew(
  fromId: string,
  folderId: string | null,
  title: string,
  opts: { file?: boolean; fill?: Date | boolean; daily?: string; write?: (fill: (content: Y.XmlFragment) => void) => Promise<string> } = {},
): Promise<string> {
  const place = placeFor(folderId)
  const from = await loadNoteDoc(fromId)
  try {
    if (from.handle.mode.kind === 'sealed' && !from.handle.sealed) throw new Error('This note is in a locked folder. Unlock it first.')
    if (opts.daily && !getContent(from.handle.doc).length) throw new EmptyTemplate('The template’s text isn’t on this device yet.')
    const file = opts.file ? noteDetails(fromId)?.file : null
    return await withCopy(from.handle, place, opts.fill ?? false, (update) => {
      const put = (content: Y.XmlFragment) => Y.applyUpdate(content.doc!, update)
      return opts.write ? opts.write(put) : fillNewNote({ folderId, title, place, file, daily: opts.daily }, put)
    })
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

/** The template has nothing in it, or that hasn't arrived here. */
export class EmptyTemplate extends Error {}

/** A day's daily note ("YYYY-MM-DD") from a template; returns its id. Throws EmptyTemplate when there's nothing to copy. `write`: as for copyToNew. */
export function dailyFromTemplate(templateId: string, folderId: string | null, title: string, date: string, write?: (fill: (content: Y.XmlFragment) => void) => Promise<string>): Promise<string> {
  const [y, m, d] = date.split('-').map(Number)
  return copyToNew(templateId, folderId, title, { fill: new Date(y, m - 1, d), daily: date, write })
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

/** Keep the copy alive until the editor has taken its text, pictures and ink. */
export async function copyPiece(id: string, target: string, insert: (copy: Y.Doc) => void) {
  const dest = noteDetails(target)
  if (!dest) throw new Error('Note unavailable')
  const folder = encryptedFolder(dest.folderId)
  const check = () => {
    const source = noteDetails(id)
    const current = noteDetails(target)
    if (!source?.template || !source.piece || source.trashedAt || !current ||
        placeFor(current.folderId)?.folder !== (folder ?? undefined) ||
        (current.sealedMeta && current.sealedMeta.k !== folder) ||
        (source.sealedMeta && source.sealedMeta.k !== folder) ||
        (encryptedFolder(source.folderId) && encryptedFolder(source.folderId) !== folder))
      throw new Error('This piece of text isn’t available in this note.')
  }
  check()
  await copyToNew(id, dest.folderId, '', {
    fill: true,
    write: async (put) => {
      check()
      const copy = new Y.Doc()
      try {
        put(getContent(copy))
        insert(copy)
        return target
      } finally {
        copy.destroy()
      }
    },
  })
}
