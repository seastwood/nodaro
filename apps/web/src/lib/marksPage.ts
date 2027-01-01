import { useMemo } from 'react'
import { useFeature } from './features'
import { marksOf, marksStore } from './search'
import { Store, useStore } from './store'
import { useWorkspace } from './workspace'

/**
 * Whether the Highlights & words page is open, and how much there is for it. On its own, as the app has
 * it from the start: the page (components/MarksPage.tsx) and what reads the notes (lib/marks.ts) load with it.
 */
export type MarksTab = 'highlights' | 'words'
export const marksPage = new Store<{ open: boolean; tab: MarksTab }>({ open: false, tab: 'highlights' })
export const showMarks = (tab?: MarksTab) => marksPage.set((s) => ({ open: true, tab: tab ?? s.tab }))
export const closeMarks = () => {
  if (marksPage.get().open) marksPage.set((s) => ({ ...s, open: false }))
}

/** Goes up when a note's saved words were changed from outside the page (lib/words.ts), which reads that note again. */
export const wordsChanged = new Store<{ noteId: string; n: number }>({ noteId: '', n: 0 })
export const tellWords = (noteId: string) => wordsChanged.set((s) => ({ noteId, n: s.n + 1 }))

/** How many highlights and saved words (while there are flash cards) your notes have, of the notes counted so far. */
export function useMarkCount(): number {
  const withWords = useFeature('flashcards')
  const { notes } = useWorkspace()
  const seen = useStore(marksStore, (s) => s.n)
  return useMemo(
    () => notes.reduce((n, x) => n + (x.trashedAt || x.template ? 0 : (marksOf(x.id)?.[0] ?? 0) + (withWords ? (marksOf(x.id)?.[1] ?? 0) : 0)), 0),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [notes, seen, withWords],
  )
}
