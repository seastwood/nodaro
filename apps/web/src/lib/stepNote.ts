import { getNotes, readNote } from '@nodaro/core'
import { getWorkspace, workspaceDoc } from './workspace'

/** The notes list as last shown, in its order: what "next note" goes through (on a phone the list isn't there while you read). */
let listed: string[] = []
export const setListedNotes = (ids: string[]) => {
  listed = ids
}

const live = (id: string) => {
  const m = getNotes(workspaceDoc).get(id)
  const n = m && readNote(m)
  return Boolean(n && !n.trashedAt && !n.template && !getWorkspace().lockedNoteIds.has(id))
}

/** The note after (or before) this one in the list; null at its end. */
export function noteBesideInList(current: string | null, dir: 1 | -1): string | null {
  let ids = listed.filter((id) => id === current || live(id))
  if (!current || !ids.includes(current)) {
    // opened some other way: the notes of its folder, as edited last
    const ws = getWorkspace()
    const folder = ws.openNotes.find((n) => n.id === current)?.folderId ?? null
    // (one in the archive: among the archive's)
    ids = (ws.archivedNotes.some((n) => n.id === current) ? ws.archivedNotes : ws.notes)
      .filter((n) => n.id === current || ((n.folderId ?? null) === folder && live(n.id)))
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .map((n) => n.id)
  }
  const at = current ? ids.indexOf(current) : -1
  return ids[at < 0 ? 0 : at + dir] ?? null
}
