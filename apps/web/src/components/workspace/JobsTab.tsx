import { useEffect, useMemo, useState } from 'react'
import { ArrowDown, ArrowUp, Check, Eye, Play } from 'lucide-react'
import { CommitBadge } from '../CommitBadge'
import { dropFromQueue, refreshAiQueue, useAiQueue, type QueueItem, type QueueRun } from '../../lib/aiQueue'
import { useRunningAutomations } from '../../lib/jobs'
import { apiUrl, authHeaders } from '../../lib/settings'
import { startNow } from '../../lib/aiStart'
import { findTextFor } from '../../lib/findText'
import { unlockedFolders } from '../../lib/workspace'

/**
 * Jobs: a project's AI work in one list, in order.
 *  - Waiting on you: an AI asked something, or finished and left you something to do.
 *  - Running now: the automation at work and its to-do, with its terminal.
 *  - Up next: the to-dos Ready for AI, numbered in the order its runs take them (priority, then where they are in
 *    the notes), then those waiting for other to-dos. ↑ / ↓ make one high or low priority.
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
    const upNext = [...next, ...rest]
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
  }, [q, here])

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
  const priority = async (t: QueueItem, p: 'high' | 'low' | null) => {
    await post('/api/ai-queue/priority', { noteId: t.noteId, aiId: t.aiId, priority: p }).catch(() => {})
    void refreshAiQueue()
  }
  const open = (t: QueueItem) => onOpenNote(t.noteId, findTextFor(t.text))
  const openRef = (r: string, text: string) => onOpenNote(r.split(':')[0], findTextFor(text))

  if (error && !q) return <p className="ws-empty">{error}</p>
  if (!q) return <p className="ws-empty">Looking at the queue…</p>
  if (!here || !view) return <p className="ws-empty">Your server is older than this app: update it to see this project’s jobs.</p>

  const where = (t: QueueItem) => <span className="job-where">{t.title}</span>
  const runNow = running.length > 0
  return (
    <div className="ws-jobs">
      <div className="ws-jobs-bar">
        <span>
          {runNow
            ? `Running: ${running.map((r) => r.name).join(', ')}`
            : view.upNext.length
              ? `${view.upNext.length} to-do${view.upNext.length === 1 ? '' : 's'} up next`
              : 'Nothing waiting for AI here'}
        </span>
        <button className="text" disabled={starting || !view.upNext.length} onClick={() => void start()} title="Start the automation that takes these now, instead of at its next look (once a minute)">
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
        <h3 title="In the order the next runs take them: priority first, then where they are in the notes">Up next{view.upNext.length + view.waiting.length ? ` · ${view.upNext.length + view.waiting.length}` : ''}</h3>
        {!view.upNext.length && !view.waiting.length ? (
          <p className="ws-jobs-empty">Nothing queued. Mark a to-do in this project’s notes Ready for AI and it shows up here.</p>
        ) : (
          <ol>
            {view.upNext.map((t, i) => (
              <li key={`${t.noteId}:${t.aiId}`} className="job-row" onClick={() => open(t)}>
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
                  <button
                    className="icon"
                    disabled={t.priority === 'high' || t.priority === 'force'}
                    title={t.priority === 'low' ? 'Back to normal priority' : 'High priority: ahead of the normal ones'}
                    aria-label="Move it up"
                    onClick={() => void priority(t, t.priority === 'low' ? null : 'high')}
                  >
                    <ArrowUp size={14} />
                  </button>
                  <button
                    className="icon"
                    disabled={t.priority === 'low' || t.priority === 'force'}
                    title={t.priority === 'high' ? 'Back to normal priority' : 'Low priority: after the normal ones'}
                    aria-label="Move it down"
                    onClick={() => void priority(t, t.priority === 'high' ? null : 'low')}
                  >
                    <ArrowDown size={14} />
                  </button>
                </span>
              </li>
            ))}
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
                <li key={`r:${f.run.id}`} className="job-row" onClick={() => f.run.tasks[0] && openRef(f.run.tasks[0].ref, f.run.tasks[0].text)}>
                  <span className={`ai-pill ${f.run.ok ? 'done' : 'dropped'}`}>{f.run.ok ? 'Run' : 'Failed'}</span>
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
