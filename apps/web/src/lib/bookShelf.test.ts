import { describe, expect, it } from 'vitest'
import type { NoteData, ShelfBook } from '@nodaro/core'
import { bookFolder, filterShelf, genresOf, groupShelf, mayTell, mergeCopies, shelfOf, sortShelf, tidyGenres } from './bookShelf'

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
  it('shows a book in several notes once, as the copy read last', () => {
    const sagan = { title: 'Cosmos', author: 'Carl Sagan' }
    const copies = [
      note('c1', [{ ...sagan, key: 'k', rating: 4, added: 5 }], { book: true, title: 'Cosmos' }),
      note('c2', [{ ...sagan, key: 'k', cover: 'pic', added: 7 }], { book: true, title: 'My Cosmos' }),
      note('c3', [{ ...sagan, key: 'other download', finished: true, added: 6 }]),
      note('c4', [{ ...sagan, key: 'pdf', name: 'x.pdf', mime: 'application/pdf' }]),
      note('c5', [{ key: 'z', title: 'Cosmos' }]),
      note('c6', [{ ...sagan, key: 'k' }], { trashedAt: 1 }),
    ]
    const at: Record<string, number> = { c1: 10, c2: 20 }
    const merged = mergeCopies(shelfOf(copies, (n) => (at[n] ? { fraction: at[n] / 100, at: at[n] } : undefined)))
    expect(merged.map((b) => b.copies.map((c) => c.noteId))).toEqual([['c2', 'c1', 'c3'], ['c4'], ['c5']])
    expect(merged[0]).toMatchObject({ noteId: 'c2', progress: 0.2, rating: 4, cover: 'pic', added: 5, state: 'finished' })
  })
  it('tells nothing of a copy in an encrypted folder to one outside it', () => {
    const [open, vault] = shelfOf([note('a', [{ key: 'k', rating: 3, finished: true }]), note('b', [{ key: 'k', finished: false }], { sealedMeta: { k: 'vault', d: new Uint8Array() } as never })], (n) => ({ fraction: 0.5, at: n === 'b' ? 2 : 1 }))
    expect([mayTell(open, vault), mayTell(vault, open), mayTell(vault, vault)]).toEqual([true, false, true])
    expect(mergeCopies([open, vault])[0]).toMatchObject({ noteId: 'b', state: 'reading', rating: 0 })
  })
  it('joins copies that only a third one shows to be the same', () => {
    const two = [note('a', [{ key: 'k', title: 'X', author: 'Y' }]), note('b', [{ key: 'm', title: 'Z', author: 'Y' }]), note('c', [{ key: 'k', title: 'Z', author: 'Y' }])]
    expect(mergeCopies(shelfOf(two, () => undefined)).map((b) => b.copies.length)).toEqual([3])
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
