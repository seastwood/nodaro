import { describe, expect, it } from 'vitest'
import type { NoteData } from '@nodaro/core'
import { sortByFolder, sortByViewed } from './listSort'
import { viewedAt, withView } from './recentNotes'

const note = (id: string, updatedAt: number, more: Partial<NoteData> = {}) => ({ id, title: id, updatedAt, createdAt: 0, order: id, pinned: false, ...more }) as NoteData
const ids = (l: NoteData[]) => l.map((n) => n.id).join('')

describe('last viewed', () => {
  const notes = [note('a', 1), note('b', 2), note('c', 3), note('d', 4)]
  it('puts the last viewed first, then the never viewed by date edited', () => {
    expect(ids(sortByViewed(notes, { a: 10, b: 20 }))).toBe('badc')
  })
  it('turned around, the never viewed still come last', () => {
    expect(ids(sortByViewed(notes, { a: 10, b: 20 }, true))).toBe('abdc')
  })
  it('keeps pinned notes on top', () => {
    expect(ids(sortByViewed([...notes, note('p', 0, { pinned: true })], { a: 10 }))).toBe('padcb')
  })
  it('forgets the oldest views when there are too many', () => {
    expect(withView({ a: 1, b: 2 }, 'c', 3, 2)).toEqual({ b: 2, c: 3 })
    expect(withView({ a: 1, b: 2 }, 'a', 3, 2)).toEqual({ a: 3, b: 2 })
  })
  it('has no time for notes whose order only is known', () => {
    expect(viewedAt({ a: 3 }, 'a')).toBeNull()
    expect(viewedAt({ a: 1.7e12 }, 'a')).toBe(1.7e12)
    expect(viewedAt({}, 'a')).toBeNull()
  })
})

describe('by folder', () => {
  const notes = [note('a', 1, { folderId: 'Work' }), note('b', 2, { folderId: 'Home' }), note('c', 3), note('d', 4, { folderId: 'Work' })]
  it('groups by folder name, newest edit first, no folder last', () => {
    expect(ids(sortByFolder(notes, (n) => n.folderId ?? null))).toBe('bdac')
    expect(ids(sortByFolder(notes, (n) => n.folderId ?? null, true))).toBe('dabc')
  })
  it('keeps folders with the same name apart', () => {
    const two = [note('a', 3, { folderId: '1' }), note('b', 2, { folderId: '2' }), note('c', 1, { folderId: '1' })]
    expect(ids(sortByFolder(two, () => 'Meetings'))).toBe('acb')
  })
})
