import { Editor, Node } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import { TableKit } from '@tiptap/extension-table'
import { afterEach, describe, expect, it } from 'vitest'
import { lineAt, lineBeside, opensLine } from './lineBetween'

const Tracker = Node.create({ name: 'tracker', group: 'block', atom: true, renderHTML: () => ['div'] })
let editor: Editor
afterEach(() => editor.destroy())

const p = (t?: string) => ({ type: 'paragraph', ...(t ? { content: [{ type: 'text', text: t }] } : {}) })
const tracker = { type: 'tracker' }
const list = (t: string) => ({ type: 'bulletList', content: [{ type: 'listItem', content: [p(t)] }] })
function make(...content: object[]) {
  editor = new Editor({ element: document.createElement('div'), extensions: [StarterKit.configure({ undoRedo: false, trailingNode: false }), TableKit, Tracker] })
  editor.commands.setContent({ type: 'doc', content })
}
const shape = () => editor.state.doc.toString()

describe('a line between blocks', () => {
  it('goes between two trackers, with the cursor in it', () => {
    make(tracker, tracker)
    editor.view.dispatch(lineAt(editor.state, 1)!)
    editor.commands.insertContent('x')
    expect(shape()).toBe('doc(tracker, paragraph("x"), tracker)')
  })

  it('uses an empty line that is already there', () => {
    make(tracker, p(), tracker)
    for (const pos of [1, 3]) {
      editor.view.dispatch(lineAt(editor.state, pos)!)
      expect(shape()).toBe('doc(tracker, paragraph, tracker)')
      expect(editor.state.selection.from).toBe(2)
    }
  })

  it('goes above or below a tracker, also in a table cell', () => {
    make(tracker)
    lineBeside(editor, 'above', 0)
    lineBeside(editor, 'below', 2)
    expect(shape()).toBe('doc(paragraph, tracker, paragraph)')
    make({ type: 'table', content: [{ type: 'tableRow', content: [{ type: 'tableCell', content: [tracker] }] }] })
    lineBeside(editor, 'below', 3)
    expect(shape()).toBe('doc(table(tableRow(tableCell(tracker, paragraph))))')
  })

  it('on an empty line: another one', () => {
    make(tracker, p())
    editor.commands.setTextSelection(2)
    lineBeside(editor, 'below')
    expect(shape()).toBe('doc(tracker, paragraph, paragraph)')
    expect(editor.state.selection.from).toBe(4)
    lineBeside(editor, 'above')
    expect(editor.state.selection.from).toBe(2)
  })

  it('beside a selected block, also in a list', () => {
    make({ type: 'bulletList', content: [{ type: 'listItem', content: [p('a'), tracker, tracker] }] })
    editor.commands.setNodeSelection(5)
    lineBeside(editor, 'below')
    expect(shape()).toBe('doc(bulletList(listItem(paragraph("a"), tracker, paragraph, tracker)))')
  })

  it('without a block: beside the whole list the cursor is in', () => {
    make(list('a'), list('b'))
    editor.commands.setTextSelection(4)
    lineBeside(editor, 'below')
    expect(shape()).toBe('doc(bulletList(listItem(paragraph("a"))), paragraph, bulletList(listItem(paragraph("b"))))')
  })

  it('a tap opens one beside blocks without text, not between lines of text', () => {
    make(tracker, p('a'), p('b'), list('c'), list('d'))
    const d = editor.state.doc
    const gaps = Array.from({ length: d.childCount + 1 }, (_, i) => opensLine(i ? d.child(i - 1) : null, i < d.childCount ? d.child(i) : null))
    expect(gaps).toEqual([true, true, false, false, true, false])
    make({ type: 'codeBlock' }, { type: 'blockquote', content: [p('q')] }, p('a'))
    const e = editor.state.doc
    expect([opensLine(null, e.child(0)), opensLine(e.child(0), e.child(1)), opensLine(e.child(1), e.child(2)), opensLine(e.child(1), null)]).toEqual([true, true, false, true])
  })
})
