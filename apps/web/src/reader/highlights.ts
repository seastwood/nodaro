import type { Highlight, Passage } from '../lib/books'
import { sentenceAround } from '../lib/wordText'
import { compare } from './foliate/epubcfi.js'

/** Highlights in a book: how they're drawn over a page, the words in them, and as a quote in a note. */

const svg = (tag: string, attrs: Record<string, string | number>) => {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag)
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v))
  return el
}

export interface MarkLook {
  /** null: only the outline */
  color: string | null
  /** the page is dark */
  dark: boolean
  text: string
  /** it has a note: a line under it */
  note: boolean
  /** just gone to: a line round it, for a moment */
  outline: string | null
}

/** how much of the colour covers the page: the words read through it (dark words lose more to it than light ones) */
const INK = { light: 0.3, dark: 0.4 }

/**
 * Over the page, so the colour is see-through. (Not blended into it: Safari, and so the iPhone and iPad,
 * draws a blended group here as solid colour, which hides the words.)
 */
export function drawMark(rects: Iterable<DOMRect>, o: MarkLook): SVGElement {
  const all = [...rects]
  const g = svg('g', {})
  const each = (into: SVGElement, f: (r: DOMRect) => Record<string, number>) => all.forEach((r) => into.append(svg('rect', f(r))))
  if (o.color) {
    // (see-through as one: where lines overlap it isn't twice as strong)
    const ink = svg('g', { fill: o.color, opacity: o.dark ? INK.dark : INK.light })
    each(ink, (r) => ({ x: r.left, y: r.top, width: r.width, height: r.height }))
    g.append(ink)
  }
  if (o.note) {
    const line = svg('g', { fill: o.text, opacity: 0.55 })
    each(line, (r) => ({ x: r.left, y: r.bottom - 1.5, width: r.width, height: 1.5 }))
    g.append(line)
  }
  if (o.outline) {
    const line = svg('g', { fill: 'none', stroke: o.outline, 'stroke-width': 2 })
    each(line, (r) => ({ x: r.left - 1, y: r.top, width: r.width + 2, height: r.height, rx: 3 }))
    g.append(line)
  }
  return g
}

const BLOCK = 'p, div, li, dd, dt, h1, h2, h3, h4, h5, h6, blockquote, pre, td, th, figcaption, section, article, body'

/** The words in a range, a paragraph per line. */
export function passageText(range: Range): string {
  const root = range.commonAncestorContainer
  if (root.nodeType !== 1) return range.toString().replace(/\s+/g, ' ').trim()
  const walker = root.ownerDocument!.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT)
  let out = ''
  let block: Element | null = null
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (!range.intersectsNode(n)) continue
    if (n.nodeType === 1) {
      if ((n as Element).localName === 'br') out += '\n'
      continue
    }
    const at = n.parentElement
    // (how a word is said, over it, isn't part of the text)
    if (!at || at.closest('rt, rp, script, style')) continue
    const t = (n as Text).data.slice(n === range.startContainer ? range.startOffset : 0, n === range.endContainer ? range.endOffset : undefined).replace(/\s+/g, ' ')
    if (!t) continue
    const b = at.closest(BLOCK)
    if (b !== block && t.trim()) {
      if (block) out += '\n'
      block = b
    }
    out += t
  }
  return out
    .split('\n')
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join('\n')
}

/** How many characters two ranges of one chapter have in common. */
export function sharedText(a: Range, b: Range): number {
  if (a.compareBoundaryPoints(Range.END_TO_START, b) >= 0 || a.compareBoundaryPoints(Range.START_TO_END, b) <= 0) return 0
  const both = a.cloneRange()
  if (a.compareBoundaryPoints(Range.START_TO_START, b) < 0) both.setStart(b.startContainer, b.startOffset)
  if (a.compareBoundaryPoints(Range.END_TO_END, b) > 0) both.setEnd(b.endContainer, b.endOffset)
  return both.toString().trim().length
}

/** In the order of the book. */
export const inBookOrder = (all: Highlight[]): Highlight[] =>
  [...all].sort((a, b) => {
    try {
      return compare(a.cfi, b.cfi) || a.at - b.at
    } catch {
      return a.fraction - b.fraction
    }
  })

export interface Quote {
  text: string
  /** what you wrote about it */
  note?: string
  /** the note the book is in */
  noteId: string
  title: string
  /** the link's words */
  label: string
  passage: Passage
}

const linkAttrs = (q: Quote) => ({ noteId: q.noteId, title: q.title, label: q.label, book: q.passage.book, place: q.passage.cfi })

/** A passage as blocks for a note: the quote, with a link back to its place, and your note about it. */
export function quoteBlocks(q: Quote): object[] {
  const para = (text: string) => ({ type: 'paragraph', content: [{ type: 'text', text }] })
  const lines = (s: string) => s.split('\n').map((l) => l.trim()).filter(Boolean)
  return [
    {
      type: 'blockquote',
      content: [...lines(q.text).map(para), { type: 'paragraph', content: [{ type: 'text', text: '– ' }, { type: 'noteLink', attrs: linkAttrs(q) }] }],
    },
    ...lines(q.note ?? '').map(para),
  ]
}

/** The same for the clipboard: pasted into a note, the link works there too. */
export function quoteHtml(q: Quote): string {
  const box = document.createElement('div')
  const quote = box.appendChild(document.createElement('blockquote'))
  for (const l of q.text.split('\n')) quote.appendChild(document.createElement('p')).textContent = l
  const from = quote.appendChild(document.createElement('p'))
  from.append('– ')
  const link = from.appendChild(document.createElement('span'))
  link.setAttribute('data-note-link', q.noteId)
  for (const [k, v] of Object.entries(linkAttrs(q))) if (k !== 'noteId') link.setAttribute(k, v)
  link.textContent = q.label
  return box.innerHTML
}

/** The sentence some selected words of a chapter are in. */
export function sentenceOf(range: Range): string {
  const at = range.commonAncestorContainer
  const block = (at.nodeType === 1 ? (at as Element) : at.parentElement)?.closest('p, li, blockquote, dd, dt, td, h1, h2, h3, h4, h5, h6, div')
  if (!block) return ''
  const before = range.cloneRange()
  before.selectNodeContents(block)
  before.setEnd(range.startContainer, range.startOffset)
  const from = before.toString().length
  return sentenceAround(block.textContent ?? '', from, from + range.toString().length)
}
