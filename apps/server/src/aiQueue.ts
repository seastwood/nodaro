import { WORKSPACE_DOC, effectiveFolderId, findAiTasks, folderPaths, listFolders, noteDocName, priorityRank, type Priority } from '@nodaro/core'
import type { SyncEngine } from './sync'
import { TaskGraph } from './taskGraph'

/**
 * The Ready-for-AI queue
 * ======================
 *
 * Every to-do handed to AI, across all the notes the caller may see, sorted
 * by what it needs: a question for you, being worked on, queued (free to
 * start), waiting for other to-dos, and the ones finished lately. For the
 * app's "AI" list under Tasks.
 */

/** needs: done, but the user has something to do (see NEEDS_YOU_MARK): listed until it's handled, however old */
export type QueueState = 'question' | 'needs' | 'working' | 'queued' | 'waiting' | 'done' | 'dropped'

export interface QueueItem {
  noteId: string
  title: string
  folder: string[]
  aiId: string
  text: string
  state: QueueState
  by: string | null
  /** working: the agent key that claimed it (to watch its work in the workspace) */
  key: string | null
  /** when its state last changed */
  at: number | null
  /** the AI's progress line, or its question / reason / what's for you */
  note: string | null
  priority: Priority | null
  /** only for your AI on the server (not an agent or automation) */
  yourAi: boolean
  /** only a question about it */
  ask: boolean
  /** waiting: the unfinished to-dos it comes after */
  after: { noteId: string; text: string }[]
}

const ORDER: QueueState[] = ['question', 'needs', 'working', 'queued', 'waiting', 'done', 'dropped']
/** finished ones are shown for this long */
export const RECENT_MS = 24 * 3_600_000

export function aiQueue(sync: SyncEngine, allowed: (noteId: string) => boolean, now = Date.now()): QueueItem[] {
  const ws = sync.getDoc(WORKSPACE_DOC)
  const paths = folderPaths(ws ? listFolders(ws) : [])
  const live = new Set(paths.keys())
  const graph = TaskGraph.build(sync)
  const out: QueueItem[] = []
  for (const m of sync.noteMeta().values()) {
    if (m.trashedAt || m.template || !allowed(m.id)) continue
    const doc = sync.getDoc(noteDocName(m.id))
    if (!doc) continue
    const f = effectiveFolderId(m, live)
    for (const t of findAiTasks(doc, now)) {
      const blockers = graph.blockers(`${m.id}:${t.id}`)
      let state: QueueState
      if (t.status === 'question') state = 'question'
      else if (t.status === 'done' && t.needs) state = 'needs'
      else if (t.status === 'working' && !t.stale) state = 'working'
      else if (t.status === 'ready' || t.stale) state = blockers.length ? 'waiting' : 'queued'
      else if ((t.at ?? 0) >= now - RECENT_MS) state = t.status === 'done' ? 'done' : 'dropped'
      else continue
      out.push({
        noteId: m.id,
        title: m.title || 'Untitled',
        folder: f ? (paths.get(f) ?? []) : [],
        aiId: t.id,
        text: t.text,
        state,
        by: t.by,
        key: state === 'working' ? t.key : null,
        at: t.at,
        note: state === 'needs' ? t.needs : state === 'queued' || state === 'waiting' ? null : t.note,
        priority: t.priority,
        yourAi: Boolean(t.for),
        ask: t.ask,
        // a blocker you can't see is named only as "a to-do"
        after: state === 'waiting' ? blockers.map((b) => ({ noteId: b.noteId, text: allowed(b.noteId) ? b.text : '' })) : [],
      })
    }
  }
  return out.sort(
    (a, b) =>
      ORDER.indexOf(a.state) - ORDER.indexOf(b.state) ||
      (a.state === 'queued' || a.state === 'waiting' ? priorityRank(a.priority) - priorityRank(b.priority) : 0) ||
      (a.state === 'queued' || a.state === 'waiting' ? (a.at ?? 0) - (b.at ?? 0) : (b.at ?? 0) - (a.at ?? 0)),
  )
}
