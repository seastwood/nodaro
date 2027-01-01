import { useEffect, useState } from 'react'
import { Mic, Square } from 'lucide-react'
import { stopRecording, useRecording } from '../lib/recorder'
import { useWorkspace } from '../lib/workspace'

/**
 * A recording keeps going when you leave its note: this shows it (and stops
 * it) from anywhere – also when the note's folder locks while it's open. Tapping it goes back to
 * the note.
 */
export function RecordingPill({ shownNoteId, onOpen }: { shownNoteId: string | null; onOpen: (id: string) => void }) {
  const active = useRecording()
  const ws = useWorkspace()
  const [, tick] = useState(0)
  useEffect(() => {
    if (!active) return
    const t = setInterval(() => tick((n) => n + 1), 1000)
    return () => clearInterval(t)
  }, [active])
  if (!active || active.noteId === shownNoteId) return null
  const secs = Math.max(0, Math.floor((Date.now() - active.startedAt) / 1000))
  // (a locked folder's notes aren't in `notes`: no title then)
  const note = ws.openNotes.find((n) => n.id === active.noteId)
  const title = note ? note.title || 'Untitled' : 'Locked note'
  return (
    <div className="recording-pill" role="status">
      <button className="recording-pill-open" onClick={() => onOpen(active.noteId)} title="Go to the note">
        <Mic size={15} className="rec-dot" />
        <span className="recording-pill-text">
          Recording {Math.floor(secs / 60)}:{String(secs % 60).padStart(2, '0')} · {title}
        </span>
      </button>
      <button className="recording-pill-stop" onClick={() => void stopRecording()} aria-label="Stop recording">
        <Square size={14} /> Stop
      </button>
    </div>
  )
}
