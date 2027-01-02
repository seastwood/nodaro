import { ReadingStats } from './ReadingStats'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { CalendarDays, ArrowDown, ArrowDownUp, ArrowUp, BookCheck, BookOpen, Check, ChevronDown, FileText, FileUp, LibraryBig, Library, Loader2, MoreHorizontal, Newspaper, Plus, Search, Star, Trash2, X } from 'lucide-react'
import { effectiveFolderId, folderPaths } from '@nodaro/core'
import { attachmentUrl } from '../lib/attachments'
import { besides, changeBook, readOldBooks } from '../lib/bookDetails'
import { BOOK_SORTS, DONE_AT, SORT_NAMES, bookFolder, filterShelf, genresOf, groupShelf, mayTell, mergeCopies, setBookSort, shelfOf, shelfScroll, shelfView, sortShelf, type BookSort, type ShelfEntry, type ShelfState, type Shelved } from '../lib/bookShelf'
import { closeBooks } from '../lib/booksPage'
import { allPlaces, onPlaces, savePlace, setOpenBook } from '../lib/books'
import { calibreOn } from '../lib/calibre'
import { fileKind, openFile } from '../lib/files'
import { folderKeys } from '../lib/folderKeys'
import { openAtFile } from '../lib/itemJump'
import { topLayer } from '../lib/layers'
import { trashNotes } from '../lib/noteActions'
import { placeKey, type ReadingPlace } from '../lib/readingPlaces'
import { isSyncConfigured } from '../lib/settings'
import { useStore } from '../lib/store'
import { syncStatus } from '../lib/sync'
import { showToast } from '../lib/toast'
import { useWorkspace } from '../lib/workspace'
import { Popover } from './Popover'

const STATES: { state: ShelfState | null; label: string }[] = [
  { state: null, label: 'All' },
  { state: 'reading', label: 'Reading' },
  { state: 'new', label: 'Not started' },
  { state: 'finished', label: 'Finished' },
]
/** which way an order runs, in words */
const WAYS: Record<BookSort, [string, string]> = {
  read: ['Latest first', 'Longest ago first'],
  title: ['A to Z', 'Z to A'],
  author: ['A to Z', 'Z to A'],
  genre: ['A to Z', 'Z to A'],
  rating: ['Best first', 'Lowest first'],
  progress: ['Furthest first', 'Least far first'],
  added: ['Newest first', 'Oldest first'],
}

const percent = (b: Shelved) => Math.round((b.progress ?? 0) * 100)
const isPdf = (b: Shelved) => fileKind(b.name, b.mime) === 'PDF'
const bookNow = (b: Shelved) => (b.state === 'finished' ? 'Finished' : b.state === 'reading' ? `${percent(b)}% read` : isPdf(b) ? 'PDF' : 'Not started')
const readVerb = (b: Shelved) => (isPdf(b) ? 'Open the PDF' : b.state === 'reading' ? 'Continue reading' : b.state === 'finished' ? 'Read again' : 'Start reading')

function ago(at: number, now = Date.now()): string {
  const day = (t: number) => new Date(t).setHours(0, 0, 0, 0)
  const days = Math.round((day(now) - day(at)) / 86_400_000)
  if (days <= 0) return 'today'
  if (days === 1) return 'yesterday'
  if (days < 7) return `${days} days ago`
  return new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'short', ...(new Date(at).getFullYear() === new Date(now).getFullYear() ? {} : { year: 'numeric' }) })
}

/** A colour for a book without a cover: always the same for the same title. */
const hue = (s: string) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % 360

/** The cover, fetched once it's nearly in view; until then, or without one, the title on plain cloth. */
function Cover({ book }: { book: Shelved }) {
  const box = useRef<HTMLSpanElement>(null)
  const [url, setUrl] = useState<string | null>(null)
  const id = book.cover
  useEffect(() => {
    setUrl(null)
    if (!id || !box.current) return
    let live = true
    const seen = new IntersectionObserver(
      (es) => {
        if (!es.some((e) => e.isIntersecting)) return
        seen.disconnect()
        attachmentUrl(id).then((u) => live && setUrl(u), () => undefined)
      },
      { rootMargin: '400px' },
    )
    seen.observe(box.current)
    return () => {
      live = false
      seen.disconnect()
    }
  }, [id])
  return (
    <span className="shelf-cover" ref={box}>
      {url ? (
        <img src={url} alt="" draggable={false} onError={() => setUrl(null)} />
      ) : (
        <span className="shelf-plain" style={{ background: `linear-gradient(150deg, hsl(${hue(book.title)} 32% 38%), hsl(${hue(book.title)} 38% 24%))` }} aria-hidden>
          <b>{book.title}</b>
          <small>{book.author}</small>
        </span>
      )}
    </span>
  )
}

