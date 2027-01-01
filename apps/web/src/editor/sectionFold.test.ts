import { Editor } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import Collaboration from '@tiptap/extension-collaboration'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as Y from 'yjs'

vi.mock('../lib/workspace', async () => ({ workspaceDoc: new (await import('yjs')).Doc() }))

import { createFolder, createNote, updateFolder, updateNote } from '@nodaro/core'
import { workspaceDoc } from '../lib/workspace'
import { rememberFolds } from '../lib/sectionFolds'
import { SectionFold, inFoldedSection, openSection, openSectionAround, sectionsIn } from './sectionFold'

let made: Editor[] = []
beforeEach(() => {
  localStorage.clear()
  rememberFolds('n', [])
})
afterEach(() => {
  made.forEach((e) => e.destroy())
  made = []
})
const text = (t: string) => (t ? [{ type: 'text', text: t }] : [])
const h = (level: number, t = '') => ({ type: 'heading', attrs: { level }, content: text(t) })
const p = (t = '') => ({ type: 'paragraph', content: text(t) })
const note = (content: object[], noteId = 'n') => {
  const e = new Editor({ extensions: [StarterKit, SectionFold.configure({ noteId })], content: { type: 'doc', content } })
  made.push(e)
  return e
}
const trip = () => note([h(1, 'Trip'), p('intro'), h(2, 'Tools'), p('saw'), h(3, 'Small'), p('nail'), h(2, 'Steps'), p('cut')])
const at = (e: Editor, t: string) => {
  let pos = -1
  e.state.doc.descendants((n, x) => {
    if (n.isTextblock && n.textContent === t) pos = x
  })
  return pos
}
const press = (e: Editor, t: string) => {
  const head = e.view.nodeDOM(at(e, t)) as HTMLElement
  head.querySelector<HTMLElement>('.sec-fold')!.click()
}
const hidden = (e: Editor) => [...e.view.dom.querySelectorAll('.sec-hidden')].map((x) => x.textContent)
const cursor = (e: Editor, t: string, end = true) => e.commands.setTextSelection(at(e, t) + 1 + (end ? t.length : 0))
const key = (e: Editor, k: string) => {
  e.view.dom.dispatchEvent(new KeyboardEvent('keydown', { key: k, keyCode: { Backspace: 8, Enter: 13, Delete: 46 }[k] ?? 0, bubbles: true, cancelable: true }))
}

describe('sections', () => {
  it('go up to the next heading of the same size or bigger', () => {
    const e = trip()
    const s = sectionsIn(e.state.doc)
    expect(s.map((x) => x.to)).toEqual([e.state.doc.content.size, at(e, 'Steps'), at(e, 'Steps'), e.state.doc.content.size])
    // (the title, with the whole note under it, has no arrow)
    expect(s.map((x) => x.foldable)).toEqual([false, true, true, true])
  })

  it('have no arrow with nothing under them', () => {
    const e = note([p('x'), h(2, 'A'), h(2, 'B'), p(), h(2), p('y')])
    expect(sectionsIn(e.state.doc).map((s) => s.foldable)).toEqual([false, false])
  })
})

