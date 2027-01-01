import * as Y from 'yjs'
import { noteDecks } from './decks'
import { getContent } from './schema'

/** What you marked while reading: the highlighted passages in a note's text, and how much there is (web: lib/marks.ts). */
export interface TextMark {
  text: string
  /** as the note has it: a theme colour ("var(--hl-yellow)") or a fixed one; '' for none said */
  color: string
  /** words of it typed in one go, to find it by */
  run: string
}

/** The highlighted passages in a note's text, in their order. One over a link, or partly bold, is one passage. */
export function textMarks(doc: Y.Doc): TextMark[] {
  const out: TextMark[] = []
  let open: TextMark | null = null
  const close = () => {
    if (open?.text.trim()) out.push({ ...open, text: open.text.replace(/\s+/g, ' ').trim(), run: open.run.trim() })
    open = null
  }
  const add = (text: string, color: string, typed: boolean) => {
    if (!open || open.color !== color) close()
    open ??= { text: '', color, run: '' }
    open.text += text
    if (typed && text.trim().length > open.run.trim().length) open.run = text
  }
  const walk = (node: Y.XmlFragment | Y.XmlElement) => {
    for (const c of node.toArray()) {
      if (c instanceof Y.XmlText) {
        for (const d of c.toDelta() as { insert: unknown; attributes?: Record<string, unknown> }[]) {
          // (a mark that overlaps another of its kind has a hash after its name)
          const key = Object.keys(d.attributes ?? {}).find((k) => k === 'highlight' || k.startsWith('highlight--'))
          if (typeof d.insert !== 'string' || !key) close()
          else add(d.insert, String((d.attributes![key] as { color?: unknown } | null)?.color ?? ''), true)
        }
      } else if (c instanceof Y.XmlElement) {
        // a line break, a link or a date in the middle of it doesn't end it
        if (c.nodeName === 'hardBreak') open && add(' ', (open as TextMark).color, false)
        else if (c.nodeName === 'noteLink') open && add(String(c.getAttribute('label') || c.getAttribute('title') || ''), (open as TextMark).color, false)
        else if (c.nodeName === 'dueDate') open && add(String(c.getAttribute('date') ?? ''), (open as TextMark).color, false)
        else {
          close()
          walk(c)
          close()
        }
      }
    }
  }
  walk(getContent(doc))
  close()
  return out
}

/** How many highlights (in its text and its books), and how many saved words, a note has: to know without opening it. */
export const countMarks = (doc: Y.Doc): [highlights: number, words: number] => [
  textMarks(doc).length + (doc.share.has('highlights') ? doc.getMap('highlights').size : 0),
  noteDecks(doc).reduce((n, d) => n + (d.words ? d.cards.length : 0), 0),
]
