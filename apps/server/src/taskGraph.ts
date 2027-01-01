import { WORKSPACE_DOC, folderRules, fullRef, inQueueOrder, listFolders, noteArchived, noteDocName, taskNodes, type NoteData, type QueueKey, type TaskNode } from '@nodaro/core'
import type { SyncEngine } from './sync'

/**
 * The task graph across notes
 * ===========================
 *
 * Every to-do with an id (core/aiTasks.ts taskNodes), with its "after" links
 * read as full refs ("noteId:aiId"). Answers what an agent needs: is this one
 * blocked (and by what), what does finishing it free up, would a new link
 * make a loop. Built for each question from a per-note cache (a note is read
 * again only when it was saved since).
 */

export interface GraphItem extends Omit<TaskNode, 'after' | 'el'> {
  noteId: string
  ref: string
  /** full refs */
  after: string[]
}

/**
 * What holds a waiting to-do up in the end, following its waits down to the first ones that aren't waiting themselves:
 *  - for you: 'question' (an AI asked you), 'todo' (not handed to AI: yours to tick, or to hand over), 'dropped' (an AI
 *    gave up on it and it isn't ticked), 'loop' (they wait for each other)
 *  - moving by itself: 'working', 'ready'
 */
export type RootKind = 'question' | 'todo' | 'dropped' | 'loop' | 'working' | 'ready'
/** the causes that are for you */
export type StuckKind = Extract<RootKind, 'question' | 'todo' | 'dropped' | 'loop'>
export interface Root {
  kind: RootKind
  item: GraphItem
}

export class TaskGraph {
  private items = new Map<string, GraphItem>()
  private waiting = new Map<string, string[]>()

  /** each id's ref, for refs to a to-do that has moved to another note since */
  private byId = new Map<string, string>()

  /** the to-dos made from each to-do, or from each note (a plan) */
  private made = new Map<string, string[]>()

  /** `isNote`: is there such a note (a to-do can be made from one) */
  constructor(
    items: Iterable<GraphItem>,
    private isNote: (id: string) => boolean = () => false,
  ) {
    const all = [...items]
    for (const it of all) if (!this.byId.has(it.id)) this.byId.set(it.id, it.ref)
    const known = new Set(all.map((it) => it.ref))
    const now = (ref: string) => (known.has(ref) ? ref : (this.byId.get(ref.split(':')[1]) ?? ref))
    // (copies: the items are kept between builds)
    for (const it of all) this.items.set(it.ref, { ...it, after: [...new Set(it.after.map(now))], from: it.from && now(it.from) })
    for (const it of this.items.values()) for (const a of it.after) this.waiting.set(a, [...(this.waiting.get(a) ?? []), it.ref])
    for (const it of this.items.values()) {
      const from = this.madeFrom(it.ref)
      if (from) this.made.set(from, [...(this.made.get(from) ?? []), it.ref])
    }
  }

  /** Every to-do with an id in the notes (not deleted or archived ones). Only notes saved since the last time are read again. */
  static build(sync: SyncEngine, notes: Iterable<NoteData> = sync.noteMeta().values()): TaskGraph {
    let cache = caches.get(sync)
    if (!cache) caches.set(sync, (cache = new Map()))
    const saved = new Map(
      (sync.store.db.prepare("SELECT name, updated_at FROM documents WHERE name LIKE 'note:%'").all() as { name: string; updated_at: number }[]).map((r) => [r.name, r.updated_at]),
    )
    const out: GraphItem[] = []
    const there = new Set<string>()
    const ws = sync.getDoc(WORKSPACE_DOC)
    const rules = folderRules(ws ? listFolders(ws) : [])
    for (const n of notes) {
      if (n.trashedAt || noteArchived(n, rules)) continue
      there.add(n.id)
      const name = noteDocName(n.id)
      // a note open right now may be ahead of its saved copy
      const at = sync.hocuspocus.documents.has(name) ? -1 : (saved.get(name) ?? 0)
      let hit = cache.get(n.id)
      if (!hit || hit.at !== at || at === -1) {
        const doc = sync.getDoc(name)
        // (the elements aren't kept: only what the graph needs)
        hit = { at, items: doc ? taskNodes(doc).map((t) => graphItem(n.id, t)) : [] }
        cache.set(n.id, hit)
      }
      out.push(...hit.items)
    }
    return new TaskGraph(out, (id) => there.has(id))
  }

  all(): IterableIterator<GraphItem> {
    return this.items.values()
  }

  get(ref: string): GraphItem | undefined {
    return this.items.get(ref) ?? this.items.get(this.byId.get(ref.split(':')[1]) ?? '')
  }

  /**
   * What it waits for that isn't finished. A blocker that's gone (deleted, or in a note that's
   * gone) doesn't hold it up.
   */
  blockers(ref: string): GraphItem[] {
    return (this.items.get(ref)?.after ?? []).map((r) => this.items.get(r)).filter((b): b is GraphItem => Boolean(b && !b.done))
  }

  /** Everything it comes after, finished or not. */
  comesAfter(ref: string): GraphItem[] {
    return (this.items.get(ref)?.after ?? []).map((r) => this.items.get(r)).filter((b): b is GraphItem => Boolean(b))
  }

  blocked(ref: string): boolean {
    return this.blockers(ref).length > 0
  }