describe('folding', () => {
  it('hides and shows, without changing the note', () => {
    const e = trip()
    const before = JSON.stringify(e.getJSON())
    press(e, 'Tools')
    expect(hidden(e)).toEqual(['saw', 'Small', 'nail'])
    expect(JSON.stringify(e.getJSON())).toBe(before)
    press(e, 'Tools')
    expect(hidden(e)).toEqual([])
  })

  it('moves a cursor that would be hidden to the heading, and opens when the cursor goes in', () => {
    const e = trip()
    cursor(e, 'saw')
    press(e, 'Tools')
    expect(e.state.selection.from).toBe(at(e, 'Tools') + 6)
    expect(hidden(e)).toHaveLength(3)
    cursor(e, 'nail')
    expect(hidden(e)).toEqual([])
    cursor(e, 'cut')
    expect(hidden(e)).toEqual([])
  })

  it('shows what a selection reaches into, while it does', () => {
    const e = trip()
    press(e, 'Tools')
    e.commands.setTextSelection({ from: 1, to: at(e, 'cut') + 2 })
    expect(hidden(e)).toEqual([])
    cursor(e, 'cut')
    expect(hidden(e)).toHaveLength(3)
  })

  it('stays folded while you write elsewhere, or change its heading', () => {
    const e = trip()
    press(e, 'Tools')
    e.commands.insertContentAt(1, 'Big ')
    e.commands.insertContentAt(at(e, 'Tools') + 1, 'My ')
    expect(hidden(e)).toEqual(['saw', 'Small', 'nail'])
    e.commands.setTextSelection(at(e, 'My Tools') + 1)
    key(e, 'Enter')
    expect(hidden(e)).toEqual(['saw', 'Small', 'nail'])
  })

  it('opens on Enter at the end of the heading, with the new line under it', () => {
    const e = trip()
    press(e, 'Tools')
    cursor(e, 'Tools')
    key(e, 'Enter')
    expect(hidden(e)).toEqual([])
    expect(e.state.doc.child(3).content.size).toBe(0)
    expect(e.state.selection.$from.index(0)).toBe(3)
  })

  it('only opens on Backspace just below it, and on Delete at the end of its heading', () => {
    for (const [k, where, end] of [['Backspace', 'Steps', false], ['Delete', 'Tools', true]] as const) {
      const e = trip()
      const before = e.state.doc
      press(e, 'Tools')
      cursor(e, where, end)
      key(e, k)
      expect(hidden(e)).toEqual([])
      expect(e.state.doc.eq(before)).toBe(true)
    }
  })

  it('isn’t passed on to the next section when it’s deleted, nor kept when its heading changes size', () => {
    const e = trip()
    press(e, 'Tools')
    e.chain().setTextSelection({ from: at(e, 'Tools') + 1, to: at(e, 'Steps') + 1 }).deleteSelection().run()
    expect(at(e, 'Tools')).toBe(-1)
    expect(hidden(e)).toEqual([])
    const f = trip()
    press(f, 'Small')
    cursor(f, 'Small')
    f.commands.setHeading({ level: 1 })
    expect(hidden(f)).toEqual([])
  })

  it('opens around something on the page that’s gone to', () => {
    const e = trip()
    press(e, 'Tools')
    openSectionAround([...e.view.dom.querySelectorAll('p')].find((x) => x.textContent === 'nail'))
    expect(hidden(e)).toEqual([])
  })

  it('moves the cursor past it', () => {
    const e = trip()
    press(e, 'Tools')
    cursor(e, 'Tools')
    key(e, 'ArrowRight')
    expect(e.state.selection.from).toBe(at(e, 'Steps') + 1)
    key(e, 'ArrowLeft')
    expect(e.state.selection.from).toBe(at(e, 'Tools') + 6)
    expect(hidden(e)).toHaveLength(3)
  })

  it('opens when a block is added in it', () => {
    const e = trip()
    press(e, 'Steps')
    e.commands.insertContentAt(e.state.doc.content.size, p('new'), { updateSelection: false })
    expect(hidden(e)).toEqual([])
  })

  it('opens every section on the way to a place, and its own only when asked', () => {
    const e = trip()
    press(e, 'Small')
    press(e, 'Tools')
    expect(inFoldedSection(e.state, at(e, 'nail'))).toBe(true)
    openSection(e.view, at(e, 'Tools'))
    expect(hidden(e)).toHaveLength(3)
    openSection(e.view, at(e, 'Tools'), true)
    expect(hidden(e)).toEqual(['nail'])
    openSection(e.view, at(e, 'nail'))
    expect(hidden(e)).toEqual([])
  })
})

describe('remembering', () => {
  it('keeps folds on this device, without the words', () => {
    const e = trip()
    press(e, 'Tools')
    expect(localStorage.getItem('nodaro.sections')).not.toContain('Tools')
    expect(hidden(trip())).toHaveLength(3)
    press(e, 'Tools')
    expect(hidden(trip())).toEqual([])
  })

  it('writes nothing down for an encrypted note', () => {
    createNote(workspaceDoc, { id: 'secret', folderId: null, title: '' })
    updateNote(workspaceDoc, 'secret', { sealedMeta: { k: 'f', d: 'x' } } as never)
    const e = note([p('x'), h(2, 'A'), p('a')], 'secret')
    press(e, 'A')
    expect(hidden(e)).toEqual(['a'])
    expect(localStorage.getItem('nodaro.sections') ?? '').not.toContain('secret')
  })

  it('drops what it wrote down when the note’s folder is encrypted', async () => {
    createFolder(workspaceDoc, { id: 'f', name: 'F', parentId: null } as never)
    createNote(workspaceDoc, { id: 'later', folderId: 'f', title: '' })
    press(note([p('x'), h(2, 'A'), p('a')], 'later'), 'A')
    expect(localStorage.getItem('nodaro.sections')).toContain('later')
    updateFolder(workspaceDoc, 'f', { lock: { seal: {} } } as never)
    await new Promise((r) => setTimeout(r, 1100))
    expect(localStorage.getItem('nodaro.sections')).not.toContain('later')
  })

  it('follows changes from another device, and a note that comes in later', () => {
    press(trip(), 'Tools')
    const doc = new Y.Doc()
    const other = new Y.Doc()
    const open = (d: Y.Doc, noteId: string) => {
      const e = new Editor({ extensions: [StarterKit.configure({ undoRedo: false }), Collaboration.configure({ document: d, field: 'content' }), SectionFold.configure({ noteId })] })
      made.push(e)
      return e
    }
    const mine = open(doc, 'n')
    const theirs = open(other, 'theirs')
    const sync = () => Y.applyUpdate(doc, Y.encodeStateAsUpdate(other), 'remote')
    theirs.commands.setContent({ type: 'doc', content: [h(1, 'Trip'), h(2, 'Tools'), p('saw'), h(2, 'Steps'), p('cut')] })
    sync()
    expect(hidden(mine)).toEqual(['saw'])
    theirs.commands.insertContentAt(at(theirs, 'Tools'), p('above'))
    theirs.commands.insertContentAt(at(theirs, 'Steps'), p('more'))
    sync()
    expect(hidden(mine)).toEqual(['saw', 'more'])
  })
})
