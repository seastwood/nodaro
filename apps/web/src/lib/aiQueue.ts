import { useEffect, useMemo } from 'react'
import { Store, useStore } from './store'
import { apiUrl, authHeaders, isSyncConfigured } from './settings'
import { unlockedFolders } from './workspace'
import { jobsStore } from './jobs'

/**
 * The Ready-for-AI queue, kept by the server (GET /api/ai-queue), shared by
 * Tasks › AI, the Workspace's Jobs tab and the "waiting on you" badges. It's
 * fetched while something on screen uses it: every 10 s while a list shows it,
 * every minute for the badges alone, when the app comes back to the front,
 * and when an automation starts or ends.
 */

export type QueueState = 'question' | 'needs' | 'working' | 'queued' | 'waiting' | 'done' | 'dropped'

/** Where a finished to-do's changes are: committed (and pushed), or not. */
export interface QueueCommit {
  /** one of the project's other repositories, by name (null: the main one) */
  repo?: string | null
  hash: string
  branch: string
  pushed: boolean
  pr: boolean
  url: string | null
}

/** What a waiting to-do comes down to: something for you (question, todo, dropped, loop, or ready where no AI can open it), or AI's work that goes on by itself. */
export interface QueueWhy {
  kind: 'question' | 'todo' | 'dropped' | 'loop' | 'unreachable' | 'working' | 'ready'
  noteId: string
  aiId: string
  /** empty when it's in a note you can't see now (a locked folder) */
  text: string
  title: string
  /** the AI's question, or why it dropped it */
  note: string | null
  /** it was finished, and your follow-up opened it again */
  again: boolean
  /** a question you saved for later (older servers don't send it) */
  later?: boolean
}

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
  /** over to you, but saved for later, and why (older servers don't send it) */
  later?: boolean
  laterWhy?: string | null
  priority: 'force' | 'high' | 'low' | null
  /** its place in the queue, when dragged there (older servers don't send it) */
  order?: number | null
  /** a pause point before it: automations stop here until you continue */
  pause?: boolean
  /** the model you chose for it (none: Auto) */
  model?: string | null
  yourAi: boolean
  ask: boolean
  after: { noteId: string; text: string }[]
  /** waiting: its root causes, those for you first (older servers don't send it) */
  why?: QueueWhy[]
  /** what the AI wrote when it finished (its ✅ / 🚫 / 💡 line; servers from before this don't send it) */
  summary?: string | null
  /** the commit its changes went into (null: none) */
  commit?: QueueCommit | null
  /** all of them, one for each repository it changed (older servers send only `commit`) */
  commits?: QueueCommit[]
}

/** One automation run, for the Workspace's Jobs tab. */
export interface QueueRun {
  id: string
  automation: string
  projectId: string
  at: number
  ended: number | null
  ok: boolean | null
  why: string
  agent: string | null
  /** the to-dos it was started for ("noteId:aiId") and what became of each */
  tasks: { ref: string; text: string; status: string | null }[]
  /** its last lines that say what it did (commits, warnings) */
  outcome: string | null
  /** cut off by the Claude plan's limit: when it goes on by itself */
  limitUntil?: number
}

export interface PlanAsks {
  noteId: string
  title: string
  count: number
  at: number
}

export interface Queue {
  items: QueueItem[]
  /** open to-dos in an AI Task List that aren't handed over yet (older servers don't send it) */
  notHanded?: { noteId: string; title: string; folder: string[]; i: number; text: string }[]
  /** to-dos an AI filed, or decisions, that wait for your go-ahead (older servers don't send it) */
  goAhead?: { noteId: string; title: string; folder: string[]; aiId: string; text: string }[]
  /** plans with questions you haven't answered, while AI still has to-dos of theirs to do (older servers don't send it) */
  planQuestions?: PlanAsks[]
  automations: { onReady: string[]; running: string[] }
  /** "Pause all" is on, with the to-dos (aiIds) let through all the same; null: it isn't. Older servers don't send it. */
  pausedAll?: { since: number; through: string[] } | null
  /** per workspace project: the notes its AI work can come from, the order its runs take their to-dos ("noteId:aiId"), and its runs (newest first) */
  projects?: { id: string; name: string; notes: string[]; next: string[]; pausedAt?: string | null; limitUntil?: number | null; /** it's your own cap that holds them back, not the plan */ capped?: boolean; spareWait?: { count: number; from: number | null } | null; stopped?: { at: number; reason: string } | null; runs: QueueRun[]; commitMode: string | null }[]
}

