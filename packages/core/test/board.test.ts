import * as Y from 'yjs'
import { describe, expect, it } from 'vitest'
import { boardCards, getContent, readAiTask, setBoardColumn } from '../src'

function item(text: string, attrs: Record<string, unknown> = {}, inside: Y.XmlElement[] = []) {
  const li = new Y.XmlElement('taskItem')
  li.setAttribute('checked', false as unknown as string)
  for (const [k, v] of Object.entries(attrs)) li.setAttribute(k, v as string)
  const p = new Y.XmlElement('paragraph')
  p.insert(0, [new Y.XmlText(text)])
  li.insert(0, [p])
  if (inside.length) li.insert(1, [list(inside)])
  return li
}
function list(items: Y.XmlElement[], kind?: string) {
  const l = new Y.XmlElement('taskList')
  if (kind) l.setAttribute('kind', kind)
  l.insert(0, items)
  return l
}
const make = (...lists: Y.XmlElement[]) => {
  const doc = new Y.Doc()
  getContent(doc).insert(0, lists)
  return doc
}
const ai = (id: string, aiStatus: string, more = {}) => ({ aiId: id, aiStatus, ...more })
const columns = (doc: Y.Doc) => Object.fromEntries(boardCards(doc, 1000).map((c) => [c.text, c.column]))

describe('board', () => {
  it('puts your to-dos and the ones for AI in their columns', () => {
    const doc = make(
      list([item('Milk')], 'list'),
      list([
        item('Plain'),
        item('Ticked', { checked: true, board: 'doing' }),
        item('Busy', { board: 'doing' }),
        item('Ready', ai('aaaaaa1', 'ready', { board: 'waiting' }), [item('A step of it')]),
        item('Working', ai('aaaaaa2', 'working', { aiLease: 2000 })),
        item('Went quiet', ai('aaaaaa3', 'working', { aiLease: 500 })),
        item('Asks', ai('aaaaaa4', 'question')),
        item('For you', ai('aaaaaa5', 'done', { aiNeeds: 'Test it', checked: true })),
        item('Finished', ai('aaaaaa6', 'done', { checked: true })),
        item('Dropped', ai('aaaaaa7', 'dropped')),
      ]),
    )
    expect(columns(doc)).toEqual({
      Plain: 'todo', Ticked: 'done', Busy: 'doing', Ready: 'todo', Working: 'doing', 'Went quiet': 'todo',
      Asks: 'waiting', 'For you': 'waiting', Finished: 'done', Dropped: 'done',
    })
  })

  it('moves one of yours, ticking and unticking it', () => {
    const doc = make(list([item('A', {}, [item('B')]), item('C')]))
    expect(setBoardColumn(doc, 1, 'B', 'waiting')).toBe('ok')
    expect(columns(doc)).toEqual({ A: 'todo', B: 'waiting', C: 'todo' })
    expect(setBoardColumn(doc, 1, 'B', 'done')).toBe('ok')
    expect(columns(doc).B).toBe('done')
    expect(setBoardColumn(doc, 1, 'B', 'todo')).toBe('ok')
    expect(columns(doc)).toEqual({ A: 'todo', B: 'todo', C: 'todo' })
    expect(setBoardColumn(doc, 1, 'C', 'done')).toBe('changed')
  })

  it('never touches one handed to AI, or what is inside it', () => {
    const doc = make(list([item('For AI', ai('aaaaaa1', 'ready'), [item('Step')])]))
    expect(setBoardColumn(doc, 0, 'For AI', 'done')).toBe('ai')
    expect(setBoardColumn(doc, 1, 'Step', 'done')).toBe('ai')
    const el = (getContent(doc).get(0) as Y.XmlElement).get(0) as Y.XmlElement
    expect(readAiTask(el)).toMatchObject({ status: 'ready', checked: false })
  })
})
