import MiniSearch from 'minisearch'
import { metaDb } from './db'
import { apiUrl, authHeaders, isSyncConfigured } from './settings'
import { Store } from './store'

/**
 * Search works offline: every note's text (typed text, handwriting
 * transcripts, text extracted from images/PDFs/audio by the server) is kept
 * in a local full-text index. When online, server results are merged in.
 */

const index = new MiniSearch<{ id: string; title: string; text: string }>({
  fields: ['title', 'text'],
  storeFields: ['title', 'text'],
  searchOptions: { boost: { title: 3 }, prefix: true, fuzzy: 0.2, combineWith: 'AND' },
})

/**
 * A long note's newest text, not in the index yet: indexing it takes long enough to stall typing (on a phone,
 * at every pause), so it waits until something searches.
 */
const unindexed = new Map<string, { id: string; title: string; text: string }>()
const LONG_TEXT = 20_000
function addToIndex(doc: { id: string; title: string; text: string }) {
  if (index.has(doc.id)) index.replace(doc)
  else index.add(doc)
}
function indexWaiting() {
  for (const doc of unindexed.values()) addToIndex(doc)
  unindexed.clear()
}
function dropFromIndex(id: string) {
  unindexed.delete(id)
  if (index.has(id)) index.discard(id)
}

/** note → the ids of the to-dos in it, as last seen here: where a to-do is, also offline and in encrypted notes (lib/itemJump.ts) */
const itemsIn = new Map<string, string[]>()

/** note → when each of its flash cards is due (0: new), as last seen here (lib/studyCount.ts); not there: not counted yet */
const cardsIn = new Map<string, number[]>()
/** goes up when any note's cards change */
export const cardTimesStore = new Store<{ n: number }>({ n: 0 })
export const cardTimesIn = (id: string) => cardsIn.get(id)
function setCards(id: string, cards: number[] | undefined) {
  const had = cardsIn.get(id)
  if (cards) cardsIn.set(id, cards)
  else cardsIn.delete(id)
  if ((had ?? []).join() !== (cards ?? []).join()) cardTimesStore.set((s) => ({ n: s.n + 1 }))
}

/** note → how many words are typed in it, as last seen here (lib/wordCount.ts); not there: not counted yet */
const wordsIn = new Map<string, number>()
/** goes up when any note's count changes */
export const wordsStore = new Store<{ n: number }>({ n: 0 })
export const wordsOf = (id: string) => wordsIn.get(id)
function setWords(id: string, words: number | undefined) {
  if (wordsIn.get(id) === words) return
  if (words === undefined) wordsIn.delete(id)
  else wordsIn.set(id, words)
  wordsStore.set((s) => ({ n: s.n + 1 }))
}

/** note → how many highlights and saved words it has, as last seen here (lib/marks.ts); not there: not counted yet */
const marksIn = new Map<string, [highlights: number, words: number]>()
/** goes up when any note's count changes */
export const marksStore = new Store<{ n: number }>({ n: 0 })
export const marksOf = (id: string) => marksIn.get(id)
function setMarks(id: string, marks: [number, number] | undefined) {
  if (marksIn.get(id)?.join() === marks?.join()) return
  if (marks === undefined) marksIn.delete(id)
  else marksIn.set(id, marks)
  marksStore.set((s) => ({ n: s.n + 1 }))
}

/** The notes this device last saw this to-do in. */
export async function localNotesWithItem(aiId: string): Promise<string[]> {
  await ready
  return [...itemsIn].filter(([, items]) => items.includes(aiId)).map(([id]) => id)
}

/** Did this device see this to-do in any of your notes? (At once, from what's been read so far.) */
export const knowsItem = (aiId: string) => [...itemsIn.values()].some((items) => items.includes(aiId))

const ready = (async () => {
  try {
    const db = await metaDb()
    const all = await db.getAll('texts')
    for (const t of all) {
      if (t.items?.length) itemsIn.set(t.id, t.items)
      if (t.cards) cardsIn.set(t.id, t.cards)
      if (t.words !== undefined) wordsIn.set(t.id, t.words)
      if (t.marks !== undefined) marksIn.set(t.id, t.marks)
    }
    if (marksIn.size) marksStore.set({ n: 1 })
    if (wordsIn.size) wordsStore.set({ n: 1 })
    if (cardsIn.size) cardTimesStore.set({ n: 1 })
    index.addAll(all)
  } catch {
    /* IndexedDB unavailable – search falls back to the server */
  }
})()

/** `memoryOnly`: an encrypted note's text – searchable while the app is open, never stored on the device. */
export async function saveNoteText(id: string, title: string, text: string, opts: { memoryOnly?: boolean; items?: string[]; cards?: number[]; words?: number; marks?: [number, number] } = {}) {
  await ready
  const doc = { id, title, text }
  if (text.length > LONG_TEXT) unindexed.set(id, doc)
  else {
    unindexed.delete(id)
    addToIndex(doc)
  }
  if (opts.items?.length) itemsIn.set(id, opts.items)
  else itemsIn.delete(id)
  setCards(id, opts.cards)
  setWords(id, opts.words)
  setMarks(id, opts.marks)
  if (opts.memoryOnly) return (memoryOnly.add(id), forgetStored(id))
  memoryOnly.delete(id)
  try {
    await (await metaDb()).put('texts', { ...doc, ...(opts.items?.length ? { items: opts.items } : {}), ...(opts.cards ? { cards: opts.cards } : {}), ...(opts.words !== undefined ? { words: opts.words } : {}), ...(opts.marks !== undefined ? { marks: opts.marks } : {}) })
  } catch {
    /* ignore */
  }
}

