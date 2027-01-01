import type { Node as PMNode } from '@tiptap/pm/model'
import type { Editor } from '@tiptap/core'
import { holdCaretScroll } from '../lib/keyboard'
import { flashItem } from './itemFlash'
import { holdWhile } from './holdPlace'
import { openSection } from './sectionFold'

/** A Title, Heading or Subheading in a note. */
export interface NoteHeading {
  /** where it is in the document */
  pos: number
  text: string
  /** the words a link to it looks for: its longest run of typed text ('' when it has none) */
  find: string
  /** how far it's set in: 0 for the biggest kind the note uses */
  depth: number
}

const tidy = (s: string) => s.replace(/\s+/g, ' ').trim()

/** What a link or date in a heading says. */
function chipText(n: PMNode): string {
  if (n.type.name === 'noteLink') return String(n.attrs.label || n.attrs.title || 'note')
  if (n.type.name === 'dueDate') return String(n.attrs.date ?? '')
  return ' '
}

/** The note's headings, in order. Not the empty ones, nor those in a to-do (it can be folded, hiding them). */
export function headingsIn(doc: PMNode): NoteHeading[] {
  const found: { pos: number; text: string; find: string; level: number }[] = []
  doc.descendants((n, pos) => {
    if (n.type.name === 'taskItem') return false
    if (n.type.name !== 'heading') return !n.isTextblock
    let all = ''
    // (its text on both sides of a chip: a link can only look for one)
    const runs = ['']
    n.forEach((child) => {
      all += child.isText ? child.text : chipText(child)
      if (child.isText) runs[runs.length - 1] += child.text
      else runs.push('')
    })
    const text = tidy(all)
    const find = runs.map(tidy).reduce((a, b) => (b.length > a.length ? b : a))
    if (text) found.push({ pos, text, find, level: Number(n.attrs.level) || 1 })
    return false
  })
  const top = Math.min(...found.map((h) => h.level))
  return found.map(({ level, ...h }) => ({ ...h, depth: level - top }))
}

const domAt = (editor: Editor, pos: number) => {
  const dom = editor.isDestroyed ? null : editor.view.nodeDOM(pos)
  return dom instanceof HTMLElement ? dom : null
}

/** Which of them you're reading under: the last one at or above the top of the screen (-1: none yet). */
export function headingHere(editor: Editor, headings: NoteHeading[]): number {
  const scroller = editor.view.dom.closest('.editor-scroll')
  if (!scroller) return -1
  const line = scroller.getBoundingClientRect().top + 90
  let here = -1
  for (let i = 0; i < headings.length; i++) {
    const dom = domAt(editor, headings[i].pos)
    // (hidden in a folded section: it has no place)
    if (!dom?.getClientRects().length) continue
    if (dom.getBoundingClientRect().top > line) break
    here = i
  }
  return here
}

/** Scroll to a heading (it goes to the top) and make it glow. It's kept there while pictures above it still load. */
export function goToHeading(editor: Editor, pos: number) {
  if (!editor.isDestroyed) openSection(editor.view, pos, true)
  const dom = domAt(editor, pos)
  const scroller = dom?.closest<HTMLElement>('.editor-scroll')
  if (!dom || !scroller) return
  holdCaretScroll()
  dom.scrollIntoView({ block: 'start' })
  flashItem(editor.view, pos)
  holdWhile(scroller, () => (dom.isConnected ? dom.getBoundingClientRect().top : null), () => {})
}
