import * as Y from 'yjs'
import { WORKSPACE_DOC, compareQueue, encryptedFolderOf, extractNote, findAiTasks, folderRules, getContent, goAheadOf, listFolders, noteArchived, noteDocName, noteReadOnly, readAiTask, updateNote, type AiTask, type NoteData } from '@nodaro/core'
import { log } from './log'
import { snapshotNow } from './versions'
import { TaskGraph } from './taskGraph'
import type { SyncEngine } from './sync'

/**
 * Keeping a note's AI to-dos sorted
 * =================================
 *
 * A note can keep its AI to-dos in order by itself (`aiSort` on the note, off by default): in each list, those
 * waiting on you first (also for your go-ahead), then what's being worked on, what's ready in the order it will be taken (compareQueue), what
 * waits for other to-dos, what you saved for later, and the finished ones, newest first. Your own to-dos keep their
 * places in the list, and the AI ones sort around them.
 *
 * Yjs can't move an item: it's taken out and a copy put in elsewhere. Two devices doing that at once would leave two
 * copies, and something typed in the old one meanwhile would be lost. So only the server sorts, once the note has been
 * quiet for a moment, it moves as few as it can, and never one you're in (the app says which: see lib/todoHold.ts).
 */

/** no one has changed the note for this long */
const QUIET = 4000
/** looked at again while you're in a to-do that should move */
const HELD = 5000

/** Where a to-do belongs (lower: further up). */
function rankOf(t: AiTask, blocked: (id: string) => boolean): number {
  if (t.later) return 5
  if (t.status === 'done' && t.needs) return 1
  if (t.checked || t.status === 'done' || t.status === 'dropped') return 6
  if (t.status === 'question') return 0
  if (t.status === 'working' && !t.stale) return 2
  return blocked(t.id) ? 4 : 3
}

/** The heaviest run of `seq` that's in rising order already: what can stay where it is. */
function staying(seq: number[], weight: number[]): Set<number> {
  const best: number[] = []
  const from: number[] = []
  let end = -1
  for (let i = 0; i < seq.length; i++) {
    best[i] = weight[i]
    from[i] = -1
    for (let j = 0; j < i; j++) if (seq[j] < seq[i] && best[j] + weight[i] > best[i]) ((best[i] = best[j] + weight[i]), (from[i] = j))
    if (end < 0 || best[i] > best[end]) end = i
  }
  const out = new Set<number>()
  for (let i = end; i >= 0; i = from[i]) out.add(i)
  return out
}

/**
 * Sort the AI to-dos in each list of the note (`dry`: only say what it would do). `held`: the ones not to touch.
 * Returns how many move, and whether a list has to wait because of one that's held.
 */
export function sortAiTodos(doc: Y.Doc, { blocked = () => false, held = new Set(), now = Date.now(), dry = false }: { blocked?: (id: string) => boolean; held?: ReadonlySet<string>; now?: number; dry?: boolean } = {}): { moved: number; waiting: boolean } {
  let moved = 0
  let waiting = false
  const sortList = (list: Y.XmlElement) => {
    const kids = list.toArray() as (Y.XmlElement | Y.XmlText)[]
    const ai = kids.flatMap((el, i): { t: Pick<AiTask, 'id' | 'at' | 'priority' | 'order'>; i: number; rank: number }[] => {
      if (!(el instanceof Y.XmlElement) || el.nodeName !== 'taskItem') return []
      const t = readAiTask(el, now)
      if (t) return [{ t, i, rank: rankOf(t, blocked) }]
      // one that waits for your go-ahead: with what's for you
      const go = goAheadOf(el)
      return go?.state === 'go' ? [{ t: { id: go.id, at: null, priority: null, order: null }, i, rank: 1 }] : []
    })
    if (ai.length < 2) return
    const order = [...ai].sort((a, b) => a.rank - b.rank || (a.rank === 3 || a.rank === 4 ? compareQueue(a.t, b.t) : (b.t.at ?? 0) - (a.t.at ?? 0)) || a.i - b.i)
    // (old index at each new place: your own to-dos stay at theirs)
    const want = kids.map((_, i) => i)
    ai.forEach((x, k) => (want[x.i] = order[k].i))
    if (want.every((from, i) => from === i)) return
    const byIndex = new Map(ai.map((x) => [x.i, x]))
    const fixed = (i: number) => !byIndex.has(i) || held.has(byIndex.get(i)!.t.id)
    // (a finished one rather moves than one still being written)
    const weight = (i: number) => (fixed(i) ? kids.length * 3 + 1 : byIndex.get(i)!.rank === 6 ? 2 : 3)
    const stay = staying(want, want.map(weight))
    if (want.some((i, k) => fixed(i) && !stay.has(k))) return void (waiting = true)
    moved += want.length - stay.size
    if (dry) return
    const copies = new Map<number, Y.XmlElement>()
    want.forEach((i, k) => !stay.has(k) && copies.set(i, (kids[i] as Y.XmlElement).clone()))
    for (const i of [...copies.keys()].sort((a, b) => b - a)) list.delete(i, 1)
    want.forEach((i, k) => copies.has(i) && list.insert(k, [copies.get(i)!]))
  }
  // the lists inside a to-do first: it may be copied after
  const walk = (el: Y.XmlElement | Y.XmlFragment) => {
    for (const c of el.toArray()) if (c instanceof Y.XmlElement) walk(c)
    if (el instanceof Y.XmlElement && el.nodeName === 'taskList') sortList(el)
  }
  walk(getContent(doc))
  return { moved, waiting }
}

