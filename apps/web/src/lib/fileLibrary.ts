import { useEffect, useState } from 'react'
import { api } from './api'
import { showFile } from './files'
import { heardLibrary } from './libraryPage'
import { apiUrl, authHeaders } from './settings'

/** The file library on your server, as its fileLibrary.ts tells it. */
export interface LibraryHit {
  id: number
  name: string
  folder: string
  size: number
  year: number | null
  work: string[]
  pages: number | null
  /** the page your words are on */
  page: number | null
  /** the words around them, marked [[like this]] */
  snippet: string
  unread: boolean
}
export interface LibraryView {
  on: boolean
  files: number
  read: number
  waiting: number
  failed: number
  needs: { tool: 'poppler' | 'tesseract'; files: number }[]
  paused: boolean
  scanning: boolean
  scannedAt: number | null
  away: string[]
  /** folders in it the server can't open */
  closed: number
  folders: { name: string; files: number }[]
  work: { id: string; label: string; files: number }[]
  years: { year: number; files: number }[]
}
export interface LibraryQuery {
  q: string
  folder: string
  work: string
  year: string
}

const heard = (v: LibraryView) => (heardLibrary(v.on), v)
export const loadLibrary = () => api<LibraryView>('GET', '/api/library').then(heard)
export const tellLibrary = (action: 'pause' | 'resume' | 'scan') => api<LibraryView>('POST', '/api/library', { action }).then(heard)
export const searchLibrary = (query: LibraryQuery, offset: number, signal: AbortSignal) =>
  api<{ hits: LibraryHit[]; more: boolean }>('GET', `/api/library/search?${new URLSearchParams({ ...query, q: query.q.trim(), offset: String(offset) })}`, undefined, signal)

/** The library's state, asked for again while it's shown: how far the reading is. */
export function useLibraryView() {
  const [view, setView] = useState<LibraryView | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    let t: ReturnType<typeof setTimeout>
    const load = async () => {
      const r = await loadLibrary().catch((e: Error) => e)
      if (!live) return
      if (r instanceof Error) setError(r.message)
      else (setView(r), setError(null))
      t = setTimeout(() => void load(), r instanceof Error || !r.scanning ? 15_000 : 3000)
    }
    void load()
    return () => {
      live = false
      clearTimeout(t)
    }
    // (scanning: set going here, its end is looked for sooner)
  }, [view?.scanning])
  return { view, setView, error }
}

const TYPES: Record<string, string> = {
  pdf: 'application/pdf',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  tif: 'image/tiff',
  tiff: 'image/tiff',
  txt: 'text/plain',
  csv: 'text/csv',
}

/** Get a file from the server and show it, at the page that was found. It isn't kept on this device. */
export async function openLibraryFile(hit: LibraryHit, signal: AbortSignal) {
  const res = await fetch(apiUrl(`/api/library/file/${hit.id}`), { headers: authHeaders(), signal })
  if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? `Server error ${res.status}`)
  const type = TYPES[hit.name.split('.').pop()!.toLowerCase()] ?? ''
  const blob = new Blob([await res.blob()], { type })
  if (signal.aborted) return
  // (a PDF in Nodaro's own viewer on iPhone and iPad too: Quick Look can't open one at a page)
  await showFile(blob, hit.name, type, { here: type === 'application/pdf', page: hit.page ?? undefined })
}

/** A found passage in pieces, the words looked for marked. */
export const snippetParts = (s: string): { text: string; hit: boolean }[] =>
  s
    .split(/(\[\[.*?\]\])/)
    .filter(Boolean)
    .map((t) => (t.startsWith('[[') && t.endsWith(']]') ? { text: t.slice(2, -2), hit: true } : { text: t, hit: false }))
