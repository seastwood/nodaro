import type * as Y from 'yjs'
import { newId, openBytes, sealBytes } from '@nodaro/core'
import { folderKey } from './folderKeys'
import { safeLocalGet, safeLocalSet } from './store'

/**
 * Where you are in the books of each note: the workspace document's `reading` map, one entry per
 * note and device (`<note>:<device>`), so it syncs everywhere and turning a page doesn't count as
 * editing the note. In an encrypted folder the entry is sealed with the folder's key, and goes
 * from readable to sealed (or back) with the note: sync.ts calls `convertPlaces` when that happens.
 */
export interface ReadingPlace {
  /** empty when only `fraction` is known (from KOReader, for some books: the server's koreader.ts) */
  cfi: string
  /** 0–1 */
  fraction: number
  at: number
  /** "iPad" */
  on: string
  /** Random file ids used for statistics, including before a folder changed protection. */
  statsFiles?: string[]
}
/** book (lib/books.ts bookKey) → place */
type Places = Record<string, ReadingPlace>
type Entry = { places: Places } | { k: string; d: Uint8Array }

export const readingMap = (ws: Y.Doc) => ws.getMap<Entry>('reading')
const context = (noteId: string) => `nodaro-reading:${noteId}`

const DEVICE = 'nodaro.readerDevice'
export function deviceId(): string {
  let id = safeLocalGet<string>(DEVICE, '')
  if (!id) safeLocalSet(DEVICE, (id = newId()))
  return id
}
export function deviceLabel(ua = navigator.userAgent, touch = navigator.maxTouchPoints): string {
  if (/iPhone/.test(ua)) return 'iPhone'
  if (/iPad/.test(ua) || (/Macintosh/.test(ua) && touch > 1)) return 'iPad'
  if (/Android/.test(ua)) return 'Android device'
  if (/Macintosh/.test(ua)) return 'Mac'
  return /Windows/.test(ua) ? 'Windows computer' : 'another computer'
}

/** An entry's places; null when it can't be opened now (its folder is locked). */
async function openEntry(noteId: string, e: Entry | undefined): Promise<Places | null> {
  if (!e) return {}
  if ('places' in e) return e.places ?? {}
  const key = folderKey(e.k)
  const bytes = key && (await openBytes(key, e.d, context(noteId)))
  try {
    return bytes ? (JSON.parse(new TextDecoder().decode(bytes)) as Places) : null
  } catch {
    return null
  }
}

/** Places as kept in `folder` (an encrypted folder's id; null: readable). Null when that folder is locked. */
async function makeEntry(noteId: string, places: Places, folder: string | null): Promise<Entry | null> {
  if (!folder) return { places }
  const key = folderKey(folder)
  return key ? { k: folder, d: await sealBytes(key, new TextEncoder().encode(JSON.stringify(places)), context(noteId)) } : null
}

const entriesOf = (ws: Y.Doc, noteId: string) => [...readingMap(ws).entries()].filter(([name]) => name.startsWith(`${noteId}:`))

/** Every device's place in a book of a note, the latest first. */
export async function placesIn(ws: Y.Doc, noteId: string, book: string): Promise<(ReadingPlace & { mine: boolean })[]> {
  const me = `${noteId}:${deviceId()}`
  const out: (ReadingPlace & { mine: boolean })[] = []
  for (const [name, e] of entriesOf(ws, noteId)) {
    const p = (await openEntry(noteId, e))?.[book]
    if (p && typeof p.cfi === 'string' && typeof p.at === 'number') out.push({ ...p, mine: name === me })
  }
  return out.sort((a, b) => b.at - a.at)
}

/** Keep this device's place in a book, sealed when the note is in an encrypted `folder`. */
export async function keepPlace(ws: Y.Doc, noteId: string, folder: string | null, book: string, p: { cfi: string; fraction: number; statsFile?: string }, at = Date.now()) {
  const name = `${noteId}:${deviceId()}`
  const place: ReadingPlace = { cfi: p.cfi, fraction: p.fraction, at, on: deviceLabel() }
  const had = await openEntry(noteId, readingMap(ws).get(name))
  const files = new Set(had?.[book]?.statsFiles)
  if (p.statsFile) files.add(p.statsFile)
  if (files.size) place.statsFiles = [...files]
  const e = await makeEntry(noteId, { ...had, [book]: place }, folder)
  if (e) readingMap(ws).set(name, e)
}

/** The note was encrypted, moved to another encrypted folder, or made readable: its places too. */
export async function convertPlaces(ws: Y.Doc, noteId: string, folder: string | null) {
  for (const [name, e] of entriesOf(ws, noteId)) {
    if (('k' in e ? e.k : null) === folder) continue
    const places = await openEntry(noteId, e)
    const to = places && (await makeEntry(noteId, places, folder))
    // (changed meanwhile: that one is newer, and converted the next time)
    if (to && readingMap(ws).get(name) === e) readingMap(ws).set(name, to)
  }
}

export const placeKey = (noteId: string, book: string) => `${noteId} ${book}`

/** The latest place in every book of every note, by `placeKey`. Those in locked folders are left out. */
export async function latestPlaces(ws: Y.Doc): Promise<Map<string, ReadingPlace>> {
  const out = new Map<string, ReadingPlace>()
  for (const [name, e] of [...readingMap(ws).entries()]) {
    const noteId = name.slice(0, name.lastIndexOf(':'))
    for (const [book, p] of Object.entries((await openEntry(noteId, e)) ?? {})) {
      if (typeof p?.at !== 'number' || typeof p.fraction !== 'number') continue
      const k = placeKey(noteId, book)
      const last = out.get(k)
      const latest = last && last.at >= p.at ? last : p
      const files = new Set([...(last?.statsFiles ?? []), ...(p.statsFiles ?? [])])
      out.set(k, files.size ? { ...latest, statsFiles: [...files] } : latest)
    }
  }
  return out
}
