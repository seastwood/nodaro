import * as Y from 'yjs'
import { describe, expect, it } from 'vitest'
import { boardCards, completeDue, createFolder, extractTasks, getContent, hasTimeline, isDay, listFolders, readAiTask, setAfter, setTaskDates, startMoved, taskAt, updateFolder } from '../src'

function make(text: string, attrs: Record<string, string> = {}, due?: Record<string, string>) {
  const doc = new Y.Doc()
  const li = new Y.XmlElement('taskItem')
  for (const [k, v] of Object.entries(attrs)) li.setAttribute(k, v)
  const p = new Y.XmlElement('paragraph')
  p.insert(0, [new Y.XmlText(text)])
  if (due) {
    const d = new Y.XmlElement('dueDate')
    for (const [k, v] of Object.entries(due)) d.setAttribute(k, v)
    p.push([d])
  }
  li.insert(0, [p])
  const list = new Y.XmlElement('taskList')
  list.insert(0, [li])
  getContent(doc).insert(0, [list])
  return doc
}
const dates = (doc: Y.Doc) => {
  const c = boardCards(doc)[0]
  return [c.start, c.due]
}

describe('timeline', () => {
  it('sets, moves and clears a start and a due date', () => {
    const doc = make('Weld')
    expect(setTaskDates(doc, 0, 'Weld', { start: '2026-03-02', due: '2026-03-06' })).toBe('ok')
    expect(dates(doc)).toEqual(['2026-03-02', '2026-03-06'])
    expect(extractTasks(doc)[0].text).toBe('Weld')
    expect(setTaskDates(doc, 0, 'Weld', { start: '2026-03-07' })).toBe('order')
    expect(setTaskDates(doc, 0, 'Paint', { start: null })).toBe('changed')
    expect(setTaskDates(doc, 0, 'Weld', { due: '2026-03-09' })).toBe('ok')
    expect(dates(doc)).toEqual(['2026-03-02', '2026-03-09'])
    expect(setTaskDates(doc, 0, 'Weld', { start: null, due: null })).toBe('ok')
    expect(dates(doc)).toEqual([undefined, undefined])
  })

  it('moves the start along with a repeating to-do', () => {
    const doc = make('Meet', { start: '2026-03-02' }, { id: 'due1', date: '2026-03-04', repeat: 'weekly' })
    expect(completeDue(doc, 'due1', new Date(2026, 2, 4))).toBe('2026-03-11')
    expect(dates(doc)).toEqual(['2026-03-09', '2026-03-11'])
  })

  it('leaves a to-do without a start without one', () => {
    expect([startMoved(null, '2026-03-04', '2026-03-11'), startMoved('2026-02-27', '2026-03-04', '2026-03-11')]).toEqual([null, '2026-03-06'])
  })

  it('links by id, wherever the other one is, without handing it to AI', () => {
    const doc = make('Weld')
    const el = taskAt(doc, 0, 'Weld')!
    setAfter(el, 'notea0001', 'notea0001:first1', true)
    setAfter(el, 'notea0001', 'noteb0001:second1', true)
    expect(el.getAttribute('aiAfter')).toBe('first1 noteb0001:second1')
    setAfter(el, 'notea0001', 'notec0001:second1', false)
    setAfter(el, 'notea0001', 'notea0001:first1', false)
    expect(el.getAttribute('aiAfter')).toBeUndefined()
    expect(readAiTask(el)).toBeNull()
  })

  it('is on for a project that has it and its subfolders only', () => {
    const ws = new Y.Doc()
    const a = createFolder(ws, { name: 'Robot' })
    const sub = createFolder(ws, { name: 'Arm', parentId: a })
    const b = createFolder(ws, { name: 'Home' })
    updateFolder(ws, a, { project: { timeline: true } })
    updateFolder(ws, b, { project: {} })
    expect([a, sub, b, null].map((id) => hasTimeline(listFolders(ws), id))).toEqual([true, true, false, false])
    updateFolder(ws, a, { project: { timeline: true, off: true } })
    expect(hasTimeline(listFolders(ws), sub)).toBe(false)
  })

  it('knows a real day', () => {
    expect(['2026-02-28', '2026-02-30', '2026-2-3', null].map(isDay)).toEqual([true, false, false, false])
  })
})
