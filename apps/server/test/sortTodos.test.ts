import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import * as Y from 'yjs'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { WORKSPACE_DOC, createNote, findAiTasks, getContent, noteDocName, plainOf, setAiAttrs, updateNote } from '@nodaro/core'
import { loadConfig } from '../src/config'
import { createApp, type App } from '../src/app'
import { TodoSorter, sortAiTodos } from '../src/sortTodos'

type Attrs = Record<string, unknown>
const para = (t: string) => {
  const p = new Y.XmlElement('paragraph')
  p.insert(0, [new Y.XmlText(t)])
  return p
}
const todo = (text: string, attrs: Attrs = {}, under: Y.XmlElement[] = []) => {
  const e = new Y.XmlElement('taskItem')
  e.setAttribute('checked', false as never)
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v as never)
  e.insert(0, [para(text), ...under])
  return e
}
const ai = (id: string, status: string, more: Attrs = {}, under: Y.XmlElement[] = []) => todo(id, { aiId: id, aiStatus: status, ...more }, under)
const listOf = (items: Y.XmlElement[]) => {
  const l = new Y.XmlElement('taskList')
  l.insert(0, items)
  return l
}
const note = (...lists: Y.XmlElement[][]) => {
  const doc = new Y.Doc()
  getContent(doc).insert(0, lists.map(listOf))
  return doc
}
const lines = (doc: Y.Doc, list = 0) => ((getContent(doc).toArray()[list] as Y.XmlElement).toArray() as Y.XmlElement[]).map((i) => plainOf(i.toArray()[0] as Y.XmlElement))

describe('sorting a note’s AI to-dos', () => {
  it('puts one that waits for your go-ahead with what waits on you', () => {
    const doc = note([ai('ready1', 'ready'), todo('mine'), todo('filed', { aiId: 'filed1', aiFrom: 'n:x' }), ai('asks', 'question')])
    sortAiTodos(doc)
    expect(lines(doc)).toEqual(['asks', 'mine', 'filed', 'ready1'])
  })

  it('goes by state, then the queue’s order, then the newest finished', () => {
    const doc = note([
      ai('dropped', 'dropped', { aiAt: 3 }),
      ai('doneold', 'done', { aiAt: 1, checked: true }),
      ai('donenew', 'done', { aiAt: 9, checked: true }),
      ai('blocked', 'ready', { aiPri: 'force' }),
      ai('normal2', 'ready', { aiAt: 2 }),
      ai('normal1', 'ready', { aiAt: 1 }),
      ai('placed', 'ready', { aiAt: 8, aiOrd: 5 }),
      ai('highpri', 'ready', { aiPri: 'high', aiAt: 7 }),
      ai('later', 'question', { aiLater: 5 }),
      ai('working', 'working', { aiLease: Date.now() + 60_000 }),
      ai('foryou', 'done', { aiNeeds: 'try it', checked: true }),
      ai('asks', 'question'),
    ])
    sortAiTodos(doc, { blocked: (id) => id === 'blocked' })
    expect(lines(doc)).toEqual(['asks', 'foryou', 'working', 'highpri', 'placed', 'normal1', 'normal2', 'blocked', 'later', 'donenew', 'dropped', 'doneold'])
    expect(sortAiTodos(doc, { blocked: (id) => id === 'blocked' })).toEqual({ moved: 0, waiting: false })
  })

  it('leaves your own to-dos and each list’s in place, and keeps everything of what moves', () => {
    const doc = note([todo('mine 1'), ai('ready1', 'ready'), todo('mine 2'), ai('asks01', 'question', { aiAt: 12 }, [para('❓ which?'), listOf([todo('inside', { checked: true })])])], [ai('other1', 'question')])
    const mine = (getContent(doc).toArray()[0] as Y.XmlElement).toArray().filter((_, i) => i % 2 === 0)
    expect(sortAiTodos(doc).moved).toBeGreaterThan(0)
    expect(lines(doc)).toEqual(['mine 1', 'asks01', 'mine 2', 'ready1'])
    expect(lines(doc, 1)).toEqual(['other1'])
    expect((getContent(doc).toArray()[0] as Y.XmlElement).toArray().filter((_, i) => i % 2 === 0)).toEqual(mine)
    const t = findAiTasks(doc).find((x) => x.id === 'asks01')!
    expect(t.at).toBe(12)
    expect(t.checked).toBe(false)
    expect(t.details).toEqual(['❓ which?', '- [x] inside'])
  })

  it('moves as few as it can, and never one that’s held', () => {
    const doc = note([ai('aaaaaa', 'ready', { aiAt: 1 }), ai('bbbbbb', 'ready', { aiAt: 2 }), ai('cccccc', 'ready', { aiAt: 3 }), ai('dddddd', 'question')])
    const el = (id: string) => findAiTasks(doc).find((t) => t.id === id)!.el
    // held: the others go around it
    const d = el('dddddd')
    expect(sortAiTodos(doc, { held: new Set(['dddddd']), dry: true })).toEqual({ moved: 3, waiting: false })
    expect(sortAiTodos(doc, { dry: true })).toEqual({ moved: 1, waiting: false })
    expect(lines(doc)[0]).toBe('aaaaaa')
    // two held the wrong way round: the list waits
    expect(sortAiTodos(doc, { held: new Set(['dddddd', 'aaaaaa']) })).toEqual({ moved: 0, waiting: true })
    sortAiTodos(doc, { held: new Set(['dddddd']) })
    expect(lines(doc)).toEqual(['dddddd', 'aaaaaa', 'bbbbbb', 'cccccc'])
    expect(el('dddddd')).toBe(d)
  })
})

