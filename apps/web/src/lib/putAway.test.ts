import * as Y from 'yjs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AI_ATTRS, FINISHED_FOLDER, createFolder, createNote, dayNoteTitle, findAiTasks, getContent, getNotes, listFolders, noteDocName, noteToMarkdown, readNote } from '@nodaro/core'

/** The app's stores, faked: the workspace, each note's doc by name, and what was shown in toasts. */
const fake = vi.hoisted(() => ({
  ws: null as unknown as Y.Doc,
  docs: new Map<string, Y.Doc>(),
  closed: [] as string[],
  readOnly: false,
  toasts: [] as { text: string; undo?: () => void }[],
}))

vi.mock('./workspace', () => ({
  get workspaceDoc() {
    return fake.ws
  },
}))
vi.mock('./sync', async () => {
  const Y = await import('yjs')
  return {
    sync: {
      open(name: string) {
        if (!fake.docs.has(name)) fake.docs.set(name, new Y.Doc())
        return { handle: { doc: fake.docs.get(name)!, loaded: Promise.resolve() }, close: () => fake.closed.push(name) }
      },
    },
  }
})
vi.mock('./readOnly', () => ({ refuseIfReadOnly: () => fake.readOnly }))
vi.mock('./toast', () => ({ showToast: (text: string, undo?: () => void) => fake.toasts.push({ text, undo }) }))

import { countFinished, putAwayFinished } from './putAway'

const para = (text: string) => {
  const p = new Y.XmlElement('paragraph')
  p.insert(0, [new Y.XmlText(text)])
  return p
}
const item = (text: string, ai?: { id: string; status: string; at?: number }, kids: Y.XmlElement[] = []) => {
  const i = new Y.XmlElement('taskItem')
  i.setAttribute('checked', (ai?.status === 'done') as unknown as string)
  if (ai) {
    i.setAttribute(AI_ATTRS.id, ai.id)
    i.setAttribute(AI_ATTRS.status, ai.status)
    if (ai.at) i.setAttribute(AI_ATTRS.at, ai.at as unknown as string)
  }
  i.insert(0, [para(text), ...kids])
  return i
}
const list = (items: Y.XmlElement[]) => {
  const l = new Y.XmlElement('taskList')
  l.insert(0, items)
  return l
}

const DEC10 = new Date(2026, 11, 10, 9).getTime()
const DEC11 = new Date(2026, 11, 11, 15).getTime()

/** A "Prompts" note in a "Work" folder with finished, open and plain to-dos. */
function setUp() {
  fake.ws = new Y.Doc()
  fake.docs.clear()
  fake.closed = []
  fake.toasts = []
  fake.readOnly = false
  const folderId = createFolder(fake.ws, { name: 'Work' })
  const noteId = createNote(fake.ws, { folderId, title: 'Prompts' })
  const doc = new Y.Doc()
  fake.docs.set(noteDocName(noteId), doc)
  getContent(doc).insert(0, [
    para('Prompts'),
    list([
      item('first', { id: 'a', status: 'done', at: DEC10 }, [para('✅ did it')]),
      item('second', { id: 'b', status: 'ready' }),
      item('third', { id: 'c', status: 'dropped', at: DEC11 }),
      item('mine'),
    ]),
  ])
  return { folderId, noteId, doc }
}
const notesIn = (folderId: string) => [...getNotes(fake.ws).values()].map(readNote).filter((n) => n.folderId === folderId && !n.trashedAt)
const finished = () => listFolders(fake.ws).find((f) => f.name === FINISHED_FOLDER && !f.trashedAt)

beforeEach(() => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }))
afterEach(() => vi.useRealTimers())

