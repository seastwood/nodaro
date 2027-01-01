import * as Y from 'yjs'
import { describe, expect, it } from 'vitest'
import { besidesBook, chapterChecks, checkChapters, getContent, quizLater, getStrokes, isBookNote, listBooks, markBook, noteFileIds, readsRightToLeft, replaceFileIds, setBookDetails } from '../src'

const file = (name = 'dune.epub', mime = '') => ['file', { attachmentId: 'a1', name, mime }] as const
type Block = readonly [string, (string | Record<string, unknown>)?]
const note = (...blocks: Block[]) => {
  const doc = new Y.Doc()
  getContent(doc).insert(
    0,
    blocks.map(([kind, what]) => {
      const el = new Y.XmlElement(kind)
      if (typeof what === 'string') el.insert(0, [new Y.XmlText(what)])
      else for (const [k, v] of Object.entries(what ?? {})) el.setAttribute(k, v as string)
      return el
    }),
  )
  return isBookNote(doc)
}

it('knows a note that is a book from one with a book in it', () => {
  // as importBook makes them, with notes of your own under it
  expect(note(['heading', 'Dune'], ['paragraph', 'by Frank Herbert'], file(), ['paragraph', 'My thoughts'])).toBe(true)
  expect(note(['heading', 'Dune'], file())).toBe(true)
  expect(note(file())).toBe(true)
  expect(note(['heading', 'Dune'], ['paragraph'], ['paragraph', 'by Frank Herbert'], ['paragraph'], file())).toBe(true)
  // told by its type when the name doesn't say
  expect(note(['heading', 'Dune'], file('Dune', 'application/epub+zip'))).toBe(true)
  // your own text before it, or another file
  expect(note(['heading', 'Reading list'], ['paragraph', 'Start with this one'], file())).toBe(false)
  expect(note(['heading', 'Dune'], ['paragraph', 'by Frank Herbert'], ['paragraph', 'by summer'], file())).toBe(false)
  expect(note(['heading', 'Dune'], ['image', { attachmentId: 'p' }], file())).toBe(false)
  expect(note(['heading', 'Taxes'], file('tax.pdf', 'application/pdf'))).toBe(false)
  expect(note(['heading', 'Dune'], file('tax.pdf'), file())).toBe(false)
  expect(note(['heading', 'Dune'], ['file', { name: 'dune.epub' }])).toBe(false)
  expect(isBookNote(new Y.Doc())).toBe(false)
})

it('knows what of yours a book’s note has besides the book', () => {
  const doc = new Y.Doc()
  const el = (name: string, text = '') => {
    const e = new Y.XmlElement(name)
    if (text) e.insert(0, [new Y.XmlText(text)])
    return e
  }
  getContent(doc).insert(0, [el('heading', 'Dune'), el('paragraph', 'by Frank Herbert'), el('file'), el('paragraph')])
  expect(besidesBook(doc)).toEqual({ written: false, marks: false })
  getContent(doc).insert(4, [el('paragraph', 'My thoughts')])
  getStrokes(doc, 'book-page-k-1').push([{} as never])
  expect(besidesBook(doc)).toEqual({ written: true, marks: true })
  getContent(doc).delete(4, 1)
  doc.getMap('highlights')
  expect(besidesBook(doc).written).toBe(false)
})

describe('the books in a note', () => {
  const details = { key: 'k1', title: 'Dune', author: 'Frank Herbert', genres: ['Science Fiction'], series: 'Dune', seriesNo: 1, cover: 'c1', rating: 4, added: 5 }
  const make = (...ids: string[]) => {
    const doc = new Y.Doc()
    getContent(doc).insert(0, ids.map((id) => {
      const el = new Y.XmlElement('file')
      el.setAttribute('attachmentId', id)
      el.setAttribute('name', id.startsWith('pdf') ? `${id}.pdf` : `${id}.epub`)
      return el
    }))
    return doc
  }

  it('lists them with what’s known of them, a PDF only when it was kept as a book', () => {
    const doc = make('a1', 'pdf1', 'pdf2')
    expect(listBooks(doc)).toEqual([{ file: 'a1', name: 'a1.epub', mime: '' }])
    setBookDetails(doc, 'a1', details)
    setBookDetails(doc, 'pdf2', { ...details, key: 'k2', title: 'Map', author: '', genres: [], series: '', seriesNo: null, cover: null, rating: null, added: null })
    expect(listBooks(doc)).toEqual([
      { file: 'a1', name: 'a1.epub', mime: '', ...details },
      { file: 'pdf2', name: 'pdf2.pdf', mime: '', key: 'k2', title: 'Map' },
    ])
  })
  it('your stars and mark go over what it came with', () => {
    const doc = make('a1')
    setBookDetails(doc, 'a1', details)
    markBook(doc, 'k1', { rating: 2, finished: true })
    expect(listBooks(doc)[0]).toMatchObject({ rating: 2, finished: true })
    markBook(doc, 'k1', { rating: 0, finished: null })
    expect(listBooks(doc)[0].rating).toBeUndefined()
    expect(listBooks(doc)[0].finished).toBeUndefined()
  })
  it('the same file twice in a note is one book', () => {
    const doc = make('a1', 'a2')
    setBookDetails(doc, 'a1', details)
    setBookDetails(doc, 'a2', { ...details, cover: null })
    expect(listBooks(doc).map((b) => b.file)).toEqual(['a1'])
  })
  it('covers are the note’s files, and the details follow when files get other ids', () => {
    const doc = make('a1')
    setBookDetails(doc, 'a1', details)
    expect(noteFileIds(doc).sort()).toEqual(['a1', 'c1'])
    replaceFileIds(doc, new Map([['a1', 'a9'], ['c1', 'c9']]))
    expect(noteFileIds(doc).sort()).toEqual(['a9', 'c9'])
    expect(listBooks(doc)).toMatchObject([{ file: 'a9', cover: 'c9', key: 'k1' }])
  })
})

describe('which way a comic is read', () => {
  it('is kept per book, and isn’t shown in the list', () => {
    const doc = new Y.Doc()
    expect(readsRightToLeft(doc, 'k1')).toBe(null)
    markBook(doc, 'k1', { rtl: true })
    expect([readsRightToLeft(doc, 'k1'), readsRightToLeft(doc, 'k2')]).toEqual([true, null])
    markBook(doc, 'k1', { rtl: false })
    expect(readsRightToLeft(doc, 'k1')).toBe(false)
    expect(listBooks(doc)).toEqual([])
  })
})

describe('quizzes after a chapter', () => {
  it('are switched on per book, and remember the chapters left for later', () => {
    const doc = new Y.Doc()
    expect(chapterChecks(doc, 'k1')).toEqual({ on: false, later: [] })
    checkChapters(doc, 'k1', true)
    for (const c of [12, 3]) quizLater(doc, 'k1', c, true)
    quizLater(doc, 'k12', 4, true)
    expect(chapterChecks(doc, 'k1')).toEqual({ on: true, later: [3, 12] })
    quizLater(doc, 'k1', 3, false)
    checkChapters(doc, 'k1', false)
    expect(chapterChecks(doc, 'k1')).toEqual({ on: false, later: [12] })
    expect(listBooks(doc)).toEqual([])
  })
})
