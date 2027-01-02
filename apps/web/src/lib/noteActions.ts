import * as Y from 'yjs'
import { descendantFolderIds, emptyTrash, encryptedFolderOf, folderArchived, folderRules, getContent, getFolders, getNotes, isTag, listFolders, noteDocName, orderedBy, readNote, moveFolder, moveNote, restoreFolder, trashFolder, updateFolder, updateNote, type FolderData } from '@nodaro/core'
import { workspaceDoc } from './workspace'
import { sync } from './sync'
import { showToast } from './toast'
import { isSyncConfigured } from './settings'
import { keyNeeds, type KeyNeeds } from './keyNeeds'
import { folderNames, noteNames } from './folderLock'
import type { MoveTarget } from '../components/MoveDialog'

/**
 * Things done to one or several notes from the list (buttons, swipes,
 * multi-select, drag and drop). Each says what happened, with Undo.
 */

const plural = (n: number, one: string) => (n === 1 ? `1 ${one}` : `${n} ${one}s`)

function snapshot(ids: string[], keys: ('folderId' | 'order' | 'trashedAt' | 'archivedAt' | 'pinned')[]) {
  const notes = getNotes(workspaceDoc)
  return ids.flatMap((id) => {
    const m = notes.get(id)
    if (!m) return []
    const n = readNote(m)
    return [{ id, before: Object.fromEntries(keys.map((k) => [k, n[k]])) }]
  })
}

function restore(saved: ReturnType<typeof snapshot>) {
  workspaceDoc.transact(() => {
    for (const s of saved) updateNote(workspaceDoc, s.id, s.before)
  })
}

export function trashNotes(ids: string[]) {
  if (!ids.length) return
  const saved = snapshot(ids, ['trashedAt'])
  const now = Date.now()
  workspaceDoc.transact(() => ids.forEach((id) => updateNote(workspaceDoc, id, { trashedAt: now })))
  showToast(`${plural(ids.length, 'note')} moved to Recently Deleted`, () => restore(saved))
}

/** Into the archive (core/archive.ts) – with Undo. */
export function archiveNotes(ids: string[]) {
  if (!ids.length) return
  const saved = snapshot(ids, ['archivedAt'])
  const now = Date.now()
  workspaceDoc.transact(() => ids.forEach((id) => updateNote(workspaceDoc, id, { archivedAt: now })))
  showToast(`${plural(ids.length, 'note')} moved to the archive`, () => restore(saved))
}

/** Out of the archive, back in the folders they're in – with Undo. (One in an archived folder has to be moved: askWhereTo.) */
export function takeOutNotes(ids: string[]) {
  const saved = snapshot(ids, ['archivedAt'])
  workspaceDoc.transact(() => ids.forEach((id) => updateNote(workspaceDoc, id, { archivedAt: null })))
  showToast(`${plural(ids.length, 'note')} taken out of the archive`, () => restore(saved))
}

/** A folder with everything in it. */
export function archiveFolder(id: string) {
  const name = listFolders(workspaceDoc).find((f) => f.id === id)?.name
  updateFolder(workspaceDoc, id, { archivedAt: Date.now() })
  showToast(`${name ? `“${name}”` : 'Folder'} moved to the archive`, () => updateFolder(workspaceDoc, id, { archivedAt: null }))
}

export function takeOutFolder(id: string) {
  const f = listFolders(workspaceDoc).find((x) => x.id === id)
  updateFolder(workspaceDoc, id, { archivedAt: null })
  showToast(`${f?.name ? `“${f.name}”` : 'Folder'} taken out of the archive`, () => updateFolder(workspaceDoc, id, { archivedAt: f?.archivedAt ?? null }))
}

/** Choose a folder to move these to (components/MoveDialog.tsx, opened by App). */
export const askWhereTo = (target: MoveTarget) => void window.dispatchEvent(new CustomEvent('nodaro:move', { detail: target }))

/** A folder (its subfolders and notes too) to Recently Deleted – with Undo. */
export function trashFolderUndoable(id: string) {
  const name = listFolders(workspaceDoc).find((f) => f.id === id)?.name
  trashFolder(workspaceDoc, id)
  showToast(`${name ? `“${name}”` : 'Folder'} moved to Recently Deleted`, () => restoreFolder(workspaceDoc, id))
}

