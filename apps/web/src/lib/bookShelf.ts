import type { NoteData, ShelfBook } from '@nodaro/core'
import { Store, safeLocalGet, safeLocalSet } from './store'

/**
 * The Books page's list
 * =====================
 *
 * Every book in the notes you can see, from the note list (`books`, see bookNote.ts in core), with
 * how far you are in it (lib/readingPlaces.ts). Which are shown and in what order is worked out here;
 * the page is components/BooksPage.tsx. This part loads when the app starts, so it's kept light.
 */
export const booksPage = new Store<{ open: boolean }>({ open: false })
export const showBooks = () => booksPage.set({ open: true })
export const closeBooks = () => {
  if (booksPage.get().open) booksPage.set({ open: false })
}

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
  }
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
export function sortShelf(books: Shelved[], sort: BookSort, reverse = false): Shelved[] {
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
export function groupShelf(books: Shelved[], sort: BookSort): { name: string | null; books: Shelved[] }[] {
  if (sort !== 'genre') return [{ name: null, books }]
  const out: { name: string | null; books: Shelved[] }[] = []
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

export function filterShelf(books: Shelved[], f: { state?: ShelfState | null; genre?: string | null; query?: string }): Shelved[] {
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
