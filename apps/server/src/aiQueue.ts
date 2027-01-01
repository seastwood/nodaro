import * as Y from 'yjs'
import { WORKSPACE_DOC, effectiveFolderId, findAiTasks, folderPaths, listFolders, noteDocName, plainOf, compareQueue, type Priority } from '@nodaro/core'
import type { SyncEngine } from './sync'
import { TaskGraph, type Root, type RootKind } from './taskGraph'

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
  /** question or needs: you saved it for later, and why */
  later: boolean
  laterWhy: string | null
  priority: Priority | null
  /** its place in the queue, when you dragged it there (see compareQueue) */
  order: number | null
  /** a pause point before it: automations stop here until you continue */
  pause: boolean
  /** the Claude model the user chose for it (null: Auto) */
  model: string | null
  /** only for your AI on the server (not an agent or automation) */
  yourAi: boolean
  /** only a question about it */
  ask: boolean
  /** waiting: the unfinished to-dos it comes after */
  after: { noteId: string; text: string }[]
  /** waiting: what it comes down to, those for you first */
  why: QueueWhy[]
  /** finished (or asked, or answered): what the AI wrote – its last ✅ / 🚫 / 💡 / ❓ line, without the mark */
  summary: string | null
  /** the commit its changes went into (autoCommit's "· committed abc1234 pushed to main" at the end of its ✅ line) */
  commit: TaskCommit | null
  /** all of them, one for each repository it changed (`commit` is the first) */
  commits: TaskCommit[]
}

/** What holds a waiting to-do up in the end (see TaskGraph.roots). */
export interface QueueWhy {
  /** 'unreachable': Ready for AI, but no AI may open its note (a locked folder, say), so it's never picked up */
  kind: RootKind | 'unreachable'
  noteId: string
  aiId: string
  /** empty, like its title and note, when it's in a note you can't see (a locked folder) */
  text: string
  title: string
  /** the AI's question, or why it dropped it */
  note: string | null
  /** it was finished, and your follow-up opened it again */
  again: boolean
  /** a question you saved for later */
  later: boolean
}

export interface TaskCommit {
  /** one of the project's other repositories, by name; null: the main one */
  repo: string | null
  hash: string
  branch: string
  pushed: boolean
  /** a pull request (a branch of its own per to-do) */
  pr: boolean
  url: string | null
}

const REPLY = /^(✅|🚫|💡|❓)\s*/
// (a repository's name never has a "·", see repoName in projects.ts: so one commit's match can't run into the next)
const COMMITTED = /\s·\s*committed ([0-9a-f]{7,40})(?: in ([^·]+?))? (pushed to|on) (\S+)( \(pull request\))?( \(not pushed\))?\s*$/

/** The commits linked at the end of a reply line, and the line's text without them. */
function commitsIn(line: Y.XmlElement): { rest: string; commits: TaskCommit[] } {
  let rest = plainOf(line).trim()
  const commits: TaskCommit[] = []
  // from the end: one for each repository
  for (let m = COMMITTED.exec(rest); m; m = COMMITTED.exec(rest)) {
    commits.unshift({ hash: m[1], repo: m[2] ?? null, branch: m[4], pushed: m[3] === 'pushed to' && !m[6], pr: Boolean(m[5]), url: linkOf(line, m[1]) })
    rest = rest.slice(0, m.index).trim()
  }
  return { rest, commits }
}

/** Every commit a to-do got, oldest first: a follow-up's ✅ line has its own. */
export function allCommitsOf(el: Y.XmlElement): TaskCommit[] {
  const out = new Map<string, TaskCommit>()
  for (const c of el.toArray())
    if (c instanceof Y.XmlElement && c.nodeName === 'paragraph' && plainOf(c).trim().startsWith('✅')) for (const x of commitsIn(c).commits) out.set(`${x.repo ?? ''}/${x.hash}`, x)
  return [...out.values()]
}

/** The AI's last reply line under a to-do, as text, and the commits linked at its end (see AutoCommit.link). */
export function replyOf(el: Y.XmlElement): { summary: string | null; commit: TaskCommit | null; commits: TaskCommit[] } {
  const line = el
    .toArray()
    .filter((c): c is Y.XmlElement => c instanceof Y.XmlElement && c.nodeName === 'paragraph')
    .reverse()
    .find((p) => REPLY.test(plainOf(p).trim()))
  if (!line) return { summary: null, commit: null, commits: [] }
  const { rest, commits } = commitsIn(line)
  const text = rest.replace(REPLY, '').replace(/\s*→\s*\[\[[^\]]*\]\]\s*$/, '').trim()
  return { summary: text ? (text.length > 400 ? `${text.slice(0, 399).trimEnd()}…` : text) : null, commit: commits[0] ?? null, commits }
}

