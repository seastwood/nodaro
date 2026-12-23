import { useEffect, type ReactNode } from 'react'
import { X } from 'lucide-react'

/**
 * A warning in the Workspace: one slim line under the top bar (never more than
 * one at a time, see ProjectWarnings), with one button for the fix and one to
 * close it. Longer steps go in a WsSheet over the Workspace, which scrolls, so
 * they never push the files and terminals down.
 */
export function WsWarning({ icon, text, children, onClose }: { icon: ReactNode; text: string; children: ReactNode; onClose: () => void }) {
  return (
    <div className="ws-warn" role="status">
      {icon}
      <span className="ws-warn-text" title={text}>
        {text}
      </span>
      {children}
      <button className="icon" onClick={onClose} aria-label="Close the warning">
        <X size={16} />
      </button>
    </div>
  )
}

export function WsSheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    document.addEventListener('keydown', key)
    return () => document.removeEventListener('keydown', key)
  }, [onClose])
  return (
    <div className="ws-sheet-back" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="ws-sheet" role="dialog" aria-label={title}>
        <div className="ws-sheet-head">
          <h3>{title}</h3>
          <button className="icon" onClick={onClose} aria-label="Close">
            <X size={18} />
          </button>
        </div>
        {children}
      </div>
    </div>
  )
}
