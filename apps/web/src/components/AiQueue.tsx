import { useMemo, useState } from 'react'
import { Eye, Check, Clock, Play } from 'lucide-react'
import { openItem } from '../lib/itemJump'
import { findTextFor } from '../lib/findText'
import { startNow } from '../lib/aiStart'
import { watchAiWork } from '../lib/terminal'
import { pauseAll, PAUSED_ALL, dropFromQueue, haltedQueues, heldUp, planAsks, postQueue, queueGroups, refOf, refreshAiQueue, saveForLater, showSavedForLater, unfoldSaved, useAiQueue, type QueueItem, type QueueState } from '../lib/aiQueue'
import { showActionToast } from '../lib/toast'
import { markDone } from '../lib/markDone'
import { CommitBadge } from './CommitBadge'
import { PriorityMark } from './PriorityMark'
import { JobRow } from './workspace/JobRow'
import { PlanAsksRows } from './workspace/PlanAsks'
import { UpNext } from './workspace/UpNext'
import { QueueBar, someNames } from './workspace/QueueBar'
import { HeldUp } from './workspace/HeldUp'
import { SavedForLater } from './workspace/SavedForLater'
import { SaveLaterDialog } from './SaveLaterDialog'

export type { QueueItem }

const GROUPS: { state: QueueState[]; label: string; hint: string; first?: boolean; last?: boolean }[] = [
  { state: ['working'], label: 'Running', hint: 'An AI is working on these now', first: true },
  { state: ['question', 'needs'], label: 'Waiting on you', hint: 'An AI asked something, or finished and left you something to do (test it, run a command) – open it to see what' },
  { state: ['done', 'dropped'], label: 'Finished today', hint: 'Done or dropped in the last 24 hours', last: true },
]

const PILL: Partial<Record<QueueState, { text: string; cls: string }>> = {
  question: { text: 'Asks you', cls: 'question' },
  needs: { text: 'For you', cls: 'needs' },
  working: { text: 'Working', cls: 'working' },
  done: { text: 'Done', cls: 'done' },
  dropped: { text: 'Dropped', cls: 'dropped' },
}

export function ago(at: number | null, now = Date.now()): string {
  if (!at) return ''
  const m = Math.round((now - at) / 60_000)
  if (m < 1) return 'just now'
  if (m < 60) return `${m} min ago`
  const h = Math.round(m / 60)
  return h < 24 ? `${h} h ago` : `${Math.round(h / 24)} d ago`
}

/**
 * The Ready-for-AI queue: every to-do handed to AI across all notes – what's running, what you hold up, what else is waiting on you,
 * up next (numbered, with priorities, and put in order here: workspace/UpNext.tsx, the same list as the Workspace's
 * Jobs), what you saved for later (folded), and what finished today – with Start now. Tap one to open it in its note. With several workspace projects,
 * up next is one list for each: every project's runs have their own order.
 */
