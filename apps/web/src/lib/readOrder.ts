import { useMemo } from 'react'
import { noteDocName, orderedBy, readingOrder, setOrdered, type FolderData, type NoteData, type OrderEntry } from '@nodaro/core'
import { useFolderAccess } from './folderLock'
import { exportBundle, noteBundle, safeFileName, type NoteBundle } from './noteBundle'
import { documentHtml, noteContent, noteSection, printHtml, splitTitle } from './printNote'
import { sectionMarkdown } from './sectionMarkdown'
import { Store } from './store'
import { sync } from './sync'
import { showToast } from './toast'
import { getWorkspace, useWorkspace, workspaceDoc } from './workspace'

/** Notes read in order (core/order.ts): the page they're read on, and handing them over as one document. */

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
  return useMemo(() => (folderId && !access.lockedFolder(folderId) ? readingOrder(ws.folders, ws.notes, folderId, (id) => Boolean(access.lockedFolder(id))) : []), [ws.folders, ws.notes, access, folderId])
}

export function switchOrdered(folderId: string, on: boolean) {
  const undo = setOrdered(workspaceDoc, folderId, on, getWorkspace().allNotes)
  showToast(on ? 'Its notes are numbered now. Drag them into order, or use Move up and Move down in a note’s ⋯ menu.' : 'Not read in order any more. The notes stay where they are.', undo)
}

/** A note's document, brought up to date with the server first (another device may have changed it; offline: as it is here). */
export async function withNote<T>(noteId: string, use: (doc: Parameters<typeof noteContent>[0]) => Promise<T>): Promise<T> {
  const { handle, close } = sync.open(noteDocName(noteId))
  try {
    await handle.loaded
    await handle.settle(5000)
    return await use(handle.doc)
  } finally {
    close()
  }
}

const notesOf = (entries: OrderEntry[]) => entries.filter((e): e is OrderEntry & { kind: 'note' } => e.kind === 'note')
export const closedParts = (entries: OrderEntry[]) => entries.filter((e) => e.kind === 'folder' && e.closed).length

/** Print everything as one document (or a PDF). `onStep`: how many notes are done. */
export async function printInOrder(title: string, entries: OrderEntry[], onStep: (done: number) => void) {
  const sections: Parameters<typeof documentHtml>[1] = []
  let done = 0
  for (const e of entries) {
    if (e.kind === 'folder') {
      if (!e.closed) sections.push({ title: e.folder.name, depth: e.depth })
      continue
    }
    const s = await withNote(e.note.id, (doc) => noteSection(doc, e.note.title || 'Untitled', 'paper'))
    sections.push({ ...s, depth: e.depth })
    onStep(++done)
  }
  await printHtml(documentHtml(title, sections), title)
}

/** Everything as one Markdown file, with its pictures and files beside it. */
export async function exportInOrder(title: string, entries: OrderEntry[], onStep: (done: number) => void) {
  const all: NoteBundle = { title: safeFileName(title), md: `# ${title}\n`, files: [], missing: 0 }
  let done = 0
  for (const e of entries) {
    if (e.kind === 'folder') {
      if (!e.closed) all.md += `\n${'#'.repeat(Math.min(6, e.depth + 2))} ${e.folder.name}\n`
      continue
    }
    const { titled, b } = await withNote(e.note.id, async (doc) => ({
      titled: Boolean(splitTitle(noteContent(doc)).title),
      b: await noteBundle(e.note.id, e.note.title, { prefix: `${e.number}-` }),
    }))
    all.md += `\n${sectionMarkdown(b.md, titled, e.note.title || 'Untitled', e.depth + 2)}\n`
    all.files.push(...b.files)
    all.missing += b.missing
    onStep(++done)
  }
  return exportBundle(all)
}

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
