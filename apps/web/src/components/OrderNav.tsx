import { ChevronLeft, ChevronRight } from 'lucide-react'
import { openReading, useNeighbours } from '../lib/readOrder'

/** Under a note that's part of a folder read in order: the note before it, the one after, and the whole. */
export function OrderNav({ noteId, folderId, onOpen }: { noteId: string; folderId: string | null; onOpen: (id: string) => void }) {
  const n = useNeighbours(noteId, folderId)
  if (!n) return null
  return (
    <nav className="order-nav" aria-label={`Notes in “${n.root.name}”`}>
      {n.before ? (
        <button onClick={() => onOpen(n.before!.id)} title={`Before this: ${n.before.title || 'Untitled'}`}>
          <ChevronLeft size={16} aria-hidden /> <span>{n.before.title || 'Untitled'}</span>
        </button>
      ) : (
        <i />
      )}
      <button className="order-nav-whole" onClick={() => openReading(n.root.id, noteId)} title={`Read “${n.root.name}” as one page, from here`}>
        {n.at} of {n.total}
      </button>
      {n.after ? (
        <button className="order-nav-next" onClick={() => onOpen(n.after!.id)} title={`Next: ${n.after.title || 'Untitled'}`}>
          <span>{n.after.title || 'Untitled'}</span> <ChevronRight size={16} aria-hidden />
        </button>
      ) : (
        <i />
      )}
    </nav>
  )
}
