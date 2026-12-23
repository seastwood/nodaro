import { useEffect, useMemo, useRef, useState } from 'react'
import { Check, Eye, GripVertical, Pause, Play } from 'lucide-react'
import { CommitBadge } from '../CommitBadge'
import { JobMenu, JobRow } from './JobRow'
import { dropFromQueue, refreshAiQueue, useAiQueue, type QueueItem, type QueueRun } from '../../lib/aiQueue'
import { useRunningAutomations } from '../../lib/jobs'
import { apiUrl, authHeaders } from '../../lib/settings'
import { startNow } from '../../lib/aiStart'
import { openItem } from '../../lib/itemJump'
import { unlockedFolders } from '../../lib/workspace'

/**
 * Jobs: a project's AI work in one list, in order.
 *  - Waiting on you: an AI asked something, or finished and left you something to do.
 *  - Running now: the automation at work and its to-do, with its terminal.
 *  - Up next: the to-dos Ready for AI, numbered in the order its runs take them (priority, then where you put them,
 *    then oldest first: core's compareQueue), then those waiting for other to-dos. Drag one by its number (mouse
 *    or touch), use the arrow keys there, or its ⋯ menu, to move it; it takes on its new neighbours' priority.
 *    ⋯ also sets a pause point before one: runs stop there (one going finishes) until you tap Continue.
 *  - Finished: newest first – each to-do with what the AI wrote, when, how long it took, and where its changes went
 *    (pushed, committed but not pushed, or no commit). Runs that had no to-do (timed ones) are listed too.
 * Kept by the server (GET /api/ai-queue, see lib/aiQueue.ts).
 */

type Finished =
  | { kind: 'task'; at: number; t: QueueItem; run: QueueRun | null }
  | { kind: 'run'; at: number; run: QueueRun }

