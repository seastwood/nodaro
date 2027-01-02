import { useEffect, useMemo, useRef, useState } from 'react'
import { Check, Clock, ListTodo, SquareTerminal } from 'lucide-react'
import { CommitBadge } from '../CommitBadge'
import { JobRow } from './JobRow'
import { PlanAsksRows } from './PlanAsks'
import { UpNext } from './UpNext'
import { QueueBar, someNames } from './QueueBar'
import { HeldUp } from './HeldUp'
import { SavedForLater } from './SavedForLater'
import { SaveLaterDialog } from '../SaveLaterDialog'
import { showActionToast, showToast } from '../../lib/toast'
import { markDone } from '../../lib/markDone'
import { dropFromQueue, heldUp, postQueue, refOf, refreshAiQueue, saveForLater, showSavedForLater, unfoldSaved, upNextOf, pauseAll, PAUSED_ALL, useAiQueue, waitsOnYou, type QueueItem, type QueueRun, planAsks } from '../../lib/aiQueue'
import { useRunningAutomations } from '../../lib/jobs'
import { startNow } from '../../lib/aiStart'
import { openItem } from '../../lib/itemJump'

/**
 * Jobs: a project's AI work in one list, in order.
 *  - Running now: the automation at work. Tapping it goes to its to-do, as everywhere in this list; its terminal has a
 *    button beside that. (A run without a to-do goes to its terminal.)
 *  - Held up by you: what other to-dos wait for and only you can settle, with its fix (HeldUp.tsx).
 *  - Waiting on you: an AI asked something, or finished and left you something to do.
 *  - Up next: the to-dos Ready for AI, numbered in the order its runs take them (priority, then where you put them,
 *    then oldest first: core's compareQueue), then those waiting for other to-dos. Its priority
 *    symbol, moving them and pause points: see UpNext.tsx (Tasks › AI shows the same list).
 *  - Saved for later: what was waiting on you and can't be done yet, folded (SavedForLater.tsx).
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

export function JobsTab({ project, onWatch, onOpenNote }: { project: string; onWatch: (session: string) => void; onOpenNote: (id: string, find?: string) => void }) {
  const { q, error } = useAiQueue(10_000)
  const running = useRunningAutomations().filter((a) => a.projectId === project)
  const [starting, setStarting] = useState(false)
  const [saving, setSaving] = useState<QueueItem | null>(null)
  const [, tick] = useState(0)
  const root = useRef<HTMLDivElement>(null)
  const later = async (t: QueueItem, why: string) => {
    try {
      await saveForLater(t, { why })
      // (in the list here; in Tasks › AI once this isn't on screen any more)
      showActionToast('Saved for later', 'Show', () => (root.current?.offsetParent ? unfoldSaved('jobs') : showSavedForLater()))
    } catch (e) {
      showToast(`Couldn’t save it for later: ${(e as Error).message}`)
    }
  }
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 30_000)
    return () => clearInterval(t)
  }, [])

  const here = q?.projects?.find((p) => p.id === project) ?? null
  const view = useMemo(() => {
    if (!q || !here) return null
    const notes = new Set(here.notes)
    const items = q.items.filter((t) => notes.has(t.noteId))
    const { upNext, waiting } = upNextOf(items, here.next)
    // finished: to-dos (with the run that did them, for how long), and runs with no to-do of their own
    const runOf = new Map<string, QueueRun>()
    for (const r of here.runs) for (const t of r.tasks) if (!runOf.has(t.ref)) runOf.set(t.ref, r)
    const finished: Finished[] = items
      .filter((t) => t.state === 'done' || t.state === 'dropped' || (t.state === 'needs' && t.at))
      .map((t) => ({ kind: 'task' as const, at: t.at ?? 0, t, run: runOf.get(refOf(t)) ?? null }))
    const shown = new Set(finished.map((f) => (f.kind === 'task' ? refOf(f.t) : '')))
    for (const r of here.runs) {
      if (r.ended === null) continue
      // a run whose to-dos are listed already isn't listed again
      if (r.tasks.length && r.tasks.every((t) => shown.has(t.ref))) continue
      finished.push({ kind: 'run', at: r.ended, run: r })
    }
    finished.sort((a, b) => b.at - a.at)
    const held = heldUp(items)
    // (a question that holds others up is listed there)
    const above = new Set(held.map((h) => refOf(h.why)))
    return {
      held,
      you: items.filter((t) => waitsOnYou(t) && !(t.state === 'question' && above.has(refOf(t)))),
      saved: items.filter((t) => t.later),
      items,
      working: items.filter((t) => t.state === 'working'),
      upNext,
      waiting,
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
  const togglePause = (paused: boolean) => void pauseAll(paused).catch((e: Error) => showToast(`Couldn’t ${paused ? 'pause' : 'resume'}: ${e.message}`))
  const handled = async (t: QueueItem) => {
    dropFromQueue(t.noteId, t.aiId)
    await postQueue('handled', { noteId: t.noteId, aiId: t.aiId }).catch(() => {})
    void refreshAiQueue()
  }
  // a question you won't answer: its to-do is checked off
  const finish = async (t: QueueItem) => {
    dropFromQueue(t.noteId, t.aiId)
    await markDone(t, 'done').catch((e: Error) => showToast(`Couldn’t mark it done: ${e.message}`))
    void refreshAiQueue()
  }
  const open = (t: QueueItem) => void openItem(t.noteId, t.aiId, { open: onOpenNote })
  const openRef = (r: string) => void openItem(r.split(':')[0], r.split(':')[1], { open: onOpenNote })

  if (error && !q) return <p className="ws-empty">{error}</p>
  if (!q) return <p className="ws-empty">Looking at the queue…</p>
  if (!here || !view) return <p className="ws-empty">Your server is older than this app: update it to see this project’s jobs.</p>

  const asks = planAsks(q, project)
  const where = (t: QueueItem) => <span className="wjob-where">{t.title}</span>
  const runNow = running.length > 0
  // Claude's limit is reached: the next run starts by itself then
  const limited = here.limitUntil && here.limitUntil > Date.now() ? here.limitUntil : null
  // low-priority ones wait for spare limit (the automation's “Low priority on spare limit”)
  const spare = here.spareWait
  // "Pause all": only the to-dos let through start
  const all = q.pausedAll ?? null
  const through = view.upNext.filter((t) => all?.through.includes(t.aiId)).length
  // the first pause point (where runs stop)
  const held = view.upNext.findIndex((t) => t.pause)
  // its runs failed: nothing starts by itself any more
  const stopped = !all && !runNow && held !== 0 && view.upNext.length ? (here.stopped ?? null) : null
  const status = all
    ? `${runNow ? `Running: ${someNames(running.map((r) => r.name))}. ` : ''}${PAUSED_ALL}`
    : runNow
    ? `Running: ${someNames(running.map((r) => r.name))}`
    : held === 0
      ? 'Paused: nothing starts until you continue'
      : stopped
        ? `Stopped: ${stopped.reason}`
        : limited
          ? `${here.capped ? 'Your usage cap is reached (Start now goes past it)' : 'Limit reached'}, continues ${time(limited)}`
          : view.upNext.length
            ? `${view.upNext.length} to-do${view.upNext.length === 1 ? '' : 's'} up next${held > 0 ? `, paused after #${held}` : ''}${spare ? `, ${spare.count} low priority waiting for spare limit${spare.from && spare.from > Date.now() ? ` (from ${time(spare.from)})` : ''}` : ''}`
            : 'Nothing waiting for AI here'
  const queued = view.upNext.length + view.waiting.length
  return (
    <div className="ws-jobs" ref={root}>
      {saving && (
        <SaveLaterDialog
          text={saving.text}
          onSave={(why) => void later(saving, why)}
          onClose={() => setSaving(null)}
        />
      )}
      <QueueBar
        className="ws-jobs-bar"
        tone={runNow ? 'running' : all || stopped || held === 0 ? 'stopped' : 'off'}
        status={status}
        statusTitle={runNow ? running.map((r) => r.name).join(', ') : undefined}
        start={{
          label: stopped ? 'Start again' : 'Start now',
          title: stopped ? 'Go on with these to-dos: nothing starts by itself until you do' : 'Start the automation that takes these now, instead of at its next look (once a minute)',
          disabled: starting || (all ? !through : !view.upNext.length || held === 0),
          onClick: () => void start(),
        }}
        pause={q.pausedAll === undefined ? undefined : { paused: Boolean(all), onToggle: () => togglePause(!all) }}
        saved={view.saved.length}
        onSaved={() => unfoldSaved('jobs')}
      />

      {(runNow || view.working.length > 0) && (
        <section className="ws-jobs-group">
          <h3>Running now</h3>
          <ul role="grid" aria-label="Running now">
            {running.map((r) => (
              <JobRow
                key={r.id}
                text={r.tasks?.[0] ?? r.why ?? r.name}
                title={r.refs?.[0] ? 'Go to its to-do in the note' : 'Watch its terminal'}
                onOpen={() => (r.refs?.[0] ? openRef(r.refs[0]) : onWatch(r.session))}
                pill={<span className="ai-pill working">Working</span>}
                meta={
                  <span>
                    {r.name} · {r.agent ?? 'Claude'}{r.tasks?.length && r.why?.includes(' because ') ? ` · ${r.why.split(' · ')[0]}` : ''} · {r.step ?? 'Working'} · since {time(r.since)}
                  </span>
                }
                foot={
                  <>
                    {r.refs?.[0] && (
                      <button onClick={() => openRef(r.refs![0])} title="Go to its to-do in the note">
                        <ListTodo size={14} /> Open to-do
                      </button>
                    )}
                    <button onClick={() => onWatch(r.session)} title="Its terminal: watch it work">
                      <SquareTerminal size={14} /> Terminal
                    </button>
                  </>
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

      {/* (a paused or stopped queue is in the bar above, with its button) */}
      {view.held.length > 0 && (
        <section className="ws-jobs-group you">
          <h3 title="What waits for these can't start until you settle them. The one holding up most is first.">Held up by you · {view.held.length}</h3>
          <HeldUp held={view.held} onOpen={(w) => void openItem(w.noteId, w.aiId, { open: onOpenNote })} />
        </section>
      )}

      {view.you.length + asks.length > 0 && (
        <section className="ws-jobs-group you">
          <h3>Waiting on you · {view.you.length + asks.length}</h3>
          <ul role="grid" aria-label="Waiting on you">
            <PlanAsksRows plans={asks} onOpen={onOpenNote} />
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
                  <>
                    {t.state === 'question' && (
                      <button className="icon" title="Mark done: nothing to answer" aria-label="Mark done" onClick={(e) => (e.stopPropagation(), void finish(t))}>
                        <Check size={16} />
                      </button>
                    )}
                    {t.state === 'needs' && (
                      <button className="icon" title="Mark it handled: you’ve done what it needed" aria-label="Mark it handled" onClick={(e) => (e.stopPropagation(), void handled(t))}>
                        <Check size={16} />
                      </button>
                    )}
                    <button className="icon" title="Save for later: you can’t do it yet" aria-label="Save for later" onClick={(e) => (e.stopPropagation(), setSaving(t))}>
                      <Clock size={16} />
                    </button>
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
          <UpNext upNext={view.upNext} waiting={view.waiting} onOpen={open} where={where} menuClass="ws-pop" pausedAll={all} />
        )}
      </section>

      {view.saved.length > 0 && (
        <section className="ws-jobs-group">
          <SavedForLater place="jobs" items={view.saved} all={view.items} onOpen={open} where={where} onHandled={(t) => void handled(t)} />
        </section>
      )}

      <section className="ws-jobs-group">
        <h3 title="Newest first: the to-dos AI finished in the last day, and this project’s automation runs">Finished</h3>
        {!view.finished.length ? (
          <p className="ws-jobs-empty">Nothing finished lately.</p>
        ) : (
          <ul role="grid" aria-label="Finished">
            {view.finished.map((f) =>
              f.kind === 'task' ? (
                <JobRow
                  key={`t:${refOf(f.t)}`}
                  text={f.t.text}
                  note={f.t.summary}
                  onOpen={() => open(f.t)}
                  pill={<span className={`ai-pill ${f.t.state === 'dropped' ? 'dropped' : f.t.later ? 'later' : f.t.state === 'needs' ? 'needs' : 'done'}`}>{f.t.state === 'dropped' ? 'Dropped' : f.t.later ? 'For later' : f.t.state === 'needs' ? 'For you' : 'Done'}</span>}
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
                      {f.run.tasks.length && f.run.why.includes(' because ') ? ` · ${f.run.why.split(' · ')[0]}` : ''}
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