/** Notes' and folders' entries, as they are (to put back after a permanent delete). */
function entries(kind: 'notes' | 'folders', ids: string[]) {
  const map = kind === 'notes' ? getNotes(workspaceDoc) : getFolders(workspaceDoc)
  return ids.flatMap((id) => {
    const m = map.get(id)
    return m ? [{ id, data: m.toJSON() as Record<string, unknown> }] : []
  })
}
function putBack(kind: 'notes' | 'folders', saved: ReturnType<typeof entries>) {
  const map = kind === 'notes' ? getNotes(workspaceDoc) : getFolders(workspaceDoc)
  workspaceDoc.transact(() => {
    for (const { id, data } of saved) {
      if (map.has(id)) continue
      const m = new Y.Map<unknown>()
      for (const [k, v] of Object.entries(data)) m.set(k, v)
      map.set(id, m as never)
    }
  })
}

/**
 * Delete notes for good (from Recently Deleted) – with Undo for a little while: their contents are
 * still on the server, so putting their entries back brings them back whole.
 */
export function deleteNotesForever(ids: string[]) {
  const saved = entries('notes', ids)
  const map = getNotes(workspaceDoc)
  workspaceDoc.transact(() => ids.forEach((id) => map.delete(id)))
  showToast(`${plural(saved.length, 'note')} deleted`, () => putBack('notes', saved), 8000)
}

/**
 * The encrypted folders in Recently Deleted that stay there: something outside it still needs their
 * key (a note moved out that isn't readable yet, a file it left sealed).
 */
async function foldersToKeep(): Promise<Set<string>> {
  const keep = new Set<string>()
  const notes = getNotes(workspaceDoc)
  const going = (id: string) => Boolean(notes.get(id)?.get('trashedAt'))
  for (const f of listFolders(workspaceDoc)) {
    if (!f.trashedAt || !f.lock?.seal) continue
    if ([...notes].some(([id, m]) => !going(id) && readNote(m).sealedMeta?.k === f.id)) {
      keep.add(f.id)
      continue
    }
    const needs: KeyNeeds | null = await keyNeeds(f.id, going).catch(() => null)
    const inNotes = needs && [...needs.waiting, ...needs.missing]
    if (inNotes && !inNotes.length && !needs.locked.length) continue
    const where = !inNotes ? 'Your server can’t be asked whether notes elsewhere still use its files.' : inNotes.length ? `Files in ${noteNames(inNotes)} are still encrypted with its key.` : `Notes in ${folderNames(needs!.locked)} (locked) may still use its files.`
    if (!confirm(`Delete the encrypted folder “${f.name}” for good too?\n\n${where} Without the folder they can’t be opened any more.\n\nCancel keeps the folder in Recently Deleted: restore and unlock it to make them readable.`)) keep.add(f.id)
  }
  return keep
}

/** Empty Recently Deleted – with Undo for a little while. */
export async function emptyTrashUndoable() {
  const trashed = (map: ReturnType<typeof getNotes> | ReturnType<typeof getFolders>) => [...map].filter(([, m]) => m.get('trashedAt')).map(([id]) => id)
  const before = { notes: trashed(getNotes(workspaceDoc)), folders: trashed(getFolders(workspaceDoc)) }
  const keep = await foldersToKeep()
  // that can take a while: only what was there then and still is
  const notes = before.notes.filter((id) => getNotes(workspaceDoc).get(id)?.get('trashedAt'))
  const restored = notes.length < before.notes.length
  const used = new Set([...getNotes(workspaceDoc)].filter(([id]) => !notes.includes(id)).map(([, m]) => readNote(m).sealedMeta?.k))
  const folders = before.folders.filter((id) => {
    const m = getFolders(workspaceDoc).get(id)
    if (!m?.get('trashedAt')) return false
    // a note came out of Recently Deleted meanwhile: it may need the key
    if (used.has(id) || (restored && (m.get('lock') as FolderData['lock'])?.seal)) keep.add(id)
    return !keep.has(id)
  })
  const saved = { notes: entries('notes', notes), folders: entries('folders', folders) }
  emptyTrash(workspaceDoc, { notes: new Set(notes), folders: new Set(folders) })
  showToast(keep.size ? `Recently Deleted emptied, except ${folderNames([...keep])}: other notes still need its key` : 'Recently Deleted emptied', () => (putBack('folders', saved.folders), putBack('notes', saved.notes)), 8000)
}

export function restoreNotes(ids: string[]) {
  const saved = snapshot(ids, ['trashedAt'])
  workspaceDoc.transact(() => ids.forEach((id) => updateNote(workspaceDoc, id, { trashedAt: null })))
  showToast(`${plural(ids.length, 'note')} restored`, () => restore(saved))
}

/**
 * Before readable notes go into an encrypted folder: what the server deletes then, which Undo can't
 * bring back. True: go on (also when nothing would be encrypted by it).
 */
