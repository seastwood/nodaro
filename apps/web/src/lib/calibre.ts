import { getNotes } from '@nodaro/core'
import { api } from './api'
import { bookLabel } from './bookFile'
import { addFilesToFolder } from './files'
import { placeFor } from './newItem'
import { apiUrl, authHeaders } from './settings'
import { Store, safeLocalGet, safeLocalSet } from './store'
import { sync } from './sync'

/**
 * Your Calibre library, browsed and imported from through your server (its calibre.ts has the
 * address and the login; the app never gets the login).
 */

export interface CalibreView {
  url: string
  hasLogin: boolean
}
export interface CalibreBook {
  id: string
  title: string
  author: string
  summary: string
  /** (missing from a server that's older than the app) */
  genres?: string[]
  series?: string
  seriesNo?: number | null
  /** 1 to 5 stars */
  rating?: number | null
  cover: string | null
  /** the files it comes as, the best to read first */
  formats: { format: string; path: string; size: number }[]
  others: string[]
}
export interface CalibrePage {
  title: string
  folders: { title: string; about: string; path: string }[]
  books: CalibreBook[]
  next: string | null
}

const KEY = 'nodaro.calibre'
/** whether a library is connected, as last heard (Import has a tab for it then) */
export const calibreOn = new Store<{ on: boolean }>({ on: safeLocalGet<boolean>(KEY, false) })

/** A book taken from the library: how much is here (0 to 1), its note, or why not. */
export interface Taken {
  part?: number
  noteId?: string
  error?: string
}
/** by folder and book: kept while Import is closed or on another tab, as downloads carry on */
export const taken = new Store<{ books: Record<string, Taken> }>({ books: {} })
export const takenKey = (b: CalibreBook, folderId: string | null) => `${folderId ?? ''}|${b.formats[0]?.path ?? b.id}`
export const markTaken = (key: string, t: Taken) => taken.set({ books: { ...taken.get().books, [key]: t } })
/** Opening the library: only what's still downloading, and notes still there. */
export function tidyTaken() {
  const notes = getNotes(sync.workspace.doc)
  taken.set({ books: Object.fromEntries(Object.entries(taken.get().books).filter(([, t]) => t.part !== undefined || (t.noteId && notes.get(t.noteId) && !notes.get(t.noteId)?.get('trashedAt')))) })
}

let library: string | null = null
export function heardCalibre(v: CalibreView): CalibreView {
  // (another library: its books may have the same addresses)
  if (library !== null && library !== v.url) taken.set({ books: {} })
  library = v.url
  calibreOn.set({ on: Boolean(v.url) })
  safeLocalSet(KEY, Boolean(v.url))
  return v
}
export const loadCalibre = () => api<CalibreView>('GET', '/api/calibre').then(heardCalibre)

export const calibrePage = (at: { path?: string; q?: string }) =>
  api<CalibrePage>('GET', `/api/calibre/page${at.q ? `?q=${encodeURIComponent(at.q)}` : at.path ? `?path=${encodeURIComponent(at.path)}` : ''}`)

async function get(what: 'cover' | 'book', path: string, signal?: AbortSignal): Promise<Response> {
  const res = await fetch(apiUrl(`/api/calibre/${what}?path=${encodeURIComponent(path)}`), { headers: authHeaders(), signal })
  if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? `Server error ${res.status}`)
  return res
}
export const calibreCover = (path: string, signal: AbortSignal) => get('cover', path, signal).then((r) => r.blob())

/** How a book comes: “EPUB”, “Kindle”, “PDF”… */
export const formatLabel = (format: string) => bookLabel(`x.${ext(format)}`) ?? format.toUpperCase()
/** (Kobo's EPUBs are EPUBs, with marks for its own reader) */
const ext = (format: string) => (format === 'kepub' ? 'epub' : format)

/** A file name from the title, one every system takes. */
export const bookFileName = (b: Pick<CalibreBook, 'title' | 'author'>, format: string) =>
  `${[b.title, b.author].filter(Boolean).join(' - ').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120).trim() || 'Book'}.${ext(format)}`

/**
 * Take a book from the library: a note with the book in it, in this folder (a PDF: a note holding
 * the file). `progress`: how much is here, 0 to 1. Returns the note's id.
 */
export async function importFromCalibre(b: CalibreBook, folderId: string | null, progress: (part: number) => void): Promise<string> {
  // a locked folder: refused before anything is downloaded
  placeFor(folderId)
  const { format, path, size } = b.formats[0]
  const res = await get('book', path)
  const total = Number(res.headers.get('content-length')) || size
  const parts: Uint8Array<ArrayBuffer>[] = []
  let got = 0
  if (res.body) {
    const reader = res.body.getReader()
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      parts.push(value as Uint8Array<ArrayBuffer>)
      got += value.length
      if (total) progress(Math.min(1, got / total))
    }
  } else parts.push(new Uint8Array(await res.arrayBuffer()))
  if (!parts.some((p) => p.length)) throw new Error('Your Calibre server sent an empty file.')
  const file = new File(parts, bookFileName(b, format), { type: format === 'pdf' ? 'application/pdf' : '' })
  const cover = () => (b.cover ? calibreCover(b.cover, AbortSignal.timeout(30_000)).catch(() => null) : Promise.resolve(null))
  const from = { title: b.title, author: b.author, genres: b.genres ?? [], series: b.series ?? '', seriesNo: b.seriesNo ?? null, rating: b.rating ?? null, cover }
  return (await addFilesToFolder([file], folderId, true, from))[0]
}
