import * as Y from 'yjs'
import { generateNKeysBetween } from 'fractional-indexing'
import { getFolders, getNotes, listFolders, listNotes, type FolderData, type NoteData } from './schema'
import { compareByOrder, keepShownOrder } from './workspace'

/**
 * Notes read in order
 * ===================
 *
 * A folder (or binder) with `ordered` on is one piece of work in parts – a book, a song, a course –
 * that is read top down: each note from top to bottom, then the next one in the list. Its
 * subfolders are parts of it. As in the notes list, a folder's subfolders come before its own
 * notes. The order is always the one things were dragged into: sorting and pins don't change it.
 */

export type OrderEntry = {
  /** its place, counted in each folder: "3", and "2.1" for the first thing in the second one */
  number: string
  /** how many folders it is in, below the one that's read */
  depth: number
} & ({ kind: 'note'; note: NoteData } | { kind: 'folder'; folder: FolderData; closed: boolean })

/**
 * What a folder holds, in reading order. `closed`: folders listed without what's in them (locked ones).
 * `folderId` may be a part of the ordered folder: numbers and depth then count from that part.
 */
export function readingOrder(folders: FolderData[], notes: NoteData[], folderId: string, closed: (id: string) => boolean = () => false): OrderEntry[] {
  const foldersIn = new Map<string, FolderData[]>()
  const notesIn = new Map<string, NoteData[]>()
  for (const f of folders) if (!f.trashedAt && f.parentId) foldersIn.set(f.parentId, [...(foldersIn.get(f.parentId) ?? []), f])
  for (const n of notes) {
    if (n.trashedAt || n.template || !n.folderId) continue
    const list = notesIn.get(n.folderId)
    if (list) list.push(n)
    else notesIn.set(n.folderId, [n])
  }
  const out: OrderEntry[] = []
  const seen = new Set<string>()
  const walk = (id: string, prefix: string, depth: number) => {
    // (folders moved into each other on two devices)
    if (seen.has(id)) return
    seen.add(id)
    let n = 0
    for (const folder of (foldersIn.get(id) ?? []).sort(compareByOrder)) {
      if (seen.has(folder.id)) continue
      const number = `${prefix}${++n}`
      const shut = closed(folder.id)
      out.push({ kind: 'folder', folder, closed: shut, number, depth })
      if (!shut) walk(folder.id, `${number}.`, depth + 1)
    }
    for (const note of (notesIn.get(id) ?? []).sort(compareByOrder)) out.push({ kind: 'note', note, number: `${prefix}${++n}`, depth })
  }
  walk(folderId, '', 0)
  return out
}

/**
 * Read a folder in order, or stop. Turning it on keeps the order its list has now, in it and in its
 * subfolders (`notes`: as shown, when that's more than the workspace knows – encrypted titles).
 * Returns what puts everything back as it was.
 */
export function setOrdered(doc: Y.Doc, folderId: string, on: boolean, notes: NoteData[] = listNotes(doc)): () => void {
  const m = getFolders(doc).get(folderId)
  if (!m) return () => {}
  return doc.transact(() => {
    const undo = on ? keepShownOrder(doc, folderId, notes) : () => {}
    const was = Boolean(m.get('ordered'))
    m.set('ordered', on)
    return () => doc.transact(() => (undo(), getFolders(doc).get(folderId)?.set('ordered', was)))
  })
}

type Ordered = { id: string; order: string }
const mapOf = (doc: Y.Doc, kind: 'folders' | 'notes') => (kind === 'folders' ? getFolders(doc) : getNotes(doc))

/** Put `moving` (in that order) in front of `before` (null: at the end) among `rest`. */
function place(doc: Y.Doc, kind: 'folders' | 'notes', rest: Ordered[], moving: string[], before: string | null) {
  const sorted = [...rest].sort(compareByOrder)
  const found = before === null ? -1 : sorted.findIndex((x) => x.id === before)
  const at = found < 0 ? sorted.length : found
  const a = sorted[at - 1]?.order ?? null
  const b = sorted[at]?.order ?? null
  if (a === null || b === null || a < b) {
    generateNKeysBetween(a, b, moving.length).forEach((key, i) => mapOf(doc, kind).get(moving[i])?.set('order', key))
    return
  }
  // two neighbours share a key (added on two devices at once): number them all afresh
  const all = [...sorted.slice(0, at).map((x) => x.id), ...moving, ...sorted.slice(at).map((x) => x.id)]
  const keys = generateNKeysBetween(null, null, all.length)
  all.forEach((id, i) => mapOf(doc, kind).get(id)?.set('order', keys[i]))
}

/** Put notes into a folder in front of one of its notes (null: at the end). */
export function placeNotes(doc: Y.Doc, ids: string[], folderId: string, before: string | null) {
  const moving = ids.filter((id) => getNotes(doc).has(id))
  if (!moving.length || (before && moving.includes(before))) return
  doc.transact(() => {
    for (const id of moving) if (getNotes(doc).get(id)!.get('folderId') !== folderId) getNotes(doc).get(id)!.set('folderId', folderId)
    place(doc, 'notes', listNotes(doc).filter((n) => !n.trashedAt && !n.template && n.folderId === folderId && !moving.includes(n.id)), moving, before)
  })
}

/**
 * A note, or a folder among its neighbours, one place up (-1) or down (1). false: it's already first or last.
 * `among`: the ones its list shows with it, when that isn't all of them (pinned notes are apart; the folder panel has no binders).
 */
export function stepInOrder(doc: Y.Doc, kind: 'folders' | 'notes', id: string, by: -1 | 1, among?: string[]): boolean {
  const all: (Ordered & { in: string | null })[] =
    kind === 'folders'
      ? listFolders(doc).filter((f) => !f.trashedAt).map((f) => ({ id: f.id, order: f.order, in: f.parentId }))
      : listNotes(doc).filter((n) => !n.trashedAt && !n.template).map((n) => ({ id: n.id, order: n.order, in: n.folderId }))
  const me = all.find((x) => x.id === id)
  if (!me) return false
  const list = all.filter((x) => (among ? among.includes(x.id) : x.in === me.in)).sort(compareByOrder)
  const to = list.findIndex((x) => x.id === id) + by
  if (to < 0 || to >= list.length) return false
  const rest = list.filter((x) => x.id !== id)
  doc.transact(() => place(doc, kind, rest, [id], rest[to]?.id ?? null))
  return true
}
