import * as Y from 'yjs'
import { describe, expect, it } from 'vitest'
import { boardCards, createFolder, extractTasks, getContent, listFolders, projectColumns, projectsOf, readAiTask, setBoardColumn, shownColumn, updateFolder } from '../src'

function item(text: string, attrs: Record<string, unknown> = {}, inside: Y.XmlElement[] = [], more: string[] = []) {
  const li = new Y.XmlElement('taskItem')
  li.setAttribute('checked', false as unknown as string)
  for (const [k, v] of Object.entries(attrs)) li.setAttribute(k, v as string)
  const p = new Y.XmlElement('paragraph')
  p.insert(0, [new Y.XmlText(text)])
  li.insert(0, [p])
  if (inside.length) li.insert(1, [list(inside)])
  for (const line of more) {
    const q = new Y.XmlElement('paragraph')
    q.insert(0, [new Y.XmlText(line)])
    li.push([q])
  }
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
  it('identifies AI list drafts independently of their manual column and links', () => {
    const doc = make(list([item('Plain')]), list([
      item('Draft', { aiId: 'aaaaaa1' }), item('Busy', { board: 'doing' }), item('Queued', ai('aaaaaa2', 'ready')),
    ], 'ai'))
    expect(boardCards(doc).filter(c => c.aiDraft).map(c => c.text)).toEqual(['Draft', 'Busy'])
  })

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

  it('keeps what waits for your go-ahead in Waiting, until you take it on', () => {
    const doc = make(
      list([item('Filed', { aiId: 'aaaaaa1', aiFrom: 'n:x' }), item('Decide: red or blue?', { aiId: 'aaaaaa2' }), item('Linked only', { aiId: 'aaaaaa3' }), item('Asked', ai('aaaaaa4', 'ready', { aiFrom: 'n:x' }))]),
      list([item('In an AI list', { aiId: 'aaaaaa5', aiFrom: 'n:x' })], 'ai'),
    )
    expect(boardCards(doc).filter((c) => c.go).map((c) => [c.text, c.column, c.aiDraft])).toEqual([
      ['Filed', 'waiting', undefined],
      ['Decide: red or blue?', 'waiting', undefined],
      ['In an AI list', 'waiting', undefined],
    ])
    expect(columns(doc)).toMatchObject({ 'Linked only': 'todo', Asked: 'todo' })
    // yours from now on: in To do, where it stays
    expect(setBoardColumn(doc, 0, 'Filed', 'todo')).toBe('ok')
    expect(boardCards(doc)[0]).toMatchObject({ column: 'todo' })
    expect(boardCards(doc)[0].go).toBeUndefined()
    setBoardColumn(doc, 0, 'Filed', 'waiting')
    expect(boardCards(doc)[0]).toMatchObject({ column: 'waiting', go: true })
    // also in an AI list: no draft waiting to be handed over
    expect(setBoardColumn(doc, 4, 'In an AI list', 'todo')).toBe('ok')
    expect(boardCards(doc)[4]).toMatchObject({ column: 'todo' })
    expect(boardCards(doc)[4].aiDraft).toBeUndefined()
    expect(extractTasks(doc)[4].ai).toBeUndefined()
    setBoardColumn(doc, 0, 'Filed', 'done')
    expect(boardCards(doc)[0].go).toBeUndefined()
  })

  it('leaves the steps inside an AI’s to-do to it, except a decision', () => {
    const doc = make(list([item('Big job', ai('aaaaaa1', 'working'), [item('Step', { aiId: 'aaaaaa2', aiFrom: 'n:aaaaaa1' }), item('Decide: which one', { aiId: 'aaaaaa3', aiFrom: 'n:aaaaaa1' })])]))
    expect(extractTasks(doc).filter((t) => t.go).map((t) => t.go)).toEqual([{ id: 'aaaaaa3', text: 'Decide: which one' }])
  })

  it('keeps one saved for later in Waiting, marked, with your reason', () => {
    const doc = make(list([item('For you', ai('aaaaaa5', 'done', { aiNeeds: 'Test it', aiLater: 5, aiLaterWhy: 'No phone here', checked: true })), item('Handled', ai('aaaaaa6', 'done', { aiLater: 5, checked: true })), item('Asked', ai('aaaaaa7', 'question', { aiLater: 5, aiLaterWhy: 'Not now', checked: true }))]))
    expect(boardCards(doc, 1000).map((c) => [c.column, c.ai?.later, c.ai?.note])).toEqual([['waiting', true, 'No phone here · Test it'], ['done', undefined, undefined], ['done', undefined, undefined]])
  })

  it('says what is current about one for AI', () => {
    const doc = make(
      list([
        item('Working', ai('aaaaaa1', 'working', { aiLease: 2000, aiNote: 'Halfway' })),
        item('Went quiet', ai('aaaaaa2', 'working', { aiLease: 500, aiNote: 'Halfway' })),
        item('Asks', ai('aaaaaa3', 'question', { aiBy: 'Claude' }), [], ['And a second line', '❓ Claude: Red or blue?']),
        item('Gave up', ai('aaaaaa6', 'dropped', { aiBy: 'Claude' }), [], ['🚫 Dropped: Claude: Not possible']),
        item('Ticked by me', ai('aaaaaa7', 'working', { aiLease: 2000, aiNote: 'Halfway', checked: true })),
        item('For you', ai('aaaaaa4', 'done', { aiNeeds: 'Test it', aiNote: 'Halfway', checked: true })),
        item('Finished', ai('aaaaaa5', 'done', { aiNote: 'Halfway', checked: true })),
      ]),
    )
    expect(boardCards(doc, 1000).map((c) => c.ai?.note)).toEqual(['Halfway', undefined, 'Red or blue?', 'Not possible', undefined, 'Test it', undefined])
    // the card shows your lines, not the replies; its text (to find it by) stays the whole
    const asks = boardCards(doc, 1000)[2]
    expect(asks.label).toBe('Asks\nAnd a second line')
    expect(asks.text).toContain('Red or blue?')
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

describe('project columns', () => {
  it('always has the four, renamed or not, with a project’s own between them', () => {
    expect(projectColumns(null).map((c) => c.name)).toEqual(['To do', 'Doing', 'Waiting', 'Done'])
    const cols = projectColumns({ columns: [{ id: 'done', name: 'Shipped' }, { id: 'test1', name: ' Testing ' }, { id: 'doing', name: 'Building' }, { id: 'todo', name: '' }] })
    expect(cols).toEqual([{ id: 'todo', name: 'To do' }, { id: 'test1', name: 'Testing' }, { id: 'doing', name: 'Building' }, { id: 'waiting', name: 'Waiting' }, { id: 'done', name: 'Shipped' }])
    expect(shownColumn('test1', cols)).toBe('test1')
    expect(shownColumn('removed', cols)).toBe('doing')
  })

  it('keeps a card in a column of the project', () => {
    const doc = make(list([item('A')]))
    expect(setBoardColumn(doc, 0, 'A', 'test1')).toBe('ok')
    expect(columns(doc)).toEqual({ A: 'test1' })
  })

  it('finds the projects a folder is in, the nearest first', () => {
    const ws = new Y.Doc()
    const org = createFolder(ws, { name: 'Org' })
    const div = createFolder(ws, { name: 'Division', parentId: org })
    const sub = createFolder(ws, { name: 'Sub', parentId: div })
    const names = (id: string | null) => projectsOf(listFolders(ws), id).map((f) => f.name)
    expect(names(sub)).toEqual([])
    updateFolder(ws, div, { project: {} })
    expect(names(sub)).toEqual(['Division'])
    expect(names(org)).toEqual([])
    updateFolder(ws, org, { project: {} })
    expect(names(sub)).toEqual(['Division', 'Org'])
    updateFolder(ws, div, { project: { off: true } })
    expect(names(sub)).toEqual(['Org'])
    expect(names(null)).toEqual([])
  })
})
