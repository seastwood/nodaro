import { Extension, type Editor } from '@tiptap/core'
import { type Node as PMNode } from '@tiptap/pm/model'
import { NodeSelection, Plugin, PluginKey, TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state'
import { type EditorView } from '@tiptap/pm/view'
import { inkUi } from '../drawing/toolState'
import { settings } from '../lib/settings'

/**
 * A line wherever you want one
 * ============================
 *
 * Trackers, pictures, drawings, tables… have no text of their own to put the cursor in, so there was no
 * way to write above, below or between two of them (ProseMirror's "gap cursor" needs a mouse or arrow
 * keys, and can't be seen on a phone). Here, a tap or click in the space beside such a block puts an
 * empty line there with the cursor in it; so do "Line above" and "Line below" in the menus.
 */

/** how far into the blocks beside it a finger may land and still mean the gap (it's only 8px high) */
const SLOP = 6

const emptyLine = (n: PMNode | null | undefined) => n?.type.name === 'paragraph' && n.content.size === 0

/** The cursor on an empty line at `pos`, between two blocks: one that's already there (but not the one at `not`), or a new one. */
export function lineAt(state: EditorState, pos: number, not = -1): Transaction | null {
  const $pos = state.doc.resolve(pos)
  const { nodeBefore, nodeAfter, parent } = $pos
  const tr = state.tr
  if (emptyLine(nodeAfter) && pos !== not) return tr.setSelection(TextSelection.create(tr.doc, pos + 1)).scrollIntoView()
  if (emptyLine(nodeBefore) && pos - 2 !== not) return tr.setSelection(TextSelection.create(tr.doc, pos - 1)).scrollIntoView()
  const line = state.schema.nodes.paragraph
  if (parent.inlineContent || !parent.canReplaceWith($pos.index(), $pos.index(), line)) return null
  tr.insert(pos, line.create())
  return tr.setSelection(TextSelection.create(tr.doc, pos + 1)).scrollIntoView()
}

/**
 * A line above or below the block at `pos`, or else the selected block (a picture, also one in a to-do),
 * or else the outermost one the cursor is in (the whole list or table).
 */
export function lineBeside(editor: Editor, side: 'above' | 'below', pos?: number) {
  const { state, view } = editor
  const { selection } = state
  const { $from, $to } = selection
  const own = pos ?? (selection instanceof NodeSelection && selection.node.isBlock ? selection.from : null)
  const from = own ?? ($from.depth ? $from.before(1) : $from.pos)
  const end = own === null && $to.depth ? $to.after(1) : from + (state.doc.nodeAt(from)?.nodeSize ?? 0)
  // (on an empty line already: another one)
  const tr = lineAt(state, side === 'above' ? from : end, side === 'above' ? from : end - 2)
  if (!tr) return
  view.dispatch(tr)
  view.focus()
}

/** Is the space between these two blocks (null: the edge of what they're in) one a tap should open a line in? Not beside text: the cursor goes there. */
export function opensLine(before: PMNode | null, after: PMNode | null): boolean {
  const closed = (n: PMNode | null) => Boolean(n && (n.isAtom || n.type.spec.tableRole === 'table'))
  const list = (n: PMNode | null) => Boolean(n && /List$/.test(n.type.name))
  // text, but a new line in them stays in them
  const boxed = (n: PMNode | null) => Boolean(n && (list(n) || n.type.name === 'codeBlock' || n.type.name === 'blockquote'))
  if (closed(before) || closed(after)) return true
  return boxed(before) ? boxed(after) || (!after && !list(before)) : !before && boxed(after)
}

/** what blocks can be in besides the note itself: table cells, to-dos (their text part), list items, quotes */
export const HOLDERS = 'td, th, li > div, li:not([data-checked]), blockquote'

/** The place between two blocks in `holder` (the note, a table cell, a to-do…) at this height on the screen, or null. */
function gapAt(view: EditorView, holder: Element, y: number, slop: number): number | null {
  let pos = holder === view.dom ? 0 : view.posAtDOM(holder, 0)
  if (pos < 0) return null
  const $start = view.state.doc.resolve(pos)
  const { parent } = $start
  if (parent.inlineContent || $start.parentOffset !== 0) return null
  let before: PMNode | null = null
  let bottom = -Infinity
  for (let i = 0; i <= parent.childCount; i++) {
    const after = i < parent.childCount ? parent.child(i) : null
    const dom = after && view.nodeDOM(pos)
    if (after && !(dom instanceof HTMLElement)) return null
    // (hidden in a folded section)
    if (after && (dom as HTMLElement).classList.contains('sec-hidden')) {
      pos += after.nodeSize
      continue
    }
    const r = dom ? (dom as HTMLElement).getBoundingClientRect() : null
    const top = r ? r.top : Infinity
    if (y < top + slop) return y > bottom - slop && opensLine(before, after) ? pos : null
    if (after && r) {
      before = after
      bottom = r.bottom
      pos += after.nodeSize
    }
  }
  return null
}

export const LineBetween = Extension.create({
  name: 'lineBetween',
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey('lineBetween'),
        view(view) {
          /** what the blocks around a tap on `on` are in; null: it's on a block itself (`edge`: or on a closed tracker) */
          const holderOf = (on: EventTarget | null, edge: boolean): Element | null => {
            if (!(on instanceof Element)) return null
            if (on === view.dom) return on
            const tracker = edge ? on.closest('.tk-closed')?.closest('.tk-block') : null
            if (tracker) return tracker.parentElement?.closest(`${HOLDERS}, .ProseMirror`) ?? null
            // (not something inside a picture's, tracker's… own part of the page)
            return on.matches(HOLDERS) && !on.closest('[contenteditable="false"]') ? on : null
          }
          const open = (holder: Element, y: number, slop: number) => {
            const pos = view.editable ? gapAt(view, holder, y, slop) : null
            const tr = pos === null ? null : lineAt(view.state, pos)
            if (!tr) return false
            view.dispatch(tr)
            view.focus()
            return true
          }
          let start: { x: number; y: number; at: number } | null = null
          let touchedAt = 0
          const onTouchStart = (e: TouchEvent) => {
            touchedAt = Date.now()
            const t = e.touches[0]
            const pencil = (t as Touch & { touchType?: string }).touchType === 'stylus' && settings.get().pencilInText === 'draw'
            start = e.touches.length === 1 && !pencil && !inkUi.get().activeDrawing ? { x: t.clientX, y: t.clientY, at: Date.now() } : null
          }
          // (before the blocks' own touch handlers: a closed tracker is a button right up to its edge)
          const onTouchEnd = (e: TouchEvent) => {
            const s = start
            const t = e.changedTouches[0]
            start = null
            touchedAt = Date.now()
            if (!s || !t || !e.cancelable || Date.now() - s.at > 450 || Math.hypot(t.clientX - s.x, t.clientY - s.y) > 10) return
            const holder = holderOf(e.target, true)
            if (!holder || !open(holder, s.y, holder === e.target ? 0 : SLOP)) return
            // no click after it, which would move the cursor or open the tracker
            e.preventDefault()
            e.stopPropagation()
          }
          let down: { x: number; y: number } | null = null
          const onMouseDown = (e: MouseEvent) => {
            // (a finger's tap was dealt with above, or left alone on purpose, like the one that ends a drawing)
            const mine = Date.now() - touchedAt > 1000 && !inkUi.get().activeDrawing
            down = mine && e.button === 0 && !e.shiftKey && holderOf(e.target, false) ? { x: e.clientX, y: e.clientY } : null
          }
          const onClick = (e: MouseEvent) => {
            const s = down
            down = null
            // (a drag that selects text isn't a click)
            const holder = holderOf(e.target, false)
            if (!s || !holder || Math.hypot(e.clientX - s.x, e.clientY - s.y) > 4) return
            if (open(holder, e.clientY, 0)) e.preventDefault()
          }
          const dom = view.dom
          dom.addEventListener('touchstart', onTouchStart, { capture: true, passive: true })
          dom.addEventListener('touchend', onTouchEnd, { capture: true, passive: false })
          dom.addEventListener('mousedown', onMouseDown, true)
          dom.addEventListener('click', onClick)
          return {
            destroy() {
              dom.removeEventListener('touchstart', onTouchStart, true)
              dom.removeEventListener('touchend', onTouchEnd, true)
              dom.removeEventListener('mousedown', onMouseDown, true)
              dom.removeEventListener('click', onClick)
            },
          }
        },
      }),
    ]
  },
})
