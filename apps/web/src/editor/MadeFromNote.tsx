import { Workflow } from 'lucide-react'
import { openRelated } from '../lib/board'
import { relatedStore, relatedText } from '../lib/related'
import { useStore } from '../lib/store'

/** Over a note that AI made to-dos from (a plan): how many, and how far they are. Opens them as a tree. */
export function MadeFromNote({ noteId }: { noteId: string }) {
  const r = useStore(relatedStore, (s) => s.by[noteId])
  if (!r?.made) return null
  return (
    <button type="button" className="ai-waited ai-related note-related" onClick={() => openRelated(noteId)} title="See them as a tree, with how each is going">
      <Workflow aria-hidden /> {relatedText(r, 'this note')}
    </button>
  )
}
