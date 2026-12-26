import { bookType, type NoteData, type ShelfBook } from '@nodaro/core'
import { Store, safeLocalGet, safeLocalSet } from './store'

/**
 * The Books page's list
 * =====================
 *
 * Every book in the notes you can see, from the note list (`books`, see bookNote.ts in core), with
 * how far you are in it (lib/readingPlaces.ts). Which are shown and in what order is worked out here;
 * the page is components/BooksPage.tsx. It loads with the page, not as the app starts: what the app
 * needs then is in lib/booksPage.ts.
 */

export type ShelfState = 'reading' | 'new' | 'finished'
export interface Shelved {
  id: string
  noteId: string
  folderId: string | null
  file: string
  name: string
  mime: string
  /** what's in the file (lib/books.ts bookKey); null: not looked at yet */
  key: string | null
  title: string
  author: string
  genres: string[]
  series: string
  seriesNo: number | null
  cover: string | null
  rating: number
  /** 0–1; null: never opened (or a PDF, which has no places) */
  progress: number | null
  lastRead: number | null
  added: number
  state: ShelfState
  /** you marked it, it doesn't go by how far you are */
  marked: boolean
  /** the note is this book (not a note with the book somewhere in it) */
  own: boolean
  noteTitle: string
  /** the encrypted folder its note is sealed for */
  sealed: string | null
}
/** A book on the page: once, however many notes it's in. It has what's known of the copy you read last. */
export interface ShelfEntry extends Shelved {
  /** every copy, that one first */
  copies: Shelved[]
}

/** the end of a book is often not quite 100%: what's left is the notes and the cover */
export const DONE_AT = 0.98

type Place = { fraction: number; at: number }

export function shelfOf(notes: NoteData[], placeOf: (noteId: string, key: string) => Place | undefined): Shelved[] {
  return notes.flatMap((n) => (n.trashedAt || n.template ? [] : n.books.map((b) => shelved(n, b, b.key ? placeOf(n.id, b.key) : undefined))))
}

function shelved(n: NoteData, b: ShelfBook, place: Place | undefined): Shelved {
  const read = place && place.fraction >= DONE_AT
  return {
    id: `${n.id}:${b.file}`,
    noteId: n.id,
    folderId: n.folderId,
    file: b.file,
    name: b.name,
    mime: b.mime,
    key: b.key ?? null,
    // (a note that is this book has its title, also one you changed)
    title: (n.book && n.books.length === 1 && n.title) || b.title || b.name.replace(/(\.fb2)?\.[^.]+$/i, '') || 'Untitled',
    author: b.author ?? '',
    genres: b.genres ?? [],
    series: b.series ?? '',
    seriesNo: b.seriesNo ?? null,
    cover: b.cover ?? null,
    rating: b.rating ?? 0,
    progress: place ? Math.min(1, Math.max(0, place.fraction)) : null,
    lastRead: place?.at ?? null,
    added: b.added ?? n.createdAt,
    state: (b.finished ?? read) ? 'finished' : place ? 'reading' : 'new',
    marked: b.finished !== undefined,
    own: n.book && n.books.length === 1,
    noteTitle: n.title,
    sealed: n.sealedMeta?.k ?? null,
  }
}

/** The same file, or the same title by the same author in the same format (a book downloaded twice can differ a little). */
function namesOf(b: Shelved): string[] {
  const names = b.key ? [`key ${b.key}`] : []
  if (b.key && b.title && b.author) names.push(`book ${JSON.stringify([plain(b.title).trim(), plain(b.author).trim(), b.series && plain(b.series), b.seriesNo, bookType(b.name, b.mime)?.label ?? b.mime])}`)
  return names
}

/** May what you did in one copy be kept in another? Not from an encrypted folder to where it could be read. */
export const mayTell = (from: Shelved, to: Shelved) => !from.sealed || from.sealed === to.sealed

