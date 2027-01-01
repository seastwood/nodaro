import { useEffect, useRef, useState } from 'react'
import { FileText, FolderSearch, Loader2, Search, X } from 'lucide-react'
import { openLibraryFile, searchLibrary, snippetParts, useLibraryView, type LibraryHit, type LibraryQuery } from '../lib/fileLibrary'
import { fileKind, formatSize } from '../lib/files'
import { topLayer } from '../lib/layers'
import { closeLibrary } from '../lib/libraryPage'
import { showToast } from '../lib/toast'
import { LibraryState } from './LibrarySection'

const ALL: LibraryQuery = { q: '', folder: '', work: '', year: '' }

/**
 * The file library: a big folder on your server (a city's as-builts, a company's drawings), searched by
 * what the files are called and what their pages say. A page over the app; files open at the page found.
 */
export function LibraryPage({ onSettings }: { onSettings: () => void }) {
  const { view, setView, error: unasked } = useLibraryView()
  const [query, setQuery] = useState(ALL)
  const [found, setFound] = useState<{ hits: LibraryHit[]; more: boolean } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [opening, setOpening] = useState<number | null>(null)
  const closeBtn = useRef<HTMLButtonElement>(null)
  const box = useRef<HTMLInputElement>(null)
  const ask = useRef<AbortController | null>(null)
  const getting = useRef<AbortController | null>(null)

  useEffect(() => () => getting.current?.abort(), [])

  const look = async (offset = 0) => {
    ask.current?.abort()
    const { signal } = (ask.current = new AbortController())
    setBusy(true)
    try {
      const r = await searchLibrary(query, offset, signal)
      if (signal.aborted) return
      setFound((f) => (offset && f ? { hits: [...f.hits, ...r.hits.filter((h) => !f.hits.some((x) => x.id === h.id))], more: r.more } : r))
      setError(null)
    } catch (e) {
      if (!signal.aborted) setError((e as Error).message)
    } finally {
      if (!signal.aborted) setBusy(false)
    }
  }
  const on = view?.on === true
  const listed = (view?.files ?? 0) > 0
  useEffect(() => {
    if (!on) return
    const t = setTimeout(() => void look(), query.q ? 250 : 0)
    return () => {
      clearTimeout(t)
      ask.current?.abort()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, on, listed])
  useEffect(() => {
    // (not on a phone: the keyboard would cover the list)
    if (on && matchMedia('(pointer: fine)').matches) box.current?.focus()
  }, [on])

  useEffect(() => {
    closeBtn.current?.focus()
    const onKey = (e: KeyboardEvent) => {
      // (a file open over it closes first)
      if (e.key !== 'Escape' || !topLayer()?.matches('.library-page')) return
      e.stopPropagation()
      if (e.target === box.current && box.current!.value) setQuery((q) => ({ ...q, q: '' }))
      else closeLibrary()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])

  const open = async (hit: LibraryHit) => {
    getting.current?.abort()
    const mine = (getting.current = new AbortController())
    setOpening(hit.id)
    try {
      await openLibraryFile(hit, mine.signal)
    } catch (e) {
      if (!mine.signal.aborted) showToast((e as Error).message)
    } finally {
      if (getting.current === mine) setOpening(null)
    }
  }

  const choose = (key: 'folder' | 'work' | 'year', label: string, all: string, options: [value: string, text: string][]) =>
    options.length > 0 && (
      <select aria-label={label} value={query[key]} onChange={(e) => setQuery({ ...query, [key]: e.target.value })}>
        <option value="">{all}</option>
        {options.map(([value, text]) => (
          <option key={value} value={value}>
            {text}
          </option>
        ))}
      </select>
    )
  const n = (x: number) => x.toLocaleString()
  const narrowed = Boolean(query.q.trim() || query.folder || query.work || query.year)

  return (
    <div className="read-through library-page" role="dialog" aria-modal="true" aria-label="File library">
      <header className="board-head">
        <FolderSearch size={20} aria-hidden />
        <h2>File library</h2>
        <button ref={closeBtn} className="icon" onClick={closeLibrary} aria-label="Close">
          <X size={20} />
        </button>
      </header>
      {view && on && (
        <div className="shelf-bar library-bar">
          <label className="shelf-search">
            <Search size={15} aria-hidden />
            <input ref={box} type="search" placeholder="Street, project, or words on a sheet" aria-label="Search the files" value={query.q} autoCapitalize="off" autoCorrect="off" spellCheck={false} enterKeyHint="search" onChange={(e) => setQuery({ ...query, q: e.target.value })} onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} />
            {query.q && (
              <button type="button" className="icon" aria-label="Clear the search" onClick={() => setQuery({ ...query, q: '' })}>
                <X size={14} />
              </button>
            )}
          </label>
          <div className="library-filters" role="group" aria-label="Show only">
            {choose('folder', 'Folder', 'All folders', view.folders.map((f) => [f.name, `${f.name} (${n(f.files)})`]))}
            {choose('work', 'Kind of work', 'All kinds', view.work.map((w) => [w.id, `${w.label} (${n(w.files)})`]))}
            {choose('year', 'Year', 'All years', view.years.map((y) => [String(y.year), `${y.year} (${n(y.files)})`]))}
          </div>
        </div>
      )}
      <div className="shelf-body" tabIndex={-1}>
        <div className="marks-list">
          {(error ?? unasked) && <p role="alert">{error ?? unasked}</p>}
          {!view && !unasked && (
            <p className="muted" role="status">
              <Loader2 size={14} className="spin" /> Opening…
            </p>
          )}
          {view && !on && (
            <div className="shelf-empty">
              <FolderSearch size={44} strokeWidth={1.3} aria-hidden />
              <p>Search a big folder on your server, like a city’s as-builts, by file name and by the words on each sheet. The files stay where they are.</p>
              <button className="primary" onClick={onSettings}>
                How to add a folder
              </button>
            </div>
          )}
          {view && on && <LibraryState view={view} onView={setView} />}
          {on && found && (
            <ul aria-label="Files" aria-busy={busy}>
              {found.hits.map((h) => (
                <li key={h.id} className="mark-row">
                  <button className="mark-open library-file" onClick={() => void open(h)} aria-busy={opening === h.id}>
                    <b>
                      {opening === h.id ? <Loader2 size={15} className="spin" /> : <FileText size={15} aria-hidden />} {h.name}
                      {h.page && <em> page {h.page}</em>}
                    </b>
                    {h.folder && <small>{h.folder.split('/').join(' › ')}</small>}
                    {h.snippet && <span>{snippetParts(h.snippet).map((p, i) => (p.hit ? <mark key={i}>{p.text}</mark> : p.text))}</span>}
                    <small>
                      {[h.year, ...h.work, fileKind(h.name, ''), h.pages && h.pages > 1 ? `${h.pages} pages` : '', formatSize(h.size), h.unread ? 'not read yet: found by its name' : ''].filter(Boolean).join(' · ')}
                    </small>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {on && found && !found.hits.length && !busy && listed && (
            <div className="shelf-empty">
              <p>{narrowed ? 'No file has all of that.' : 'There are no files here yet.'}</p>
              {(query.folder || query.work || query.year) && <button onClick={() => setQuery({ ...ALL, q: query.q })}>Search all files</button>}
            </div>
          )}
          {on && found?.more && (
            <button disabled={busy} onClick={() => void look(found.hits.length)}>
              Show more
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
