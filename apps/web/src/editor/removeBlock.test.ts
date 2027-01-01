import { Editor, Node } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import Collaboration from '@tiptap/extension-collaboration'
import { TableKit } from '@tiptap/extension-table'
import * as Y from 'yjs'
import { afterEach, describe, expect, it } from 'vitest'
import { deleteBlockAt, deleteColumnOrTable, deleteRowOrTable, moveBelowTable, moveBlockTo, tableAt, withUndoToast } from './removeBlock'
import { toasts } from '../lib/toast'

const Tracker = Node.create({ name: 'tracker', group: 'block', atom: true, renderHTML: () => ['div'] })
let editor: Editor
afterEach(() => editor.destroy())

const p = (t: string) => ({ type: 'paragraph', content: [{ type: 'text', text: t }] })
const cell = (...content: object[]) => ({ type: 'tableCell', content })
const table = (...rows: object[][]) => ({ type: 'table', content: rows.map((content) => ({ type: 'tableRow', content })) })
function make(...content: object[]) {
  editor = new Editor({ element: document.createElement('div'), extensions: [StarterKit.configure({ undoRedo: false }), TableKit, Tracker, Collaboration.configure({ document: new Y.Doc() })] })
  editor.commands.setContent({ type: 'doc', content })
}
const find = (name: string) => {
  let at = -1
  editor.state.doc.descendants((n, pos) => void (at < 0 && n.type.name === name && (at = pos)))
  return at
}
const shape = () => editor.state.doc.toString()

describe('removing blocks and tables', () => {
  it('takes a tracker out of a cell it is alone in', () => {
    make(table([cell({ type: 'tracker' }), cell(p('a'))]))
    editor.view.dispatch(deleteBlockAt(editor.state.tr, find('tracker')))
    expect(find('tracker')).toBe(-1)
    expect(shape()).toContain('tableCell(paragraph), tableCell(paragraph("a"))')
  })

  it('moves a tracker to below its table', () => {
    make(table([cell({ type: 'tracker' })]), p('after'))
    expect(tableAt(editor.state, find('tracker'))).toBe(0)
    editor.view.dispatch(moveBelowTable(editor.state, find('tracker'))!)
    expect(shape()).toBe('doc(table(tableRow(tableCell(paragraph))), tracker, paragraph("after"))')
    expect(tableAt(editor.state, find('tracker'))).toBeNull()
  })

  it('moves a block up, down and into a cell', () => {
    make(p('a'), { type: 'tracker' }, p('b'), table([cell(p('c'))]))
    const to = (pos: number) => editor.view.dispatch(moveBlockTo(editor.state, find('tracker'), pos)!)
    expect(moveBlockTo(editor.state, 3, 3)).toBeNull()
    expect(moveBlockTo(editor.state, 3, 4)).toBeNull()
    to(0)
    expect(shape()).toMatch(/^doc\(tracker, paragraph\("a"\), paragraph\("b"\), table/)
    to(7)
    expect(shape()).toMatch(/^doc\(paragraph\("a"\), paragraph\("b"\), tracker, table/)
    to(find('tableCell') + 1)
    expect(shape()).toContain('doc(paragraph("a"), paragraph("b"), table(tableRow(tableCell(tracker, paragraph("c"))))')
    to(0)
    expect(shape()).toContain('doc(tracker, paragraph("a"), paragraph("b"), table(tableRow(tableCell(paragraph("c"))))')
  })

  it('deletes rows and columns, and the table with the last one', () => {
    make(table([cell(p('a')), cell(p('b'))], [cell(p('c')), cell(p('d'))]), p('after'))
    editor.commands.setTextSelection(find('text'))
    deleteRowOrTable(editor.state, editor.view.dispatch)
    expect(shape()).toContain('table(tableRow(tableCell(paragraph("c")), tableCell(paragraph("d"))))')
    editor.commands.setTextSelection(find('text'))
    deleteColumnOrTable(editor.state, editor.view.dispatch)
    expect(shape()).toContain('table(tableRow(tableCell(paragraph("d"))))')
    editor.commands.setTextSelection(find('text'))
    // as the toolbar runs it
    editor.chain().command(({ state, dispatch }) => deleteRowOrTable(state, dispatch)).run()
    expect(shape()).toBe('doc(paragraph("after"))')
  })

  it('deletes a table that is all there is, and Undo brings only it back', () => {
    make(table([cell(p('a'))]))
    const before = shape()
    const remove = () => withUndoToast(editor.view, 'Table deleted', () => editor.view.dispatch(deleteBlockAt(editor.state.tr, find('table'))))
    remove()
    expect(find('table')).toBe(-1)
    toasts.get().current!.undo!()
    expect(shape()).toBe(before)
    // typed since: the toast's Undo leaves that alone
    remove()
    const { undo } = toasts.get().current!
    editor.commands.insertContent('typed')
    undo!()
    expect(shape()).toContain('typed')
    expect(find('table')).toBe(-1)
  })
})
