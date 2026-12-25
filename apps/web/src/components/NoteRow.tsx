import { Check } from 'lucide-react'
import { row } from '../lib/keyboardNav'

interface Props {
  id: string
  className: string
  /** what a screen reader calls it */
  label: string
  selecting: boolean
  selected: boolean
  draggable: boolean
  /** a to-do picked up by its ⋯ button can be dropped here (lib/todoGrab.ts) */
  todoDrop?: string
  onClick: (e: React.MouseEvent) => void
  children: React.ReactNode
  liProps?: React.LiHTMLAttributes<HTMLLIElement>
}

/**
 * A note in the list. Pin, move and delete are in its ⋯ menu – a sideways swipe on the list moves
 * the panels, not the row. In select mode it shows a tick circle. Its list is a grid: what's in it
 * (`children`) is in gridcells.
 */
export function NoteRow({ className, label, selecting, selected, draggable, todoDrop, onClick, children, liProps }: Props) {
  return (
    <li {...liProps} {...row('note', { role: 'row', label, selected: selecting ? selected : undefined })} aria-current={/\bactive\b/.test(className) || undefined} className={`${className} swipe-row${selected ? ' selected' : ''}`} draggable={draggable} data-todo-drop={todoDrop} onClick={onClick}>
      <div className="swipe-content">
        {selecting && (
          <span className={`select-tick${selected ? ' on' : ''}`} aria-hidden="true">
            {selected && <Check size={13} strokeWidth={3} />}
          </span>
        )}
        <div className="swipe-body">{children}</div>
      </div>
    </li>
  )
}
