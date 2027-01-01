import { useMemo } from 'react'
import { hasTimeline, listFolders, projectsOf, updateFolder, type FolderData } from '@nodaro/core'
import { Store } from './store'
import { showToast } from './toast'
import { useWorkspace, workspaceDoc } from './workspace'

/** What the board shows: one note's to-dos, or a folder's (with its subfolders). */
export type BoardTarget = ({ noteId: string } | { folderId: string }) & {
  /** the flow of only what's related to one to-do ("noteId:aiId") or made from a note ("noteId"), wherever it is */
  related?: string
}

/** Ways to see the same to-dos: as cards in columns, as bars from their start to their due date, or by what waits for what. */
export type BoardView = 'board' | 'timeline' | 'flow'

/** The open board, timeline or flow (components/ProjectView.tsx), if any. */
export const board = new Store<{ target: BoardTarget | null; view: BoardView }>({ target: null, view: 'board' })
export const openBoard = (target: BoardTarget, view: BoardView = 'board') => board.set({ target, view })
export const closeBoard = () => board.set({ target: null })

/** The tree a to-do is part of: what it was made from, what was made from it, and what waits for what. */
export const openRelated = (noteId: string, aiId?: string) => openBoard({ noteId, related: aiId ? `${noteId}:${aiId}` : noteId }, 'flow')

/** The nearest project a folder is in (itself, when it's one), or null: only projects have a board. */
export function useProjectOf(folderId: string | null | undefined): FolderData | null {
  const { folders } = useWorkspace()
  return useMemo(() => projectsOf(folders, folderId)[0] ?? null, [folders, folderId])
}

/** Is this folder in a project that uses a timeline? */
export function useHasTimeline(folderId: string | null | undefined): boolean {
  const { folders } = useWorkspace()
  return useMemo(() => hasTimeline(folders, folderId), [folders, folderId])
}

/** Give a project (and its subfolders) a timeline, or not any more (dates and links stay on the to-dos). */
export function setTimeline(folderId: string, on: boolean) {
  const f = listFolders(workspaceDoc).find((x) => x.id === folderId)
  if (!f?.project) return
  const { timeline: _was, ...rest } = f.project
  updateFolder(workspaceDoc, folderId, { project: { ...rest, ...(on ? { timeline: true } : {}) } })
  if (!on) showToast('Timeline off – the dates and links stay on the to-dos')
}

/** Make a folder a project, or stop it being one (its columns, and where its to-dos are, are kept). */
export function setProject(folderId: string, on: boolean) {
  const f = listFolders(workspaceDoc).find((x) => x.id === folderId)
  if (!f) return
  // a project inside another starts with that one's columns, so its cards stay where they were
  const columns = f.project?.columns ?? projectsOf(listFolders(workspaceDoc), f.parentId)[0]?.project?.columns
  updateFolder(workspaceDoc, folderId, { project: { ...(columns ? { columns } : {}), ...(f.project?.timeline ? { timeline: true } : {}), ...(on ? {} : { off: true }) } })
  if (!on) showToast('Not a project any more – its to-dos stay as they are, and its columns come back if you make it one again')
}
