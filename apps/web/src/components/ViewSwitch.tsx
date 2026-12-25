import { ChartGantt, SquareKanban, Workflow } from 'lucide-react'
import { openBoard, useHasTimeline, type BoardTarget, type BoardView } from '../lib/board'

const VIEWS = [
  { id: 'board', label: 'Board', icon: SquareKanban },
  { id: 'flow', label: 'Flow', icon: Workflow },
  { id: 'timeline', label: 'Timeline', icon: ChartGantt },
] as const satisfies readonly { id: BoardView; label: string; icon: typeof ChartGantt }[]

/** Between the ways to see a project's to-dos (a timeline only when it has one). */
export function ViewSwitch({ target, view, folderId }: { target: BoardTarget; view: BoardView; folderId: string | null | undefined }) {
  const timeline = useHasTimeline(folderId)
  return (
    <div className="segmented view-switch" role="group" aria-label="View">
      {VIEWS.filter((v) => v.id !== 'timeline' || timeline).map(({ id, label, icon: Icon }) => (
        <button key={id} className={id === view ? 'on' : ''} aria-pressed={id === view} title={label} aria-label={label} onClick={() => openBoard(target, id)}>
          <Icon size={16} aria-hidden /> <span>{label}</span>
        </button>
      ))}
    </div>
  )
}
