import { useMemo } from 'react'
import { orderedBy, readingOrder, setOrdered, type FolderData, type NoteData, type OrderEntry } from '@nodaro/core'
import { useFolderAccess } from './folderLock'
import { Store } from './store'
import { showToast } from './toast'
import { getWorkspace, useWorkspace, workspaceDoc } from './workspace'

/**
 * Notes read in order (core/order.ts). This part loads when the app starts: printing and exporting
 * them are in readOrderExport.ts, which brings in the editor's document code.
 */

/** The folder being read (components/ReadThrough.tsx), if any; `at`: the note to start at. */
export const reading = new Store<{ folderId: string | null; at: string | null }>({ folderId: null, at: null })
/** where you were in each folder, until the app closes */
export const lastRead = new Map<string, string>()
export const openReading = (folderId: string, at: string | null = null) => reading.set({ folderId, at: at ?? lastRead.get(folderId) ?? null })
export const closeReading = () => reading.set({ folderId: null, at: null })

/** The folder read in order that this one is part of (itself or one it's in), or null. */
export function useOrderedBy(folderId: string | null | undefined): FolderData | null {
  const { folders } = useWorkspace()
  return useMemo(() => orderedBy(folders, folderId), [folders, folderId])
}

/** What's in a folder in reading order: locked parts are listed, closed. */
export function useReadingOrder(folderId: string | null | undefined): OrderEntry[] {
  const ws = useWorkspace()
  const access = useFolderAccess()
  // (read in the archive: with what's archived in it)
  const inArchive = Boolean(folderId && ws.archivedFolderIds.has(folderId))
  return useMemo(() => (folderId && !access.lockedFolder(folderId) ? readingOrder(inArchive ? ws.folders : ws.activeFolders, inArchive ? ws.openNotes : ws.notes, folderId, (id) => Boolean(access.lockedFolder(id))) : []), [ws, inArchive, access, folderId])
}

export function switchOrdered(folderId: string, on: boolean) {
  const undo = setOrdered(workspaceDoc, folderId, on, getWorkspace().allNotes)
  showToast(on ? 'Its notes are numbered now. Drag them into order, or use Move up and Move down in a note’s ⋯ menu.' : 'Not read in order any more. The notes stay where they are.', undo)
}

const notesOf = (entries: OrderEntry[]) => entries.filter((e): e is OrderEntry & { kind: 'note' } => e.kind === 'note')
export const closedParts = (entries: OrderEntry[]) => entries.filter((e) => e.kind === 'folder' && e.closed).length

/** The notes before and after this one, in the folder that's read in order. */
export function useNeighbours(noteId: string, folderId: string | null) {
  const root = useOrderedBy(folderId)
  const entries = useReadingOrder(root?.id)
  return useMemo((): { root: FolderData; at: number; total: number; before?: NoteData; after?: NoteData } | null => {
    const notes = notesOf(entries)
    const i = notes.findIndex((e) => e.note.id === noteId)
    return root && i >= 0 ? { root, at: i + 1, total: notes.length, before: notes[i - 1]?.note, after: notes[i + 1]?.note } : null
  }, [root, entries, noteId])
}