/** Pause every to-do for AI, or resume them all. Throws when the server won't. */
export async function pauseAll(paused: boolean): Promise<void> {
  await postQueue('pause-all', { paused })
  await refreshAiQueue()
  // (what starts again claims its to-do a moment later)
  if (!paused) setTimeout(() => void refreshAiQueue(), 4_000)
}

/** What the queue says while everything is paused. */
export const PAUSED_ALL = 'All AI to-dos are paused. One that’s running finishes; to let one go ahead, use its ⋯ › Run during the pause.'

/** A to-do as the server names it. */
export const refOf = (t: { noteId: string; aiId: string }) => `${t.noteId}:${t.aiId}`

/** One queue's to-dos: those free to start, in the order its runs take them, then those waiting for others. */
export interface UpNextList {
  upNext: QueueItem[]
  waiting: QueueItem[]
}

/** `next`: the order the runs take them. Queued ones the runs don't list (your own AI's) come after. */
export function upNextOf(items: QueueItem[], next: string[]): UpNextList {
  const queued = items.filter((t) => t.state === 'queued')
  const byRef = new Map(queued.map((t) => [refOf(t), t]))
  const first = next.map((r) => byRef.get(r)).filter((t): t is QueueItem => Boolean(t))
  const listed = new Set(next)
  return { upNext: [...first, ...queued.filter((t) => !listed.has(refOf(t)))], waiting: items.filter((t) => t.state === 'waiting') }
}

/** The whole queue, project by project (each project's runs have their own order), then what's in no project's notes. */
export function queueGroups(q: Queue): (UpNextList & { id: string | null; name: string | null })[] {
  const taken = new Set<string>()
  const out = (q.projects ?? []).map((p) => {
    const notes = new Set(p.notes)
    const items = q.items.filter((t) => notes.has(t.noteId) && !taken.has(refOf(t)))
    items.forEach((t) => taken.add(refOf(t)))
    return { id: p.id as string | null, name: p.name as string | null, ...upNextOf(items, p.next) }
  })
  out.push({ id: null, name: null, ...upNextOf(q.items.filter((t) => !taken.has(refOf(t))), []) })
  return out.filter((g) => g.upNext.length + g.waiting.length > 0)
}

/** Only you can settle it: until then, what waits for it stays put. */
export const isForYou = (w: QueueWhy) => w.kind !== 'working' && w.kind !== 'ready'

/** One thing that's yours to settle, and the to-dos it holds up. */
export interface Held {
  why: QueueWhy
  items: QueueItem[]
}

/** What holds these to-dos up and is yours to settle, the one holding up most first. `later`: only the questions you saved for later, which are else left out. */
export function heldUp(items: QueueItem[], later = false): Held[] {
  const by = new Map<string, Held>()
  for (const t of items)
    for (const w of (t.why ?? []).filter((w) => isForYou(w) && Boolean(w.later) === later)) {
      const h = by.get(refOf(w))
      if (h) h.items.push(t)
      else by.set(refOf(w), { why: w, items: [t] })
    }
  return [...by.values()].sort((a, b) => b.items.length - a.items.length)
}

/** A project whose whole queue stands still until you do something: paused before its next to-do, or stopped by failed runs. */
export interface Halted {
  id: string
  name: string
  kind: 'pause' | 'stopped'
  reason: string | null
  /** the to-do that would be next */
  next: QueueItem
  count: number
}

/** `project`: only that one's. */
export function haltedQueues(q: Queue, project?: string | null): Halted[] {
  // (a pause point in notes two projects share stops both: told once)
  const paused = new Set<string>()
  return (q.projects ?? []).flatMap((p) => {
    if (project !== undefined && p.id !== project) return []
    const notes = new Set(p.notes)
    // (your own AI's don't wait for the runs)
    const { upNext, waiting } = upNextOf(q.items.filter((t) => notes.has(t.noteId) && !t.yourAi), p.next)
    const next = upNext[0]
    if (!next || !(next.pause || p.stopped)) return []
    if (next.pause) {
      if (paused.has(refOf(next))) return []
      paused.add(refOf(next))
    }
    return [{ id: p.id, name: p.name, kind: next.pause ? ('pause' as const) : ('stopped' as const), reason: next.pause ? null : p.stopped!.reason, next, count: upNext.length + waiting.length }]
  })
}

/** Over to you now: a question, or what a finished to-do left you, unless you saved it for later. */
export const waitsOnYou = (t: QueueItem) => (t.state === 'question' || t.state === 'needs') && !t.later

/** The plans that ask you something. `project`: only that one's. */
export function planAsks(q: Queue, project?: string | null): PlanAsks[] {
  const notes = project === undefined ? null : new Set(q.projects?.find((p) => p.id === project)?.notes ?? [])
  return (q.planQuestions ?? []).filter((p) => !notes || notes.has(p.noteId))
}

