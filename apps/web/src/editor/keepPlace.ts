import { Extension } from '@tiptap/core'
import type { Node as PMNode } from '@tiptap/pm/model'
import { NodeSelection, Plugin, PluginKey, Selection, TextSelection, type Transaction } from '@tiptap/pm/state'
import { ySyncPluginKey } from '@tiptap/y-tiptap'
import { holdAcross, holdLine } from './holdPlace'

/**
 * Keep your place when the note changes from elsewhere
 * ====================================================
 *
 * A change from elsewhere (your other device, or the server marking an AI to-do as working, done or
 * answered) rebuilds the whole note in the editor. The sync then puts the cursor back from a saved
 * position. Sometimes that position can't be found: the cursor sat in something that changed, or
 * you'd just tapped a widget. Then the cursor lands at the very start or end of the note, and the
 * editor scrolls there ("tapping jumps me to the top or bottom").
 *
 * When that happens, this puts the cursor back where it was. It compares the note before and after,
 * so text before the change keeps its position and text after it moves by the size of the change.
 *
 * The note also stays where it is on the screen, when the change is above what you see (holdPlace.ts).
 */

const key = new PluginKey('keepPlace')

/** where `pos` in `before` is in `after`: positions past the changed part move by its size */
export function placeAcross(before: PMNode, after: PMNode, pos: number): number {
  const size = after.content.size
  const clamp = (p: number) => Math.max(0, Math.min(p, size))
  const start = before.content.findDiffStart(after.content)
  if (start == null || pos <= start) return clamp(pos)
  const end = before.content.findDiffEnd(after.content)
  // (repeated text can make the two ends overlap: the change then starts at `start`)
  const endBefore = end ? Math.max(end.a, start) : before.content.size
  if (pos >= endBefore) return clamp(pos + size - before.content.size)
  // inside what changed: its start
  return clamp(start)
}

const atStart = (sel: Selection, doc: PMNode) => sel.from <= Selection.atStart(doc).from
const atEnd = (sel: Selection, doc: PMNode) => sel.to >= Selection.atEnd(doc).to
const atEdge = (sel: Selection, doc: PMNode) => atStart(sel, doc) || atEnd(sel, doc)

/** `sel` (in `before`) moved over to `after` */
export function selectionAcross(sel: Selection, before: PMNode, after: PMNode): Selection {
  const anchor = placeAcross(before, after, sel.anchor)
  const head = placeAcross(before, after, sel.head)
  if (sel instanceof NodeSelection) {
    const node = after.nodeAt(anchor)
    if (node && node.type === sel.node.type) return NodeSelection.create(after, anchor)
  }
  return TextSelection.between(after.resolve(anchor), after.resolve(head))
}

/** Is this a change from elsewhere (not your own undo)? */
const fromElsewhere = (tr: Transaction) => {
  const meta = tr.getMeta(ySyncPluginKey)
  return !!meta?.isChangeOrigin && !meta.isUndoRedoOperation && tr.docChanged
}

export const KeepPlace = Extension.create({
  name: 'keepPlace',
  onCreate() {
    const { editor } = this
    let hold: (() => void) | null = null
    editor.on('beforeTransaction', ({ transaction: tr, nextState }) => {
      if (fromElsewhere(tr)) hold = holdAcross(editor.view)
      // (one that scrolls to the cursor, like an arrow key, goes where it should by itself)
      else if (tr.selectionSet && !tr.docChanged && !tr.scrolledIntoView && nextState.doc === editor.state.doc) hold = holdLine(editor.view, nextState.doc, nextState.selection.head)
      else hold = null
    })
    editor.on('transaction', () => {
      hold?.()
      hold = null
    })
  },
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key,
        appendTransaction(trs, oldState, newState) {
          if (!trs.some(fromElsewhere)) return null
          // only when the cursor was thrown to an end of the note, from somewhere else
          if (!atEdge(newState.selection, newState.doc) || atEdge(oldState.selection, oldState.doc)) return null
          const sel = selectionAcross(oldState.selection, oldState.doc, newState.doc)
          if (sel.eq(newState.selection)) return null
          return newState.tr.setSelection(sel).setMeta('addToHistory', false).setMeta(key, true)
        },
      }),
    ]
  },
})

/** the bits of ProseMirror's DOM observer this needs (not in its public types) */
interface DomObserver {
  currentSelection: { eq(sel: { anchorNode: Node | null }): boolean }
  flush(): void
}

/**
 * Keys right after a click use where you clicked
 * ===============================================
 *
 * The editor learns where a click put the cursor from the browser's "selection changed" event,
 * which Chrome sends a frame later. A key pressed in that frame (Enter, typing) went to where the
 * cursor was before, e.g. the very start of the note. Before a key is handled, this reads the
 * cursor from the page if it moved without the editor knowing.
 *
 * It listens to the real key press, not `handleKeyDown`: on iPhone and iPad, Safari adds the new
 * line to the page first, and the editor then calls `handleKeyDown` with an Enter of its own. The
 * page's cursor is in a line the editor doesn't know yet by then, and reading it would land in the
 * next text, e.g. below a drawing.
 */
export const CatchUpSelection = Extension.create({
  name: 'catchUpSelection',
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey('catchUpSelection'),
        props: {
          handleDOMEvents: {
            keydown(view, event) {
              if (view.composing || event.keyCode === 229 || !view.hasFocus()) return false
              const { domObserver: observer, input } = view as unknown as { domObserver?: DomObserver; input?: { compositionEndedAt: number } }
              // Safari sends the key that ended a composition just after it: the editor skips that one too
              if (input && /Apple Computer/.test(navigator.vendor) && Math.abs(Date.now() - input.compositionEndedAt) < 500) return false
              const sel = view.dom.ownerDocument.getSelection()
              if (!observer || !sel?.anchorNode || !view.dom.contains(sel.anchorNode)) return false
              if (!observer.currentSelection.eq(sel)) observer.flush()
              return false
            },
          },
        },
      }),
    ]
  },
})