export function okToEncrypt(ids: string[], folderId: string | null): boolean {
  const folders = listFolders(workspaceDoc)
  if (!isSyncConfigured() || !encryptedFolderOf({ folderId }, folders)) return true
  const notes = getNotes(workspaceDoc)
  const readable = ids.flatMap((id) => {
    const m = notes.get(id)
    const n = m && readNote(m)
    return n && !n.sealedMeta && !encryptedFolderOf(n, folders) ? [n] : []
  })
  if (!readable.length) return true
  const one = readable.length === 1
  return confirm(
    `Encrypt ${one ? `“${readable[0].title || 'Untitled'}”` : `${readable.length} notes`}?\n\nThis folder is encrypted, so your server deletes what it kept about ${one ? 'the note' : 'them'}: earlier versions, AI job results and Ask chats. A chat that also covers other notes is kept up to the first answer that used ${one ? 'this one' : 'one of these'}.\n\nMoving ${one ? 'it' : 'them'} back doesn’t bring that back. Older backups keep what they had.`,
  )
}

const inArchive = (folderId: string | null) => folderArchived(folderId, folderRules(listFolders(workspaceDoc)))

/** Move a folder into another one (or to the top level). False: called off. */
export function moveFolderTo(id: string, parentId: string | null, index?: number): boolean {
  const inside = descendantFolderIds(listFolders(workspaceDoc), id)
  if (parentId && inside.has(parentId)) return false
  const source = getFolders(workspaceDoc).get(id)
  const parent = parentId ? getFolders(workspaceDoc).get(parentId) : null
  if (!source || source.get('trashedAt') || (parentId && (!parent || parent.get('trashedAt')))) return false
  if (!parentId && source.get('kind') === 'binder') {
    showToast('A binder belongs inside a folder')
    return false
  }
  const ids: string[] = []
  getNotes(workspaceDoc).forEach((m, noteId) => {
    const f = m.get('folderId')
    if (typeof f === 'string' && inside.has(f)) ids.push(noteId)
  })
  if (!okToEncrypt(ids, parentId)) return false
  return workspaceDoc.transact(() => {
    if (!moveFolder(workspaceDoc, id, parentId, index)) return false
    // moved to a folder in use (or the top): out of the archive too
    if (getFolders(workspaceDoc).get(id)?.get('archivedAt') && !inArchive(parentId)) updateFolder(workspaceDoc, id, { archivedAt: null })
    return true
  })
}

export function moveNotes(ids: string[], folderId: string | null) {
  const saved = snapshot(ids, ['folderId', 'order', 'archivedAt'])
  // moved to a folder in use: out of the archive too
  const out = !inArchive(folderId)
  if (saved.every((s) => (s.before.folderId ?? null) === folderId && !(out && s.before.archivedAt))) return
  if (!okToEncrypt(ids, folderId)) return
  // (each goes on top, so the last one first; in a folder read in order, each goes to the end)
  const inOrder = orderedBy(listFolders(workspaceDoc), folderId) ? ids : [...ids].reverse()
  workspaceDoc.transact(() => inOrder.forEach((id) => (moveNote(workspaceDoc, id, folderId), out && updateNote(workspaceDoc, id, { archivedAt: null }))))
  const name = folderId ? listFolders(workspaceDoc).find((f) => f.id === folderId)?.name : null
  showToast(`${plural(ids.length, 'note')} moved to ${name ? `“${name}”` : 'No folder'}`, () => restore(saved))
}

export function pinNotes(ids: string[], pinned: boolean) {
  const saved = snapshot(ids, ['pinned'])
  workspaceDoc.transact(() => ids.forEach((id) => updateNote(workspaceDoc, id, { pinned })))
  showToast(`${plural(ids.length, 'note')} ${pinned ? 'pinned' : 'unpinned'}`, () => restore(saved), 3500)
}

/** Add a #tag to notes (as text at the end of each note, where tags live). */
export async function tagNotes(ids: string[], tag: string) {
  const clean = tag.trim().replace(/^#+/, '').replace(/\s+/g, '-')
  if (!clean) return
  if (!isTag(clean)) return void showToast(`#${clean} can’t be a tag: use a word that starts with a letter and isn’t a colour code`)
  for (const id of ids) {
    const meta = getNotes(workspaceDoc).get(id)
    if (meta && readNote(meta).tags.includes(clean.toLowerCase())) continue
    const { handle, close } = sync.open(noteDocName(id))
    try {
      await handle.loaded
      const p = new Y.XmlElement('paragraph')
      p.insert(0, [new Y.XmlText(`#${clean}`)])
      const content = getContent(handle.doc)
      content.insert(content.length, [p])
      if (meta) updateNote(workspaceDoc, id, { tags: [...readNote(meta).tags, clean.toLowerCase()] })
    } finally {
      close()
    }
  }
  showToast(`Tagged ${plural(ids.length, 'note')} #${clean}`)
}
