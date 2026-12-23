import { fullRef, inQueueOrder, noteDocName, taskNodes, type NoteData, type QueueKey, type TaskNode } from '@nodaro/core'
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

export class TaskGraph {
  private items = new Map<string, GraphItem>()
  private waiting = new Map<string, string[]>()

  /** each id's ref, for refs to a to-do that has moved to another note since */
  private byId = new Map<string, string>()

  constructor(items: Iterable<GraphItem>) {
    const all = [...items]
    for (const it of all) if (!this.byId.has(it.id)) this.byId.set(it.id, it.ref)
    const known = new Set(all.map((it) => it.ref))
    const now = (ref: string) => (known.has(ref) ? ref : (this.byId.get(ref.split(':')[1]) ?? ref))
    // (copies: the items are kept between builds)
    for (const it of all) this.items.set(it.ref, { ...it, after: [...new Set(it.after.map(now))], from: it.from && now(it.from) })
    for (const it of this.items.values()) for (const a of it.after) this.waiting.set(a, [...(this.waiting.get(a) ?? []), it.ref])
  }

  /** Every to-do with an id in the notes (not trashed ones). Only notes saved since the last time are read again. */
  static build(sync: SyncEngine, notes: Iterable<NoteData> = sync.noteMeta().values()): TaskGraph {
    let cache = caches.get(sync)
    if (!cache) caches.set(sync, (cache = new Map()))
    const saved = new Map(
      (sync.store.db.prepare("SELECT name, updated_at FROM documents WHERE name LIKE 'note:%'").all() as { name: string; updated_at: number }[]).map((r) => [r.name, r.updated_at]),
    )
    const out: GraphItem[] = []
    for (const n of notes) {
      if (n.trashedAt) continue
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
    return new TaskGraph(out)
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

  blocked(ref: string): boolean {
    return this.blockers(ref).length > 0
  }

  /** The to-dos that wait for this one. */
  dependents(ref: string): GraphItem[] {
    return (this.waiting.get(ref) ?? []).map((r) => this.items.get(r)).filter((x): x is GraphItem => Boolean(x))
  }

  /** The ones that wait only for this one (still open): finishing it frees them. */
  freedBy(ref: string): GraphItem[] {
    return this.dependents(ref).filter((d) => !d.done && this.blockers(d.ref).every((b) => b.ref === ref))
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
