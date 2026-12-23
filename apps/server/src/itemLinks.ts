import * as Y from 'yjs'
import { AI_ATTRS, getContent, isPlainList, newId, noteDocName, plainOf } from '@nodaro/core'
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
  done: boolean
}

/** A to-do found by its words: `aiId` when it has one already, `i` its place among the note's checklist items. */
export interface ItemMatch extends FoundItem {
  aiId: string | null
  i: number
}

interface Item {
  i: number
  aiId: string | null
  /** its first line */
  text: string
  done: boolean
  /** in a checklist you tick through, not a to-do list */
  plain: boolean
}

interface NoteItems {
  at: number
  /** every checklist item, in order */
  all: Item[]
  /** aiId → the item */
  items: Map<string, Item>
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
  const all: Item[] = []
  const items = new Map<string, Item>()
  const results = new Map<string, string>()
  const walk = (e: Y.XmlElement | Y.XmlFragment, plain: boolean) => {
    for (const c of e.toArray()) {
      if (!(c instanceof Y.XmlElement)) continue
      if (c.nodeName === 'taskItem') {
        const id = c.getAttribute(AI_ATTRS.id) as unknown
        const checked = c.getAttribute('checked') as unknown
        const aiId = typeof id === 'string' && id ? id : null
        const item: Item = { i: all.length, aiId, text: firstLine(c), done: checked === true || checked === 'true', plain }
        all.push(item)
        if (aiId && !items.has(aiId)) {
          items.set(aiId, item)
          for (const r of resultsOf(c)) results.set(r, aiId)
        }
      }
      walk(c, plain || isPlainList(c))
    }
  }
  if (doc) walk(getContent(doc), false)
  return { at, all, items, results }
}

function firstLine(item: Y.XmlElement): string {
  const first = item.toArray().find((x): x is Y.XmlElement => x instanceof Y.XmlElement && x.nodeName === 'paragraph')
  return (first ? plainOf(first) : '').replace(/\s+/g, ' ').trim()
}

/**
 * The id of checklist item `i`, given one if it has none yet (a link needs it). Null when it isn't
 * there any more with that text.
 */
export async function giveItemId(sync: SyncEngine, noteId: string, i: number, text: string): Promise<string | null> {
  let id: string | null = null
  await sync.change(noteDocName(noteId), (doc) => {
    let n = -1
    const walk = (e: Y.XmlElement | Y.XmlFragment): boolean =>
      e.toArray().some((c) => {
        if (!(c instanceof Y.XmlElement)) return false
        if (c.nodeName !== 'taskItem' || ++n !== i) return walk(c)
        if (firstLine(c) !== text) return true
        const had = c.getAttribute(AI_ATTRS.id) as unknown
        id = typeof had === 'string' && had ? had : newId()
        if (id !== had) c.setAttribute(AI_ATTRS.id, id)
        return true
      })
    walk(getContent(doc))
  })
  return id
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
    if (!at) return null
    const item = this.notes.get(at.id)?.items.get(aiId)
    return { noteId: at.id, title: at.title || 'Untitled', text: item?.text ?? '', done: item?.done ?? false }
  }

  /** To-dos with all these words in their first line: open ones first, then by when their note was edited. */
  search(q: string, allowed: (noteId: string) => boolean, limit = 6): ItemMatch[] {
    const words = q.toLocaleLowerCase().split(/\s+/).filter(Boolean)
    if (!words.length) return []
    const meta = this.sync.noteMeta()
    const hits: { m: ItemMatch; at: number }[] = []
    for (const [noteId, n] of this.notes) {
      const note = meta.get(noteId)
      if (!note || note.trashedAt || note.template || !allowed(noteId)) continue
      for (const t of n.all) {
        const lower = t.text.toLocaleLowerCase()
        if (t.plain || !words.every((w) => lower.includes(w))) continue
        hits.push({ m: { noteId, title: note.title || 'Untitled', text: t.text, done: t.done, aiId: t.aiId, i: t.i }, at: note.updatedAt })
      }
    }
    return hits
      .sort((a, b) => Number(a.m.done) - Number(b.m.done) || b.at - a.at)
      .slice(0, limit)
      .map((h) => h.m)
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
