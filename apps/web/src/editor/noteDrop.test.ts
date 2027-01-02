import { describe, expect, it } from 'vitest'
import { Schema } from '@tiptap/pm/model'
import { EditorState } from '@tiptap/pm/state'
import { linkNotesAt } from './noteDrop'
import { draggedNotes, setLinkDrag, DND_TYPE, FOLDER_DND_TYPE } from '../lib/noteDrag'

const schema = new Schema({
  nodes: {
    doc: { content: 'block+' },
    paragraph: { content: 'inline*', group: 'block' },
    codeBlock: { content: 'text*', group: 'block', code: true },
    divider: { group: 'block' },
    bulletList: { content: 'listItem+', group: 'block' },
    listItem: { content: 'paragraph+' },
    text: { group: 'inline' },
    noteLink: { group: 'inline', inline: true, atom: true, attrs: { noteId: {}, title: {} } },
  },
})
const p = (text?: string) => schema.node('paragraph', null, text ? [schema.text(text)] : [])
const drop = (blocks: Parameters<typeof schema.node>[2], pos: number, ids = ['a']) => {
  const state = EditorState.create({ doc: schema.node('doc', null, blocks) })
  const tr = linkNotesAt(state, pos, ids.map((id) => ({ id, title: id.toUpperCase() })))!
  const out: string[] = []
  tr.doc.descendants((b) => {
    if (!b.isTextblock && !b.isLeaf) return true
    let line = `${b.type.name}:`
    b.forEach((c) => (line += c.isText ? c.text : `[${c.attrs.title}]`))
    out.push(line)
    return false
  })
  return out
}

describe('notes dropped into a note', () => {
  it('link where dropped, spaced from the words', () => {
    expect(drop([p('see here')], 4)).toEqual(['paragraph:see [A] here'])
    expect(drop([p('see here')], 5)).toEqual(['paragraph:see [A] here'])
    expect(drop([p('see')], 4)).toEqual(['paragraph:see [A] '])
    expect(drop([p('end.')], 4)).toEqual(['paragraph:end [A].'])
    expect(drop([p()], 1, ['a', 'b'])).toEqual(['paragraph:[A] [B] '])
  })
  it('get a line of their own where a link can’t be', () => {
    expect(drop([schema.node('codeBlock', null, [schema.text('x = 1')])], 3)).toEqual(['codeBlock:x = 1', 'paragraph:[A] '])
    expect(drop([p('one'), schema.node('divider')], 6)).toEqual(['paragraph:one', 'divider:', 'paragraph:[A] '])
  })
  it('between two items of a list go at the end of the one before', () => {
    const item = (text: string) => schema.node('listItem', null, [p(text)])
    // 0 list, 1 item "one" (5 + 2), so 8 is the gap before "two"
    expect(drop([schema.node('bulletList', null, [item('one'), item('two')])], 8)).toEqual(['paragraph:one [A] ', 'paragraph:two'])
  })
})

describe('what is dragged', () => {
  const data = (set: Record<string, string>) => ({ types: Object.keys(set), getData: (t: string) => set[t] ?? '', setData: (t: string, v: string) => void (set[t] = v) }) as unknown as DataTransfer
  it('takes notes from the list and link-only rows, never folders', () => {
    expect(draggedNotes(data({ [DND_TYPE]: JSON.stringify({ kind: 'note', id: 'a', ids: ['a', 'b'] }) }))).toEqual(['a', 'b'])
    expect(draggedNotes(data({ [DND_TYPE]: JSON.stringify({ kind: 'folder', id: 'f' }), [FOLDER_DND_TYPE]: 'f' }))).toEqual([])
    expect(draggedNotes(data({ 'text/plain': 'hello' }))).toEqual([])
    const set: Record<string, string> = {}
    const e = { dataTransfer: { setData: (t: string, v: string) => void (set[t] = v) } as unknown as DataTransfer }
    setLinkDrag(e, 'c')
    expect(draggedNotes(data(set))).toEqual(['c'])
  })
})