export function AiQueue({ activeNoteId, onOpen }: { activeNoteId: string | null; onOpen: (noteId: string, find?: string) => void }) {
  const { q, error: loadError } = useAiQueue(10_000)
  const [actError, setError] = useState<string | null>(null)
  const error = actError ?? loadError
  const [starting, setStarting] = useState(false)
  const load = refreshAiQueue

  const start = async () => {
    setStarting(true)
    await startNow()
    setStarting(false)
    // the run claims its to-do a moment after it starts
    void load()
    setTimeout(() => void load(), 4_000)
  }

  const togglePause = async (paused: boolean) => {
    setError(null)
    await pauseAll(paused).catch((e: Error) => setError(`Couldn’t ${paused ? 'pause' : 'resume'}: ${e.message}`))
  }

  // done what it needed: off the list at once, and the flag goes from the to-do (on the server, so no editor is needed)
  const handled = async (t: QueueItem) => {
    dropFromQueue(t.noteId, t.aiId)
    try {
      await postQueue('handled', { noteId: t.noteId, aiId: t.aiId })
    } catch (e) {
      setError(`Couldn’t mark it handled: ${(e as Error).message}`)
    }
    void load()
  }

  // a question you won't answer, or a go-ahead you won't give: its to-do is checked off
  const finish = async (t: { noteId: string; aiId: string }) => {
    dropFromQueue(t.noteId, t.aiId)
    try {
      await markDone(t, 'done')
    } catch (e) {
      setError(`Couldn’t mark it done: ${(e as Error).message}`)
    }
    void load()
  }

  // your go-ahead: Ready for AI, as Do it in the note
  const [going, setGoing] = useState<string | null>(null)
  const doIt = async (t: { noteId: string; aiId: string }) => {
    setGoing(refOf(t))
    setError(null)
    try {
      await postQueue('unblock', { noteId: t.noteId, aiId: t.aiId, how: 'hand' })
    } catch (e) {
      setError(`Couldn’t hand it to AI: ${(e as Error).message}`)
    }
    await load()
    setGoing(null)
  }

  const [saving, setSaving] = useState<QueueItem | null>(null)
  const later = async (t: QueueItem, why: string) => {
    try {
      await saveForLater(t, { why })
      showActionToast('Saved for later', 'Show', showSavedForLater)
    } catch (e) {
      setError(`Couldn’t save it for later: ${(e as Error).message}`)
    }
  }

  const held = useMemo(() => heldUp(q?.items ?? []), [q])
  const halted = useMemo(() => (q ? haltedQueues(q) : []), [q])
  const groups = useMemo(() => {
    // (a question that holds others up is listed there)
    const above = new Set(held.map((h) => refOf(h.why)))
    return GROUPS.map((g) => ({ ...g, items: (q?.items ?? []).filter((t) => g.state.includes(t.state) && !t.later && !(t.state === 'question' && above.has(refOf(t)))) })).filter((g) => g.items.length || (g.state.includes('question') && q && planAsks(q).length))
  }, [q, held])
  const saved = useMemo(() => (q?.items ?? []).filter((t) => t.later), [q])
  const goAhead = useMemo(() => {
    // (one that holds others up is listed there)
    const above = new Set(held.map((h) => refOf(h.why)))
    return (q?.goAhead ?? []).filter((t) => !above.has(refOf(t)))
  }, [q, held])
  const queues = useMemo(() => (q ? queueGroups(q) : []), [q])

  if (error && !q) return <li className="empty-hint">{error}</li>
  if (!q) return null
  const queued = q.items.filter((t) => t.state === 'queued' && !t.yourAi).length
  const { onReady, running } = q.automations
  const all = q.pausedAll ?? null
  // "Pause all": only the to-dos let through start
  const startable = all ? q.items.filter((t) => t.state === 'queued' && !t.yourAi && all.through.includes(t.aiId)).length : queued
  const notHanded = q.notHanded ?? []
  const open = (t: QueueItem) => void openItem(t.noteId, t.aiId, { open: onOpen })
  const where = (t: { noteId: string; title: string; folder: string[] }) => <span className={`wjob-where${t.noteId === activeNoteId ? ' current' : ''}`}>{[t.title || 'Untitled', t.folder.join(' › ')].filter(Boolean).join(' · ')}</span>
  const asksIn = (g: (typeof groups)[number]) => (g.state.includes('question') ? planAsks(q) : [])
  const group = (g: (typeof groups)[number]) => (
    <li key={g.label} className={`due-group ai-jobs${g.state.includes('question') ? ' held' : ''}`}>
      <div className="due-group-label" title={g.hint}>
        {g.label} <span className="muted">· {g.items.length + asksIn(g).length}</span>
      </div>
      <ul role="grid" aria-label={g.label}>
        <PlanAsksRows plans={asksIn(g)} onOpen={onOpen} />
        {g.items.map((t) => {
          const pill = PILL[t.state]
          const forYou = t.state === 'question' || t.state === 'needs'
          return (
            <JobRow
              key={refOf(t)}
              text={t.text}
              note={t.state === 'question' || t.state === 'working' ? t.note : (t.note ?? t.summary)}
              strongNote={forYou}
              onOpen={() => open(t)}
              pill={pill && <span className={`ai-pill ${pill.cls}`}>{pill.text}</span>}
              meta={
                <>
                  {!g.last && t.priority && <PriorityMark priority={t.priority} size={14} />}
                  <span>{[t.by, ago(t.at)].filter(Boolean).join(' · ')}</span>
                  <CommitBadge t={t} />
                  {where(t)}
                </>
              }
              action={
                forYou ? (
                  <>
                    {t.state === 'question' && (
                      <button className="icon" title="Mark done: nothing to answer" aria-label="Mark done" onClick={(e) => (e.stopPropagation(), void finish(t))}>
                        <Check size={16} />
                      </button>
                    )}
                    {t.state === 'needs' && (
                      <button className="icon" title="Mark it handled: you've done what it needed" aria-label="Mark it handled" onClick={(e) => (e.stopPropagation(), void handled(t))}>
                        <Check size={16} />
                      </button>
                    )}
                    <button className="icon" title="Save for later: you can’t do it yet" aria-label="Save for later" onClick={(e) => (e.stopPropagation(), setSaving(t))}>
                      <Clock size={16} />
                    </button>
                  </>
                ) : (
                  t.state === 'working' && (
                    <button className="icon" title="Watch it work in the Workspace" aria-label="Watch it work" onClick={(e) => (e.stopPropagation(), watchAiWork({ key: t.key, by: t.by ?? 'AI', task: t.aiId }))}>
                      <Eye size={16} />
                    </button>
                  )
                )
              }
            />
          )
        })}
      </ul>
    </li>
  )
  return (
    <>
      {saving && <SaveLaterDialog text={saving.text} onSave={(why) => void later(saving, why)} onClose={() => setSaving(null)} />}
      <li className="ai-queue-top">
        <QueueBar
          className="ai-queue-bar"
          tone={running.length ? 'running' : all ? 'stopped' : onReady.length ? 'on' : 'off'}
          status={
            all
              ? `${running.length ? `Running: ${someNames(running)}. ` : ''}${PAUSED_ALL}`
              : running.length
              ? `Running: ${someNames(running)}`
              : onReady.length
                ? onReady.length === 1
                  ? `${onReady[0]} starts by itself`
                  : `${someNames(onReady)} start by themselves`
                : 'No automation is on. A connected AI app can pick these up, or add one in the Workspace, under Auto.'
          }
          statusTitle={running.length ? running.join(', ') : onReady.length ? `Looks for to-dos that are Ready for AI every minute: ${onReady.join(', ')}` : undefined}
          start={{
            label: 'Start now',
            count: startable,
            title: startable ? 'Start the automations waiting for these now, instead of at their next look' : 'Nothing queued',
            disabled: starting || !startable,
            onClick: () => void start(),
          }}
          pause={q.pausedAll === undefined ? undefined : { paused: Boolean(all), onToggle: () => void togglePause(!all) }}
          saved={saved.length}
          onSaved={() => unfoldSaved('tasks')}
        />
      </li>
      {!groups.length && !saved.length && !queues.length && !goAhead.length && !notHanded.length && <li className="empty-hint">Nothing handed to AI. Tap the robot on a to-do to mark it Ready for AI, and it shows up here.</li>}
      {groups.filter((g) => g.first).map(group)}
      {held.length + halted.length > 0 && (
        <li className="due-group ai-jobs held">
          <div className="due-group-label" title="Nothing below these can go on until you settle them. The one holding up most is first.">
            Held up by you <span className="muted">· {held.length + halted.length}</span>
          </div>
          <HeldUp held={held} halted={halted} onOpen={(w) => void openItem(w.noteId, w.aiId, { open: onOpen })} />
        </li>
      )}
      {groups.filter((g) => !g.first && !g.last).map(group)}
      {goAhead.length > 0 && (
        <li className="due-group ai-jobs held">
          <div className="due-group-label" title="Filed by an AI, or a decision for you: nothing happens until you say so. Open one to read it, ask about it, or do it yourself.">
            Waiting for your go-ahead <span className="muted">· {goAhead.length}</span>
          </div>
          <ul role="grid" aria-label="Waiting for your go-ahead">
            {goAhead.map((t) => (
              <JobRow
                key={refOf(t)}
                text={t.text}
                onOpen={() => void openItem(t.noteId, t.aiId, { open: onOpen })}
                meta={where(t)}
                foot={
                  <>
                    <button className="main" disabled={going === refOf(t)} title="Hand it to AI to do (Ready for AI)" onClick={() => void doIt(t)}>
                      <Play size={14} /> Do it
                    </button>
                    <button disabled={going === refOf(t)} title="Nothing to do: checks it off" onClick={() => void finish(t)}>
                      <Check size={14} /> Mark done
                    </button>
                  </>
                }
              />
            ))}
          </ul>
        </li>
      )}
      {queues.map((g) => (
        <li key={`next:${g.id}`} className="due-group ai-jobs">
          <div className="due-group-label" title="In the order the next runs take them: priority first, then where you put them, then oldest first. Drag one by its number to move it.">
            Up next{queues.length > 1 ? ` in ${g.name ?? 'other notes'}` : ''} <span className="muted">· {g.upNext.length + g.waiting.length}</span>
          </div>
          <UpNext upNext={g.upNext} waiting={g.waiting} onOpen={open} where={where} pausedAll={all} />
        </li>
      ))}
      {saved.length > 0 && (
        <li className="due-group ai-jobs">
          <SavedForLater place="tasks" items={saved} all={q.items} onOpen={open} where={where} onHandled={(t) => void handled(t)} />
        </li>
      )}
      {groups.filter((g) => g.last).map(group)}
      {notHanded.length > 0 && (
        <li className="due-group ai-jobs">
          <div className="due-group-label" title="In an AI Task List, but not marked Ready for AI: nothing picks them up until you do">
            Not handed over yet <span className="muted">· {notHanded.length}</span>
          </div>
          <ul role="grid" aria-label="Not handed over yet">
            {notHanded.map((t) => (
              <JobRow
                key={`${t.noteId}:${t.i}`}
                  text={t.text}
                onOpen={() => onOpen(t.noteId, findTextFor(t.text))}
                meta={where(t)}
              />
            ))}
          </ul>
        </li>
      )}
    </>
  )
}
