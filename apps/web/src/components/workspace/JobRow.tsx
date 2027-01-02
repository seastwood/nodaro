import { useId, useRef, useState, type ReactNode, type Ref } from 'react'
import { row } from '../../lib/keyboardNav'
import { ArrowDown, ArrowUp, ArrowUpToLine, Check, FastForward, MoreHorizontal, Pause, Play } from 'lucide-react'
import { Popover } from '../Popover'
import { PriorityMark } from '../PriorityMark'
import { PRIORITIES, levelOf } from '../../lib/priority'

/**
 * One job in a list: what it is gets the width (up to two lines), with one quiet line of details under it.
 * `lead` is a narrow column on the left (the number in the queue), `action` one button on the right.
 */
export function JobRow({
  text,
  note,
  strongNote = false,
  pill,
  meta,
  lead,
  action,
  foot,
  className = '',
  title,
  onOpen,
  rowRef,
}: {
  text: string
  /** what the AI wrote or asks */
  note?: string | null
  /** the note is for you to act on: not faded */
  strongNote?: boolean
  /** its state, at the start of the details line */
  pill?: ReactNode
  meta?: ReactNode
  lead?: ReactNode
  action?: ReactNode
  /** its buttons, in words, under everything else */
  foot?: ReactNode
  className?: string
  title?: string
  onOpen?: () => void
  rowRef?: Ref<HTMLLIElement>
}) {
  const id = useId()
  return (
    // (its list is a grid)
    <li ref={rowRef} {...(onOpen ? row() : {})} role="row" aria-labelledby={`${id}t ${id}m`} className={`wjob${onOpen ? ' opens' : ''} ${className}`.trimEnd()} title={title} onClick={onOpen}>
      {lead && (
        <span role="gridcell" className="cell">
          {lead}
        </span>
      )}
      <div className="wjob-main" role="gridcell">
        <div className="wjob-text" id={`${id}t`}>{text || '(empty to-do)'}</div>
        {note && <div className={`wjob-note${strongNote ? ' strong' : ''}`}>{note}</div>}
        <div className="wjob-meta" id={`${id}m`}>
          {pill}
          {meta}
        </div>
        {foot && (
          <div className="wjob-foot" onClick={(e) => e.stopPropagation()}>
            {foot}
          </div>
        )}
      </div>
      {action && (
        <span role="gridcell" className="cell">
          {action}
        </span>
      )}
    </li>
  )
}

/** The ⋯ of a job that waits for others: start it without waiting. */
export function WaitMenu({ menuClass = '', onStart }: { menuClass?: string; onStart: () => void }) {
  const btn = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  return (
    <span className="wjob-menu" onClick={(e) => e.stopPropagation()}>
      <button ref={btn} className="icon" aria-label="Start this job without waiting" title="Start without waiting" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        <MoreHorizontal size={17} />
      </button>
      {open && (
        <Popover anchorRef={btn} align="right" className={menuClass} onClose={() => setOpen(false)}>
          <button role="menuitem" onClick={onStart}>
            <FastForward size={15} /> Don’t wait: it can start now
          </button>
        </Popover>
      )}
    </span>
  )
}

/** The ⋯ of a job in Up next: its priority, pause before it, move it. */
export function JobMenu({
  first,
  last,
  paused,
  priority,
  menuClass = '',
  onPause,
  onMove,
  onTop,
  onPriority,
  through,
  onThrough,
}: {
  first: boolean
  last: boolean
  paused: boolean
  priority: string | null
  /** "ws-pop": the Workspace's dark look */
  menuClass?: string
  onPause: (on: boolean) => void
  onMove: (by: -1 | 1) => void
  onTop: () => void
  onPriority: (p: 'force' | 'high' | 'low' | null) => void
  /** while everything is paused: whether this one runs all the same (undefined: nothing is paused) */
  through?: boolean
  onThrough?: (on: boolean) => void
}) {
  const btn = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  return (
    // the menu is a portal, but React passes its clicks up to the row
    <span className="wjob-menu" onClick={(e) => e.stopPropagation()}>
      <button ref={btn} className="icon" aria-label="Priority, pause or move this job" title="Priority, pause or move" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        <MoreHorizontal size={17} />
      </button>
      {open && (
        <Popover anchorRef={btn} align="right" className={menuClass} onClose={() => setOpen(false)}>
          {through !== undefined && (
            <>
              <button role="menuitem" onClick={() => (setOpen(false), onThrough?.(!through))}>
                {through ? <Pause size={15} /> : <Play size={15} />} {through ? 'Hold it with the rest' : 'Run during the pause'}
              </button>
              <div className="menu-sep" />
            </>
          )}
          <div className="menu-label">Priority</div>
          {PRIORITIES.map((p) => (
            <button key={p.level} role="menuitemradio" aria-checked={levelOf(priority) === p.level} title={p.hint} onClick={() => levelOf(priority) !== p.level && onPriority(p.value)}>
              <PriorityMark priority={p.value} silent /> {p.name}
              {levelOf(priority) === p.level && <Check size={15} className="menu-tick" />}
            </button>
          ))}
          <div className="menu-sep" />
          <button role="menuitem" disabled={first} onClick={onTop}>
            <ArrowUpToLine size={15} /> Move to the top
          </button>
          <button role="menuitem" disabled={first} onClick={() => onMove(-1)}>
            <ArrowUp size={15} /> Move up
          </button>
          <button role="menuitem" disabled={last} onClick={() => onMove(1)}>
            <ArrowDown size={15} /> Move down
          </button>
          <div className="menu-sep" />
          <button role="menuitem" onClick={() => onPause(!paused)}>
            {paused ? <Play size={15} /> : <Pause size={15} />} {paused ? 'Remove the pause and continue' : 'Pause before this'}
          </button>
        </Popover>
      )}
    </span>
  )
}