const Stars = ({ n }: { n: number }) => (
  <span className="shelf-stars" role="img" aria-label={`${n} of 5 stars`}>
    {[1, 2, 3, 4, 5].map((i) => (
      <Star key={i} size={11} className={i <= n ? 'on' : ''} aria-hidden />
    ))}
  </span>
)

function Progress({ book }: { book: Shelved }) {
  if (book.state !== 'reading') return null
  return (
    <span className="book-progress" aria-hidden>
      <i style={{ width: `${percent(book)}%` }} />
    </span>
  )
}

type Change = { rating?: number; finished?: boolean }

/** A book on the shelf: its cover goes to the note it's in. */
function Book({ book: b, where, onOpen, onStats, onRead, onChange, onRemove }: { book: ShelfEntry; where: (folderId: string | null) => string; onOpen: (b: Shelved) => void; onStats: () => void; onRead: (b: Shelved) => void; onChange: (b: ShelfEntry, c: Change) => void; onRemove: (b: ShelfEntry, copy: Shelved) => Promise<void> }) {
  const [menu, setMenu] = useState(false)
  const more = useRef<HTMLButtonElement>(null)
  const close = useCallback(() => setMenu(false), [])
  const pick = (fn: () => void) => () => {
    close()
    fn()
  }
  const several = b.copies.length > 1
  const place = (c: Shelved) => [where(c.folderId) || 'Unfiled', !c.own && (c.noteTitle || 'Untitled')].filter(Boolean).join(' › ')
  return (
    <li className="shelf-book" data-state={b.state}>
      <button className="shelf-open" onClick={() => onOpen(b)} aria-label={`${b.title}${b.author ? `, by ${b.author}` : ''}. ${bookNow(b)}`} title="Open the note it’s in">
        <Cover book={b} />
        {b.state === 'finished' && (
          <span className="shelf-done" aria-hidden>
            <Check size={14} strokeWidth={3} />
          </span>
        )}
      </button>
      <Progress book={b} />
      <div className="shelf-title" title={b.title}>
        {b.title}
      </div>
      {b.author && <div className="shelf-by">{b.author}</div>}
      {b.rating > 0 && <Stars n={b.rating} />}
      <div className="shelf-foot">
        <span>
          {bookNow(b)}
          {several && ` · ${b.copies.length} copies`}
        </span>
        <button ref={more} className="icon" onClick={() => setMenu(!menu)} aria-haspopup="menu" aria-expanded={menu} aria-label={`More for ${b.title}`}>
          <MoreHorizontal size={16} />
        </button>
      </div>
      {menu && (
        <Popover anchorRef={more} align="right" onClose={close} className="shelf-menu">
          <button onClick={pick(onStats)}><CalendarDays size={14} /> Reading statistics</button>
          <button onClick={pick(() => onRead(b))}>
            <BookOpen size={14} /> {readVerb(b)}
          </button>
          {!several && (
            <button onClick={pick(() => onOpen(b))}>
              <FileText size={14} /> Open its note
            </button>
          )}
          {b.key && (
            <>
              <button onClick={pick(() => onChange(b, { finished: b.state !== 'finished' }))}>
                <BookCheck size={14} /> {b.state === 'finished' ? 'Mark as not finished' : 'Mark as finished'}
              </button>
              <div className="shelf-rate" role="group" aria-label="Your stars">
                {[1, 2, 3, 4, 5].map((i) => (
                  <button key={i} data-keep-open aria-pressed={i <= b.rating} aria-label={i === b.rating ? 'Take the stars away' : `${i} star${i === 1 ? '' : 's'}`} onClick={() => onChange(b, { rating: i === b.rating ? 0 : i })}>
                    <Star size={20} className={i <= b.rating ? 'on' : ''} />
                  </button>
                ))}
              </div>
            </>
          )}
          {several && (
            <div role="group" aria-label="Its copies">
              <div className="menu-label">In {b.copies.length} places</div>
              {b.copies.map((c) => (
                <div key={c.id} className="shelf-copy">
                  <button onClick={pick(() => onOpen(c))} aria-label={`Open the note in ${place(c)}`}>
                    <FileText size={14} />
                    <span>
                      {place(c)}
                      <small className="menu-sub">{[bookNow(c), c.lastRead && `read ${ago(c.lastRead)}`].filter(Boolean).join(' · ')}</small>
                    </span>
                  </button>
                  {/* (a note with more in it than the book isn't deleted from here) */}
                  {c.own && (
                    <button className="danger" onClick={pick(() => void onRemove(b, c))} aria-label={`Delete the copy in ${place(c)}`} title="Delete this copy: its note goes to Recently Deleted">
                      <Trash2 size={15} />
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
          <div className="menu-label shelf-about">
            {[b.series && `${b.series}${b.seriesNo !== null ? ` ${b.seriesNo}` : ''}`, b.genres.join(', '), b.lastRead && `Read ${ago(b.lastRead)}`, `Added ${ago(b.added)}`, !several && where(b.folderId) && `In ${where(b.folderId)}`].filter(Boolean).map((line) => (
              <span key={String(line)}>{line}</span>
            ))}
          </div>
        </Popover>
      )}
    </li>
  )
}

/**
 * Every book in your notes, with its cover and how far you are: a page over the app. A cover opens
 * the note the book is in, at the book; the books you're reading are at the top, to go straight on.
 */
export function BooksPage({ onOpenNote, onImport, onSettings }: { onOpenNote: (id: string) => void; onImport: (tab: 'files' | 'calibre', folderId: string | null) => void; onSettings: (section: string) => void }) {
  const ws = useWorkspace()
  const [stats, setStats] = useState<string | null>(null)
  const view = useStore(shelfView, (s) => s)
  const calibre = useStore(calibreOn, (s) => s.on)
  const server = isSyncConfigured()
  const [places, setPlaces] = useState<Map<string, ReadingPlace> | null>(null)
  /** changed here a moment ago: the note list hears of it a little later */
  const [mine, setMine] = useState<Record<string, Change>>({})
  const [left, setLeft] = useState(0)
  const [menu, setMenu] = useState<'sort' | 'genre' | 'add' | null>(null)
  const closeMenu = useCallback(() => setMenu(null), [])
  const sortBtn = useRef<HTMLButtonElement>(null)
  const genreBtn = useRef<HTMLButtonElement>(null)
  const addBtn = useRef<HTMLButtonElement>(null)
  const addHere = useRef<HTMLButtonElement>(null)
  const closeBtn = useRef<HTMLButtonElement>(null)
  const body = useRef<HTMLDivElement>(null)

  // where you are in them, here and on your other devices
  useEffect(() => {
    let asked = 0
    const look = () => {
      const n = ++asked
      void allPlaces().then((p) => n === asked && setPlaces(p))
    }
    look()
    const stops = [onPlaces(look), folderKeys.subscribe(look)]
    return () => {
      asked = -1
      stops.forEach((stop) => stop())
    }
  }, [])

  const each = useMemo(
    () =>
      shelfOf(ws.notes, (noteId, key) => places?.get(placeKey(noteId, key))).map((b) => {
        const c = mine[b.id]
        return c ? { ...b, marked: b.marked || c.finished !== undefined, rating: c.rating ?? b.rating, state: c.finished === undefined ? b.state : c.finished ? ('finished' as const) : b.progress !== null ? ('reading' as const) : ('new' as const) } : b
      }),
    [ws.notes, places, mine],
  )
  const all = useMemo(() => mergeCopies(each), [each])

  // books from before their covers and details were kept: looked into while the page is open
  const unread = useMemo(() => each.filter((b) => !b.key).length + ws.notes.filter((n) => n.book && !n.books.length).length, [each, ws.notes])
  const online = useStore(syncStatus, (s) => s.state === 'online')
  /** goes up when there are more of them (a folder unlocked, notes that came in): those that couldn't be had are tried again too */
  const [round, setRound] = useState(0)
  const had = useRef(0)
  useEffect(() => {
    if (unread > had.current) setRound((n) => n + 1)
    had.current = unread
  }, [unread])
  useEffect(() => {
    if (!ws.loaded) return
    let off = false
    const tell = (n: number) => off || setLeft(n)
    void readOldBooks(() => off, tell).catch(() => undefined).finally(() => tell(0))
    return () => void (off = true)
  }, [ws.loaded, online, round])

  const genres = useMemo(() => genresOf(all), [all])
  // (its last book was taken away: not a filter you can't see any more)
  const genre = view.genre && genres.some((g) => g.name === view.genre) ? view.genre : null
  const inGenre = useMemo(() => filterShelf(all, { genre, query: view.query }), [all, genre, view.query])
  const shown = useMemo(() => sortShelf(filterShelf(inGenre, { state: view.state }), view.sort, view.reverse), [inGenre, view.state, view.sort, view.reverse])
  const groups = groupShelf(shown, view.sort)
  const filtered = Boolean(view.state || genre || view.query.trim())
  const reading = useMemo(() => (filtered ? [] : sortShelf(filterShelf(all, { state: 'reading' }), 'read').slice(0, 8)), [all, filtered])

  const paths = useMemo(() => folderPaths(ws.folders), [ws.folders])
  const live = useMemo(() => new Set(ws.folders.filter((f) => !f.trashedAt).map((f) => f.id)), [ws.folders])
  const where = (folderId: string | null) => {
    const id = effectiveFolderId({ folderId } as Parameters<typeof effectiveFolderId>[0], live)
    return (id && paths.get(id)?.join(' › ')) || ''
  }
  const into = bookFolder(all, live)

  // as you left it
  const placed = useRef(false)
  useLayoutEffect(() => {
    if (placed.current || !places || !all.length || !body.current) return
    placed.current = true
    body.current.scrollTop = shelfScroll.top
  }, [places, all.length])
  const change = (patch: Parameters<typeof shelfView.set>[0]) => {
    shelfView.set(patch)
    if (body.current) body.current.scrollTop = 0
  }

  useEffect(() => {
    closeBtn.current?.focus()
    const onKey = (e: KeyboardEvent) => {
      // (a menu or window open over it closes first)
      if (e.key !== 'Escape' || !topLayer()?.matches('.books-page')) return
      e.stopPropagation()
      if ((e.target as HTMLElement).matches?.('.shelf-search input') && shelfView.get().query) shelfView.set({ query: '' })
      else closeBooks()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])

  const open = (b: Shelved) => {
    setOpenBook(b.noteId, null)
    openAtFile(b.noteId, b.file, onOpenNote)
  }
  const read = (b: Shelved) => {
    if (isPdf(b)) return void openFile(b.file, b.name, b.mime).catch((e: Error) => showToast(e.message))
    setOpenBook(b.noteId, b.file)
    onOpenNote(b.noteId)
  }
  const changeCopy = (b: Shelved, c: Change, always = false) => {
    setMine((m) => ({ ...m, [b.id]: { ...m[b.id], ...c } }))
    const forget = () => setMine(({ [b.id]: _gone, ...rest }) => rest)
    // (as far as you are says the same: no mark needed, unless another copy that isn't told says otherwise)
    const byPlace = (b.progress ?? 0) >= DONE_AT
    const finished = c.finished === undefined ? undefined : c.finished === byPlace && !always ? null : c.finished
    changeBook(b.noteId, b.key!, { ...(c.rating === undefined ? {} : { rating: c.rating }), ...(finished === undefined ? {} : { finished }) }).then(
      () => setTimeout(forget, 3000),
      (e: Error) => {
        forget()
        showToast(`Couldn’t save that: ${e.message}`)
      },
    )
  }

  // (every copy that may know: they'd say different things otherwise)
  const onChange = (b: ShelfEntry, c: Change) => {
    const told = b.copies.filter((copy) => copy.key && mayTell(b, copy))
    told.forEach((copy) => changeCopy(copy, c, told.length < b.copies.length))
  }
  /** One copy to Recently Deleted; how far you were in it, your stars and “finished” go on in the one that stays. */
  const onRemove = async (b: ShelfEntry, copy: Shelved) => {
    const others = b.copies.filter((c) => c.id !== copy.id)
    const stays = others.find((c) => c.key === copy.key && mayTell(copy, c)) ?? others.find((c) => mayTell(copy, c)) ?? others[0]
    const at = copy.key ? places?.get(placeKey(copy.noteId, copy.key)) : undefined
    // (only further on: a copy just added opens at its start)
    const further = at && at.fraction > Math.max(0, ...others.map((c) => c.progress ?? 0)) ? at : undefined
    const carries = stays.key === copy.key && mayTell(copy, stays)
    const has = await besides(copy.noteId, copy.file).catch(() => null)
    const loses = [
      !has && 'It couldn’t be checked whether you wrote or highlighted anything in it.',
      has?.written && 'What you wrote under the book in that note goes with it.',
      has?.marks && 'Its highlights, bookmarks and drawings go with it.',
      further && !carries && `You’re further in this copy (${percent(copy)}%), and that can’t be carried over to the other one.`,
    ].filter(Boolean)
    if (loses.length && !window.confirm(`Delete this copy of “${b.title}”?\n\n${loses.join('\n')}\n\nYou can get it back from Recently Deleted.`)) return
    if (stays.key && mayTell(copy, stays)) {
      // (after the last place in that one, or it wouldn't count)
      if (further && carries) await savePlace(stays.noteId, stays.key, further, Math.max(further.at, (stays.lastRead ?? 0) + 1)).catch(() => undefined)
      const c: Change = {
        ...(copy.rating && copy.rating !== stays.rating && (copy.id === b.id || !stays.rating) ? { rating: copy.rating } : {}),
        ...(copy.state === 'finished' && b.state === 'finished' && stays.state !== 'finished' ? { finished: true } : {}),
      }
      if (Object.keys(c).length) changeCopy(stays, c)
    }
    trashNotes([copy.noteId])
  }

  const addMenu = (anchor: typeof addBtn) => (
    <Popover anchorRef={anchor} align="right" onClose={closeMenu}>
      <div className="menu-label">{into ? `Add to ${where(into)}` : 'Add books'}</div>
      <button onClick={() => (closeMenu(), onImport('files', into))}>
        <FileUp size={14} /> From files…
      </button>
      {server &&
        (calibre ? (
          <button onClick={() => (closeMenu(), onImport('calibre', into))}>
            <Library size={14} /> From your Calibre library…
          </button>
        ) : (
          <button onClick={() => (closeMenu(), onSettings('Calibre library'))}>
            <Library size={14} /> Connect a Calibre library…
          </button>
        ))}
      {server && (
        <button onClick={() => (closeMenu(), onSettings('Newspaper'))}>
          <Newspaper size={14} /> A newspaper from news feeds…
        </button>
      )}
    </Popover>
  )
  // (one menu at a time, under the button that was pressed)
  const [addFrom, setAddFrom] = useState<'head' | 'empty'>('head')
  const add = (from: 'head' | 'empty') => () => {
    setAddFrom(from)
    setMenu(menu === 'add' ? null : 'add')
  }

  return (
    <div className="read-through books-page" role="dialog" aria-modal="true" aria-label="Books">
      {stats !== null && <ReadingStats places={places} books={stats ? all.filter(b => b.copies.some(c => c.id === stats)) : all} close={() => setStats(null)} />}
      <header className="board-head">
        <LibraryBig size={20} aria-hidden />
        <h2>
          Books {all.length > 0 && <small>{all.length}</small>}
        </h2>
        {left > 0 && (
          <span className="rt-busy shelf-busy" role="status" title="Reading the covers and details of your books">
            <Loader2 size={13} className="spin" /> {left} to look at
          </span>
        )}
        <button className="icon" aria-label="Reading statistics" title="Reading statistics" onClick={() => setStats('')}><CalendarDays size={18} /></button>
        {all.length > 1 && (
          <button ref={sortBtn} className="shelf-tool" onClick={() => setMenu(menu === 'sort' ? null : 'sort')} aria-haspopup="menu" aria-expanded={menu === 'sort'} aria-label={`Sort by: ${SORT_NAMES[view.sort]}`} title="Sort by">
            <ArrowDownUp size={16} /> <span>{SORT_NAMES[view.sort]}</span>
          </button>
        )}
        <button ref={addBtn} className="shelf-tool primary" onClick={add('head')} aria-haspopup="menu" aria-expanded={menu === 'add'} aria-label="Add books" title="Add books">
          <Plus size={16} /> <span>Add</span>
        </button>
        <button ref={closeBtn} className="icon" onClick={closeBooks} aria-label="Close">
          <X size={20} />
        </button>
        {menu === 'sort' && (
          <Popover anchorRef={sortBtn} align="right" onClose={closeMenu}>
            <div className="menu-label">Sort by</div>
            {BOOK_SORTS.map((s) => {
              const on = view.sort === s
              return (
                // (the chosen one once more turns it around)
                <button key={s} data-keep-open={on || undefined} className={on ? 'sort-on' : undefined} aria-pressed={on} onClick={() => (setBookSort(s, on ? !view.reverse : false), body.current && (body.current.scrollTop = 0))}>
                  {on ? view.reverse ? <ArrowUp size={14} /> : <ArrowDown size={14} /> : <span className="shelf-gap" />} {SORT_NAMES[s]}
                  {on && <span className="menu-hint">{WAYS[s][Number(view.reverse)]}</span>}
                </button>
              )
            })}
          </Popover>
        )}
        {menu === 'add' && addFrom === 'head' && addMenu(addBtn)}
      </header>
      {all.length > 0 && (
        <div className="shelf-bar">
          <label className="shelf-search">
            <Search size={15} aria-hidden />
            <input type="search" placeholder="Title, author, series or genre" aria-label="Search your books" value={view.query} autoCapitalize="off" autoCorrect="off" spellCheck={false} enterKeyHint="search" onChange={(e) => change({ query: e.target.value })} onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} />
            {view.query && (
              <button type="button" className="icon" aria-label="Clear the search" onClick={() => change({ query: '' })}>
                <X size={14} />
              </button>
            )}
          </label>
          <div className="shelf-filters" role="group" aria-label="Show">
            {STATES.map((s) => (
              <button key={s.label} aria-pressed={view.state === s.state} onClick={() => change({ state: s.state })}>
                {s.label} <small>{s.state ? inGenre.filter((b) => b.state === s.state).length : inGenre.length}</small>
              </button>
            ))}
            {genres.length > 0 && (
              <button ref={genreBtn} aria-pressed={Boolean(genre)} aria-haspopup="menu" aria-expanded={menu === 'genre'} onClick={() => setMenu(menu === 'genre' ? null : 'genre')}>
                {genre ?? 'Genre'} <ChevronDown size={13} aria-hidden />
              </button>
            )}
          </div>
          {menu === 'genre' && (
            <Popover anchorRef={genreBtn} onClose={closeMenu}>
              <button className={genre ? undefined : 'sort-on'} onClick={() => (closeMenu(), change({ genre: null }))}>
                Every genre
              </button>
              {genres.map((g) => (
                <button key={g.name} className={g.name === genre ? 'sort-on' : undefined} onClick={() => (closeMenu(), change({ genre: g.name }))}>
                  {g.name} <span className="menu-hint">{g.count}</span>
                </button>
              ))}
            </Popover>
          )}
        </div>
      )}
      <div className="shelf-body" ref={body} tabIndex={-1} onScroll={(e) => placed.current && (shelfScroll.top = e.currentTarget.scrollTop)}>
        {!all.length && ws.loaded && places && (
          <div className="shelf-empty">
            <LibraryBig size={44} strokeWidth={1.3} aria-hidden />
            <h3>No books yet</h3>
            <p>Add an EPUB, Kindle (MOBI, AZW3), FB2 or CBZ file{server ? ', or take books from your Calibre library' : ''}. Each gets a note of its own, and shows up here with its cover and how far you are.</p>
            {ws.hiddenNotes > 0 && <p>Books in locked folders show up once you unlock them.</p>}
            <button ref={addHere} className="primary" onClick={add('empty')} aria-haspopup="menu">
              <Plus size={15} /> Add books
            </button>
            {menu === 'add' && addFrom === 'empty' && addMenu(addHere)}
          </div>
        )}
        {reading.length > 0 && (
          <section aria-labelledby="shelf-now">
            <h3 id="shelf-now">Continue reading</h3>
            <ul className="shelf-now">
              {reading.map((b) => (
                <li key={b.id}>
                  <button onClick={() => read(b)} aria-label={`Continue reading ${b.title}, ${percent(b)}%`}>
                    <Cover book={b} />
                    <span className="shelf-now-about">
                      <b>{b.title}</b>
                      <small>{b.author}</small>
                      <Progress book={b} />
                      <small>
                        {percent(b)}% · {ago(b.lastRead!)}
                      </small>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}
        {groups.map((g) =>
          g.books.length ? (
            <section key={g.name ?? ''} aria-label={g.name ?? 'Books'}>
              {(g.name || reading.length > 0) && (
                <h3>
                  {g.name ?? 'All books'} {g.name && <small>{g.books.length}</small>}
                </h3>
              )}
              <ul className="shelf-grid">
                {g.books.map((b) => (
                  <Book key={b.id} book={b} where={where} onOpen={open} onStats={() => setStats(b.id)} onRead={read} onChange={onChange} onRemove={onRemove} />
                ))}
              </ul>
            </section>
          ) : null,
        )}
        {all.length > 0 && !shown.length && (
          <div className="shelf-empty">
            <p>No books match that.</p>
            <button onClick={() => change({ state: null, genre: null, query: '' })}>Show all books</button>
          </div>
        )}
        {ws.hiddenNotes > 0 && all.length > 0 && !filtered && <p className="shelf-hint">Books in locked folders show up once you unlock them.</p>}
      </div>
    </div>
  )
}