/** encrypted notes' text: only in memory, dropped when their folders lock */
const memoryOnly = new Set<string>()

/** Forget the encrypted notes' text (a folder locked). */
export function forgetMemoryOnly() {
  for (const id of memoryOnly) {
    dropFromIndex(id)
    itemsIn.delete(id)
    setCards(id, undefined)
    setWords(id, undefined)
    setMarks(id, undefined)
  }
  memoryOnly.clear()
}

async function forgetStored(id: string) {
  try {
    await (await metaDb()).delete('texts', id)
  } catch {
    /* ignore */
  }
}

/** Take a note's text out of search, here and in the device's storage (it's encrypted now). */
export async function forgetNoteText(id: string) {
  await ready
  if (!memoryOnly.has(id)) {
    dropFromIndex(id)
    itemsIn.delete(id)
    setCards(id, undefined)
    setWords(id, undefined)
    setMarks(id, undefined)
  }
  await forgetStored(id)
}

export interface SearchResult {
  noteId: string
  title: string
  snippet: string
  /** found by meaning (related), not by its words */
  meaning?: boolean
  /** in a folder the search names ("FRC wiring" → the FRC folder) */
  inFolder?: boolean
  /** where it matched: typed text, handwriting, a picture, a recording, a file – and the line */
  where?: { kind: 'text' | 'handwriting' | 'picture' | 'recording' | 'file'; line: string }
}

/** A note's searchable text on this device (typed text, handwriting, transcripts…), if indexed here. */
export function localText(noteId: string): string | null {
  const doc = (unindexed.get(noteId) ?? index.getStoredFields(noteId)) as { title?: string; text?: string } | undefined
  return doc ? `${doc.title ?? ''}\n${doc.text ?? ''}` : null
}

function snippetFor(text: string, terms: string[]): string {
  const lower = text.toLowerCase()
  let at = -1
  for (const t of terms) {
    at = lower.indexOf(t.toLowerCase())
    if (at >= 0) break
  }
  const start = Math.max(0, at - 60)
  const s = text.slice(start, start + 180).replace(/\s+/g, ' ')
  return (start > 0 ? '…' : '') + s + (start + 180 < text.length ? '…' : '')
}

/** where to look: chosen folders (none = everywhere), and the locked folders unlocked here */
export interface SearchWhere {
  folders?: string[]
  unlocked?: string[]
  /** has:handwriting / picture / … – the server knows what's in each note */
  has?: string[]
}

export async function searchNotes(query: string, where: SearchWhere = {}): Promise<SearchResult[]> {
  await ready
  const q = query.trim()
  const has = where.has ?? []
  if (!q && !has.length) return []
  indexWaiting()
  // all the words; if nothing has them all, any of them
  let found = q ? index.search(q) : []
  if (!found.length && q.includes(' ')) found = index.search(q, { combineWith: 'OR' })
  const local: SearchResult[] = found.map((r) => ({
    noteId: r.id as string,
    title: r.title as string,
    snippet: snippetFor(r.text as string, r.terms),
  }))
  if (!isSyncConfigured() || !navigator.onLine) return local
  let all = local

  try {
    const ctl = new AbortController()
    const t = setTimeout(() => ctl.abort(), 5000)
    const params = new URLSearchParams({ q })
    if (where.folders?.length) params.set('folders', where.folders.join(','))
    if (where.unlocked?.length) params.set('unlocked', where.unlocked.join(','))
    if (has.length) params.set('has', has.join(','))
    // (SearchResults says which are in the archive)
    params.set('archived', '1')
    const res = await fetch(apiUrl(`/api/search?${params}`), { headers: authHeaders(), signal: ctl.signal })
    clearTimeout(t)
    if (!res.ok) return local
    const { hits } = (await res.json()) as { hits: { noteId: string; title: string; snippet: string; trashed: boolean; meaning?: boolean; where?: SearchResult['where'] }[] }
    const server = new Map(hits.map((h) => [h.noteId, h]))
    // has: only the server knows what's in each note
    if (has.length) all = local.filter((r) => server.has(r.noteId))
    const seen = new Set(all.map((r) => r.noteId))
    // the server says where each matched
    for (const r of all) if (server.get(r.noteId)?.where) r.where = server.get(r.noteId)!.where
    for (const h of hits) {
      if (!seen.has(h.noteId) && !h.trashed) {
        all.push({ noteId: h.noteId, title: h.title, snippet: h.snippet.replace(/\[\[|\]\]/g, ''), meaning: h.meaning, where: h.where })
      }
    }
    // word matches first, then notes related by meaning
    all.sort((a, b) => Number(Boolean(a.meaning)) - Number(Boolean(b.meaning)))
    // a rule number ("G301"): the server knows which note defines it – its order
    if (/^\s*[a-z]{1,3}[- ]?\d{2,4}\s*$/i.test(q)) {
      const order = new Map(hits.map((h, i) => [h.noteId, i]))
      all.sort((a, b) => (order.get(a.noteId) ?? 1e9) - (order.get(b.noteId) ?? 1e9))
    }
    return all
  } catch {
    /* offline or slow – local results are enough */
  }
  return local
}
