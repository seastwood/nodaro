import { type EditorState, type Transaction } from '@tiptap/pm/state'
import { type EditorView } from '@tiptap/pm/view'
import { deleteColumn, deleteRow, isInTable, selectedRect } from '@tiptap/pm/tables'
import { yUndoPluginKey } from '@tiptap/y-tiptap'
import type * as Y from 'yjs'
import { showToast } from '../lib/toast'

type Dispatch = ((tr: Transaction) => void) | undefined

/**
 * Takes out the whole block at `pos`. A table cell (or the note) can't be left with nothing in it,
 * and a plain delete then does nothing: an empty line takes the place of a block that's alone there.
 */
export function deleteBlockAt(tr: Transaction, pos: number): Transaction {
  const node = tr.doc.nodeAt(pos)
  if (!node) return tr
  const $pos = tr.doc.resolve(pos)
  if ($pos.parent.canReplace($pos.index(), $pos.index() + 1)) return tr.delete(pos, pos + node.nodeSize)
  return tr.replaceWith(pos, pos + node.nodeSize, tr.doc.type.schema.nodes.paragraph.create())
}

/** Is the block at `pos` straight inside a table cell? The table's position, or null. */
export function tableAt(state: EditorState, pos: number | undefined): number | null {
  if (typeof pos !== 'number' || pos > state.doc.content.size) return null
  const $pos = state.doc.resolve(pos)
  for (let d = $pos.depth; d > 0; d--) if ($pos.node(d).type.spec.tableRole === 'table') return $pos.before(d)
  return null
}

/** Moves the block at `pos` out of its table, to just below the table. */
export function moveBelowTable(state: EditorState, pos: number): Transaction | null {
  const table = tableAt(state, pos)
  const node = state.doc.nodeAt(pos)
  if (table === null || !node) return null
  const tr = state.tr.insert(table + state.doc.nodeAt(table)!.nodeSize, node)
  return deleteBlockAt(tr, pos)
}

/** Moves the block at `from` to the place `to` between two blocks; null when that's where it is. */
export function moveBlockTo(state: EditorState, from: number, to: number): Transaction | null {
  const node = state.doc.nodeAt(from)
  if (!node || (to >= from && to <= from + node.nodeSize)) return null
  const tr = state.tr.insert(to, node)
  return deleteBlockAt(tr, tr.mapping.map(from))
}

const deleteTable = (state: EditorState, dispatch: Dispatch) => {
  const table = tableAt(state, state.selection.from)
  if (table === null) return false
  dispatch?.(deleteBlockAt(state.tr, table))
  return true
}

/** Deletes the row(s) the cursor is in; the last one left takes the table with it (ProseMirror's own does nothing then). */
export function deleteRowOrTable(state: EditorState, dispatch?: Dispatch): boolean {
  if (!isInTable(state)) return false
  const r = selectedRect(state)
  return r.top === 0 && r.bottom === r.map.height ? deleteTable(state, dispatch) : deleteRow(state, dispatch)
}

/** The same for columns. */
export function deleteColumnOrTable(state: EditorState, dispatch?: Dispatch): boolean {
  if (!isInTable(state)) return false
  const r = selectedRect(state)
  return r.left === 0 && r.right === r.map.width ? deleteTable(state, dispatch) : deleteColumn(state, dispatch)
}

/**
 * Runs an edit as one undo step of its own, with an Undo button in the message. Undo there only
 * takes back this edit: once something else has been done since, it's left to the note's own Undo.
 */
export function withUndoToast(view: EditorView, text: string, edit: () => void) {
  const um = (yUndoPluginKey.getState(view.state) as { undoManager?: Y.UndoManager } | undefined)?.undoManager
  um?.stopCapturing()
  edit()
  const step = um?.undoStack.at(-1)
  um?.stopCapturing()
  if (!um || !step) return showToast(text)
  showToast(text, () => {
    if (um.undoStack.at(-1) === step) um.undo()
    else showToast('The note has changed since – use its Undo button')
  })
}