  /** The root causes of its waiting (see RootKind), each once. */
  roots(ref: string, now = Date.now()): Root[] {
    const out = new Map<string, Root>()
    const seen = new Set<string>()
    const path: string[] = []
    const visit = (at: string) => {
      seen.add(at)
      path.push(at)
      for (const b of this.blockers(at)) {
        const i = path.indexOf(b.ref)
        if (i >= 0) {
          // named by the same one of them, wherever it's reached from
          const first = path.slice(i).sort()[0]
          out.set(first, { kind: 'loop', item: this.items.get(first)! })
          continue
        }
        if (seen.has(b.ref)) continue
        const stale = b.status === 'working' && b.lease !== null && b.lease < now
        if (b.status === null) out.set(b.ref, { kind: 'todo', item: b })
        else if (b.status === 'question' || b.status === 'dropped') out.set(b.ref, { kind: b.status, item: b })
        else if (b.status === 'working' && !stale) out.set(b.ref, { kind: 'working', item: b })
        else if (this.blocked(b.ref)) visit(b.ref)
        else out.set(b.ref, { kind: 'ready', item: b })
      }
      path.pop()
    }
    visit(ref)
    return [...out.values()]
  }

  /** Does `ref` wait for `other`, however far down? */
  waitsOn(ref: string, other: string): boolean {
    const seen = new Set<string>()
    const stack = [ref]
    while (stack.length) {
      for (const b of this.blockers(stack.pop()!)) {
        if (b.ref === other) return true
        if (!seen.has(b.ref)) (seen.add(b.ref), stack.push(b.ref))
      }
    }
    return false
  }

  /** The to-dos that wait for this one. */
  dependents(ref: string): GraphItem[] {
    return (this.waiting.get(ref) ?? []).map((r) => this.items.get(r)).filter((x): x is GraphItem => Boolean(x))
  }

  /** The ones that wait only for this one (still open): finishing it frees them. */
  freedBy(ref: string): GraphItem[] {
    return this.dependents(ref).filter((d) => !d.done && this.blockers(d.ref).every((b) => b.ref === ref))
  }

  /** How many open to-dos wait for this one, however far down. */
  heldUp(ref: string): number {
    if (this.items.get(ref)?.done !== false) return 0
    const seen = new Set([ref])
    const stack = [ref]
    while (stack.length) for (const d of this.dependents(stack.pop()!)) if (!d.done && !seen.has(d.ref)) (seen.add(d.ref), stack.push(d.ref))
    return seen.size - 1
  }

  /** Does it hold others up until you do something about it, and why (see RootKind)? One that waits itself isn't the one to start with. */
  needsYou(ref: string): StuckKind | null {
    const it = this.items.get(ref)
    if (!it || it.done || this.dependents(ref).every((d) => d.done)) return null
    if (it.status === 'question' || it.status === 'dropped') return it.status
    if (this.blocked(ref)) return this.waitsOn(ref, ref) ? 'loop' : null
    return it.status === null ? 'todo' : null
  }

  /** What it was made from, while that's there: a to-do ("noteId:aiId"), or a note like a plan ("noteId"). */
  madeFrom(ref: string): string | null {
    const from = this.items.get(ref)?.from
    return from && from !== ref && (this.items.has(from) || (!from.includes(':') && this.isNote(from))) ? from : null
  }

  /** Everything made from a to-do or a note, and from those, however far down (without itself). */
  madeOf(ref: string): GraphItem[] {
    const seen = new Set([ref])
    const stack = [ref]
    while (stack.length) for (const r of this.made.get(stack.pop()!) ?? []) if (!seen.has(r)) (seen.add(r), stack.push(r))
    seen.delete(ref)
    return [...seen].map((r) => this.items.get(r)!)
  }

  /** The first one a to-do comes from, going back through what each was made from (itself, when it wasn't). */
  originOf(ref: string): string {
    const seen = new Set([ref])
    let at = ref
    for (let up = this.madeFrom(at); up && !seen.has(up); up = this.madeFrom(at)) (seen.add(up), (at = up))
    return at
  }

  /** The to-dos related to one (or to a note): all that came from the same origin, and what it comes after and what waits for it, however far. */
  related(ref: string): Set<string> {
    const origin = this.originOf(ref)
    const out = new Set([origin, ref, ...this.madeOf(origin).map((it) => it.ref)].filter((r) => this.items.has(r)))
    for (const next of [(r: string) => this.comesAfter(r), (r: string) => this.dependents(r)]) {
      const seen = new Set([ref])
      const stack = [ref]
      while (stack.length) for (const x of next(stack.pop()!)) if (!seen.has(x.ref)) (seen.add(x.ref), out.add(x.ref), stack.push(x.ref))
    }
    return out
  }

  /** Would `ref` waiting for `after` make a loop (something it waits for, waiting – however far down – for it)? */
  wouldLoop(ref: string, after: string[]): string | null {
    for (const start of after) {
      const seen = new Set<string>()
      const stack = [start]
      while (stack.length) {
        const cur = stack.pop()!
        if (cur === ref) return start
        if (seen.has(cur)) continue
        seen.add(cur)
        stack.push(...(this.items.get(cur)?.after ?? []))
      }
    }
    return null
  }
}

const caches = new WeakMap<SyncEngine, Map<string, { at: number; items: GraphItem[] }>>()

/** A note's to-dos changed on the server: read them again next time. */
export function forgetNote(sync: SyncEngine, noteId: string) {
  caches.get(sync)?.delete(noteId)
}

export function graphItem(noteId: string, t: TaskNode): GraphItem {
  const { el: _el, ...rest } = t
  return { ...rest, noteId, ref: `${noteId}:${t.id}`, after: t.after.map((a) => fullRef(a, noteId)) }
}

/** Ready work in the order to do it: the queue order (priority, where you put it, then oldest first; see compareQueue). */
export function byPriority<T extends QueueKey>(list: T[]): T[] {
  return inQueueOrder(list)
}
