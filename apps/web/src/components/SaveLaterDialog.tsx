import { useState } from 'react'
import { createPortal } from 'react-dom'
import { MAX_LATER_WHY } from '@nodaro/core'

/** Save something that's over to you for later: why it can't be done yet, if you like. Over the Workspace too. */
export function SaveLaterDialog({ text, why: had = '', onSave, onClose }: { text: string; why?: string; onSave: (why: string) => void; onClose: () => void }) {
  const [why, setWhy] = useState(had)
  return createPortal(
    // (a portal's clicks and keys still reach the row or list it was opened from)
    <div className="dialog-backdrop over-ws" onClick={(e) => (e.stopPropagation(), onClose())} onPointerDown={(e) => e.stopPropagation()}>
      <form
        className="dialog save-later"
        role="dialog"
        aria-modal="true"
        aria-label="Save for later"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          e.stopPropagation()
          if (e.key === 'Escape') onClose()
        }}
        onSubmit={(e) => {
          e.preventDefault()
          e.stopPropagation()
          onSave(why.replace(/\s+/g, ' ').trim())
          onClose()
        }}
      >
        <h2>Save for later</h2>
        {text && <p className="save-later-what">{text}</p>}
        <label className="save-note-field">
          <span>
            What is it waiting for? <span className="hint">(optional)</span>
          </span>
          <input value={why} maxLength={MAX_LATER_WHY} placeholder="Needs a paid account, say" onChange={(e) => setWhy(e.target.value)} autoFocus />
        </label>
        <div className="row">
          <button type="submit" className="primary">
            Save for later
          </button>
          <button type="button" onClick={onClose}>
            Cancel
          </button>
        </div>
      </form>
    </div>,
    document.body,
  )
}