/** Where a commit's hash in a reply line links to. */
function linkOf(line: Y.XmlElement, hash: string): string | null {
  let url: string | null = null
  for (const x of line.toArray())
    if (x instanceof Y.XmlText)
      for (const d of x.toDelta() as { insert?: unknown; attributes?: { link?: { href?: string } } }[]) {
        const word = typeof d.insert === 'string' ? d.insert.trim().split(/\s/)[0] : ''
        if (d.attributes?.link?.href && /^[0-9a-f]{7,40}$/.test(word) && hash.startsWith(word)) url = d.attributes.link.href
      }
  return url
}

const ORDER: QueueState[] = ['question', 'needs', 'working', 'queued', 'waiting', 'done', 'dropped']
/** finished ones are shown for this long */
export const RECENT_MS = 24 * 3_600_000

/**
 * `visible`: whose text may be told where another to-do waits for it (all but locked notes; `allowed` also leaves out folders
 * kept from search). `reach`: can an AI pick up a to-do in this note?
 */
export function aiQueue(
  sync: SyncEngine,
  allowed: (noteId: string) => boolean,
  { now = Date.now(), visible = allowed, reach = () => true }: { now?: number; visible?: (noteId: string) => boolean; reach?: (noteId: string, yourAi: boolean) => boolean } = {},
): QueueItem[] {
  const ws = sync.getDoc(WORKSPACE_DOC)
  const paths = folderPaths(ws ? listFolders(ws) : [])
  const live = new Set(paths.keys())
  const graph = TaskGraph.build(sync)
  const meta = sync.noteMeta()
  // (many to-dos can wait for the same one)
  const whys = new Map<string, QueueWhy>()
  const whyOf = ({ kind, item: r }: Root): QueueWhy => {
    const key = `${kind}:${r.ref}` // (by the kind: a loop's name can be a cause of its own too)
    let w = whys.get(key)
    if (!w) {
      const seen = visible(r.noteId)
      let note: string | null = null
      let stuck = false
      let later = false
      if (kind === 'question' || kind === 'dropped' || kind === 'ready') {
        const doc = sync.getDoc(noteDocName(r.noteId))
        const t = doc && findAiTasks(doc, now).find((x) => x.id === r.id)
        if (t && kind === 'ready') stuck = !reach(r.noteId, Boolean(t.for))
        if (t) later = t.later
        if (t && kind !== 'ready' && seen) note = t.note ?? replyOf(t.el).summary
      }
      w = { kind: stuck ? 'unreachable' : kind, noteId: r.noteId, aiId: r.id, text: seen ? r.text : '', title: seen ? meta.get(r.noteId)?.title || 'Untitled' : '', note, again: seen && r.again, later }
      whys.set(key, w)
    }
    return w
  }
  const WHY: QueueWhy['kind'][] = ['question', 'dropped', 'unreachable', 'todo', 'loop', 'working', 'ready']
  const out: QueueItem[] = []
  for (const m of meta.values()) {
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
        later: t.later,
        laterWhy: t.laterWhy,
        priority: t.priority,
        order: t.order,
        pause: t.pause,
        model: t.model,
        yourAi: Boolean(t.for),
        ask: t.ask,
        // a blocker you can't see is named only as "a to-do"
        after: state === 'waiting' ? blockers.map((b) => ({ noteId: b.noteId, text: visible(b.noteId) ? b.text : '' })) : [],
        why: state === 'waiting' ? graph.roots(`${m.id}:${t.id}`, now).map(whyOf).sort((a, b) => WHY.indexOf(a.kind) - WHY.indexOf(b.kind)) : [],
        ...(state === 'queued' || state === 'waiting' || state === 'working' ? { summary: null, commit: null, commits: [] } : replyOf(t.el)),
      })
    }
  }
  return out.sort(
    (a, b) =>
      ORDER.indexOf(a.state) - ORDER.indexOf(b.state) ||
      (a.state === 'queued' || a.state === 'waiting' ? compareQueue(a, b) : (b.at ?? 0) - (a.at ?? 0)),
  )
}