/** Books that are in more than one note, as one. */
export function mergeCopies(books: Shelved[]): ShelfEntry[] {
  const groups = new Set<Shelved[]>()
  const named = new Map<string, Shelved[]>()
  for (const b of books) {
    const names = namesOf(b)
    const [into = [], ...more] = new Set(names.flatMap((n) => (named.has(n) ? [named.get(n)!] : [])))
    into.push(b)
    groups.add(into)
    for (const g of more) {
      into.push(...g)
      groups.delete(g)
    }
    for (const c of into) for (const n of namesOf(c)) named.set(n, into)
  }
  return [...groups].map((g) => {
    if (g.length === 1) return { ...g[0], copies: g }
    const copies = [...g].sort((a, b) => (b.lastRead ?? 0) - (a.lastRead ?? 0) || a.added - b.added || (a.id < b.id ? -1 : 1))
    const [first] = copies
    return {
      ...first,
      cover: first.cover ?? copies.find((c) => c.cover)?.cover ?? null,
      genres: first.genres.length ? first.genres : (copies.find((c) => c.genres.length)?.genres ?? []),
      // (your own mark on a copy in an encrypted folder isn't told to the others: it goes over theirs)
      rating: first.sealed ? first.rating : first.rating || (copies.find((c) => c.rating)?.rating ?? 0),
      added: Math.min(...copies.map((c) => c.added)),
      state: !(first.sealed && first.marked) && copies.some((c) => c.state === 'finished') ? 'finished' : first.state,
      copies,
    }
  })
}

// --- order ----------------------------------------------------------------------

export const BOOK_SORTS = ['read', 'title', 'author', 'genre', 'rating', 'progress', 'added'] as const
export type BookSort = (typeof BOOK_SORTS)[number]
export const SORT_NAMES: Record<BookSort, string> = { read: 'Last read', title: 'Title', author: 'Author', genre: 'Genre', rating: 'Rating', progress: 'How far you are', added: 'Date added' }

const words = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })
/** "The Hobbit" is under H. */
const titleKey = (t: string) => t.replace(/^(the|an?)\s+(?=\S)/i, '')
const byTitle = (a: Shelved, b: Shelved) => words(titleKey(a.title), titleKey(b.title)) || (a.id < b.id ? -1 : 1)
/** a series in its order, then the others by title */
const bySeries = (a: Shelved, b: Shelved) => (a.series && b.series && !words(a.series, b.series) ? (a.seriesNo ?? 1e9) - (b.seriesNo ?? 1e9) : words(titleKey(a.series || a.title), titleKey(b.series || b.title))) || byTitle(a, b)
/** by last name: "Ursula K. Le Guin" is under Guin, as is "Guin, Ursula" */
const authorKey = (a: string) => {
  const first = a.split(/\s*[&;]\s*/)[0].trim()
  // ("Frank Herbert, Brian Herbert" are two people, "Herbert, Frank" is one)
  const [one, ...rest] = first.split(/\s*,\s*/)
  return one.includes(' ') || !rest.length ? `${one.split(' ').at(-1)} ${one}` : first
}

/** `reverse` turns the order around; books without what it goes by stay last. */
export function sortShelf<T extends Shelved>(books: T[], sort: BookSort, reverse = false): T[] {
  const dir = reverse ? -1 : 1
  const by = (has: (b: Shelved) => boolean, cmp: (a: Shelved, b: Shelved) => number, then: (a: Shelved, b: Shelved) => number) =>
    [...books].sort((a, b) => Number(has(b)) - Number(has(a)) || (has(a) ? dir * cmp(a, b) : 0) || then(a, b))
  switch (sort) {
    case 'title':
      return [...books].sort((a, b) => dir * byTitle(a, b))
    case 'author':
      return by((b) => Boolean(b.author), (a, b) => words(authorKey(a.author), authorKey(b.author)), bySeries)
    case 'genre':
      return by((b) => b.genres.length > 0, (a, b) => words(a.genres[0], b.genres[0]), bySeries)
    case 'rating':
      return by((b) => b.rating > 0, (a, b) => b.rating - a.rating, byTitle)
    case 'progress':
      return by((b) => b.progress !== null || b.state === 'finished', (a, b) => far(b) - far(a), byTitle)
    case 'added':
      return [...books].sort((a, b) => dir * (b.added - a.added) || byTitle(a, b))
    default:
      return by((b) => b.lastRead !== null, (a, b) => b.lastRead! - a.lastRead!, (a, b) => b.added - a.added || byTitle(a, b))
  }
}
const far = (b: Shelved) => (b.state === 'finished' ? 1 : (b.progress ?? 0))

