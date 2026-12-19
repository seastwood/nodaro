import { useCallback, useEffect, useMemo, useState } from 'react'
import { Play, Eye, Check } from 'lucide-react'
import { findTextFor } from '../lib/findText'
import { apiUrl, authHeaders, isSyncConfigured } from '../lib/settings'
import { useFolderAccess } from '../lib/folderLock'
import { startNow } from '../lib/aiStart'
import { watchAiWork } from '../lib/terminal'

type QueueState = 'question' | 'needs' | 'working' | 'queued' | 'waiting' | 'done' | 'dropped'

export interface QueueItem {
  noteId: string
  title: string
  folder: string[]
  aiId: string
  text: string
  state: QueueState
  by: string | null
  key: string | null
  at: number | null
  note: string | null
  priority: 'force' | 'high' | 'low' | null
  yourAi: boolean
  ask: boolean
  after: { noteId: string; text: string }[]
}
interface Queue {
  items: QueueItem[]
  automations: { onReady: string[]; running: string[] }
}

const GROUPS: { state: QueueState[]; label: string; hint: string }[] = [
  { state: ['question', 'needs'], label: 'Waiting on you', hint: 'An AI asked something, or finished and left you something to do (test it, run a command) – open it to see what' },
  { state: ['working'], label: 'Running', hint: 'An AI is working on these now' },
  { state: ['queued'], label: 'Queued', hint: 'Ready for AI and free to start: the next run picks them up, highest priority first' },
  { state: ['waiting'], label: 'Waiting for other to-dos', hint: 'Ready, but they come after to-dos that aren’t finished yet' },
  { state: ['done', 'dropped'], label: 'Finished today', hint: 'Done or dropped in the last 24 hours' },
]

const PILL: Record<QueueState, (t: QueueItem) => { text: string; cls: string }> = {
  question: () => ({ text: 'Asks you', cls: 'question' }),
  needs: () => ({ text: 'For you', cls: 'needs' }),
  working: () => ({ text: 'Working', cls: 'working' }),
  queued: (t) => ({ text: t.ask ? 'Question' : t.yourAi ? 'Your AI' : 'Ready', cls: 'ready' }),
  waiting: () => ({ text: 'Waits', cls: 'waiting' }),
  done: () => ({ text: 'Done', cls: 'done' }),
  dropped: () => ({ text: 'Dropped', cls: 'dropped' }),
}

export function ago(at: number | null, now = Date.now()): string {
  if (!at) return ''
  const m = Math.round((now - at) / 60_000)
  if (m < 1) return 'just now'
  if (m < 60) return `${m} min ago`
  const h = Math.round(m / 60)
  return h < 24 ? `${h} h ago` : `${Math.round(h / 24)} d ago`
}

// the last queue while the app is open: shown at once when you come back
let last: { key: string; q: Queue } | null = null

/**
 * The Ready-for-AI queue: every to-do handed to AI across all notes – what's waiting on you, running,
 * queued and waiting for other to-dos, and what finished today – with Start now. Tap one to open it in its note.
 */