/** How many things are waiting on you: questions, what finished to-dos left you, and whatever else holds the queue up – not what you saved for later. `project`: only that one's. */
export function waitingOnYou(q: Queue, project?: string | null): number {
  const notes = project === undefined ? null : new Set(q.projects?.find((p) => p.id === project)?.notes ?? [])
  const items = notes ? q.items.filter((t) => notes.has(t.noteId)) : q.items
  const asked = new Set(items.filter(waitsOnYou).map(refOf))
  // (a question that holds others up counts once)
  const held = heldUp(items).filter((h) => !asked.has(refOf(h.why))).length
  return asked.size + held + haltedQueues(q, project).length + planAsks(q, project).length
}

/** Settle what holds others up: 'tick' it, 'hand' it to AI, 'skip' it (nothing waits for it any more); or 'start' a waiting one without waiting. 'done': mark an AI's to-do done yourself. */
export const unblock = (t: { noteId: string; aiId: string }, how: 'tick' | 'hand' | 'skip' | 'start' | 'done') => postQueue('unblock', { noteId: t.noteId, aiId: t.aiId, how })

let placesFor: Queue | null = null
let places = new Map<string, number>()
/** A to-do's number in its queue (1 = next), as Jobs and Tasks › AI show it; null when it isn't in one. */
export function queuePlace(aiId: string): number | null {
  const { q } = aiQueueStore.get()
  if (q !== placesFor) {
    placesFor = q
    places = new Map()
    if (q) for (const g of queueGroups(q)) [...g.upNext, ...g.waiting].forEach((t, i) => places.set(t.aiId, i + 1))
  }
  return places.get(aiId) ?? null
}

