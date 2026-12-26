import type { Book, TocItem } from './foliate/view.js'
import * as CFI from './foliate/epubcfi.js'

/** The words of a book: a chapter's paragraphs, for reading aloud (readAloud.ts) and for Ask and flash cards (bookText). */

const BLOCK = 'p, div, li, dd, dt, h1, h2, h3, h4, h5, h6, blockquote, pre, td, th, figcaption, caption, section, article, aside, header, footer, body'
/** not part of the text: how a word is said (over it), and what never shows */
const NOT_TEXT = 'rt, rp, script, style, template, [hidden], head'

/** A paragraph, its spaces tidied, which knows where in the page each of its letters is. */
export class Block {
  text = ''
  private nodes: Text[] = []
  private offsets: number[] = []
  constructor(readonly el: Element) {}
  add(node: Text) {
    const s = node.data
    for (let i = 0; i < s.length; i++) {
      const space = /\s/.test(s[i])
      if (space && (!this.text || this.text.endsWith(' '))) continue
      this.text += space ? ' ' : s[i]
      this.nodes.push(node)
      this.offsets.push(i)
    }
  }
  /** where these letters are on the page */
  range(from = 0, to = this.text.length): Range {
    const r = this.el.ownerDocument.createRange()
    r.setStart(this.nodes[from], this.offsets[from])
    r.setEnd(this.nodes[to - 1], this.offsets[to - 1] + 1)
    return r
  }
  /** the first of its letters (from `from` on) at or after a place on the page; -1: none. `whole`: not in the middle of a word */
  after(at: Range, from = 0, to = this.text.length, whole = false): number {
    let i = from
    while (i < to && at.comparePoint(this.nodes[i], this.offsets[i]) < 0) i++
    if (whole && i > from && this.text[i - 1] !== ' ') {
      const space = this.text.slice(i, to).indexOf(' ')
      if (space >= 0) i += space
      // (only the end of its last word; but writing without spaces has words anywhere)
      else if (this.text.slice(from, i).includes(' ')) return -1
    }
    while (i < to && this.text[i] === ' ') i++
    return i < to ? i : -1
  }
  get start(): Text {
    return this.nodes[0]
  }
}

/** A chapter's paragraphs, in order. */
export function blocksOf(doc: Document): Block[] {
  const out: Block[] = []
  if (!doc.body) return out
  let now: Block | null = null
  const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_CDATA_SECTION | NodeFilter.SHOW_ELEMENT)
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (n.nodeType === 1) {
      // (a new line in a poem or an address)
      if ((n as Element).localName === 'br') now = null
      continue
    }
    const at = n.parentElement
    if (!at || at.closest(NOT_TEXT)) continue
    const el = at.closest(BLOCK) ?? doc.body
    if (!now || now.el !== el) {
      if (!(n as Text).data.trim()) continue
      out.push((now = new Block(el)))
    }
    now.add(n as Text)
  }
  return out
}

