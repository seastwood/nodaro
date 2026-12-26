import * as Y from 'yjs'
import { describe, expect, it } from 'vitest'
import { DAILY_FOLDER_NAME, dailyAgenda, dailyFolder, ensureDailyNote, findDailyNote, getSettings, listFolders, listNotes, updateFolder, updateNote, type NoteData } from '../src'

const note = (id: string, due: NoteData['due'], extra: Partial<NoteData> = {}): NoteData => ({
  id,
  title: id,
  snippet: '',
  color: null,
  titleColor: null,
  words: null,
  book: false,
  folderId: null,
  order: 'a0',
  createdAt: 0,
  updatedAt: 0,
  pinned: false,
  trashedAt: null,
  tags: [],
  template: false,
  links: [],
  due,
  file: null,
  source: null,
  readOnly: null,
  daily: null,
  sealedMeta: null,
  ...extra,
})

describe('daily notes', () => {
  it('makes one note per day, in a Daily notes folder, and finds it again', () => {
    const doc = new Y.Doc()
    const a = ensureDailyNote(doc, '2026-12-19', 'en-US')
    expect(a.created).toBe(true)
    const n = listNotes(doc).find((x) => x.id === a.id)!
    expect(n.daily).toBe('2026-12-19')
    expect(n.title).toBe('Saturday, December 19, 2026')
    expect(listFolders(doc).find((f) => f.id === n.folderId)?.name).toBe(DAILY_FOLDER_NAME)
    // a second tap: the same note, even renamed and moved
    updateNote(doc, a.id, { title: 'Busy day', folderId: null })
    expect(ensureDailyNote(doc, '2026-12-19')).toEqual({ id: a.id, created: false })
    // another day: a new note in the same folder
    const b = ensureDailyNote(doc, '2026-12-20')
    expect(b.created).toBe(true)
    expect(listNotes(doc).find((x) => x.id === b.id)!.folderId).toBe(n.folderId)
    expect(listFolders(doc)).toHaveLength(1)
  })

  it('a trashed daily note is replaced by a new one', () => {
    const doc = new Y.Doc()
    const a = ensureDailyNote(doc, '2026-12-19')
    updateNote(doc, a.id, { trashedAt: 1 })
    expect(findDailyNote(doc, '2026-12-19')).toBeNull()
    expect(ensureDailyNote(doc, '2026-12-19').id).not.toBe(a.id)
  })

  it('keeps using the folder when it is renamed, and makes a new one when it is deleted', () => {
    const doc = new Y.Doc()
    const f = dailyFolder(doc)
    updateFolder(doc, f, { name: 'Journal' })
    expect(dailyFolder(doc)).toBe(f)
    updateFolder(doc, f, { trashedAt: 1 })
    const g = dailyFolder(doc)
    expect(g).not.toBe(f)
    expect(getSettings(doc).get('dailyFolderId')).toBe(g)
  })

  it('rolls in what is due that day, and overdue items on today’s note', () => {
    const notes = [
      note('work', [
        { id: 'w1', date: '2026-12-19', text: 'Send invoice', done: false, time: '15:00' },
        { id: 'w2', date: '2026-12-19', text: 'Call Sam', done: false, time: '09:00' },
        { id: 'w3', date: '2026-12-19', text: 'Done already', done: true },
        { id: 'w4', date: '2026-12-22', text: 'Later', done: false },
      ]),
      note('home', [
        { id: 'h1', date: '2026-12-10', text: 'Overdue thing', done: false },
        { id: 'h2', date: '2026-12-15', text: 'Water plants', done: false, repeat: 'weekly' },
        { id: 'h3', date: '2026-12-21', text: 'Bins', done: false, repeat: 'weekly' },
      ]),
      note('tpl', [{ id: 't1', date: '2026-12-19', text: 'template', done: false }], { template: true }),
      note('self', [{ id: 's1', date: '2026-12-19', text: 'in the daily note', done: false }]),
    ]
    const today = dailyAgenda(notes, '2026-12-19', '2026-12-19', 'self')
    expect(today.map((i) => i.id)).toEqual(['h1', 'h2', 'w2', 'w1'])
    expect(today.filter((i) => i.overdue).map((i) => i.id)).toEqual(['h1', 'h2'])
    // another day's note: only what is due that day (repeats included), nothing overdue
    expect(dailyAgenda(notes, '2026-12-28', '2026-12-19').map((i) => i.id)).toEqual(['h3'])
    expect(dailyAgenda(notes, '2026-12-22', '2026-12-19').map((i) => i.id)).toEqual(['w4', 'h2'])
  })
})
