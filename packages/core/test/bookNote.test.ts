import * as Y from 'yjs'
import { expect, it } from 'vitest'
import { getContent, isBookNote } from '../src'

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
