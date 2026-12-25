import type { Way } from '../lib/padMove'
import { blocksOf, type Block } from './words'

/**
 * Selecting words in a book without a finger or a mouse: a cursor that goes from word to word and line
 * to line (the arrow keys, or a controller's D-pad), and what's selected from where it was put down.
 * BookReader shows it, and brings its page into view.
 */

/** Where the words of a text are: [from, to) of each. */
export function wordSpans(text: string, lang = ''): [number, number][] {
  try {
    return [...new Intl.Segmenter(lang || undefined, { granularity: 'word' }).segment(text)].filter((s) => s.isWordLike).map((s) => [s.index, s.index + s.segment.length])
  } catch {
    // (an old browser, or a language it doesn't know)
    return [...text.matchAll(/[\p{L}\p{N}\p{M}]+(?:['’][\p{L}\p{N}\p{M}]+)*/gu)].map((m) => [m.index!, m.index! + m[0].length])
  }
}

interface At {
  block: number
  word: number
}
type Box = Pick<DOMRect, 'left' | 'right' | 'top' | 'bottom'>
const before = (a: At, b: At) => a.block < b.block || (a.block === b.block && a.word < b.word)

export class WordCursor {
  private readonly blocks: Block[]
  private readonly spans = new Map<number, [number, number][]>()
  private at: At = { block: 0, word: 0 }
  /** where selecting started; null: only the word it's on */
  private from: At | null = null
  /** how far along its line it was, kept while it goes up or down */
  private goal: number | null = null

  constructor(
    readonly doc: Document,
    private readonly lang = '',
    /** where a word is drawn (a word over the end of a line: twice) */
    private readonly boxes: (r: Range) => Box[] = (r) => [...r.getClientRects()].filter((b) => b.width > 0 && b.height > 0),
  ) {
    this.blocks = blocksOf(doc)
  }

  private words(block: number): [number, number][] {
    let w = this.spans.get(block)
    if (!w) this.spans.set(block, (w = wordSpans(this.blocks[block].text, this.lang)))
    return w
  }
  private rangeOf(a: At): Range {
    return this.blocks[a.block].range(...this.words(a.block)[a.word])
  }
  private boxesOf(a: At): Box[] {
    return this.boxes(this.rangeOf(a))
  }
  /** the word next to this one that's drawn (a chapter can hide some) */
  private beside(a: At, by: 1 | -1): At | null {
    let { block, word } = a
    for (;;) {
      word += by
      while (word < 0 || word >= this.words(block).length) {
        block += by
        if (block < 0 || block >= this.blocks.length) return null
        word = by === 1 ? 0 : this.words(block).length - 1
      }
      const to = { block, word }
      if (this.boxesOf(to).length) return to
    }
  }

  /** Onto the first word at or after this place (none: of the chapter) that `seen` says is on the screen; `extend`: selecting up to it. False: there's none. */
  put(place: Range | null | undefined, seen: (r: Range) => boolean, extend = false): boolean {
    const start = place?.startContainer.ownerDocument === this.doc || place?.startContainer === this.doc ? place : null
    // (does it end after the place starts?)
    const after = (r: Range) => !start || start.comparePoint(r.endContainer, r.endOffset - 1) >= 0
    const block = this.blocks.findIndex((b, i) => this.words(i).length > 0 && after(b.range()))
    if (block < 0) return false
    const word = this.words(block).findIndex((_, i) => after(this.rangeOf({ block, word: i })))
    let to: At | null = { block, word: Math.max(0, word) }
    if (!this.boxesOf(to).length) to = this.beside(to, 1)
    for (let i = 0; to && i < 2000; i++, to = this.beside(to, 1)) {
      if (!seen(this.rangeOf(to))) continue
      if (extend) this.hold()
      else this.from = null
      this.at = to
      this.goal = null
      return true
    }
    return false
  }
  /** Onto its first or last word. False: it has none. */
  putAtEnd(last: boolean): boolean {
    const outside = last ? { block: this.blocks.length - 1, word: Infinity } : { block: 0, word: -1 }
    if (!this.blocks.length) return false
    if (last) outside.word = this.words(outside.block).length
    const to = this.beside(outside, last ? -1 : 1)
    if (!to) return false
    this.at = to
    this.from = this.goal = null
    return true
  }

  /** How the text runs where the cursor is. */
  private get runs() {
    const css = this.doc.defaultView?.getComputedStyle(this.blocks[this.at.block].el)
    const mode = css?.writingMode ?? ''
    return { vertical: /^(vertical|sideways|tb)/.test(mode), leftwards: /-rl$|^tb/.test(mode), rtl: css?.direction === 'rtl' }
  }
  /** what a direction on the screen is in the text: the next or previous word, or line */
  private meaning(way: Way): { line: boolean; by: 1 | -1 } {
    const { vertical, leftwards, rtl } = this.runs
    if (vertical) return way === 'down' || way === 'up' ? { line: false, by: way === 'down' ? 1 : -1 } : { line: true, by: (way === 'left') === leftwards ? 1 : -1 }
    return way === 'down' || way === 'up' ? { line: true, by: way === 'down' ? 1 : -1 } : { line: false, by: (way === 'right') !== rtl ? 1 : -1 }
  }
  /** this way is on through the text, not back */
  onward = (way: Way) => this.meaning(way).by === 1

  /** Start selecting from the word it's on. */
  hold() {
    this.from ??= this.at
  }
  /** Go one word or line this way; `extend`: selecting what it passes. False: the text ends there. */
  move(way: Way, extend: boolean): boolean {
    if (extend) this.hold()
    else this.from = null
    const { line, by } = this.meaning(way)
    const to = line ? this.lineBeside(by) : this.beside(this.at, by)
    if (!line) this.goal = null
    if (!to) return false
    this.at = to
    return true
  }

  /** The word on the next line (1) or the one before (-1) that's nearest to being straight below or above. */
  private lineBeside(by: 1 | -1): At | null {
    const { vertical, leftwards } = this.runs
    /** [start, end] along the line, and across the lines (more: further on) */
    const along = (b: Box) => (vertical ? [b.top, b.bottom] : [b.left, b.right])
    const across = (b: Box) => (vertical ? (leftwards ? [-b.right, -b.left] : [b.left, b.right]) : [b.top, b.bottom])
    const middle = (b: Box) => (along(b)[0] + along(b)[1]) / 2
    const first = (a: At) => this.boxesOf(a)[0]
    /** between these two words, `a` before `b` in the text, a line ends */
    const breaks = (a: At, b: At) => {
      const [p, q] = [across(this.boxesOf(a).at(-1)!), across(first(b))]
      return Math.min(p[1], q[1]) - Math.max(p[0], q[0]) <= 0.3 * Math.min(p[1] - p[0], q[1] - q[0])
    }
    const go = (a: At, d: 1 | -1) => {
      const to = this.beside(a, d)
      return to && { to, ends: d === 1 ? breaks(a, to) : breaks(to, a) }
    }
    const lineFrom = (a: At, d: 1 | -1) => {
      const list = [a]
      for (let n = go(a, d); n && !n.ends; n = go(n.to, d)) list.push(n.to)
      return list
    }
    const ahead = lineFrom(this.at, by)
    const next = go(ahead.at(-1)!, by)
    if (!next) return null
    const line = lineFrom(next.to, by)
    this.goal ??= middle(first(this.at))
    // over to another column or page: as far from where its lines start
    const was = first(this.at)
    const jumped = by * (across(first(next.to))[0] - across(was)[0]) < 0
    if (jumped) {
      const start = (list: At[]) => Math.min(...list.map((a) => along(first(a))[0]))
      this.goal += start(line) - start([...ahead, ...lineFrom(this.at, by === 1 ? -1 : 1)])
    }
    const off = (a: At) => Math.abs(middle(first(a)) - this.goal!)
    return line.reduce((best, a) => (off(a) < off(best) ? a : best))
  }

  /** the word it's on */
  word = () => this.rangeOf(this.at)
  /** what's selected: from where it started to the word it's on */
  range(): Range {
    const [a, b] = this.from && before(this.from, this.at) ? [this.from, this.at] : [this.at, this.from ?? this.at]
    const r = this.rangeOf(a)
    const end = this.rangeOf(b)
    r.setEnd(end.endContainer, end.endOffset)
    return r
  }
  /** Select it in the page. (From its start to its end as it was made: the page follows the end.) */
  select() {
    const r = this.range()
    const s = this.doc.getSelection()
    if (this.from && before(this.at, this.from)) s?.setBaseAndExtent(r.endContainer, r.endOffset, r.startContainer, r.startOffset)
    else s?.setBaseAndExtent(r.startContainer, r.startOffset, r.endContainer, r.endOffset)
  }
}
