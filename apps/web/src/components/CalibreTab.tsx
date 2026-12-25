import { useEffect, useRef, useState } from 'react'
import { BookOpen, ChevronRight, Download, Folder, Loader2, Search, X } from 'lucide-react'
import { announce } from '../lib/announce'
import { calibreCover, calibrePage, formatLabel, importFromCalibre, markTaken, taken, takenKey, tidyTaken, type CalibreBook, type CalibrePage, type Taken } from '../lib/calibre'
import { useStore } from '../lib/store'
import { showActionToast, showToast } from '../lib/toast'

/** Where you are in the catalogue: a folder, or a search. */
type Place = { title: string; path?: string; q?: string }
const HOME: Place = { title: 'Library' }

/** A book's cover, asked for once it's nearly in view (your server gets it, with the login). */
function Cover({ path }: { path: string | null }) {
  const box = useRef<HTMLSpanElement>(null)
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    if (!path || !box.current) return
    const stop = new AbortController()
    let made: string | null = null
    const seen = new IntersectionObserver(
      (es) => {
        if (!es.some((e) => e.isIntersecting)) return
        seen.disconnect()
        calibreCover(path, stop.signal).then(
          (b) => {
            if (!stop.signal.aborted) setUrl((made = URL.createObjectURL(b)))
          },
          () => {},
        )
      },
      { rootMargin: '300px' },
    )
    seen.observe(box.current)
    return () => {
      seen.disconnect()
      stop.abort()
      if (made) URL.revokeObjectURL(made)
      setUrl(null)
    }
  }, [path])
  return (
    <span className="calibre-cover" ref={box}>
      {url ? <img src={url} alt="" /> : <BookOpen size={20} aria-hidden />}
    </span>
  )
}

