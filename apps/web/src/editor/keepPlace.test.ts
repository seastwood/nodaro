import { Editor, Node } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import Collaboration from '@tiptap/extension-collaboration'
import { Slice } from '@tiptap/pm/model'
import { Selection } from '@tiptap/pm/state'
import { ySyncPluginKey } from '@tiptap/y-tiptap'
import * as Y from 'yjs'
import { afterEach, describe, expect, it } from 'vitest'
import { CatchUpSelection, KeepPlace, placeAcross } from './keepPlace'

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

describe('keys and the cursor on the page', () => {
  const Block = Node.create({ name: 'sketch', group: 'block', atom: true, renderHTML: () => ['div', { 'data-block': '' }] })
  function onPage() {
    const element = document.body.appendChild(document.createElement('div'))
    editor = new Editor({ element, extensions: [StarterKit, Block, CatchUpSelection], content: { type: 'doc', content: [p('above'), { type: 'sketch' }, p('below')] } })
    editor.view.focus()
    editor.commands.setTextSelection(posIn('above') + 'above'.length)
    return editor
  }
  const shape = () => editor!.state.doc.content.content.map((n) => (n.type.name === 'sketch' ? '[block]' : n.textContent))
  /** let the editor hear of changes made straight to the page */
  const settle = () => new Promise((r) => setTimeout(r, 50))

  it('Enter above a block stays above it when the browser adds the line first (Safari on iPhone and iPad)', async () => {
    const e = onPage()
    const line = document.createElement('p')
    line.appendChild(document.createElement('br'))
    e.view.dom.querySelector('p')!.after(line)
    document.getSelection()!.collapse(line, 0)
    await settle()
    e.view.dispatch(e.state.tr.insertText('new'))
    expect(shape().slice(0, 4)).toEqual(['above', 'new', '[block]', 'below'])
  })

  it('Enter in the middle of a line splits it there when the browser does so first', async () => {
    const e = onPage()
    e.commands.setTextSelection(posIn('above') + 2)
    const first = e.view.dom.querySelector('p')!
    const line = document.createElement('p')
    line.append((first.firstChild as Text).splitText(2))
    first.after(line)
    document.getSelection()!.collapse(line.firstChild, 0)
    await settle()
    e.view.dispatch(e.state.tr.insertText('new '))
    expect(shape().slice(0, 4)).toEqual(['ab', 'new ove', '[block]', 'below'])
  })

  it('Enter at the end of a list above a block adds an item when the browser does so first', async () => {
    const e = onPage()
    e.commands.toggleBulletList()
    const item = document.createElement('li')
    const line = item.appendChild(document.createElement('p'))
    line.appendChild(document.createElement('br'))
    e.view.dom.querySelector('li')!.after(item)
    document.getSelection()!.collapse(line, 0)
    await settle()
    e.view.dispatch(e.state.tr.insertText('new'))
    expect(e.state.doc.firstChild!.childCount).toBe(2)
    expect(e.state.doc.firstChild!.lastChild!.textContent).toBe('new')
    expect(shape().slice(1, 3)).toEqual(['[block]', 'below'])
  })

  it('a key right after a click acts where you clicked', () => {
    const e = onPage()
    const below = [...e.view.dom.querySelectorAll('p')].find((el) => el.textContent === 'below')!
    document.getSelection()!.collapse(below.firstChild, 'below'.length)
    e.view.dom.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', keyCode: 13, bubbles: true, cancelable: true }))
    e.view.dispatch(e.state.tr.insertText('new'))
    expect(shape().slice(0, 4)).toEqual(['above', '[block]', 'below', 'new'])
  })
})
