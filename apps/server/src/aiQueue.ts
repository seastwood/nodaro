import * as Y from 'yjs'
import { WORKSPACE_DOC, effectiveFolderId, findAiTasks, folderPaths, listFolders, noteDocName, plainOf, compareQueue, type Priority } from '@nodaro/core'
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
  /** its place in the queue, when you dragged it there (see compareQueue) */
  order: number | null
  /** a pause point before it: automations stop here until you continue */
  pause: boolean
  /** only for your AI on the server (not an agent or automation) */
  yourAi: boolean
  /** only a question about it */
  ask: boolean
  /** waiting: the unfinished to-dos it comes after */
  after: { noteId: string; text: string }[]
  /** finished (or asked, or answered): what the AI wrote – its last ✅ / 🚫 / 💡 / ❓ line, without the mark */
  summary: string | null
  /** the commit its changes went into (autoCommit's "· committed abc1234 pushed to main" at the end of its ✅ line) */
  commit: TaskCommit | null
}

export interface TaskCommit {
  hash: string
  branch: string
  pushed: boolean
  /** a pull request (a branch of its own per to-do) */
  pr: boolean
  url: string | null
}

const REPLY = /^(✅|🚫|💡|❓)\s*/
const COMMITTED = /\s·\s*committed ([0-9a-f]{7,40}) (?:(pushed to|on) (\S+)(?: \(pull request\))?)( \(not pushed\))?\s*$/

/** The AI's last reply line under a to-do, as text, and the commit linked at its end (see AutoCommit.link). */
export function replyOf(el: Y.XmlElement): { summary: string | null; commit: TaskCommit | null } {
  const line = el
    .toArray()
    .filter((c): c is Y.XmlElement => c instanceof Y.XmlElement && c.nodeName === 'paragraph')
    .reverse()
    .find((p) => REPLY.test(plainOf(p).trim()))
  if (!line) return { summary: null, commit: null }
  let text = plainOf(line).trim()
  let commit: TaskCommit | null = null
  const m = COMMITTED.exec(text)
  if (m) {
    let url: string | null = null
    for (const x of line.toArray())
      if (x instanceof Y.XmlText)
        for (const d of x.toDelta() as { insert?: unknown; attributes?: { link?: { href?: string } } }[])
          if (typeof d.insert === 'string' && d.attributes?.link?.href && /^[0-9a-f]{7,40}$/.test(d.insert.trim().split(/\s/)[0]) && m[1].startsWith(d.insert.trim().split(/\s/)[0])) url = d.attributes.link.href
    commit = { hash: m[1], branch: m[3], pushed: m[2] === 'pushed to' && !m[4], pr: /\(pull request\)/.test(m[0]), url }
    text = text.slice(0, m.index).trim()
  }
  text = text.replace(REPLY, '').replace(/\s*→\s*\[\[[^\]]*\]\]\s*$/, '').trim()
  return { summary: text ? (text.length > 400 ? `${text.slice(0, 399).trimEnd()}…` : text) : null, commit }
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
        order: t.order,
        pause: t.pause,
        yourAi: Boolean(t.for),
        ask: t.ask,
        // a blocker you can't see is named only as "a to-do"
        after: state === 'waiting' ? blockers.map((b) => ({ noteId: b.noteId, text: allowed(b.noteId) ? b.text : '' })) : [],
        ...(state === 'queued' || state === 'waiting' || state === 'working' ? { summary: null, commit: null } : replyOf(t.el)),
      })
    }
  }
  return out.sort(
    (a, b) =>
      ORDER.indexOf(a.state) - ORDER.indexOf(b.state) ||
      (a.state === 'queued' || a.state === 'waiting' ? compareQueue(a, b) : (b.at ?? 0) - (a.at ?? 0)),
  )
}
