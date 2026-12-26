import { useState } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import { MAX_GOAL, countingOf, wordGoal } from '@nodaro/core'
import { openCount, setCounting, type CountTarget } from '../lib/wordCount'
import { useWorkspace } from '../lib/workspace'

/** Show or hide the word count of a note or a folder read in order, and its goal. */
export function WordGoal({ of }: { of: CountTarget }) {
  const ws = useWorkspace()
  const folder = of.kind === 'folder' ? ws.folders.find((f) => f.id === of.id) : undefined
  const target = folder ?? (of.kind === 'note' ? ws.allNotes.find((n) => n.id === of.id) : undefined)
  const on = Boolean(countingOf(target))
  const [goal, setGoal] = useState(() => String(wordGoal(target?.words?.goal) ?? ''))
  if (!target) return null
  const close = () => openCount(null)
  const save = (off: boolean) => {
    const g = wordGoal(goal)
    setCounting(of, { ...(g ? { goal: g } : {}), ...(off ? { off } : {}) })
    close()
  }
  return createPortal(
    <div className="dialog-backdrop" onClick={close}>
      <form className="dialog word-goal" role="dialog" aria-label="Word count" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.key === 'Escape' && close()} onSubmit={(e) => (e.preventDefault(), save(false))}>
        <header>
          <h2>Word count</h2>
          <button type="button" className="icon" onClick={close} aria-label="Close">
            <X size={20} />
          </button>
        </header>
        <p className="hint">
          {folder ? `For all the notes in “${folder.name}”, and each note in it.` : 'For this note.'} It counts what you typed, titles too; not handwriting, recordings, code or flash cards.
        </p>
        <label>
          Goal in words (optional)
          <input type="number" inputMode="numeric" min={1} max={MAX_GOAL} step={1} autoFocus value={goal} placeholder={folder ? '50000' : '1000'} onChange={(e) => setGoal(e.target.value)} />
        </label>
        <div className="row">
          {on && (
            <button type="button" onClick={() => save(true)}>
              Hide the count
            </button>
          )}
          <button type="button" onClick={close}>
            Cancel
          </button>
          <button type="submit" className="primary">
            {on ? 'Save' : 'Show the count'}
          </button>
        </div>
      </form>
    </div>,
    document.body,
  )
}
