import { describe, expect, it } from 'vitest'
import type { NoteData, ShelfBook } from '@nodaro/core'
import { bookFolder, filterShelf, genresOf, groupShelf, shelfOf, sortShelf, tidyGenres } from './bookShelf'

const note = (id: string, books: Partial<ShelfBook>[], more: Partial<NoteData> = {}) =>
  ({ id, title: id, folderId: null, createdAt: 1, trashedAt: null, template: false, book: false, books: books.map((b) => ({ file: `f-${b.key}`, name: 'x.epub', mime: '', ...b })), ...more }) as NoteData
const notes = [
  note('n1', [{ key: 'a', title: 'The Hobbit', author: 'J. R. R. Tolkien', genres: ['Fantasy'], rating: 5 }], { folderId: 'books' }),
  note('n2', [{ key: 'b', title: 'Dune', author: 'Frank Herbert', genres: ['Science Fiction', 'Classics'], series: 'Dune', seriesNo: 1 }], { folderId: 'books' }),
  note('n3', [{ key: 'c', title: 'Children of Dune', author: 'Frank Herbert', genres: ['Science fiction'], series: 'Dune', seriesNo: 3 }, { key: 'd', title: 'Élan', finished: true }], { folderId: 'gone' }),
  note('n4', [{ name: 'war_and_peace.fb2.zip' }], { createdAt: 9 }),
  note('n5', [{ key: 'e' }], { trashedAt: 3 }),
]
const places: Record<string, { fraction: number; at: number }> = { 'n1 a': { fraction: 0.985, at: 10 }, 'n2 b': { fraction: 0.4, at: 30 }, 'n3 c': { fraction: 0.1, at: 20 } }
const all = shelfOf(notes, (n, k) => places[`${n} ${k}`])
const titles = (l: { title: string }[]) => l.map((b) => b.title)

describe('the Books page’s list', () => {
  it('has the books of every note but deleted ones, and how far you are', () => {
    expect(all.map((b) => [b.title, b.state])).toEqual([
      ['The Hobbit', 'finished'],
      ['Dune', 'reading'],
      ['Children of Dune', 'reading'],
      ['Élan', 'finished'],
      ['war_and_peace', 'new'],
    ])
  })
  it('your mark goes over how far you are', () => {
    const marked = shelfOf([note('n1', [{ key: 'a', title: 'x', finished: false }])], () => ({ fraction: 1, at: 1 }))
    expect(marked[0].state).toBe('reading')
  })
  it('sorts, with what has nothing to go by last either way', () => {
    expect(titles(sortShelf(all, 'read'))).toEqual(['Dune', 'Children of Dune', 'The Hobbit', 'war_and_peace', 'Élan'])
    expect(titles(sortShelf(all, 'read', true)).slice(0, 3)).toEqual(['The Hobbit', 'Children of Dune', 'Dune'])
    expect(titles(sortShelf(all, 'title'))).toEqual(['Children of Dune', 'Dune', 'Élan', 'The Hobbit', 'war_and_peace'])
    expect(titles(sortShelf(all, 'author'))).toEqual(['Dune', 'Children of Dune', 'The Hobbit', 'Élan', 'war_and_peace'])
    expect(titles(sortShelf(all, 'rating'))[0]).toBe('The Hobbit')
    expect(titles(sortShelf(all, 'progress')).at(-1)).toBe('war_and_peace')
  })
  it('groups by genre', () => {
    expect(groupShelf(sortShelf(all, 'genre'), 'genre').map((g) => [g.name, titles(g.books)])).toEqual([
      ['Fantasy', ['The Hobbit']],
      ['Science Fiction', ['Dune', 'Children of Dune']],
      ['No genre', ['Élan', 'war_and_peace']],
    ])
    expect(genresOf(all)[0]).toEqual({ name: 'Science Fiction', count: 2 })
  })
  it('filters and searches, whatever the accents', () => {
    expect(titles(filterShelf(all, { state: 'finished' }))).toEqual(['The Hobbit', 'Élan'])
    expect(titles(filterShelf(all, { genre: 'Science Fiction' }))).toEqual(['Dune', 'Children of Dune'])
    expect(titles(filterShelf(all, { query: 'elan' }))).toEqual(['Élan'])
    expect(titles(filterShelf(all, { query: 'herbert children' }))).toEqual(['Children of Dune'])
  })
  it('adds to the folder most books are in, when it’s still there', () => {
    expect(bookFolder(all, new Set(['books']))).toBe('books')
    expect(bookFolder(all, new Set())).toBeNull()
  })
  it('makes genres short', () => {
    expect(tidyGenres(['Fiction / Science Fiction / General', 'sf_space; Adventure', 'science fiction', '2019', 'FIC028000'])).toEqual(['Science Fiction', 'Sf space', 'Adventure', 'FIC028000'])
    expect(tidyGenres(['Fiction'])).toEqual(['Fiction'])
  })
})
