import type { Editor } from '@tiptap/core'
import { TextSelection } from '@tiptap/pm/state'
import { boxLine } from '@nodaro/core'
import { splitTitle } from '../lib/printNote'
import { boxAround, setBox } from './boxes'
import { boxIn, cutSlides, slideParts } from '../lib/slides'
import { showToast } from '../lib/toast'

/** Where a slide ends, and how it's laid out, from the note itself (lib/slides.ts reads it back). */

/** The note's blocks, and how many of them are its title. */
function blocks(editor: Editor) {
  const all = editor.getJSON().content ?? []
  const { title, rest } = splitTitle(all)
  return { all, rest, skip: title || rest.length ? all.length - rest.length : Math.min(1, all.length) }
}

/**
 * Ends the slide after the block the cursor is in, with a divider. A note's first divider turns off the cuts at
 * its headings, so those get one too: the slides there were stay as they are.
 */
export function endSlide(editor: Editor) {
  const { state, view } = editor
  const { doc, schema } = state
  const { all, rest, skip } = blocks(editor)
  const { $to } = state.selection
  const here = Math.min($to.depth ? $to.index(0) : Math.max(0, $to.index(0) - 1), doc.childCount - 1)
  const line = (i: number) => all[i]?.type === 'horizontalRule'
  const empty = here >= skip && doc.child(here).type.name === 'paragraph' && !doc.child(here).content.size
  /** the divider goes before this block */
  const at = Math.max(skip, empty ? here : here + 1)
  const had = rest.some((n) => n.type === 'horizontalRule')
  const cuts = had ? [] : slideParts(rest).slice(1).map(([from]) => from + skip).filter((i) => i !== at)
  const posOf = (i: number) => {
    let pos = 0
    for (let k = 0; k < i; k++) pos += doc.child(k).nodeSize
    return pos
  }
  const rule = schema.nodes.horizontalRule
  const tr = state.tr
  for (const i of cuts) tr.insert(tr.mapping.map(posOf(i), -1), rule.create())
  // (an empty line stays, for the next slide to be typed in)
  const pos = tr.mapping.map(posOf(at), 1)
  let after = pos
  if (line(at)) after = pos + 1
  else if (!line(at - 1)) {
    tr.insert(pos, rule.create())
    after = pos + 1
  }
  if (!tr.doc.resolve(after).nodeAfter?.isTextblock) tr.insert(after, schema.nodes.paragraph.create())
  tr.setSelection(TextSelection.create(tr.doc, after + 1))
  view.dispatch(tr.scrollIntoView())
  view.focus()
  if (cuts.length) showToast('Your slides now end at the lines. Delete a line to join two slides.')
}

/**
 * Speaker notes: what's selected, or an empty box to write in. With only the cursor in some text that text stays
 * on the slide, and the box comes under it.
 */
export function addSpeakerNotes(editor: Editor) {
  const { state, view } = editor
  const { $from, $to, empty } = state.selection
  if (boxAround(state)?.kind === 'notes') return view.focus()
  const inQuote = Array.from({ length: $from.depth + 1 }, (_, d) => $from.node(d).type.name).includes('blockquote')
  if (!inQuote && (empty ? $from.depth === 1 && $from.index(0) > 0 && !$from.parent.content.size && $from.parent.type.name === 'paragraph' : true)) return void setBox(editor, 'notes')
  const at = $to.depth ? $to.after(1) : $to.pos
  const { blockquote, paragraph } = state.schema.nodes
  const line = paragraph.create(null, state.schema.text(boxLine('notes')))
  const tr = state.tr.insert(at, blockquote.create(null, [line, paragraph.create()]))
  tr.setSelection(TextSelection.create(tr.doc, at + 1 + line.nodeSize + 1))
  view.dispatch(tr.scrollIntoView())
  view.focus()
}

/** Puts a layout to choose at the top of the slide the cursor is on, under its heading. */
export function addSlideLayout(editor: Editor) {
  const { state, view } = editor
  const { all, rest, skip } = blocks(editor)
  const { $from } = state.selection
  const here = $from.index(0) - skip
  const parts = slideParts(rest)
  const part = Math.max(0, parts.filter(([from]) => from <= here).length - 1)
  const [from, to] = parts[part]
  // (the first lines may be on the title's slide, which is always the same)
  if (here < 0 || (part === 0 && parts.length > 1 && cutSlides(rest).intro.nodes.length)) return showToast('The title’s slide has its own layout. Put the cursor on another slide.')
  if (rest.slice(from, to).some((n) => boxIn(n)?.kind === 'slide')) return showToast('This slide has a layout already: tap its name to change it.')
  let at = from
  while (at < to && rest[at].type === 'heading') at++
  let pos = 0
  for (let i = 0; i < Math.min(all.length, at + skip); i++) pos += state.doc.child(i).nodeSize
  const { blockquote, paragraph } = state.schema.nodes
  const tr = state.tr.insert(pos, blockquote.create(null, paragraph.create(null, state.schema.text(boxLine('slide')))))
  // (the cursor stays where it is, so the layout shows by its name)
  view.dispatch(tr)
  view.focus()
  requestAnimationFrame(() => {
    if (view.isDestroyed) return
    const el = view.nodeDOM(pos)
    if (el instanceof HTMLElement) el.scrollIntoView({ block: 'nearest' })
  })
}