export function AiQueue({ activeNoteId, onOpen }: { activeNoteId: string | null; onOpen: (noteId: string, find?: string) => void }) {
  const key = useFolderAccess().unlockedIds.join(',')
  const [q, setQ] = useState<Queue | null>(() => (last?.key === key ? last.q : null))
  const [error, setError] = useState<string | null>(null)
  const [starting, setStarting] = useState(false)

  const load = useCallback(async () => {
    if (!isSyncConfigured()) return setError('The AI queue is kept by your Nodaro server – connect one in Settings.')
    try {
      const r = await fetch(apiUrl(`/api/ai-queue?unlocked=${encodeURIComponent(key)}`), { headers: authHeaders() })
      if (!r.ok) throw new Error(r.status === 404 ? 'your server is older than this app – update it' : `the server said ${r.status}`)
      const next = (await r.json()) as Queue
      last = { key, q: next }
      setQ(next)
      setError(null)
    } catch (e) {
      setError(`Couldn’t get the AI queue: ${(e as Error).message}`)
    }
  }, [key])

  useEffect(() => {
    setQ(last?.key === key ? last.q : null)
    void load()
    // things move fast here: every 10 s while it's on screen
    const onShow = () => !document.hidden && void load()
    document.addEventListener('visibilitychange', onShow)
    const t = setInterval(onShow, 10_000)
    return () => (document.removeEventListener('visibilitychange', onShow), clearInterval(t))
  }, [key, load])

  const start = async () => {
    setStarting(true)
    await startNow()
    setStarting(false)
    // the run claims its to-do a moment after it starts
    void load()
    setTimeout(() => void load(), 4_000)
  }

  // done what it needed: off the list at once, and the flag goes from the to-do (on the server, so no editor is needed)
  const handled = async (t: QueueItem) => {
    if (q) setQ({ ...q, items: q.items.filter((x) => x !== t) })
    try {
      const r = await fetch(apiUrl(`/api/ai-queue/handled?unlocked=${encodeURIComponent(key)}`), { method: 'POST', headers: { ...authHeaders(), 'Content-Type': 'application/json' }, body: JSON.stringify({ noteId: t.noteId, aiId: t.aiId }) })
      if (!r.ok) throw new Error(`the server said ${r.status}`)
    } catch (e) {
      setError(`Couldn’t mark it handled: ${(e as Error).message}`)
    }
    void load()
  }

  const groups = useMemo(() => GROUPS.map((g) => ({ ...g, items: (q?.items ?? []).filter((t) => g.state.includes(t.state)) })).filter((g) => g.items.length), [q])

  if (error && !q) return <li className="empty-hint">{error}</li>
  if (!q) return null
  const queued = q.items.filter((t) => t.state === 'queued' && !t.yourAi).length
  const { onReady, running } = q.automations
  return (
    <>
      <li className="ai-queue-bar">
        <div className="ai-queue-status">
          {running.length
            ? `Running: ${running.join(', ')}`
            : onReady.length
              ? `${onReady.join(', ')} ${onReady.length === 1 ? 'starts' : 'start'} on Ready for AI (looks every minute)`
              : 'No automation starts on Ready for AI – a connected AI app picks them up, or make one in the Workspace (Auto)'}
        </div>
        <button className="ai-queue-start" disabled={starting || !queued} onClick={() => void start()} title={queued ? 'Start the automations waiting for these now, instead of at their next look' : 'Nothing queued'}>
          <Play size={13} /> Start now{queued ? ` (${queued})` : ''}
        </button>
      </li>
      {!groups.length && <li className="empty-hint">Nothing handed to AI. Tap the robot on a to-do to mark it Ready for AI, and it shows up here.</li>}
      {groups.map((g) => (
        <li key={g.label} className="due-group">
          <div className="due-group-label" title={g.hint}>
            {g.label} <span className="muted">· {g.items.length}</span>
          </div>
          <ul>
            {g.items.map((t) => {
              const pill = PILL[t.state](t)
              const sub =
                t.state === 'waiting'
                  ? `After ${t.after.map((a) => `“${a.text || 'a to-do'}”`).join(', ')}`
                  : [t.state !== 'queued' && t.by, t.note, t.state === 'queued' && t.priority ? `${t.priority} priority` : '', ago(t.at)].filter(Boolean).join(' · ')
              return (
                <li key={`${t.noteId}:${t.aiId}`} className={`note-row due-row ai-queue-row${t.noteId === activeNoteId ? ' current' : ''}`} onClick={() => onOpen(t.noteId, findTextFor(t.text))}>
                  <span className={`ai-pill ${pill.cls}`}>{pill.text}</span>
                  <div>
                    <div className="note-title">{t.text || '(empty to-do)'}</div>
                    <div className="note-snippet">
                      {sub && <span className="ai-queue-sub">{sub}</span>}
                      <span className="muted">
                        {t.title}
                        {t.folder.length > 0 && ` · ${t.folder.join(' › ')}`}
                      </span>
                    </div>
                  </div>
                  {t.state === 'needs' && (
                    <button
                      className="ai-queue-watch"
                      title="Mark it handled: you've done what it needed"
                      aria-label="Mark it handled"
                      onClick={(e) => (e.stopPropagation(), void handled(t))}
                    >
                      <Check size={15} />
                    </button>
                  )}
                  {t.state === 'working' && (
                    <button
                      className="ai-queue-watch"
                      title="Watch it work in the Workspace"
                      aria-label="Watch it work"
                      onClick={(e) => (e.stopPropagation(), watchAiWork({ key: t.key, by: t.by ?? 'AI', task: t.aiId }))}
                    >
                      <Eye size={15} />
                    </button>
                  )}
                </li>
              )
            })}
          </ul>
        </li>
      ))}
    </>
  )
}
