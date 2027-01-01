import { Extension, type Editor } from '@tiptap/core'
import { Plugin, PluginKey, TextSelection, type EditorState, type Selection } from '@tiptap/pm/state'
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view'
import { Fragment, type Node as PMNode } from '@tiptap/pm/model'
import { BOXES, boxMark, type BoxKind, type BoxMark } from '@nodaro/core'

/**
 * Coloured boxes in a note
 * ========================
 *
 * A quote whose first line is "[!WARNING]" (see core's boxes.ts) is drawn as a box with its name on
 * top. Only decorations: the note keeps the quote and its line, which is hidden unless the cursor is
 * in it. A tap on the name changes the kind.
 */

/** The box this quote is; null: an ordinary quote (or another block). */
export function boxHead(quote: PMNode): BoxMark | null {
  if (quote.type.name !== 'blockquote' || quote.firstChild?.type.name !== 'paragraph') return null
  const text = quote.firstChild.firstChild
  return text?.isText && !text.marks.length ? boxMark(text.text ?? '') : null
}

/** The quote around the whole selection, the innermost one. */
function quoteAround({ selection: { $from, to } }: EditorState): { pos: number; node: PMNode } | null {
  for (let d = $from.sharedDepth(to); d > 0; d--) if ($from.node(d).type.name === 'blockquote') return { pos: $from.before(d), node: $from.node(d) }
  return null
}

/** The coloured box the cursor is in. */
export function boxAround(state: EditorState): BoxMark | null {
  const q = quoteAround(state)
  return q && boxHead(q.node)
}

/** Makes the quote at `pos` a box of this kind (its title stays), or an ordinary quote (null). */
function setKind(view: EditorView, pos: number, kind: BoxKind | null) {
  const quote = view.state.doc.nodeAt(pos)
  if (quote?.type.name !== 'blockquote') return false
  const { tr, schema } = view.state
  const box = boxHead(quote)
  const line = quote.firstChild!
  if (kind && box) {
    const title = line.content.size > box.length
    tr.insertText(`[!${kind.toUpperCase()}]${title ? ' ' : ''}`, pos + 2, pos + 2 + box.length)
  } else if (kind) tr.insert(pos + 1, schema.nodes.paragraph.create(null, schema.text(`[!${kind.toUpperCase()}]`)))
  else if (box && line.content.size === box.length && quote.childCount > 1) tr.delete(pos + 1, pos + 1 + line.nodeSize)
  else if (box) tr.delete(pos + 2, pos + 2 + box.length)
  view.dispatch(tr)
  return true
}

/**
 * A box of this kind: the quote the cursor is in becomes one (null: an ordinary quote again);
 * elsewhere, the chosen paragraphs go into a new one. Where that can't be (the note's title, a list
 * item's own line), an empty box comes under it.
 */
export function setBox(editor: Editor, kind: BoxKind | null): boolean {
  const { state, view } = editor
  const around = quoteAround(state)
  if (around || !kind) {
    const done = Boolean(around) && setKind(view, around!.pos, kind)
    view.focus()
    return done
  }
  const { blockquote, paragraph } = state.schema.nodes
  const { $from, $to } = state.selection
  const line = paragraph.create(null, state.schema.text(`[!${kind.toUpperCase()}]`))
  let d = $from.blockRange($to)?.depth ?? 0
  // (several items of a list, rows of a table: all of it)
  while (d > 0 && /List$|^table(Row)?$/.test($from.node(d).type.name)) d--
  let from = $from.index(d)
  const to = $to.indexAfter(d)
  // the note's first line is its title
  if (d === 0 && from === 0) from = 1
  const parent = $from.node(d)
  const inside: PMNode[] = []
  for (let i = from; i < to; i++) inside.push(parent.child(i))
  const tr = state.tr
  let at: number
  if (inside.length && parent.canReplaceWith(from, to, blockquote) && blockquote.validContent(Fragment.from([line, ...inside]))) {
    at = $from.posAtIndex(from, d)
    tr.replaceWith(at, $from.posAtIndex(to, d), blockquote.create(null, [line, ...inside]))
  } else {
    let depth = $to.depth
    while (depth > 1 && !$to.node(depth - 1).canReplaceWith($to.index(depth - 1) + 1, $to.index(depth - 1) + 1, blockquote)) depth--
    at = depth > 0 ? $to.after(depth) : $to.pos
    tr.insert(at, blockquote.create(null, [line, paragraph.create()]))
  }
  // the cursor in what the box says, not in its first line
  const body = at + 1 + line.nodeSize
  const was = tr.mapping.map(state.selection.head)
  const last = at + tr.doc.nodeAt(at)!.nodeSize - 1
  tr.setSelection(inside.length && was > body && was < last && tr.doc.resolve(was).parent.inlineContent ? TextSelection.create(tr.doc, was) : TextSelection.near(tr.doc.resolve(inside.length ? last : body), inside.length ? -1 : 1))
  view.dispatch(tr.scrollIntoView())
  view.focus()
  return true
}

