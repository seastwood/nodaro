import { ChartGantt, SquareKanban } from 'lucide-react'
import { openBoard, useHasTimeline, type BoardTarget, type BoardView } from '../lib/board'

const VIEWS = [
  { id: 'board', label: 'Board', icon: SquareKanban },
  { id: 'timeline', label: 'Timeline', icon: ChartGantt },
] as const satisfies readonly { id: BoardView; label: string; icon: typeof ChartGantt }[]

/** Between the ways to see a project's to-dos, when it has more than the board. */
export function ViewSwitch({ target, view, folderId }: { target: BoardTarget; view: BoardView; folderId: string | null | undefined }) {
  if (!useHasTimeline(folderId)) return null
  return (
    <div className="segmented view-switch" role="group" aria-label="View">
      {VIEWS.map(({ id, label, icon: Icon }) => (
        <button key={id} className={id === view ? 'on' : ''} aria-pressed={id === view} title={label} onClick={() => openBoard(target, id)}>
          <Icon size={16} aria-hidden /> <span>{label}</span>
        </button>
      ))}
    </div>
  )
}
