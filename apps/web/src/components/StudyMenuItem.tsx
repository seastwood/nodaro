import { Layers } from 'lucide-react'
import { openStudy, useDueCards } from '../lib/studyCount'

/** In a folder's ⋯ menu, when there are flash cards in it: study what's due. */
export function StudyMenuItem({ folderId, onDone }: { folderId: string; onDone: () => void }) {
  const { decks, due } = useDueCards(folderId)
  if (!decks) return null
  return (
    <button onClick={() => (onDone(), openStudy(folderId))} title="The cards that are due in every deck in this folder and its subfolders">
      <Layers size={14} /> Study flash cards{due ? ` (${due} due)` : ''}
    </button>
  )
}