describe('keeping notes sorted', () => {
  let app: App
  let dir: string
  let sorter: TodoSorter
  const until = async (ok: () => boolean) => {
    for (let i = 0; i < 100 && !ok(); i++) await new Promise((r) => setTimeout(r, 30))
    expect(ok()).toBe(true)
  }
  const doc = (id: string) => app.sync.getDoc(noteDocName(id))!
  const make = async (id: string, items: () => Y.XmlElement[], meta: Attrs = {}) => {
    await app.sync.change(WORKSPACE_DOC, (ws) => {
      createNote(ws, { id, title: 'x' })
      updateNote(ws, id, meta)
    })
    await app.sync.change(noteDocName(id), (d) => getContent(d).insert(0, [listOf(items())]))
  }
  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-sort-'))
    app = createApp(loadConfig({ NODARO_TOKEN: 'test-token-0123456789abcdef', NODARO_DATA_DIR: dir, NODARO_AUTO_HANDWRITING: 'false' }), { backups: false })
    sorter = new TodoSorter(app.sync, 20)
  })
  afterAll(async () => {
    sorter.stop()
    await app.close()
    fs.rmSync(dir, { recursive: true, force: true })
  })

  it('sorts once it’s switched on, keeps a version, and again when something changes', async () => {
    const id = 'sortnote00000001'
    await make(id, () => [ai('first1', 'ready', { aiAt: 1 }), ai('second', 'ready', { aiAt: 2 }), ai('third1', 'question')])
    await new Promise((r) => setTimeout(r, 120))
    expect(lines(doc(id))).toEqual(['first1', 'second', 'third1'])
    await app.sync.change(WORKSPACE_DOC, (ws) => updateNote(ws, id, { aiSort: true }))
    await until(() => lines(doc(id))[0] === 'third1')
    expect(app.store.listVersions(noteDocName(id)).some((v) => v.label === 'Before its AI to-dos were sorted')).toBe(true)
    await app.sync.change(noteDocName(id), (d) => setAiAttrs(findAiTasks(d).find((t) => t.id === 'second')!.el, { priority: 'high' }))
    await until(() => lines(doc(id)).join() === 'third1,second,first1')
  })

  it('sorts when what a to-do waits for, in another note, is finished', async () => {
    const [id, other] = ['sortnote00000002', 'sortnote00000003']
    await make(other, () => [ai('blocker', 'ready')])
    await make(id, () => [ai('waits1', 'ready', { aiAt: 1, aiAfter: `${other}:blocker` }), ai('free01', 'ready', { aiAt: 2 })], { aiSort: true })
    await until(() => lines(doc(id))[0] === 'free01')
    await app.sync.change(noteDocName(other), (d) => setAiAttrs(findAiTasks(d)[0].el, { status: 'done' }))
    await until(() => lines(doc(id))[0] === 'waits1')
  })

  it('leaves a read-only note alone', async () => {
    const id = 'sortnote00000004'
    await make(id, () => [ai('ready1', 'ready'), ai('asks01', 'question')], { aiSort: true, readOnly: true })
    expect(await sorter.sort(id)).toBe(0)
    expect(lines(doc(id))).toEqual(['ready1', 'asks01'])
  })

  it('sorts a read-only note once it’s unlocked', async () => {
    const id = 'sortnote00000006'
    await make(id, () => [ai('ready1', 'ready'), ai('asks01', 'question')], { aiSort: true, readOnly: true })
    await new Promise((r) => setTimeout(r, 120))
    expect(lines(doc(id))).toEqual(['ready1', 'asks01'])
    await app.sync.change(WORKSPACE_DOC, (ws) => updateNote(ws, id, { readOnly: null }))
    await until(() => lines(doc(id))[0] === 'asks01')
  })

  it('sorts again when a claim runs out', async () => {
    const id = 'sortnote00000007'
    await make(id, () => [ai('urgent', 'ready', { aiPri: 'high', aiAt: 2 }), ai('claimed', 'working', { aiAt: 1, aiLease: Date.now() + 1000 })], { aiSort: true })
    await until(() => lines(doc(id))[0] === 'claimed')
    await until(() => lines(doc(id))[0] === 'urgent')
  })

  it('leaves an archived note alone until it’s taken out', async () => {
    const id = 'sortnote00000005'
    await make(id, () => [ai('ready1', 'ready'), ai('asks01', 'question')], { aiSort: true, archivedAt: Date.now() })
    expect(await sorter.sort(id)).toBe(0)
    await new Promise((r) => setTimeout(r, 120))
    expect(lines(doc(id))).toEqual(['ready1', 'asks01'])
    await app.sync.change(WORKSPACE_DOC, (ws) => updateNote(ws, id, { archivedAt: null }))
    await until(() => lines(doc(id))[0] === 'asks01')
  })
})
