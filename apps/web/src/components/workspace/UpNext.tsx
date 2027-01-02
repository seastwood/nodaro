import { useEffect, useRef, useState, type ReactNode } from 'react'
import { GripVertical, Pause, Play } from 'lucide-react'
import { JobMenu, JobRow, WaitMenu } from './JobRow'
import { waitText } from './HeldUp'
import { PriorityMark } from '../PriorityMark'
import { isForYou, postQueue, refOf, refreshAfterChange, refreshAiQueue, unblock, type QueueItem } from '../../lib/aiQueue'
import { priorityName } from '../../lib/priority'
import { startNow } from '../../lib/aiStart'
import { showToast } from '../../lib/toast'

/**
 * A queue's to-dos in order, numbered, each with its priority's symbol: the Workspace's Jobs and Tasks › AI.
 * Drag one by its number (mouse or touch), use the arrow keys there, or its ⋯ menu, to move it; it takes on its new
 * neighbours' priority (and says so). ⋯ also sets its priority, and a pause point before it: runs stop there (one
 * going finishes) until you tap Continue. While everything is paused (Pause all),
 * ⋯ lets one run all the same. Those waiting for other to-dos come last, each saying
 * what it comes down to (you, or AI's work), with Don't wait in its ⋯.
 */
export function UpNext({
  upNext: fromServer,
  waiting,
  onOpen,
  where,
  menuClass,
  pausedAll,
}: {
  upNext: QueueItem[]
  waiting: QueueItem[]
  onOpen: (t: QueueItem) => void
  /** which note it's in */
  where: (t: QueueItem) => ReactNode
  menuClass?: string
  /** "Pause all" is on: the to-dos let through all the same (aiIds) */
  pausedAll?: { through: string[] } | null
}) {
  // the one being dragged and where it would go (its index once taken out); then the order shown until the server has it
  const [drag, setDrag] = useState<{ ref: string; to: number } | null>(null)
  const [dropped, setDropped] = useState<string[] | null>(null)
  const rows = useRef(new Map<string, HTMLLIElement>())
  useEffect(() => setDropped(null), [fromServer])

  let upNext = fromServer
  if (dropped) {
    const at = new Map(dropped.map((r, i) => [r, i]))
    upNext = [...fromServer].sort((a, b) => (at.get(refOf(a)) ?? 1e9) - (at.get(refOf(b)) ?? 1e9))
  }
  const failed = (e: unknown) => showToast(`Couldn’t change the queue: ${(e as Error).message}`)

  const move = async (t: QueueItem, to: number) => {
    const refs = upNext.map(refOf)
    const from = refs.indexOf(refOf(t))
    if (from < 0 || to === from || to < 0 || to >= refs.length) return
    const next = refs.filter((r) => r !== refOf(t))
    next.splice(to, 0, refOf(t))
    setDropped(next)
    try {
      // (older servers don't say the priority it took on)
      const r = await postQueue<{ priority?: string | null }>('reorder', { refs, ref: refOf(t), to })
      if (r.priority !== undefined && r.priority !== t.priority) showToast(`Moved – now ${priorityName(r.priority).toLowerCase()} priority${upNext.some((x) => x !== t && x.priority === 'force' && next.indexOf(refOf(x)) > to) ? ': only Force goes before Force' : ', like the ones around it'}`)
    } catch (e) {
      setDropped(null)
      failed(e)
    }
    void refreshAiQueue()
  }
  const pause = async (t: QueueItem, on: boolean) => {
    await postQueue('pause', { noteId: t.noteId, aiId: t.aiId, pause: on }).catch(failed)
    void refreshAiQueue()
    if (!on) setTimeout(() => void refreshAiQueue(), 4_000)
  }
  const setPriority = async (t: QueueItem, priority: QueueItem['priority']) => {
    try {
      await postQueue('priority', { noteId: t.noteId, aiId: t.aiId, priority })
      // forced: started right away, like from its card in the note
      if (priority === 'force' && !t.yourAi) await startNow()
    } catch (e) {
      failed(e)
    }
    void refreshAiQueue()
  }

  const letThrough = async (t: QueueItem, on: boolean) => {
    await postQueue('through', { noteId: t.noteId, aiId: t.aiId, through: on }).catch(failed)
    void refreshAiQueue()
    if (on) setTimeout(() => void refreshAiQueue(), 4_000)
  }

  const startAnyway = async (t: QueueItem) => {
    await unblock(t, 'start').catch(failed)
    void refreshAfterChange()
  }

  // dragging by the grip: pointer events, so a finger works as well as a mouse
  const dragStart = (e: React.PointerEvent, t: QueueItem) => {
    if (e.button !== 0) return
    e.preventDefault()
    e.stopPropagation()
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    setDrag({ ref: refOf(t), to: upNext.findIndex((x) => refOf(x) === refOf(t)) })
  }
  const dragMove = (e: React.PointerEvent) => {
    if (!drag) return
    // where it goes: past the middle of how many of the other rows
    let to = 0
    for (const x of upNext) {
      if (refOf(x) === drag.ref) continue
      const r = rows.current.get(refOf(x))?.getBoundingClientRect()
      if (r && e.clientY > r.top + r.height / 2) to++
    }
    if (to !== drag.to) setDrag({ ...drag, to })
  }
  const dragEnd = () => {
    if (!drag) return
    const t = upNext.find((x) => refOf(x) === drag.ref)
    setDrag(null)
    if (t) void move(t, drag.to)
  }
  const gripKey = (e: React.KeyboardEvent, t: QueueItem, i: number) => {
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return
    e.preventDefault()
    void move(t, e.key === 'ArrowUp' ? i - 1 : i + 1)
  }

  // as shown: while dragging, the moved one where it would land
  const moved = drag && upNext.find((t) => refOf(t) === drag.ref)
  const rest = upNext.filter((t) => t !== moved)
  const list = drag && moved ? [...rest.slice(0, drag.to), moved, ...rest.slice(drag.to)] : upNext
  // the first pause point is where runs stop
  const held = upNext.find((t) => t.pause)
  const number = new Map([...upNext, ...waiting].map((t, i) => [refOf(t), i + 1]))
  return (
    <ol role="grid" aria-label="Up next">
      {list.map((t, i) => {
        const r = refOf(t)
        return [
          t.pause && (
            <li key={`pause:${r}`} className="wjob-pause" role="row">
              <span role="gridcell">
                <Pause size={12} /> {held === t ? 'Runs stop here' : 'Pause point'}
              </span>
              <div role="gridcell" className="cell">
                <button onClick={() => void pause(t, false)} title="Remove the pause point and start the next run now">
                  <Play size={12} /> Continue
                </button>
              </div>
            </li>
          ),
          <JobRow
            key={r}
            rowRef={(el) => void (el ? rows.current.set(r, el) : rows.current.delete(r))}
            className={drag?.ref === r ? 'dragging' : ''}
            text={t.text}
            onOpen={() => onOpen(t)}
            lead={
              <button
                className={`wjob-handle${i === 0 ? ' first' : ''}`}
                aria-label={`Number ${i + 1}: drag to move it in the queue (or use the arrow keys)`}
                title="Drag to move it in the queue"
                onClick={(e) => e.stopPropagation()}
                onPointerDown={(e) => dragStart(e, t)}
                onPointerMove={dragMove}
                onPointerUp={dragEnd}
                onPointerCancel={() => setDrag(null)}
                onKeyDown={(e) => gripKey(e, t, i)}
              >
                <GripVertical size={14} />
                <span className="wjob-n">{i + 1}</span>
              </button>
            }
            meta={
              <>
                <span className="wjob-pri">
                  <PriorityMark priority={t.priority} size={14} silent={Boolean(t.priority)} />
                  {t.priority && priorityName(t.priority)}
                </span>
                {pausedAll?.through.includes(t.aiId) && <span className="wjob-tag">Runs during the pause</span>}
                {t.ask && <span className="wjob-tag">Question only</span>}
                {t.yourAi && <span className="wjob-tag">Your AI</span>}
                {t.model && !t.yourAi && <span className="wjob-tag">{/^[a-z]+$/.test(t.model) ? t.model[0].toUpperCase() + t.model.slice(1) : t.model}</span>}
                {where(t)}
              </>
            }
            action={
              <JobMenu
                first={i === 0}
                last={i === list.length - 1}
                paused={Boolean(t.pause)}
                priority={t.priority}
                menuClass={menuClass}
                onPause={(on) => void pause(t, on)}
                through={pausedAll ? pausedAll.through.includes(t.aiId) : undefined}
                onThrough={(on) => void letThrough(t, on)}
                onMove={(by) => void move(t, i + by)}
                onTop={() => void move(t, 0)}
                onPriority={(p) => void setPriority(t, p)}
              />
            }
          />,
        ]
      })}
      {waiting.map((t) => {
        const why = waitText(t, (ref) => number.get(ref))
        return (
        <JobRow
          key={refOf(t)}
          className="waits"
          text={t.text}
          onOpen={() => onOpen(t)}
          lead={
            <span className="wjob-handle">
              <span className="wjob-n">{number.get(refOf(t))}</span>
            </span>
          }
          meta={
            <>
              {t.priority && (
                <span className="wjob-pri">
                  <PriorityMark priority={t.priority} size={14} silent />
                  {priorityName(t.priority)}
                </span>
              )}
              <span>
                After{' '}
                {t.after
                  .map((a) => {
                    const x = [...upNext, ...waiting].find((y) => y.noteId === a.noteId && y.text === a.text)
                    const n = x && number.get(refOf(x))
                    return n ? `#${n}` : `“${a.text || 'a to-do'}”`
                  })
                  .join(', ')}
              </span>
              {why && <span className={t.why?.some(isForYou) ? 'wjob-held' : undefined}>{why}</span>}
              {where(t)}
            </>
          }
          action={<WaitMenu menuClass={menuClass} onStart={() => void startAnyway(t)} />}
        />
        )
      })}
    </ol>
  )
}