/** Import › Calibre: browse or search your Calibre library, and make notes of its books. */
export function CalibreTab({ folderId, onClose, onOpen }: { folderId: string | null; onClose: () => void; onOpen: (noteId: string) => void }) {
  const [trail, setTrail] = useState<Place[]>([HOME])
  const at = trail[trail.length - 1]
  const [page, setPage] = useState<CalibrePage | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [more, setMore] = useState(false)
  const [words, setWords] = useState('')
  const [again, setAgain] = useState(0)
  const books = useStore(taken, (s) => s.books)
  const here = useRef(true)
  useEffect(() => {
    here.current = true
    tidyTaken()
    return () => void (here.current = false)
  }, [])

  // (a page that answers after you've gone on isn't shown)
  const asked = useRef(0)
  useEffect(() => {
    const n = ++asked.current
    setPage(null)
    setError(null)
    setMore(false)
    calibrePage(at).then(
      (p) => {
        if (n !== asked.current) return
        setPage(p)
        if (at.q) announce(p.books.length ? `${p.books.length}${p.next ? ' or more' : ''} books found` : 'Nothing found')
      },
      (e: Error) => n === asked.current && setError(e.message),
    )
    return () => void asked.current++
  }, [at, again])

  const loadMore = async () => {
    if (!page?.next || more) return
    const n = asked.current
    setMore(true)
    setError(null)
    try {
      const p = await calibrePage({ path: page.next })
      if (n === asked.current) setPage({ ...page, folders: [...page.folders, ...p.folders], books: [...page.books, ...p.books], next: p.next })
    } catch (e) {
      if (n === asked.current) setError((e as Error).message)
    } finally {
      if (n === asked.current) setMore(false)
    }
  }

  const search = () => {
    const q = words.trim()
    if (q) setTrail([HOME, { title: `“${q}”`, q }])
  }

  const take = async (b: CalibreBook) => {
    const key = takenKey(b, folderId)
    const mark = (t: Taken) => markTaken(key, t)
    mark({ part: 0 })
    let shown = 0
    try {
      const noteId = await importFromCalibre(b, folderId, (part) => {
        if (part - shown < 0.01) return
        shown = part
        mark({ part })
      })
      mark({ noteId })
      // (closed meanwhile: it carried on)
      if (here.current) announce(`Imported ${b.title}`)
      else showActionToast(`Imported “${b.title}”`, 'Open', () => onOpen(noteId))
    } catch (e) {
      mark({ error: (e as Error).message })
      if (!here.current) showToast(`Couldn’t import “${b.title}”: ${(e as Error).message}`)
    }
  }
  const busy = Object.values(books).some((t) => t.part !== undefined)

  return (
    <>
      <div className="calibre-search">
        <Search size={15} aria-hidden />
        <input
          type="search"
          aria-label="Search your Calibre library"
          placeholder="Search your library"
          value={words}
          enterKeyHint="search"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          onChange={(e) => setWords(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== 'Enter') return
            e.preventDefault()
            search()
          }}
        />
        {(words || at.q) && (
          <button
            type="button"
            className="icon"
            aria-label="Clear the search"
            onClick={() => {
              setWords('')
              if (at.q) setTrail([HOME])
            }}
          >
            <X size={15} />
          </button>
        )}
      </div>
      {trail.length > 1 && (
        <nav className="calibre-trail" aria-label="Where you are in the library">
          {trail.map((t, i) =>
            i < trail.length - 1 ? (
              <span key={i}>
                <button type="button" onClick={() => setTrail(trail.slice(0, i + 1))}>
                  {t.title}
                </button>
                <ChevronRight size={13} aria-hidden />
              </span>
            ) : (
              <strong key={i} aria-current="page">
                {t.title}
              </strong>
            ),
          )}
        </nav>
      )}
      {page && (
        <>
          {page.folders.length > 0 && (
            <ul className="calibre-list">
              {page.folders.map((f, i) => (
                <li key={`${i}${f.path}`}>
                  <button type="button" className="calibre-folder" onClick={() => setTrail([...trail, { title: f.title, path: f.path }])}>
                    <Folder size={17} aria-hidden />
                    <span>
                      {f.title}
                      {f.about && f.about !== f.title && <small>{f.about}</small>}
                    </span>
                    <ChevronRight size={15} aria-hidden />
                  </button>
                </li>
              ))}
            </ul>
          )}
          {page.books.length > 0 && (
            <ul className="calibre-list">
              {page.books.map((b, i) => {
                const t = books[takenKey(b, folderId)] ?? {}
                return (
                  <li key={`${i}${b.id}`} className="calibre-book">
                    <Cover path={b.cover} />
                    <div className="calibre-about">
                      <strong>{b.title}</strong>
                      <small>{[b.author, b.formats[0] && formatLabel(b.formats[0].format)].filter(Boolean).join(' · ')}</small>
                      {b.summary && <p>{b.summary}</p>}
                      {t.error && <p className="error-text">{t.error}</p>}
                    </div>
                    {!b.formats.length ? (
                      <small className="calibre-cant">Can’t be read here{b.others.length ? ` (${b.others.join(', ')})` : ''}</small>
                    ) : t.noteId ? (
                      <button
                        type="button"
                        className="primary"
                        aria-label={`Open ${b.title}`}
                        onClick={() => {
                          onOpen(t.noteId!)
                          onClose()
                        }}
                      >
                        Open
                      </button>
                    ) : (
                      <button type="button" disabled={t.part !== undefined} aria-label={`${t.part !== undefined ? 'Importing' : 'Import'} ${b.title}`} onClick={() => void take(b)}>
                        {t.part !== undefined ? <Loader2 size={14} className="spin" /> : <Download size={14} />}
                        {t.part === undefined ? 'Import' : t.part ? `${Math.round(t.part * 100)}%` : 'Importing'}
                      </button>
                    )}
                  </li>
                )
              })}
            </ul>
          )}
          {!page.folders.length && !page.books.length && <p className="hint">{at.q ? 'No books match that.' : 'There’s nothing here.'}</p>}
          {page.next && (
            <button type="button" className="calibre-more" disabled={more} onClick={() => void loadMore()}>
              {more && <Loader2 size={14} className="spin" />} Show more
            </button>
          )}
        </>
      )}
      {!page && !error && (
        <p className="hint">
          <Loader2 size={14} className="spin" /> Asking your Calibre library…
        </p>
      )}
      {error && (
        <p className="error-text">
          {error}{' '}
          {!page && (
            <button type="button" className="text" onClick={() => setAgain((n) => n + 1)}>
              Try again
            </button>
          )}
        </p>
      )}
      {busy && <p className="hint">You can close this: the book carries on downloading while Nodaro is open.</p>}
      <div className="row">
        <button type="button" onClick={onClose}>
          Done
        </button>
      </div>
    </>
  )
}
