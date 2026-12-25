import { describe, expect, it } from 'vitest'
import { WordCursor, wordSpans } from './pickWords'

/** (in the page itself: one that's only parsed has no styles, and nothing selected) */
const page = (body: string, style = '') => {
  document.body.innerHTML = body.replaceAll('<p>', `<p style="${style}">`)
  return document
}

/** Lays the words out by hand (jsdom doesn't): so many to a line, so many lines to a page, 10 wide and 10 high each. */
const grid = (perLine: number, linesPerPage = 100, rtl = false) => {
  return (doc: Document) => {
    const words = [...doc.querySelectorAll('p')].flatMap((p) => {
      const t = p.firstChild as Text
      return wordSpans(t.data).map(([from]) => ({ t, from }))
    })
    return (r: Range) => {
      const i = words.findIndex((w) => w.t === r.startContainer && w.from === r.startOffset)
      const line = Math.floor(i / perLine)
      const x = (i % perLine) * 10
      const page = Math.floor(line / linesPerPage) * 1000
      const left = page + (rtl ? 990 - x : x)
      return [{ left, right: left + 9, top: (line % linesPerPage) * 12, bottom: (line % linesPerPage) * 12 + 10 }]
    }
  }
}
const all = () => true
const start = (doc: Document, boxes: ReturnType<typeof grid>) => {
  const c = new WordCursor(doc, 'en', boxes(doc))
  c.put(null, all)
  return c
}
const at = (c: WordCursor) => c.word().toString()

describe('words', () => {
  it('are without their commas and quotes', () => {
    const t = '“Don’t go,” she said – 3 times.'
    expect(wordSpans(t, 'en').map(([a, b]) => t.slice(a, b))).toEqual(['Don’t', 'go', 'she', 'said', '3', 'times'])
  })
})

describe('selecting with the keys', () => {
  const text = '<p>a1 a2 a3 b1 b2 b3</p><p>c1 c2 c3 d1</p>'
  it('goes from word to word and line to line, over paragraphs', () => {
    const c = start(page(text), grid(3))
    expect(at(c)).toBe('a1')
    c.move('right', false)
    c.move('down', false)
    expect(at(c)).toBe('b2')
    c.move('down', false)
    expect(at(c)).toBe('c2')
    // (a short line, then back up to where it was along the line)
    c.move('down', false)
    expect(at(c)).toBe('d1')
    c.move('up', false)
    expect(at(c)).toBe('c2')
    expect(c.move('down', false) && c.move('down', false)).toBe(false)
    expect(at(c)).toBe('d1')
  })
  it('selects from where it started, forwards and backwards', () => {
    const doc = page(text)
    const c = start(doc, grid(3))
    c.move('down', false)
    c.move('right', true)
    expect(c.range().toString()).toBe('b1 b2')
    c.move('left', true)
    c.move('left', true)
    expect(c.range().toString()).toBe('a3 b1')
    c.select()
    expect(doc.getSelection()?.toString()).toBe('a3 b1')
    c.move('down', true)
    c.move('down', true)
    expect(c.range().toString()).toBe('b1 b2 b3c1 c2 c3')
    c.move('left', false)
    expect(c.range().toString()).toBe('c2')
  })
  it('goes on in the next column', () => {
    const c = start(page(text), grid(2, 2))
    c.move('right', false)
    c.move('down', false)
    c.move('down', false)
    expect(at(c)).toBe('b3')
    c.move('up', false)
    expect(at(c)).toBe('b1')
  })
  it('turns around in a right-to-left text', () => {
    const c = start(page(text, 'direction: rtl'), grid(3, 100, true))
    c.move('left', false)
    expect(at(c)).toBe('a2')
    c.move('down', false)
    expect(at(c)).toBe('b2')
    c.move('right', false)
    expect(at(c)).toBe('b1')
    expect(c.onward('left')).toBe(true)
  })
  it('starts at a place, on a word that shows', () => {
    const doc = page(text)
    const c = new WordCursor(doc, 'en', grid(3)(doc))
    const place = doc.createRange()
    place.setStart(doc.querySelector('p')!.firstChild!, 4)
    expect(c.put(place, all)).toBe(true)
    expect(at(c)).toBe('a2')
    expect(c.put(place, (r) => r.toString().startsWith('c'))).toBe(true)
    expect(at(c)).toBe('c1')
    expect(c.put(place, () => false)).toBe(false)
    expect(new WordCursor(page('<img>')).put(null, all)).toBe(false)
  })
})