/** The box's name, with the list of kinds over it. */
function nameTag(view: EditorView, getPos: () => number | undefined, box: BoxMark, titled: boolean): HTMLElement {
  const tag = document.createElement('span')
  tag.className = 'box-name'
  tag.contentEditable = 'false'
  tag.textContent = box.label + (titled ? ':' : '')
  const select = tag.appendChild(document.createElement('select'))
  select.setAttribute('aria-label', 'Kind of box')
  for (const { kind, label } of BOXES) select.add(new Option(label, kind))
  select.add(new Option('Plain quote', ''))
  select.value = box.kind
  select.onchange = () => {
    const at = getPos()
    // (the tag is at the start of the first line, inside the quote)
    if (at !== undefined && view.editable) setKind(view, at - 2, (select.value || null) as BoxKind | null)
  }
  return tag
}

interface State {
  any: boolean
  decorations: DecorationSet
}

function decorate(doc: PMNode, { from, to }: Selection): State {
  const out: Decoration[] = []
  doc.descendants((node, pos) => {
    if (node.isTextblock) return false
    const box = boxHead(node)
    if (!box) return true
    const start = pos + 2
    const end = pos + 1 + node.firstChild!.nodeSize - 1
    // (the cursor in the line: what it says shows, so that it can be changed)
    const titled = end > start + box.length
    const open = from >= start && to <= end
    out.push(
      Decoration.node(pos, pos + node.nodeSize, { class: `note-box box-${box.kind}` }),
      Decoration.node(pos + 1, end + 1, { class: `box-head${open ? ' open' : ''}` }),
      Decoration.widget(start, (view, getPos) => nameTag(view, getPos, box, titled), { side: -1, ignoreSelection: true, key: `box:${box.label}:${titled}`, stopEvent: () => true }),
      Decoration.inline(start, start + box.length, { class: 'box-mark' }),
    )
    return true
  })
  return { any: out.length > 0, decorations: DecorationSet.create(doc, out) }
}

const key = new PluginKey<State>('boxes')

export const Boxes = Extension.create({
  name: 'boxes',
  // before the quote's own keys
  priority: 200,
  addKeyboardShortcuts() {
    return {
      'Mod-Shift-b': () => Boolean(boxAround(this.editor.state)) && setBox(this.editor, null),
      // at the start of the title: an ordinary quote, rather than a broken "[!WARNING"
      Backspace: () => {
        const { selection } = this.editor.state
        const { $from, empty } = selection
        if (!empty || $from.depth < 2 || $from.index(-1) !== 0) return false
        const box = boxHead($from.node(-1))
        return Boolean(box) && $from.parentOffset === box!.length && setKind(this.editor.view, $from.before(-1), null)
      },
    }
  },
  addProseMirrorPlugins() {
    return [
      new Plugin<State>({
        key,
        state: {
          init: (_, state) => decorate(state.doc, state.selection),
          apply: (tr, old) => (tr.docChanged || (tr.selectionSet && old.any) ? decorate(tr.doc, tr.selection) : old),
        },
        props: {
          decorations(state) {
            return this.getState(state)?.decorations
          },
        },
      }),
    ]
  },
})
