import { useEffect, useState } from 'react'
import { ChevronLeft } from 'lucide-react'

/**
 * In place of a note that isn't open yet. Usually that's over at once, so it's blank at first;
 * then it says so, and later offers a way out. `onBack`: phones, where the note
 * fills the screen; `onShowNotes`: a computer with the lists hidden.
 */
export function NoteOpening({ onBack, onShowNotes }: { onBack?: () => void; onShowNotes?: () => void }) {
  const [stage, setStage] = useState<'blank' | 'opening' | 'stuck'>('blank')
  useEffect(() => {
    const a = setTimeout(() => setStage('opening'), 600)
    const b = setTimeout(() => setStage('stuck'), 10_000)
    return () => {
      clearTimeout(a)
      clearTimeout(b)
    }
  }, [])
  if (stage === 'blank') return <div className="note-opening" />
  return (
    <div className="note-opening">
      {onBack && (
        <div className="note-opening-bar">
          <button className="icon" onClick={onBack} aria-label="Back">
            <ChevronLeft size={22} />
          </button>
        </div>
      )}
      <div className="note-opening-text" role="status">
        {stage === 'opening' ? (
          <p>Opening this note…</p>
        ) : (
          <>
            <p>This note is taking too long to open. If you use a server, check that you’re connected. Then try again, or close Nodaro completely and open it again.</p>
            <button className="primary" onClick={() => location.reload()}>
              Try again
            </button>
          </>
        )}
        {onShowNotes && (
          <button className="text" onClick={onShowNotes}>
            Show notes
          </button>
        )}
      </div>
    </div>
  )
}
