import { Editor } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import Collaboration from '@tiptap/extension-collaboration'
import { Slice } from '@tiptap/pm/model'
import { Selection } from '@tiptap/pm/state'
import { ySyncPluginKey } from '@tiptap/y-tiptap'
import * as Y from 'yjs'
import { afterEach, describe, expect, it } from 'vitest'
import { KeepPlace, placeAcross } from './keepPlace'

let editor: Editor | null = null
afterEach(() => {
  editor?.destroy()
  editor = null
})

const p = (t: string) => ({ type: 'paragraph', content: [{ type: 'text', text: t }] })
const lines = (n: number, prefix = 'line') => Array.from({ length: n }, (_, i) => p(`${prefix} ${i}`))

function make(content: object[]) {
  editor = new Editor({ element: document.createElement('div'), extensions: [StarterKit.configure({ undoRedo: false }), KeepPlace], content: { type: 'doc', content } })
  return editor
}
function posIn(text: string): number {
  let at = -1
  editor!.state.doc.descendants((n, pos) => {
    if (at < 0 && n.isTextblock && n.textContent === text) at = pos + 1
    return at < 0
  })
  expect(at).toBeGreaterThan(0)
  return at
}
/** what the sync does with a change from elsewhere: the whole note replaced, the cursor lost to an end */
function remoteRebuild(content: object[], lose: 'start' | 'end') {
  const e = editor!
  const doc = e.schema.nodeFromJSON({ type: 'doc', content })
  const tr = e.state.tr.replace(0, e.state.doc.content.size, new Slice(doc.content, 0, 0))
  tr.setSelection(lose === 'start' ? Selection.atStart(tr.doc) : Selection.atEnd(tr.doc))
  e.view.dispatch(tr.setMeta(ySyncPluginKey, { isChangeOrigin: true, isUndoRedoOperation: false }).scrollIntoView())
}

describe('placeAcross', () => {
  it('keeps places before a change, moves those after it by its size', () => {
    make(lines(3))
    const before = editor!.state.doc
    const after = editor!.schema.nodeFromJSON({ type: 'doc', content: [p('line 0'), p('line 1 and more'), p('line 2')] })
    const l0 = posIn('line 0') + 2
    const l2 = posIn('line 2') + 3
    expect(placeAcross(before, after, l0)).toBe(l0)
    expect(placeAcross(before, after, l2)).toBe(l2 + ' and more'.length)
  })

  it('with nothing changed, keeps the place', () => {
    make(lines(3))
    const d = editor!.state.doc
    expect(placeAcross(d, d, 9)).toBe(9)
  })
})

describe('keeping your place on a change from elsewhere', () => {
  it('puts the cursor back when the sync throws it to the top of the note', () => {
    make(lines(40))
    const at = posIn('line 20') + 3
    editor!.commands.setTextSelection(at)
    const changed = lines(40)
    changed[5] = p('line 5 – AI is working on it')
    remoteRebuild(changed, 'start')
    expect(editor!.state.selection.from).toBe(at + ' – AI is working on it'.length)
    expect(editor!.state.doc.resolve(editor!.state.selection.from).parent.textContent).toBe('line 20')
  })

  it('puts the cursor back when the sync throws it to the bottom of the note', () => {
    make(lines(40))
    const at = posIn('line 3') + 2
    editor!.commands.setTextSelection(at)
    const changed = lines(40)
    changed[30] = p('line 30 changed')
    remoteRebuild(changed, 'end')
    expect(editor!.state.selection.from).toBe(at)
  })

  it('leaves the cursor at the top if that is where you were', () => {
    make(lines(10))
    editor!.commands.setTextSelection(1)
    const changed = lines(10)
    changed[5] = p('changed')
    remoteRebuild(changed, 'start')
    expect(editor!.state.selection.from).toBe(1)
  })

  it('leaves your own edits alone', () => {
    make(lines(10))
    editor!.commands.setTextSelection(posIn('line 5'))
    editor!.commands.setTextSelection(1)
    expect(editor!.state.selection.from).toBe(1)
  })
})

describe('with the real sync', () => {
  it('a change elsewhere in the note leaves the cursor where it was', () => {
    const doc = new Y.Doc()
    editor = new Editor({ element: document.createElement('div'), extensions: [StarterKit.configure({ undoRedo: false }), Collaboration.configure({ document: doc, field: 'content' }), KeepPlace] })
    editor.commands.setContent({ type: 'doc', content: lines(30) })
    const at = posIn('line 15') + 2
    editor.commands.setTextSelection(at)
    // another device edits line 2
    const other = new Y.Doc()
    Y.applyUpdate(other, Y.encodeStateAsUpdate(doc))
    const frag = other.getXmlFragment('content')
    const text = (frag.get(2) as Y.XmlElement).get(0) as Y.XmlText
    text.insert(0, 'edited ')
    Y.applyUpdate(doc, Y.encodeStateAsUpdate(other, Y.encodeStateVector(doc)))
    expect(editor.state.doc.resolve(editor.state.selection.from).parent.textContent).toBe('line 15')
    expect(editor.state.selection.from).toBe(at + 'edited '.length)
  })
})
