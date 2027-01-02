import type { ReactNode } from 'react'
import { Clock, Play } from 'lucide-react'

/**
 * The top of an AI list (Tasks › AI and the Workspace's Jobs): how it's going on a line of its own, and under it its
 * two buttons, Start now and the way to what you saved for later. Both lists show the same one.
 */
export function QueueBar({
  className,
  tone,
  status,
  statusTitle,
  start,
  saved,
  onSaved,
}: {
  className: string
  /** the dot before the words: at work, on and looking, stopped (needs you), or nothing on */
  tone: 'running' | 'on' | 'stopped' | 'off'
  status: ReactNode
  statusTitle?: string
  start: { label: string; count?: number; title: string; disabled: boolean; onClick: () => void }
  /** how many are saved for later (none: no button) */
  saved: number
  onSaved: () => void
}) {
  return (
    <div className={`queue-bar ${className}`}>
      <div className={`queue-status ${tone}`} title={statusTitle}>
        <span className="queue-dot" aria-hidden />
        <span>{status}</span>
      </div>
      <div className="queue-acts">
        <button type="button" className="queue-btn main" disabled={start.disabled} onClick={start.onClick} title={start.title}>
          <Play size={14} aria-hidden /> {start.label}
          {Boolean(start.count) && <span className="queue-n"> {start.count}</span>}
        </button>
        {saved > 0 && (
          <button type="button" className="queue-btn later-jump" onClick={onSaved} title="Go to what you saved for later, further down">
            <Clock size={14} aria-hidden /> Saved for later <span className="queue-n">{saved}</span>
          </button>
        )}
      </div>
    </div>
  )
}

/** Names in a line, short: each once, the first two, and how many more there are. */
export function someNames(names: string[]): string {
  const shown = [...new Set(names)].slice(0, 2)
  const more = names.length - shown.length
  return more > 0 ? `${shown.join(', ')} and ${more} more` : shown.join(' and ')
}