/** A title or a name's short form, not the end of a sentence. */
const SHORT = /(?:^|[\s(“"])(?:Mr|Mrs|Ms|Dr|St|Prof|Sr|Jr|Capt|Col|Gen|Lt|Rev|Hon|vs|etc|No|[A-Z])\.\s*$/

/** Where a text's sentences are: [from, to) of each, none longer than `max` (cut at a comma or a space). */
export function sentenceSpans(text: string, lang: string, max = Infinity): [number, number][] {
  const cuts: number[] = []
  try {
    for (const { index } of new Intl.Segmenter(lang || undefined, { granularity: 'sentence' }).segment(text)) cuts.push(index)
  } catch {
    // (an old browser, or a language it doesn't know)
    cuts.push(0)
    for (const m of text.matchAll(/[.!?…]["”’)]*\s+|[。！？]/g)) cuts.push(m.index! + m[0].length)
  }
  // (“Why?” she said: one sentence)
  const starts = cuts.filter((c, i) => c < text.length && (i === 0 || (!/^\s*\p{Ll}/u.test(text.slice(c, c + 4)) && !SHORT.test(text.slice(Math.max(0, c - 12), c)))))
  const out: [number, number][] = []
  starts.forEach((from, i) => {
    const end = starts[i + 1] ?? text.length
    while (end - from > max) {
      const part = text.slice(from, from + max)
      const at = Math.max(...[...part.matchAll(/[,;:–—、，；]\s*/g)].map((m) => m.index! + m[0].length), -1)
      const space = part.lastIndexOf(' ') + 1
      const cut = from + (at > max / 3 ? at : space > max / 3 ? space : max)
      out.push([from, cut])
      from = cut
    }
    out.push([from, end])
  })
  return out.map(([a, b]) => [a + /^\s*/.exec(text.slice(a, b))![0].length, b - /\s*$/.exec(text.slice(a, b))![0].length] as [number, number]).filter(([a, b]) => b > a)
}

/** The table of contents as one list. An item's number in it is the `id` the reader gives it. */
export function flatToc(items: TocItem[] | null | undefined, depth = 0): { item: TocItem; depth: number }[] {
  return (items ?? []).flatMap((item) => [{ item, depth }, ...flatToc(item.subitems, depth + 1)])
}

export interface BookText {
  chapters: { label: string; depth: number }[]
  passages: { chapter: number; cfi: string; text: string }[]
}

/** about this long: a few to an answer, and a source that lands near its words */
const PASSAGE = 900

/** Whether a book has text to read (a comic is only pictures). */
export const hasText = (book: Book) => book.sections.some((s) => s.createDocument)

/** All of a book's text, in passages that know their chapter and their place. */
export async function bookText(book: Book): Promise<BookText> {
  const toc = flatToc(book.toc)
  // which chapters start in each part of the book, and at what in it
  const starts = new Map<unknown, { chapter: number; fragment: unknown }[]>()
  for (const [chapter, { item }] of toc.entries()) {
    try {
      const [id, fragment] = (item.href ? await book.splitTOCHref?.(item.href) : null) ?? []
      if (id !== undefined) starts.set(id, [...(starts.get(id) ?? []), { chapter, fragment }])
    } catch {
      /* a link that leads nowhere */
    }
  }
  const passages: BookText['passages'] = []
  let chapter = -1
  for (const [index, section] of book.sections.entries()) {
    if (!section.createDocument) continue
    const doc = await section.createDocument()
    const here = (starts.get(section.id) ?? []).flatMap(({ chapter, fragment }): { chapter: number; el: Element | null }[] => {
      if (!fragment) return [{ chapter, el: null }]
      let el: unknown = null
      try {
        el = book.getTOCFragment?.(doc, fragment)
      } catch {
        /* as above */
      }
      return [{ chapter, el: el && (el as Node).nodeType === 1 ? (el as Element) : null }]
    })
    const base = section.cfi ?? CFI.fake.fromIndex(index)
    const found: { chapter: number; from: Range; to: Range; text: string }[] = []
    for (const b of blocksOf(doc)) {
      while (here.length && (!here[0].el || here[0].el.compareDocumentPosition(b.start) & (Node.DOCUMENT_POSITION_FOLLOWING | Node.DOCUMENT_POSITION_CONTAINED_BY))) chapter = here.shift()!.chapter
      const pieces: [number, number][] = b.text.length > PASSAGE * 1.5 ? sentenceSpans(b.text, '', PASSAGE) : [[0, b.text.length]]
      for (const [from, to] of pieces) {
        const text = b.text.slice(from, to).trim()
        if (!text) continue
        const range = b.range(from, to)
        const last = found[found.length - 1]
        if (last?.chapter === chapter && last.text.length + text.length <= PASSAGE * 1.2) {
          last.to = range
          last.text += (from ? ' ' : '\n') + text
        } else found.push({ chapter, from: range, to: range, text })
      }
    }
    for (const p of found) {
      p.from.setEnd(p.to.endContainer, p.to.endOffset)
      passages.push({ chapter: p.chapter, cfi: CFI.joinIndir(base, CFI.fromRange(p.from)), text: p.text })
    }
    // (chapters that start after the last words of this part)
    if (here.length) chapter = here[here.length - 1].chapter
    // a long book: the page stays quick meanwhile
    await new Promise((r) => setTimeout(r))
  }
  return { chapters: toc.map(({ item, depth }) => ({ label: item.label?.trim() || 'Untitled', depth })), passages }
}
