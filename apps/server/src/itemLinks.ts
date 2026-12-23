import * as Y from 'yjs'
import { AI_ATTRS, getContent, noteDocName, plainOf } from '@nodaro/core'
import type { SyncEngine } from './sync'

/**
 * Where every to-do is
 * ====================
 *
 * A to-do is a thing of its own, known by its id, not a place in a note. It
 * keeps that id wherever it goes (another note, a Backlog, put away in
 * "Finished AI prompts"), so a ref to it ("noteId:aiId") only says where it
 * was when the ref was written: a hint. This index says where it is now, for
 * everything that follows a ref: links in notes, AI apps' task ids, runs,
 * commits, notifications.
 *
 * It also knows which to-do each result note belongs to (the to-do's
 * "✅ … → [[Result: …]]" line), for result notes from before they linked back
 * to the to-do itself.
 *
 * Kept in memory, and brought up to date when asked: only notes saved since
 * (or open right now) are read again.
 */

export interface FoundItem {
  noteId: string
  title: string
  text: string
}

interface NoteItems {
  at: number
  /** aiId → its first line */
  items: Map<string, string>
  /** result note → the to-do whose outcome links to it */
  results: Map<string, string>
}

/** The result notes a to-do's own lines end with ("… → [[Result: …]]"), not ones it only mentions. */
function resultsOf(item: Y.XmlElement): string[] {
  const out: string[] = []
  for (const p of item.toArray()) {
    if (!(p instanceof Y.XmlElement) || p.nodeName !== 'paragraph') continue
    let before = ''
    for (const c of p.toArray()) {
      if (c instanceof Y.XmlText) before = (c.toDelta() as { insert: unknown }[]).map((d) => (typeof d.insert === 'string' ? d.insert : '')).join('')
      else {
        const to = c instanceof Y.XmlElement && c.nodeName === 'noteLink' && !c.getAttribute('item') ? c.getAttribute('noteId') : null
        if (to && /→\s*$/.test(before)) out.push(to)
        before = ''
      }
    }
  }
  return out
}

function readItems(doc: Y.Doc | null, at: number): NoteItems {
  const items = new Map<string, string>()
  const results = new Map<string, string>()
  const walk = (e: Y.XmlElement | Y.XmlFragment) => {
    for (const c of e.toArray()) {
      if (!(c instanceof Y.XmlElement)) continue
      const id = c.nodeName === 'taskItem' ? (c.getAttribute(AI_ATTRS.id) as unknown) : null
      if (typeof id === 'string' && id && !items.has(id)) {
        const first = c.toArray().find((x): x is Y.XmlElement => x instanceof Y.XmlElement && x.nodeName === 'paragraph')
        items.set(id, (first ? plainOf(first) : '').replace(/\s+/g, ' ').trim())
        for (const r of resultsOf(c)) results.set(r, id)
      }
      walk(c)
    }
  }
  if (doc) walk(getContent(doc))
  return { at, items, results }
}

export class ItemIndex {
  private static of = new WeakMap<SyncEngine, ItemIndex>()
  private notes = new Map<string, NoteItems>()
  /** aiId → the notes it's in (one, unless it was copied) */
  private places = new Map<string, Set<string>>()

  private constructor(private sync: SyncEngine) {}

  /** This server's index, up to date. */
  static get(sync: SyncEngine): ItemIndex {
    let index = ItemIndex.of.get(sync)
    if (!index) ItemIndex.of.set(sync, (index = new ItemIndex(sync)))
    index.refresh()
    return index
  }

  private refresh() {
    const rows = this.sync.store.db.prepare("SELECT name, updated_at FROM documents WHERE name LIKE 'note:%'").all() as { name: string; updated_at: number }[]
    const saved = new Map(rows.map((r) => [r.name, r.updated_at]))
    const meta = this.sync.noteMeta()
    for (const id of [...this.notes.keys()]) if (!meta.has(id)) this.put(id, null)
    for (const id of meta.keys()) {
      const name = noteDocName(id)
      // a note open right now may be ahead of its saved copy
      const at = this.sync.hocuspocus.documents.has(name) ? -1 : (saved.get(name) ?? 0)
      const had = this.notes.get(id)
      if (!had || had.at !== at || at === -1) this.put(id, readItems(this.sync.getDoc(name), at))
    }
  }

  private put(noteId: string, now: NoteItems | null) {
    for (const aiId of this.notes.get(noteId)?.items.keys() ?? []) {
      const at = this.places.get(aiId)
      at?.delete(noteId)
      if (!at?.size) this.places.delete(aiId)
    }
    if (!now) return void this.notes.delete(noteId)
    this.notes.set(noteId, now)
    for (const aiId of now.items.keys()) {
      const at = this.places.get(aiId)
      if (at) at.add(noteId)
      else this.places.set(aiId, new Set([noteId]))
    }
  }

  /** Where the to-do is: in `hint` if it's (still) there, else wherever it went (copied: the note edited last). */
  find(aiId: string, allowed: (noteId: string) => boolean, hint?: string, inBin = false): FoundItem | null {
    const meta = this.sync.noteMeta()
    const at = [...(this.places.get(aiId) ?? [])]
      .map((id) => meta.get(id))
      .filter((n): n is NonNullable<typeof n> => Boolean(n && Boolean(n.trashedAt) === inBin && allowed(n.id)))
      .sort((a, b) => Number(b.id === hint) - Number(a.id === hint) || b.updatedAt - a.updatedAt)[0]
    return at ? { noteId: at.id, title: at.title || 'Untitled', text: this.notes.get(at.id)?.items.get(aiId) ?? '' } : null
  }

  /** The to-do this result note was written for (its id). */
  resultOf(resultNoteId: string): string | null {
    const meta = this.sync.noteMeta()
    for (const [noteId, n] of this.notes) {
      const aiId = n.results.get(resultNoteId)
      if (aiId && !meta.get(noteId)?.trashedAt) return aiId
    }
    return null
  }
}

/** Where the to-do with this id is now, among the notes `allowed`; `hint`: the note a ref to it names. */
export function findItem(sync: SyncEngine, aiId: string, allowed: (noteId: string) => boolean, hint?: string): FoundItem | null {
  return ItemIndex.get(sync).find(aiId, allowed, hint)
}

/** A ref ("noteId:aiId") the server itself kept → where that to-do is now (as it was, when it's nowhere). */
export function currentRef(sync: SyncEngine, ref: string): { noteId: string; aiId: string } {
  const [noteId, aiId] = ref.split(':')
  // nearly always still where it was: no need to look further
  if (readItems(sync.getDoc(noteDocName(noteId)), 0).items.has(aiId)) return { noteId, aiId }
  return { noteId: findItem(sync, aiId, () => true, noteId)?.noteId ?? noteId, aiId }
}
