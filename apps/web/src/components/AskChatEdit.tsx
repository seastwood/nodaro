// The Ask chat (AskChat.tsx): a change your AI made to the note, to revert, reapply or look over.
import { useEffect, useState } from 'react'
import { Diff, Redo2, PencilLine, RotateCcw, Loader2 } from 'lucide-react'
import { type EditChange } from './AskHistory'
import { api } from '../lib/api'
import { showToast } from '../lib/toast'

/** A change's Markdown as it looks in the note: checkboxes and round checks for "- [ ] ", no list markers. */
function readable(md: string): string {
  let plain = false
  return md
    .split('\n')
    .flatMap((line) => {
      if (/^\s*<!--\s*list\s*-->\s*$/.test(line)) return (plain = true), []
      if (!/^\s*- \[[ xX]\] /.test(line) && line.trim()) plain = false
      return [line.replace(/^(\s*)- \[( |x|X)\] /, (_m, sp: string, x: string) => `${sp}${x === ' ' ? (plain ? '○' : '☐') : plain ? '◉' : '☑'} `)]
    })
    .join('\n')
}

/**
 * A change your AI made to the note ("Edit"): Revert takes it back and Reapply puts it back – flip
 * between them to compare – and "Show changes" sets out what it took out and put in.
 */
export function EditDone({ answer, job, changed, reverted: was, changes = [] }: { answer: string; job: string; changed: number; reverted: boolean; changes?: EditChange[] }) {
  const [reverted, setReverted] = useState(was)
  const [busy, setBusy] = useState(false)
  const [showing, setShowing] = useState(false)
  useEffect(() => setReverted(was), [was])
  const flip = async () => {
    setBusy(true)
    try {
      await api('POST', `/api/ask/edit/${job}/${reverted ? 'reapply' : 'revert'}`)
      showToast(reverted ? 'The change is back' : 'Put back as it was')
      setReverted(!reverted)
    } catch (e) {
      showToast((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className={`ask-edit-done${reverted ? ' reverted' : ''}`}>
      <p>
        <PencilLine size={14} /> {answer}
      </p>
      {changed > 0 && (
        <div className="ask-edit-actions">
          {changes.length > 0 && (
            <button className="text" onClick={() => setShowing(!showing)} aria-expanded={showing}>
              <Diff size={14} /> {showing ? 'Hide changes' : 'Show changes'}
            </button>
          )}
          <button className="text ask-revert" onClick={() => void flip()} disabled={busy} title={reverted ? 'Put the change back' : 'Put the note back as it was'}>
            {busy ? <Loader2 size={14} className="spin" /> : reverted ? <Redo2 size={14} /> : <RotateCcw size={14} />} {reverted ? 'Reapply' : 'Revert'}
          </button>
        </div>
      )}
      {reverted && changed > 0 && <span className="hint ask-edit-state">Reverted – the note is as it was before.</span>}
      {showing && (
        <div className="ask-edit-diff">
          {changes.map((c, i) => (
            <div key={i} className="ask-edit-change">
              {c.before && (
                <div className="ask-edit-before">
                  <span className="ask-edit-label">Before</span>
                  <pre>{readable(c.before)}</pre>
                </div>
              )}
              {c.after && (
                <div className="ask-edit-after">
                  <span className="ask-edit-label">After</span>
                  <pre>{readable(c.after)}</pre>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
