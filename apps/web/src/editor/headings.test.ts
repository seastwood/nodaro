import { Editor } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import { TaskItem } from '@tiptap/extension-task-item'
import { TaskList } from '@tiptap/extension-task-list'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('../lib/search', () => ({ knowsItem: () => false }))
vi.mock('../lib/sync', async () => {
  const Y = await import('yjs')
  return { sync: { open: vi.fn(), workspace: { doc: new Y.Doc(), loaded: Promise.resolve() } } }
})

import { findKey, FindInNote } from './find'
import { NoteLink } from './noteLink'
import { headingsIn } from './headings'

let editor: Editor | null = null
afterEach(() => editor?.destroy())
const h = (level: number, text = '') => ({ type: 'heading', attrs: { level }, content: text ? [{ type: 'text', text }] : [] })
const p = (text: string) => ({ type: 'paragraph', content: [{ type: 'text', text }] })
const headings = (...content: object[]) => {
  editor = new Editor({ extensions: [StarterKit, TaskList, TaskItem.configure({ nested: true }), NoteLink, FindInNote], content: { type: 'doc', content } })
  return headingsIn(editor.state.doc)
}

describe('headingsIn', () => {
  it('lists them in order, set in under the biggest kind used', () => {
    const list = headings(h(2, 'Tools'), p('a'), h(3, 'Saw'), p('b'), h(2, 'Steps'))
    expect(list.map((x) => [x.text, x.depth])).toEqual([['Tools', 0], ['Saw', 1], ['Steps', 0]])
    expect(list.map((x) => editor!.state.doc.nodeAt(x.pos)?.textContent)).toEqual(['Tools', 'Saw', 'Steps'])
  })

  it('finds one in a quote, and leaves out empty ones and those in a to-do', () => {
    const todo = { type: 'taskList', content: [{ type: 'taskItem', content: [p('do it'), h(2, 'hidden when folded')] }] }
    expect(headings(h(1, 'Trip'), h(2), { type: 'blockquote', content: [h(2, 'Quoted')] }, todo).map((x) => x.text)).toEqual(['Trip', 'Quoted'])
  })

  it('shows what a link in a heading says, and looks for the typed words beside it', () => {
    const link = { type: 'noteLink', attrs: { noteId: 'abcdefgh', title: 'Tent' } }
    const list = headings({ type: 'heading', attrs: { level: 2 }, content: [link] }, { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'See ' }, link, { type: 'text', text: ' before you go' }] })
    expect(list.map((x) => [x.text, x.find])).toEqual([['Tent', ''], ['See Tent before you go', 'before you go']])
  })

  it('opens a link at the heading itself, not at the same words above it', () => {
    headings(p('get your tools ready'), h(2, 'Power tools'), h(2, 'Tools'), p('x'))
    const at = () => editor!.state.doc.resolve(findKey.getState(editor!.state)!.matches[findKey.getState(editor!.state)!.current].from).parent.textContent
    editor!.commands.setFindQuery('Tools', true)
    expect(at()).toBe('Tools')
    editor!.commands.setFindQuery('Tools')
    expect(at()).toBe('get your tools ready')
  })

  it('keeps a heading that is a number as words when a link to it is pasted', () => {
    headings(p('x'))
    editor!.commands.setContent('<p><span data-note-link="abcdefgh" title="7" label="7 › 1.10" find="1.10">7</span></p>')
    expect(editor!.state.doc.firstChild!.firstChild!.attrs).toMatchObject({ noteId: 'abcdefgh', title: '7', find: '1.10' })
  })

  it('has nothing for a note without headings', () => {
    expect(headings(p('just text'))).toEqual([])
  })
})