/** Change something in the queue on the server (…/priority, /pause, /reorder, /handled, /later, /unblock). */
export async function postQueue<T = unknown>(what: 'priority' | 'pause' | 'reorder' | 'handled' | 'later' | 'unblock' | 'pause-all' | 'through', body: unknown): Promise<T> {
  const r = await fetch(apiUrl(`/api/ai-queue/${what}?unlocked=${encodeURIComponent(unlockedKey())}`), { method: 'POST', headers: { ...authHeaders(), 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  if (!r.ok) throw new Error(((await r.json().catch(() => null)) as { error?: string } | null)?.error ?? `the server said ${r.status}`)
  return (await r.json()) as T
}

/**
 * Where a to-do can be moved: the ones free to start in its queue, in order (null: it isn't one of them).
 * `first`: the earliest place it can take (only a Force one goes before Force).
 */
export function queueRowOf(aiId: string): { refs: string[]; at: number; first: number } | null {
  const { q } = aiQueueStore.get()
  for (const g of q ? queueGroups(q) : []) {
    const at = g.upNext.findIndex((t) => t.aiId === aiId)
    if (at < 0) continue
    const forced = g.upNext[at].priority === 'force' ? -1 : g.upNext.map((t) => t.priority).lastIndexOf('force')
    return { refs: g.upNext.map(refOf), at, first: Math.min(at, forced + 1) }
  }
  return null
}

/** Move a to-do to a place in its queue (0 = next). Returns the priority it took on from its new neighbours. */
export async function moveInQueue(aiId: string, to: number): Promise<string | null | undefined> {
  const row = queueRowOf(aiId)
  if (!row || to < 0 || to >= row.refs.length || to === row.at) return undefined
  const r = await postQueue<{ priority?: string | null }>('reorder', { refs: row.refs, ref: row.refs[row.at], to })
  await refreshAfterChange()
  return r.priority
}

interface State {
  q: Queue | null
  /** the folders unlocked when it was fetched (another set: fetched again) */
  key: string
  error: string | null
  loading: boolean
}

export const aiQueueStore = new Store<State>({ q: null, key: '', error: null, loading: false })

const unlockedKey = () => [...unlockedFolders.get().ids].join(',')

let inflight: Promise<void> | null = null
/** Fetch the queue now. */
export function refreshAiQueue(): Promise<void> {
  if (!isSyncConfigured()) {
    aiQueueStore.set({ error: 'The AI queue is kept by your Nodaro server – connect one in Settings.' })
    return Promise.resolve()
  }
  if (inflight) return inflight
  const key = unlockedKey()
  aiQueueStore.set({ loading: true })
  inflight = (async () => {
    try {
      const token = await import('./workspaceApi').then((w) => w.unlockState.get().token).catch(() => null)
      const r = await fetch(apiUrl(`/api/ai-queue?unlocked=${encodeURIComponent(key)}`), {
        headers: { ...authHeaders(), ...(token ? { 'X-Terminal-Unlock': token } : {}) },
      })
      if (!r.ok) throw new Error(r.status === 404 ? 'your server is older than this app – update it' : `the server said ${r.status}`)
      aiQueueStore.set({ q: (await r.json()) as Queue, key, error: null })
    } catch (e) {
      aiQueueStore.set({ error: `Couldn’t get the AI queue: ${(e as Error).message}` })
    } finally {
      aiQueueStore.set({ loading: false })
      inflight = null
    }
  })()
  return inflight
}

/** Fetch it after changing something in it (a fetch already on its way may have left before the change). */
export async function refreshAfterChange() {
  if (inflight) await inflight
  await refreshAiQueue()
}

/** Take an item off the list at once (it's been handled or moved), before the next fetch says so. */
export function dropFromQueue(noteId: string, aiId: string) {
  const { q } = aiQueueStore.get()
  if (q) aiQueueStore.set({ q: { ...q, items: q.items.filter((t) => !(t.noteId === noteId && t.aiId === aiId)) } })
}

/** Save what's over to you for later (`why`: your reason), or bring it back (null). Shown at once; it throws when the server doesn't take it. */
export async function saveForLater(t: { noteId: string; aiId: string }, save: { why: string } | null) {
  const { q } = aiQueueStore.get()
  if (q) aiQueueStore.set({ q: { ...q, items: q.items.map((x) => (refOf(x) === refOf(t) ? { ...x, later: Boolean(save), laterWhy: save?.why || null } : x)) } })
  try {
    await postQueue('later', { noteId: t.noteId, aiId: t.aiId, later: Boolean(save), why: save?.why })
  } finally {
    await refreshAfterChange()
  }
}

/** Asked to show the Saved for later list: in Tasks › AI, or in the Jobs that's open (0: not asked, or shown since). */
export const savedAsk = new Store<{ tasks: number; jobs: number }>({ tasks: 0, jobs: 0 })
/** Unfold the Saved for later list and scroll to it (SavedForLater.tsx takes it, also when it's only drawn a moment later). */
export const unfoldSaved = (place: 'tasks' | 'jobs') => savedAsk.set({ [place]: Date.now() })
/** Fired to go to Tasks › AI for that list (App.tsx). */
export const SHOW_SAVED = 'nodaro:saved-for-later'
/**
 * Fired (after showing Tasks) to switch it to the AI queue. Save 'ai' as nodaro.tasksState first: Tasks
 * loads when it's first opened, so it may not be there yet to hear this.
 */
export const SHOW_AI_QUEUE = 'nodaro:ai-queue'
/** Go to the Saved for later list in Tasks › AI, from anywhere. */
export function showSavedForLater() {
  unfoldSaved('tasks')
  window.dispatchEvent(new Event(SHOW_SAVED))
  void refreshAiQueue()
}

// how many on screen want it, and how often: the fastest one wins
const users = new Map<symbol, number>()
let timer: ReturnType<typeof setInterval> | null = null
let every = 0
let lastRunning = ''

function schedule() {
  const want = users.size ? Math.min(...users.values()) : 0
  if (want === every) return
  if (timer) clearInterval(timer)
  timer = null
  every = want
  if (want) timer = setInterval(() => !document.hidden && void refreshAiQueue(), want)
}

if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => users.size && !document.hidden && void refreshAiQueue())
  // an automation started or ended: the queue moved
  jobsStore.subscribe(() => {
    const now = (jobsStore.get().automations ?? []).map((a) => a.id).join(',')
    if (now === lastRunning) return
    lastRunning = now
    if (users.size) void refreshAiQueue()
  })
  unlockedFolders.subscribe(() => users.size && aiQueueStore.get().key !== unlockedKey() && void refreshAiQueue())
}

/** The queue, kept fresh while the calling component is on screen (every `ms`). */
export function useAiQueue(ms = 10_000) {
  useEffect(() => {
    if (!ms) return
    const me = Symbol()
    users.set(me, ms)
    schedule()
    const { q, key } = aiQueueStore.get()
    if (!q || key !== unlockedKey() || ms <= 10_000) void refreshAiQueue()
    return () => {
      users.delete(me)
      schedule()
    }
  }, [ms])
  return useStore(aiQueueStore, (s) => s)
}

/** How many things are waiting on you (see waitingOnYou). */
export function useWaitingOnYou(on = true): number {
  const { q } = useAiQueue(on ? 60_000 : 0)
  return useMemo(() => (q ? waitingOnYou(q) : 0), [q])
}
