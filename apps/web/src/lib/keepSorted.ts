import { encryptedFolderOf, updateNote } from '@nodaro/core'
import { isSyncConfigured } from './settings'
import { showToast } from './toast'
import { getWorkspace, noteDetails, workspaceDoc } from './workspace'

/** Is this note keeping its AI to-dos sorted? Null: it can't (the server does it, and it can't read an encrypted note). */
export function sortedState(noteId: string): boolean | null {
  const n = noteDetails(noteId)
  if (!n || !isSyncConfigured() || n.sealedMeta || encryptedFolderOf(n, getWorkspace().folders)) return null
  return n.aiSort
}

/** Turn it on or off (see server/sortTodos.ts). */
export function keepSorted(noteId: string, on: boolean) {
  updateNote(workspaceDoc, noteId, { aiSort: on })
  showToast(on ? 'AI to-dos in this note stay sorted from now on. The one you’re in moves once you leave it.' : 'AI to-dos in this note stay where they are from now on')
}

export const SORTED_HINT = 'Waiting on you first, then working, ready (by priority and place in the queue), waiting for others, and finished. Your own to-dos keep their places.'
