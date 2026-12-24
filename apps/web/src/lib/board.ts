import { useMemo } from 'react'
import { listFolders, projectsOf, updateFolder, type FolderData } from '@nodaro/core'
import { Store } from './store'
import { showToast } from './toast'
import { useWorkspace, workspaceDoc } from './workspace'

/** What the board shows: one note's to-dos, or a folder's (with its subfolders). */
export type BoardTarget = { noteId: string } | { folderId: string }

/** The open board (components/Board.tsx), if any. */
export const board = new Store<{ target: BoardTarget | null }>({ target: null })
export const openBoard = (target: BoardTarget) => board.set({ target })
export const closeBoard = () => board.set({ target: null })

/** The nearest project a folder is in (itself, when it's one), or null: only projects have a board. */
export function useProjectOf(folderId: string | null | undefined): FolderData | null {
  const { folders } = useWorkspace()
  return useMemo(() => projectsOf(folders, folderId)[0] ?? null, [folders, folderId])
}

/** Make a folder a project, or stop it being one (its columns, and where its to-dos are, are kept). */
export function setProject(folderId: string, on: boolean) {
  const f = listFolders(workspaceDoc).find((x) => x.id === folderId)
  if (!f) return
  // a project inside another starts with that one's columns, so its cards stay where they were
  const columns = f.project?.columns ?? projectsOf(listFolders(workspaceDoc), f.parentId)[0]?.project?.columns
  updateFolder(workspaceDoc, folderId, { project: { ...(columns ? { columns } : {}), ...(on ? {} : { off: true }) } })
  if (!on) showToast('Not a project any more – its to-dos stay as they are, and its columns come back if you make it one again')
}
