import type { Node as PMNode } from '@tiptap/pm/model'
import { Selection, TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state'
import { insertPoint } from '@tiptap/pm/transform'

/**
 * Notes dropped into a note's text become links right there, with a space kept between them and the
 * words around. Where a link can't be (a code block, between two blocks) they get a line of their own.
 * null: nothing to insert.
 */
export function linkNotesAt(state: EditorState, pos: number, notes: { id: string; title: string }[]): Transaction | null {
  const { noteLink, paragraph } = state.schema.nodes
  if (!noteLink || !notes.length) return null
  const space = () => state.schema.text(' ')
  const links: PMNode[] = notes.flatMap((n, i) => [...(i ? [space()] : []), noteLink.create({ noteId: n.id, title: n.title })])
  const $pos = state.doc.resolve(pos)
  const tr = state.tr
  let end: number
  if ($pos.parent.inlineContent && $pos.parent.canReplaceWith($pos.index(), $pos.index(), noteLink)) {
    const before = $pos.nodeBefore
    const after = $pos.nodeAfter
    // a space where the link would touch a word; one after it at the end of a line, to type on
    if (before && !(before.isText && /\s$/.test(before.text!)) && before.type.name !== 'hardBreak') links.unshift(space())
    const spaced = after?.isText && /^[\s.,;:!?)\]]/.test(after.text!)
    if (!spaced) links.push(space())
    tr.insert(pos, links)
    end = pos + links.reduce((size, n) => size + n.nodeSize, 0)
  } else {
    const at = $pos.parent.inlineContent ? $pos.after() : insertPoint(state.doc, pos, paragraph)
    if (at == null) {
      // between two items of a list no line can go: the end of the text before (else the start of the next)
      const near = Selection.findFrom($pos, -1, true) ?? Selection.findFrom($pos, 1, true)
      return near ? linkNotesAt(state, near.from, notes) : null
    }
    const line = paragraph.create(null, [...links, space()])
    tr.insert(at, line)
    end = at + line.nodeSize - 1
  }
  return tr.setSelection(TextSelection.create(tr.doc, end)).scrollIntoView()
}
