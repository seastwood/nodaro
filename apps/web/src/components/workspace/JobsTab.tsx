import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowDown, ArrowUp, Check, Eye, GripVertical, Pause, Play } from 'lucide-react'
import { CommitBadge } from '../CommitBadge'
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
 *    then oldest first: core's compareQueue), then those waiting for other to-dos. Drag one by its grip (mouse or
 *    touch), or use ↑ / ↓ (or the arrow keys on the grip), to move it; it takes on its new neighbours' priority.
 *    ⏸ sets a pause point before one: runs stop there (one going finishes) until you tap Continue.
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

  const where = (t: QueueItem) => <span className="job-where">{t.title}</span>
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
  return (
    <div className="ws-jobs">
      <div className="ws-jobs-bar">
        <span>
          {runNow
            ? `Running: ${running.map((r) => r.name).join(', ')}`
            : held === 0
              ? 'Paused: nothing starts until you continue'
              : limited
                ? `Limit reached, continues ${time(limited)}`
              : view.upNext.length
                ? `${view.upNext.length} to-do${view.upNext.length === 1 ? '' : 's'} up next${held > 0 ? `, paused after #${held}` : ''}${spare ? `, ${spare.count} low priority waiting for spare limit${spare.from && spare.from > Date.now() ? ` (from ${time(spare.from)})` : ''}` : ''}`
                : 'Nothing waiting for AI here'}
        </span>
        <button className="text" disabled={starting || !view.upNext.length || held === 0} onClick={() => void start()} title="Start the automation that takes these now, instead of at its next look (once a minute)">
          <Play size={13} /> Start now
        </button>
      </div>

      {view.you.length > 0 && (
        <section className="ws-jobs-group you">
          <h3>Waiting on you · {view.you.length}</h3>
          <ul>
            {view.you.map((t) => (
              <li key={`${t.noteId}:${t.aiId}`} className="job-row" onClick={() => open(t)}>
                <span className={`ai-pill ${t.state === 'question' ? 'question' : 'needs'}`}>{t.state === 'question' ? 'Asks you' : 'For you'}</span>
                <div className="job-main">
                  <div className="job-text">{t.text || '(empty to-do)'}</div>
                  {t.note && <div className="job-sub strong">{t.note}</div>}
                  <div className="job-sub">
                    {where(t)}
                    <CommitBadge t={t} mode={here.commitMode} />
                  </div>
                </div>
                {t.state === 'needs' && (
                  <button className="icon" title="Mark it handled: you’ve done what it needed" aria-label="Mark it handled" onClick={(e) => (e.stopPropagation(), void handled(t))}>
                    <Check size={15} />
                  </button>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      {(runNow || view.working.length > 0) && (
        <section className="ws-jobs-group">
          <h3>Running now</h3>
          <ul>
            {running.map((r) => (
              <li key={r.id} className="job-row running" onClick={() => onWatch(r.session)} title="Watch its terminal">
                <span className="ai-pill working">Working</span>
                <div className="job-main">
                  <div className="job-text">{r.tasks?.[0] ?? r.why ?? r.name}</div>
                  <div className="job-sub">
                    {r.name} · {r.agent ?? 'Claude'} · {r.step ?? 'Working'} · since {time(r.since)}
                  </div>
                </div>
                <button className="icon" aria-label="Watch it work" title="Watch it work">
                  <Eye size={15} />
                </button>
              </li>
            ))}
            {view.working
              .filter((t) => !running.some((r) => r.refs?.includes(`${t.noteId}:${t.aiId}`)))
              .map((t) => (
                <li key={`${t.noteId}:${t.aiId}`} className="job-row running" onClick={() => open(t)}>
                  <span className="ai-pill working">Working</span>
                  <div className="job-main">
                    <div className="job-text">{t.text}</div>
                    <div className="job-sub">
                      {[t.by, t.note].filter(Boolean).join(' · ')} · {where(t)}
                    </div>
                  </div>
                </li>
              ))}
          </ul>
        </section>
      )}

      <section className="ws-jobs-group">
        <h3 title="In the order the next runs take them: priority first, then where you put them, then oldest first. Drag one by its grip to move it.">Up next{view.upNext.length + view.waiting.length ? ` · ${view.upNext.length + view.waiting.length}` : ''}</h3>
        {!view.upNext.length && !view.waiting.length ? (
          <p className="ws-jobs-empty">Nothing queued. Mark a to-do in this project’s notes Ready for AI and it shows up here.</p>
        ) : (
          <ol>
            {list.map((t, i) => {
              const r = refOf(t)
              return [
                t.pause && (
                  <li key={`pause:${r}`} className="job-pause">
                    <Pause size={13} />
                    <span>{held >= 0 && refOf(view.upNext[held]) === r ? 'Paused here: runs stop before this one' : 'Pause point'}</span>
                    <button className="text" onClick={() => void pause(t, false)} title="Remove the pause point and start the next run now">
                      <Play size={12} /> Continue
                    </button>
                  </li>
                ),
                <li
                  key={r}
                  ref={(el) => void (el ? rows.current.set(r, el) : rows.current.delete(r))}
                  className={`job-row${drag?.ref === r ? ' dragging' : ''}`}
                  onClick={() => open(t)}
                >
                  <button
                    className="job-grip"
                    aria-label="Drag to move it in the queue (or use the arrow keys)"
                    title="Drag to move it in the queue"
                    onClick={(e) => e.stopPropagation()}
                    onPointerDown={(e) => dragStart(e, t)}
                    onPointerMove={dragMove}
                    onPointerUp={dragEnd}
                    onPointerCancel={() => setDrag(null)}
                    onKeyDown={(e) => gripKey(e, t, i)}
                  >
                    <GripVertical size={14} />
                  </button>
                  <span className="job-n">{i + 1}</span>
                  <div className="job-main">
                    <div className="job-text">{t.text || '(empty to-do)'}</div>
                    <div className="job-sub">
                      {t.priority && <span className={`job-pri ${t.priority}`}>{t.priority === 'force' ? 'right away' : `${t.priority} priority`}</span>}
                      {t.ask && <span className="job-pri">question only</span>}
                      {where(t)}
                    </div>
                  </div>
                  <span className="job-move" onClick={(e) => e.stopPropagation()}>
                    {!t.pause && (
                      <button className="icon" title="Pause before this one: runs stop here until you continue" aria-label="Pause before this one" onClick={() => void pause(t, true)}>
                        <Pause size={14} />
                      </button>
                    )}
                    <button className="icon" disabled={i === 0} title="Move it up one" aria-label="Move it up" onClick={() => void move(t, i - 1)}>
                      <ArrowUp size={14} />
                    </button>
                    <button className="icon" disabled={i === list.length - 1} title="Move it down one" aria-label="Move it down" onClick={() => void move(t, i + 1)}>
                      <ArrowDown size={14} />
                    </button>
                  </span>
                </li>,
              ]
            })}
            {view.waiting.map((t) => (
              <li key={`${t.noteId}:${t.aiId}`} className="job-row waits" onClick={() => open(t)}>
                <span className="job-n">{view.number.get(`${t.noteId}:${t.aiId}`)}</span>
                <div className="job-main">
                  <div className="job-text">{t.text || '(empty to-do)'}</div>
                  <div className="job-sub">
                    After{' '}
                    {t.after
                      .map((a) => {
                        const x = [...view.upNext, ...view.waiting].find((y) => y.noteId === a.noteId && y.text === a.text)
                        const n = x && view.number.get(`${x.noteId}:${x.aiId}`)
                        return n ? `#${n}` : `“${a.text || 'a to-do'}”`
                      })
                      .join(', ')}{' '}
                    · {where(t)}
                  </div>
                </div>
              </li>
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
                <li key={`t:${f.t.noteId}:${f.t.aiId}`} className="job-row" onClick={() => open(f.t)}>
                  <span className={`ai-pill ${f.t.state === 'dropped' ? 'dropped' : f.t.state === 'needs' ? 'needs' : 'done'}`}>{f.t.state === 'dropped' ? 'Dropped' : f.t.state === 'needs' ? 'For you' : 'Done'}</span>
                  <div className="job-main">
                    <div className="job-text">{f.t.text || '(empty to-do)'}</div>
                    {f.t.summary && <div className="job-summary">{f.t.summary}</div>}
                    <div className="job-sub">
                      <span>
                        {time(f.at)}
                        {f.run?.ended ? ` · took ${took(f.run.at, f.run.ended)}` : ''}
                        {f.t.by ? ` · ${f.t.by}` : ''}
                      </span>
                      <CommitBadge t={f.t} mode={here.commitMode} />
                    </div>
                  </div>
                </li>
              ) : (
                <li key={`r:${f.run.id}`} className="job-row" onClick={() => f.run.tasks[0] && openRef(f.run.tasks[0].ref)}>
                  <span className={`ai-pill ${f.run.ok ? 'done' : f.run.limitUntil ? 'waiting' : 'dropped'}`}>{f.run.ok ? 'Run' : f.run.limitUntil ? 'Limit' : 'Failed'}</span>
                  <div className="job-main">
                    <div className="job-text">{f.run.tasks[0]?.text ?? `${f.run.automation}: ${f.run.why}`}</div>
                    {f.run.outcome && <div className="job-summary">{f.run.outcome}</div>}
                    <div className="job-sub">
                      {time(f.at)} · took {took(f.run.at, f.at)} · {f.run.automation}
                      {f.run.agent ? ` · ${f.run.agent}` : ''}
                    </div>
                  </div>
                </li>
              ),
            )}
          </ul>
        )}
      </section>
    </div>
  )
}