/** The headings an order has: its genres, or its authors. */
export function groupShelf<T extends Shelved>(books: T[], sort: BookSort): { name: string | null; books: T[] }[] {
  if (sort !== 'genre') return [{ name: null, books }]
  const out: { name: string | null; books: T[] }[] = []
  for (const b of books) {
    const name = b.genres[0] ?? 'No genre'
    const last = out.at(-1)
    if (last && !words(last.name ?? '', name)) last.books.push(b)
    else out.push({ name, books: [b] })
  }
  return out
}

// --- which ones -------------------------------------------------------------------

const plain = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()

export function filterShelf<T extends Shelved>(books: T[], f: { state?: ShelfState | null; genre?: string | null; query?: string }): T[] {
  const asked = plain(f.query ?? '').split(/\s+/).filter(Boolean)
  const genre = f.genre ? plain(f.genre) : null
  return books.filter((b) => {
    if (f.state && b.state !== f.state) return false
    if (genre && !b.genres.some((g) => plain(g) === genre)) return false
    const text = asked.length ? plain([b.title, b.author, b.series, ...b.genres].join(' ')) : ''
    return asked.every((w) => text.includes(w))
  })
}

/** The genres of these books, those with the most books first. */
export function genresOf(books: Shelved[]): { name: string; count: number }[] {
  const all = new Map<string, { name: string; count: number }>()
  for (const b of books)
    for (const g of b.genres) {
      const had = all.get(plain(g))
      if (had) had.count++
      else all.set(plain(g), { name: g, count: 1 })
    }
  return [...all.values()].sort((a, b) => b.count - a.count || words(a.name, b.name))
}

/**
 * Genres as books and libraries write them, made short: "Fiction / Science Fiction / General",
 * "sf_space; Adventure" → Science Fiction, Sf space, Adventure.
 */
export function tidyGenres(all: string[]): string[] {
  const out = new Map<string, string>()
  const parts = all.flatMap((g) => g.split(/\s*[;,|]\s*|\s+\/\s+|\s*--\s*/))
  for (const part of parts) {
    const g = part.replace(/_/g, ' ').replace(/\s+/g, ' ').trim()
    // (codes, dates and whole sentences aren't genres)
    if (g.length < 2 || g.length > 40 || !/\p{L}/u.test(g) || /^general$/i.test(g)) continue
    if (!out.has(plain(g))) out.set(plain(g), g[0].toUpperCase() + g.slice(1))
  }
  // "Fiction" says little beside a genre
  if (out.size > 1) out.delete('fiction')
  return [...out.values()].slice(0, 8)
}

/** Where books added from the page go: the folder most of your books are in (null: none). */
export function bookFolder(books: Shelved[], live: ReadonlySet<string>): string | null {
  const count = new Map<string, number>()
  for (const b of books) if (b.folderId && live.has(b.folderId)) count.set(b.folderId, (count.get(b.folderId) ?? 0) + 1)
  return [...count].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null
}

// --- how it was left ----------------------------------------------------------------

const KEY = 'nodaro.booksSort'
const saved = safeLocalGet<{ sort: string; reverse: boolean }>(KEY, { sort: 'read', reverse: false })
/** The page as you left it: its order is kept on this device, the rest while the app is open. */
export const shelfView = new Store<{ sort: BookSort; reverse: boolean; state: ShelfState | null; genre: string | null; query: string }>({
  sort: BOOK_SORTS.find((s) => s === saved.sort) ?? 'read',
  reverse: saved.reverse === true,
  state: null,
  genre: null,
  query: '',
})
/** how far down it was (not in the store: that would draw the page again at every step) */
export const shelfScroll = { top: 0 }
export function setBookSort(sort: BookSort, reverse: boolean) {
  shelfView.set({ sort, reverse })
  safeLocalSet(KEY, { sort, reverse })
}