const time = (t: number) => {
  const d = new Date(t)
  const today = new Date().toDateString() === d.toDateString()
  return d.toLocaleString(undefined, today ? { hour: 'numeric', minute: '2-digit' } : { weekday: 'short', hour: 'numeric', minute: '2-digit' })
}
const took = (from: number, to: number) => {
  const m = Math.round((to - from) / 60_000)
  return m < 1 ? 'under a minute' : m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`
}

async function post(path: string, body: unknown) {
  const key = [...unlockedFolders.get().ids].join(',')
  const r = await fetch(apiUrl(`${path}?unlocked=${encodeURIComponent(key)}`), { method: 'POST', headers: { ...authHeaders(), 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  if (!r.ok) throw new Error(`the server said ${r.status}`)
}

export function JobsTab({ project, onWatch, onOpenNote }: { project: string; onWatch: (session: string) => void; onOpenNote: (id: string, find?: string) => void }) {
  const { q, error } = useAiQueue(10_000)
  const running = useRunningAutomations().filter((a) => a.projectId === project)
  const [starting, setStarting] = useState(false)
  // a drag in Up next: the one moved and where it would go (its index once taken out); then the order shown until the server has it
  const [drag, setDrag] = useState<{ ref: string; to: number } | null>(null)
  const [dropped, setDropped] = useState<string[] | null>(null)
  const rows = useRef(new Map<string, HTMLLIElement>())
  const [, tick] = useState(0)
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 30_000)
    return () => clearInterval(t)
  }, [])

  const here = q?.projects?.find((p) => p.id === project) ?? null
  const view = useMemo(() => {
    if (!q || !here) return null
    const notes = new Set(here.notes)
    const items = q.items.filter((t) => notes.has(t.noteId))
    const ref = (t: QueueItem) => `${t.noteId}:${t.aiId}`
    const byRef = new Map(items.map((t) => [ref(t), t]))
    // up next: in the order the runs take them; then any the server sorted but the runs don't list (your AI's ones)
    const next = here.next.map((r) => byRef.get(r)).filter((t): t is QueueItem => Boolean(t && t.state === 'queued'))
    const rest = items.filter((t) => t.state === 'queued' && !here.next.includes(ref(t)))
    let upNext = [...next, ...rest]
    // just moved: as dropped, until the queue comes back with it
    if (dropped) {
      const at = new Map(dropped.map((r, i) => [r, i]))
      upNext = [...upNext].sort((a, b) => (at.get(ref(a)) ?? 1e9) - (at.get(ref(b)) ?? 1e9))
    }
    const waiting = items.filter((t) => t.state === 'waiting')
    const number = new Map([...upNext, ...waiting].map((t, i) => [ref(t), i + 1]))
    // finished: to-dos (with the run that did them, for how long), and runs with no to-do of their own
    const runOf = new Map<string, QueueRun>()
    for (const r of here.runs) for (const t of r.tasks) if (!runOf.has(t.ref)) runOf.set(t.ref, r)
    const finished: Finished[] = items
      .filter((t) => t.state === 'done' || t.state === 'dropped' || (t.state === 'needs' && t.at))
      .map((t) => ({ kind: 'task' as const, at: t.at ?? 0, t, run: runOf.get(ref(t)) ?? null }))
    const shown = new Set(finished.map((f) => (f.kind === 'task' ? ref(f.t) : '')))
    for (const r of here.runs) {
      if (r.ended === null) continue
      // a run whose to-dos are listed already isn't listed again
      if (r.tasks.length && r.tasks.every((t) => shown.has(t.ref))) continue
      finished.push({ kind: 'run', at: r.ended, run: r })
    }
    finished.sort((a, b) => b.at - a.at)
    return {
      you: items.filter((t) => t.state === 'question' || t.state === 'needs'),
      working: items.filter((t) => t.state === 'working'),
      upNext,
      waiting,
      number,
      finished: finished.slice(0, 40),
    }
  }, [q, here, dropped])
  // the queue came back from the server (with the move in it): stop holding the dropped order
  useEffect(() => setDropped(null), [q])

  const start = async () => {
    setStarting(true)
    await startNow()
    setStarting(false)
    void refreshAiQueue()
    setTimeout(() => void refreshAiQueue(), 4_000)
  }
  const handled = async (t: QueueItem) => {
    dropFromQueue(t.noteId, t.aiId)
    await post('/api/ai-queue/handled', { noteId: t.noteId, aiId: t.aiId }).catch(() => {})
    void refreshAiQueue()
  }
  const refOf = (t: QueueItem) => `${t.noteId}:${t.aiId}`
  const move = async (t: QueueItem, to: number) => {
    if (!view) return
    const refs = view.upNext.map(refOf)
    const from = refs.indexOf(refOf(t))
    if (from < 0 || to === from || to < 0 || to >= refs.length) return
    const next = refs.filter((r) => r !== refOf(t))
    next.splice(to, 0, refOf(t))
    setDropped(next)
    await post('/api/ai-queue/reorder', { refs, ref: refOf(t), to }).catch(() => setDropped(null))
    void refreshAiQueue()
  }
  const pause = async (t: QueueItem, on: boolean) => {
    await post('/api/ai-queue/pause', { noteId: t.noteId, aiId: t.aiId, pause: on }).catch(() => {})
    void refreshAiQueue()
    if (!on) setTimeout(() => void refreshAiQueue(), 4_000)
  }
  // dragging by the grip: pointer events, so a finger works as well as a mouse
  const dragStart = (e: React.PointerEvent, t: QueueItem) => {
    if (e.button !== 0) return
    e.preventDefault()
    e.stopPropagation()
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    setDrag({ ref: refOf(t), to: view?.upNext.findIndex((x) => refOf(x) === refOf(t)) ?? 0 })
  }
  const dragMove = (e: React.PointerEvent) => {
    if (!drag || !view) return
    // where it goes: past the middle of how many of the other rows
    let to = 0
    for (const x of view.upNext) {
      if (refOf(x) === drag.ref) continue
      const r = rows.current.get(refOf(x))?.getBoundingClientRect()
      if (r && e.clientY > r.top + r.height / 2) to++
    }
    if (to !== drag.to) setDrag({ ...drag, to })
  }
  const dragEnd = () => {
    if (!drag || !view) return
    const t = view.upNext.find((x) => refOf(x) === drag.ref)
    setDrag(null)
    if (t) void move(t, drag.to)
  }
  const gripKey = (e: React.KeyboardEvent, t: QueueItem, i: number) => {
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault()
      void move(t, e.key === 'ArrowUp' ? i - 1 : i + 1)
    }
  }
  const open = (t: QueueItem) => void openItem(t.noteId, t.aiId, { open: onOpenNote })
  const openRef = (r: string) => void openItem(r.split(':')[0], r.split(':')[1], { open: onOpenNote })

  if (error && !q) return <p className="ws-empty">{error}</p>
  if (!q) return <p className="ws-empty">Looking at the queue…</p>
  if (!here || !view) return <p className="ws-empty">Your server is older than this app: update it to see this project’s jobs.</p>

  const where = (t: QueueItem) => <span className="wjob-where">{t.title}</span>
  const runNow = running.length > 0
  // Up next as shown: while dragging, the moved one where it would land
  const list = (() => {
    if (!drag) return view.upNext
    const moved = view.upNext.find((t) => refOf(t) === drag.ref)
    if (!moved) return view.upNext
    const rest = view.upNext.filter((t) => t !== moved)
    return [...rest.slice(0, drag.to), moved, ...rest.slice(drag.to)]
  })()
  // Claude's limit is reached: the next run starts by itself then
  const limited = here.limitUntil && here.limitUntil > Date.now() ? here.limitUntil : null
  // low-priority ones wait for spare limit (the automation's “Low priority on spare limit”)
  const spare = here.spareWait
  // the first pause point (where runs stop)
  const held = view.upNext.findIndex((t) => t.pause)
  const status = runNow
    ? `Running: ${running.map((r) => r.name).join(', ')}`
    : held === 0
      ? 'Paused: nothing starts until you continue'
      : limited
        ? `Limit reached, continues ${time(limited)}`
        : view.upNext.length
          ? `${view.upNext.length} to-do${view.upNext.length === 1 ? '' : 's'} up next${held > 0 ? `, paused after #${held}` : ''}${spare ? `, ${spare.count} low priority waiting for spare limit${spare.from && spare.from > Date.now() ? ` (from ${time(spare.from)})` : ''}` : ''}`
          : 'Nothing waiting for AI here'
  const queued = view.upNext.length + view.waiting.length
  return (
    <div className="ws-jobs">
      <div className="ws-jobs-bar">
        <span>{status}</span>
        <button className="ws-jobs-start" disabled={starting || !view.upNext.length || held === 0} onClick={() => void start()} title="Start the automation that takes these now, instead of at its next look (once a minute)">
          <Play size={13} /> Start now
        </button>
      </div>

      {view.you.length > 0 && (
        <section className="ws-jobs-group you">
          <h3>Waiting on you · {view.you.length}</h3>
          <ul>
            {view.you.map((t) => (
              <JobRow
                key={refOf(t)}
                text={t.text}
                note={t.note}
                strongNote
                onOpen={() => open(t)}
                pill={<span className={`ai-pill ${t.state === 'question' ? 'question' : 'needs'}`}>{t.state === 'question' ? 'Asks you' : 'For you'}</span>}
                meta={
                  <>
                    {where(t)}
                    <CommitBadge t={t} mode={here.commitMode} />
                  </>
                }
                action={
                  t.state === 'needs' && (
                    <button className="icon" title="Mark it handled: you’ve done what it needed" aria-label="Mark it handled" onClick={(e) => (e.stopPropagation(), void handled(t))}>
                      <Check size={16} />
                    </button>
                  )
                }
              />
            ))}
          </ul>
        </section>
      )}

      {(runNow || view.working.length > 0) && (
        <section className="ws-jobs-group">
          <h3>Running now</h3>
          <ul>
            {running.map((r) => (
              <JobRow
                key={r.id}
                text={r.tasks?.[0] ?? r.why ?? r.name}
                title="Watch its terminal"
                onOpen={() => onWatch(r.session)}
                pill={<span className="ai-pill working">Working</span>}
                meta={
                  <span>
                    {r.name} · {r.agent ?? 'Claude'} · {r.step ?? 'Working'} · since {time(r.since)}
                  </span>
                }
                action={
                  <button className="icon" aria-label="Watch it work" title="Watch it work">
                    <Eye size={16} />
                  </button>
                }
              />
            ))}
            {view.working
              .filter((t) => !running.some((r) => r.refs?.includes(refOf(t))))
              .map((t) => (
                <JobRow
                  key={refOf(t)}
                  text={t.text}
                  onOpen={() => open(t)}
                  pill={<span className="ai-pill working">Working</span>}
                  meta={
                    <>
                      {(t.by || t.note) && <span>{[t.by, t.note].filter(Boolean).join(' · ')}</span>}
                      {where(t)}
                    </>
                  }
                />
              ))}
          </ul>
        </section>
      )}

      <section className="ws-jobs-group">
        <h3 title="In the order the next runs take them: priority first, then where you put them, then oldest first. Drag one by its number to move it.">Up next{queued ? ` · ${queued}` : ''}</h3>
        {!queued ? (
          <p className="ws-jobs-empty">Nothing queued. Mark a to-do in this project’s notes Ready for AI and it shows up here.</p>
        ) : (
          <ol>
            {list.map((t, i) => {
              const r = refOf(t)
              return [
                t.pause && (
                  <li key={`pause:${r}`} className="wjob-pause">
                    <span>
                      <Pause size={12} /> {held >= 0 && refOf(view.upNext[held]) === r ? 'Runs stop here' : 'Pause point'}
                    </span>
                    <button onClick={() => void pause(t, false)} title="Remove the pause point and start the next run now">
                      <Play size={12} /> Continue
                    </button>
                  </li>
                ),
                <JobRow
                  key={r}
                  rowRef={(el) => void (el ? rows.current.set(r, el) : rows.current.delete(r))}
                  className={drag?.ref === r ? 'dragging' : ''}
                  text={t.text}
                  onOpen={() => open(t)}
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
                      {t.priority && <span className={`wjob-pri ${t.priority}`}>{t.priority === 'force' ? 'Right away' : t.priority === 'high' ? 'High priority' : 'Low priority'}</span>}
                      {t.ask && <span className="wjob-pri">Question only</span>}
                      {where(t)}
                    </>
                  }
                  action={<JobMenu first={i === 0} last={i === list.length - 1} paused={Boolean(t.pause)} onPause={(on) => void pause(t, on)} onMove={(by) => void move(t, i + by)} />}
                />,
              ]
            })}
            {view.waiting.map((t) => (
              <JobRow
                key={refOf(t)}
                className="waits"
                text={t.text}
                onOpen={() => open(t)}
                lead={
                  <span className="wjob-handle">
                    <span className="wjob-n">{view.number.get(refOf(t))}</span>
                  </span>
                }
                meta={
                  <>
                    <span>
                      After{' '}
                      {t.after
                        .map((a) => {
                          const x = [...view.upNext, ...view.waiting].find((y) => y.noteId === a.noteId && y.text === a.text)
                          const n = x && view.number.get(refOf(x))
                          return n ? `#${n}` : `“${a.text || 'a to-do'}”`
                        })
                        .join(', ')}
                    </span>
                    {where(t)}
                  </>
                }
              />
            ))}
          </ol>
        )}
      </section>

      <section className="ws-jobs-group">
        <h3 title="Newest first: the to-dos AI finished in the last day, and this project’s automation runs">Finished</h3>
        {!view.finished.length ? (
          <p className="ws-jobs-empty">Nothing finished lately.</p>
        ) : (
          <ul>
            {view.finished.map((f) =>
              f.kind === 'task' ? (
                <JobRow
                  key={`t:${refOf(f.t)}`}
                  text={f.t.text}
                  note={f.t.summary}
                  onOpen={() => open(f.t)}
                  pill={<span className={`ai-pill ${f.t.state === 'dropped' ? 'dropped' : f.t.state === 'needs' ? 'needs' : 'done'}`}>{f.t.state === 'dropped' ? 'Dropped' : f.t.state === 'needs' ? 'For you' : 'Done'}</span>}
                  meta={
                    <>
                      <span>
                        {time(f.at)}
                        {f.run?.ended ? ` · took ${took(f.run.at, f.run.ended)}` : ''}
                        {f.t.by ? ` · ${f.t.by}` : ''}
                      </span>
                      <CommitBadge t={f.t} mode={here.commitMode} />
                    </>
                  }
                />
              ) : (
                <JobRow
                  key={`r:${f.run.id}`}
                  text={f.run.tasks[0]?.text ?? `${f.run.automation}: ${f.run.why}`}
                  note={f.run.outcome}
                  onOpen={f.run.tasks[0] && (() => openRef(f.run.tasks[0].ref))}
                  pill={<span className={`ai-pill ${f.run.ok ? 'done' : f.run.limitUntil ? 'waiting' : 'dropped'}`}>{f.run.ok ? 'Run' : f.run.limitUntil ? 'Limit' : 'Failed'}</span>}
                  meta={
                    <span>
                      {time(f.at)} · took {took(f.run.at, f.at)} · {f.run.automation}
                      {f.run.agent ? ` · ${f.run.agent}` : ''}
                    </span>
                  }
                />
              ),
            )}
          </ul>
        )}
      </section>
    </div>
  )
}
