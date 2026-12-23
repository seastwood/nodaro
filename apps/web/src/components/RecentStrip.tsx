import { useState } from 'react'
import { ChevronDown, ChevronUp, FileText, History } from 'lucide-react'
import { openInNewTab } from '../lib/noteTabs'
import { colorProps } from '../lib/folderLook'
import { useRecentNotes } from '../lib/recentNotes'
import { safeLocalGet, safeLocalSet } from '../lib/store'
import { useWorkspace } from '../lib/workspace'

/** a phone shows the first three (note-list.css) */
const SHOWN = 5
const KEY = 'nodaro.recentClosed'

/**
 * The few notes you had open before this one, to go back and forth between them: at the foot of
 * the notes list, or in a row under its title on a phone. The heading folds it away.
 */
export function RecentStrip({ noteId, onOpen }: { noteId: string | null; onOpen: (id: string) => void }) {
  const ws = useWorkspace()
  const ids = useRecentNotes()
  const [closed, setClosed] = useState(() => safeLocalGet<boolean>(KEY, false))
  const notes = ids
    .filter((id) => id !== noteId)
    .map((id) => ws.notes.find((n) => n.id === id && !n.trashedAt && !ws.lockedNoteIds.has(id)))
    .filter((n): n is NonNullable<typeof n> => Boolean(n))
    .slice(0, SHOWN)
  if (!notes.length) return null
  const toggle = () => {
    setClosed(!closed)
    safeLocalSet(KEY, !closed)
  }
  return (
    <nav className={`recent-strip${closed ? ' closed' : ''}`} aria-label="Recent notes">
      <button type="button" className="recent-strip-head" onClick={toggle} aria-expanded={!closed} title={closed ? 'Show recent notes' : 'Hide recent notes'}>
        <History size={14} />
        <span>Recent</span>
        {closed ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
      </button>
      {!closed && (
        <div className="recent-strip-notes">
          {notes.map((n) => (
            <button
              key={n.id}
              type="button"
              className="recent-strip-note"
              title={n.title || 'New Note'}
              onClick={() => onOpen(n.id)}
              // middle click: in a new tab, as in the list
              onAuxClick={(e) => e.button === 1 && (e.preventDefault(), openInNewTab(n.id))}
            >
              <FileText size={14} />
              <span {...colorProps(n.titleColor ?? n.color)}>{n.title || 'New Note'}</span>
            </button>
          ))}
        </div>
      )}
    </nav>
  )
}