/** Keeps the notes sorted that ask for it, as they change. */
export class TodoSorter {
  private timers = new Map<string, NodeJS.Timeout>()
  /** the notes kept sorted, as last seen (null: not looked yet) */
  private on: Set<string> | null = null
  /** when the next claim in a note runs out: that to-do is ready again, without a change to the note */
  private claims = new Map<string, NodeJS.Timeout>()
  /** just switched on: their version history gets the note as it was */
  private fresh = new Set<string>()
  /** the other notes a sorted one's to-dos wait for */
  private waitsFor = new Map<string, Set<string>>()
  private stopped = false

  constructor(
    private sync: SyncEngine,
    private quiet = QUIET,
  ) {
    sync.onStored.push((noteId) => this.changed(noteId))
    sync.onWorkspaceStored.push(() => this.look())
    this.look()
  }

  /** Which notes are kept sorted? One switched on is sorted now. */
  private look() {
    const before = this.on
    const ws = this.sync.getDoc(WORKSPACE_DOC)
    const rules = folderRules(ws ? listFolders(ws) : [])
    // (nothing changes in the archive or a read-only note: one taken out of it, or unlocked, is sorted then)
    this.on = new Set([...this.sync.noteMeta().values()].filter((n) => n.aiSort && !n.trashedAt && !noteArchived(n, rules) && !noteReadOnly(n, rules).readOnly).map((n) => n.id))
    for (const id of this.on)
      if (!before?.has(id)) {
        if (before) this.fresh.add(id)
        this.soon(id, before ? 0 : this.quiet)
      }
    for (const id of before ?? []) if (!this.on.has(id)) this.forget(id)
  }

  private forget(id: string) {
    clearTimeout(this.timers.get(id))
    this.timers.delete(id)
    clearTimeout(this.claims.get(id))
    this.claims.delete(id)
    this.fresh.delete(id)
    this.waitsFor.delete(id)
  }

  private changed(noteId: string) {
    if (!this.on?.size) return
    if (this.on.has(noteId)) this.soon(noteId)
    // (a to-do there may be what one here waits for)
    for (const [id, others] of this.waitsFor) if (id !== noteId && others.has(noteId)) this.soon(id)
  }

  private soon(noteId: string, ms = this.quiet) {
    if (this.stopped) return
    clearTimeout(this.timers.get(noteId))
    const t = setTimeout(() => {
      this.timers.delete(noteId)
      this.sort(noteId).catch((err) => log.error('sorting AI to-dos', noteId, err))
    }, ms)
    t.unref?.()
    this.timers.set(noteId, t)
  }

  /** Look again when the first claim in the note runs out. */
  private whenClaimEnds(noteId: string, tasks: AiTask[]) {
    clearTimeout(this.claims.get(noteId))
    this.claims.delete(noteId)
    const ends = tasks.flatMap((t) => (t.status === 'working' && !t.stale && t.lease ? [t.lease] : []))
    if (!ends.length) return
    const t = setTimeout(() => {
      this.claims.delete(noteId)
      this.soon(noteId, 0)
    }, Math.min(Math.max(0, Math.min(...ends) - Date.now()) + 50, 2 ** 31 - 1))
    t.unref?.()
    this.claims.set(noteId, t)
  }

  /** The to-dos someone is in right now, on any device. */
  private held(name: string): Set<string> {
    const out = new Set<string>()
    for (const s of this.sync.hocuspocus.documents.get(name)?.awareness.getStates().values() ?? []) {
      const ids = (s as { inTodos?: unknown }).inTodos
      if (Array.isArray(ids)) for (const id of ids) if (typeof id === 'string') out.add(id)
    }
    return out
  }

  private mayWrite(note: NoteData): boolean {
    const ws = this.sync.getDoc(WORKSPACE_DOC)
    if (!ws || note.trashedAt || !note.aiSort) return false
    const folders = listFolders(ws)
    const rules = folderRules(folders)
    return !encryptedFolderOf(note, folders) && !noteArchived(note, rules) && !noteReadOnly(note, rules).readOnly
  }

  async sort(noteId: string): Promise<number> {
    const name = noteDocName(noteId)
    const note = this.sync.noteMeta().get(noteId)
    const doc = this.sync.getDoc(name)
    if (this.stopped || !note || !doc || !this.mayWrite(note)) return 0
    const left = (this.sync.changedByApp.get(name) ?? 0) + this.quiet - Date.now()
    if (left > 0) return this.soon(noteId, left), 0
    const graph = TaskGraph.build(this.sync)
    const opts = { blocked: (id: string) => graph.blocked(`${noteId}:${id}`), held: this.held(name) }
    const tasks = findAiTasks(doc)
    this.whenClaimEnds(noteId, tasks)
    this.waitsFor.set(noteId, new Set(tasks.flatMap((t) => graph.comesAfter(`${noteId}:${t.id}`).map((b) => b.noteId)).filter((id) => id !== noteId)))
    // (looked at first: a change, even an empty one, saves the note, which would bring it back here)
    const plan = sortAiTodos(doc, { ...opts, dry: true })
    if (plan.waiting) this.soon(noteId, HELD)
    if (!plan.moved) return 0
    if (this.fresh.delete(noteId)) snapshotNow(this.sync.store, name, doc, 'Before its AI to-dos were sorted')
    let moved = 0
    await this.sync.change(name, (d) => {
      moved = sortAiTodos(d, { ...opts, held: this.held(name) }).moved
    })
    // a note named by its first to-do: by the one that's first now
    const now = this.sync.getDoc(name)
    if (moved && now) {
      const { title, snippet } = extractNote(now)
      if (title !== note.title || snippet !== note.snippet) await this.sync.change(WORKSPACE_DOC, (ws) => updateNote(ws, noteId, { title, snippet }))
    }
    return moved
  }

  stop() {
    this.stopped = true
    for (const t of [...this.timers.values(), ...this.claims.values()]) clearTimeout(t)
    this.timers.clear()
    this.claims.clear()
  }
}
