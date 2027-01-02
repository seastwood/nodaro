import { useState } from 'react'
import { setLinkDrag } from '../lib/noteDrag'
import { ChevronDown, ChevronUp, History } from 'lucide-react'
import { openInNewTab } from '../lib/noteTabs'
import { TintText } from '../lib/folderLook'
import { useRecentNotes } from '../lib/recentNotes'
import { safeLocalGet, safeLocalSet } from '../lib/store'
import { useWorkspace } from '../lib/workspace'
import { NoteIcon, isBook } from './NoteIcon'

/** a short window shows the first three (note-list.css) */
const SHOWN = 5
const KEY = 'nodaro.recentClosed'

/**
 * The few notes you had open before this one, to go back and forth between them: a card of its
 * own at the foot of the notes list (phones have them on the Search screen instead). Each names
 * its folder, as they come from all over. The heading folds it away.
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
  const folderName = (id: string | null) => ws.folders.find((f) => f.id === id && !f.trashedAt)?.name
  const toggle = () => {
    setClosed(!closed)
    safeLocalSet(KEY, !closed)
  }
  return (
    <nav className={`recent-strip${closed ? ' closed' : ''}`} aria-label="Recently opened notes">
      <button type="button" className="recent-strip-head" onClick={toggle} aria-expanded={!closed} title={closed ? 'Show recently opened notes' : 'Hide recently opened notes'}>
        <History size={14} />
        <span>Recently opened</span>
        {closed ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
      </button>
      {!closed && (
        <div className="recent-strip-notes">
          {notes.map((n) => {
            return (
              <button
                key={n.id}
                type="button"
                className="recent-strip-note"
                title={[n.title || 'New Note', folderName(n.folderId)].filter(Boolean).join(' — ')}
                onClick={() => onOpen(n.id)}
                draggable
                onDragStart={(e) => setLinkDrag(e, n.id)}
                // middle click: in a new tab, as in the list
                onAuxClick={(e) => e.button === 1 && (e.preventDefault(), openInNewTab(n.id))}
              >
                {isBook(n) && <NoteIcon note={n} size={14} className="recent-strip-book" aria-label="Book" />}
                <span className="recent-strip-title">
                  <TintText color={n.titleColor ?? n.color}>{n.title || 'New Note'}</TintText>
                </span>
                {folderName(n.folderId) && <span className="recent-strip-folder">{folderName(n.folderId)}</span>}
              </button>
            )
          })}
        </div>
      )}
    </nav>
  )
}