describe('putting away finished AI to-dos (app side)', () => {
  it('counts the done and dropped ones', () => {
    const { doc } = setUp()
    expect(countFinished(doc)).toBe(2)
  })

  it('moves each to a note for the day it finished, in "Finished AI prompts" inside the note’s folder', async () => {
    const { folderId, noteId, doc } = setUp()
    expect(await putAwayFinished(noteId)).toBe(2)

    const folder = finished()!
    expect(folder.parentId).toBe(folderId)
    const days = notesIn(folder.id)
    expect(days.map((n) => n.title).sort()).toEqual([dayNoteTitle(DEC10), dayNoteTitle(DEC11)].sort())
    const dec10 = fake.docs.get(noteDocName(days.find((n) => n.title === dayNoteTitle(DEC10))!.id))!
    expect(findAiTasks(dec10).map((t) => [t.id, t.details])).toEqual([['a', ['✅ did it']]])

    // the note keeps its open to-dos and one put-away line
    expect(findAiTasks(doc).map((t) => t.id)).toEqual(['b'])
    expect(noteToMarkdown(doc)).toContain('📦 Put away:')
    expect(noteToMarkdown(doc)).toContain('mine')
    expect(fake.toasts.at(-1)!.text).toBe(`Put away 2 finished to-dos in “${FINISHED_FOLDER}”`)
  })

  it('just the ones asked for', async () => {
    const { noteId, doc } = setUp()
    expect(await putAwayFinished(noteId, ['c'])).toBe(1)
    expect(findAiTasks(doc).map((t) => t.id)).toEqual(['a', 'b'])
    expect(fake.toasts.at(-1)!.text).toBe(`Put away 1 finished to-do in “${FINISHED_FOLDER}”`)
  })

  it('marks a For you step handled when it goes, and Undo brings it back', async () => {
    const { noteId, doc } = setUp()
    const a = findAiTasks(doc).find((t) => t.id === 'a')!.el
    a.setAttribute(AI_ATTRS.needs, 'Run the update')
    await putAwayFinished(noteId, ['a'])
    const day = notesIn(finished()!.id)[0]
    const moved = findAiTasks(fake.docs.get(noteDocName(day.id))!).find((t) => t.id === 'a')!.el
    expect(moved.getAttribute(AI_ATTRS.needs)).toBeUndefined()
    fake.toasts.at(-1)!.undo!()
    expect(findAiTasks(doc).find((t) => t.id === 'a')!.el.getAttribute(AI_ATTRS.needs)).toBe('Run the update')
  })

  it('a second put-away the same day goes to the same day note', async () => {
    const { noteId } = setUp()
    await putAwayFinished(noteId, ['a'])
    const first = notesIn(finished()!.id)
    // another finished on Dec 10
    const doc = fake.docs.get(noteDocName(noteId))!
    const l = getContent(doc).toArray().find((k) => k instanceof Y.XmlElement && k.nodeName === 'taskList') as Y.XmlElement
    l.insert(0, [item('later', { id: 'd', status: 'done', at: DEC10 + 3600_000 })])
    await putAwayFinished(noteId, ['d'])
    const after = notesIn(finished()!.id)
    expect(after.map((n) => n.id)).toEqual(first.map((n) => n.id))
    expect(findAiTasks(fake.docs.get(noteDocName(first[0].id))!).map((t) => t.id)).toEqual(['a', 'd'])
  })

  it('Undo puts them back, and trashes the day notes and folder it made', async () => {
    const { noteId, doc } = setUp()
    const before = noteToMarkdown(doc)
    await putAwayFinished(noteId)
    const folder = finished()!
    fake.toasts.at(-1)!.undo!()
    expect(noteToMarkdown(doc)).toBe(before)
    expect(finished()).toBeUndefined()
    expect(notesIn(folder.id)).toEqual([])
    // a second Undo does nothing
    fake.toasts.at(-1)!.undo!()
    expect(noteToMarkdown(doc)).toBe(before)
    // and the notes it opened are closed after a moment
    vi.advanceTimersByTime(2000)
    expect(fake.closed).toContain(noteDocName(noteId))
  })

  it('closes the notes it opened once Undo is no longer offered', async () => {
    const { noteId } = setUp()
    await putAwayFinished(noteId)
    expect(fake.closed).toEqual([])
    vi.advanceTimersByTime(30_000)
    expect(fake.closed.length).toBe(3) // the note and its two day notes
  })

  it('taken back while it was shown leaving: it stays, and no empty day note is left', async () => {
    const { noteId, doc } = setUp()
    const view = {
      keep: (change: () => void) => change(),
      leave: async (ids: string[], change: () => void) => {
        expect(ids).toEqual(['a'])
        findAiTasks(doc).find((t) => t.id === 'a')!.el.setAttribute(AI_ATTRS.status, 'ready')
        change()
      },
    }
    expect(await putAwayFinished(noteId, ['a'], view)).toBe(0)
    expect(findAiTasks(doc).map((t) => t.id)).toEqual(['a', 'b', 'c'])
    expect(finished()).toBeUndefined()
    expect(fake.closed.length).toBe(2)
  })

  it('nothing finished: says so and changes nothing', async () => {
    const { noteId, doc } = setUp()
    getContent(doc).delete(0, getContent(doc).length)
    getContent(doc).insert(0, [list([item('open', { id: 'x', status: 'ready' })])])
    expect(await putAwayFinished(noteId)).toBe(0)
    expect(finished()).toBeUndefined()
    expect(fake.toasts.at(-1)!.text).toMatch(/^No finished AI to-dos/)
    expect(fake.closed).toEqual([noteDocName(noteId)])
  })

  it('a note already in "Finished AI prompts" isn’t put away again', async () => {
    setUp()
    const inside = createFolder(fake.ws, { name: FINISHED_FOLDER })
    const noteId = createNote(fake.ws, { folderId: inside, title: 'Day' })
    fake.docs.set(noteDocName(noteId), (() => {
      const d = new Y.Doc()
      getContent(d).insert(0, [list([item('x', { id: 'x', status: 'done', at: DEC10 })])])
      return d
    })())
    expect(await putAwayFinished(noteId)).toBe(0)
    expect(fake.toasts.at(-1)!.text).toBe(`This note is in “${FINISHED_FOLDER}” already`)
  })

  it('a read-only note or an unknown one: nothing happens', async () => {
    const { noteId, doc } = setUp()
    fake.readOnly = true
    expect(await putAwayFinished(noteId)).toBe(0)
    fake.readOnly = false
    expect(await putAwayFinished('nope')).toBe(0)
    expect(countFinished(doc)).toBe(2)
  })
})
