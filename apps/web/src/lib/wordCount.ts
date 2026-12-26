import { useEffect, useMemo } from 'react'
import { countingOf, updateFolder, updateNote, type FolderData, type WordCounting } from '@nodaro/core'
import { closedParts, useOrderedBy, useReadingOrder } from './readOrder'
import { wordsOf, wordsStore } from './search'
import { Store, useStore } from './store'
import { unlockedFolders, useWorkspace, workspaceDoc } from './workspace'

/**
 * Word counts, with a goal: for a note, and for all the notes of a folder read in order. Hidden until
 * switched on (kept on the note or folder, core/writing.ts). Each note's count is kept by the search
 * index as the note changes (lib/search.ts); notes it hasn't counted yet are opened once, here.
 */
export type CountTarget = { kind: 'folder' | 'note'; id: string }
/** The window for a count and its goal (components/WordGoal.tsx), if it's open. */
export const countSettings = new Store<{ of: CountTarget | null }>({ of: null })
export const openCount = (of: CountTarget | null) => countSettings.set({ of })

export function setCounting(of: CountTarget, words: WordCounting) {
  if (of.kind === 'folder') updateFolder(workspaceDoc, of.id, { words })
  else updateNote(workspaceDoc, of.id, { words })
}

/** notes gone through already: one that still has no count is empty, or can't be opened */
const tried = new Store<{ ids: ReadonlySet<string> }>({ ids: new Set() })
const underway = new Set<string>()
unlockedFolders.subscribe(() => tried.set({ ids: new Set() }))
function countMissing(ids: string[]) {
  const left = ids.filter((id) => !underway.has(id))
  if (!left.length) return
  for (const id of left) underway.add(id)
  void import('./studyCards')
    .then((m) => m.countNotes(left, (id) => wordsOf(id) !== undefined))
    .catch(() => undefined)
    .then(() => {
      for (const id of left) underway.delete(id)
      tried.set((t) => ({ ids: new Set([...t.ids, ...left]) }))
    })
}

export interface FolderCount {
  folder: FolderData
  words: number
  /** for the whole folder; a part of it has none */
  goal: number | null
  /** some notes are still being counted */
  counting: boolean
  /** locked parts, not in the count */
  closed: number
}

/** The words of a folder read in order (or a part of it), when it shows its count. */
export function useFolderCount(folderId: string | null | undefined): FolderCount | null {
  const root = useOrderedBy(folderId)
  const on = countingOf(root)
  const entries = useReadingOrder(on ? folderId : null)
  const { n } = useStore(wordsStore, (s) => s)
  const done = useStore(tried, (s) => s.ids)
  const notes = useMemo(() => entries.flatMap((e) => (e.kind === 'note' ? [e.note.id] : [])), [entries])
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const missing = useMemo(() => notes.filter((id) => wordsOf(id) === undefined && !done.has(id)), [notes, n, done])
  const todo = missing.join()
  useEffect(() => {
    if (!todo) return
    // (notes just being opened, or arriving, count themselves)
    const t = setTimeout(() => countMissing(todo.split(',')), 1500)
    return () => clearTimeout(t)
  }, [todo])
  if (!root || !on) return null
  return { folder: root, words: notes.reduce((sum, id) => sum + (wordsOf(id) ?? 0), 0), goal: folderId === root.id ? on.goal : null, counting: missing.length > 0, closed: closedParts(entries) }
}

/** What to show with a note: its own words (switched on for it, or its folder), and its folder's. */
export function useNoteCount(noteId: string, folderId: string | null): { words: number; goal: number | null; own: boolean; folder: FolderCount | null } | null {
  const ws = useWorkspace()
  const note = ws.allNotes.find((x) => x.id === noteId)
  const root = useOrderedBy(folderId)
  const folder = useFolderCount(root?.id)
  useStore(wordsStore, (s) => s.n)
  const own = countingOf(note)
  if (!own && !folder) return null
  return { words: wordsOf(noteId) ?? 0, goal: own?.goal ?? null, own: Boolean(own), folder }
}

export const inWords = (n: number) => `${n.toLocaleString()} word${n === 1 ? '' : 's'}`
/** “1,200 of 50,000 words”, or without a goal “1,200 words” */
export const progress = (words: number, goal: number | null) => (goal ? `${words.toLocaleString()} of ${inWords(goal)}` : inWords(words))
