// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({ api: vi.fn(), local: [] as string[], toast: vi.fn(), notes: new Map<string, { trashedAt: number | null }>() }))
vi.mock('./api', () => ({ api: m.api }))
vi.mock('./search', () => ({ localNotesWithItem: async () => m.local }))
vi.mock('./settings', () => ({ isSyncConfigured: () => true }))
vi.mock('./toast', () => ({ showToast: m.toast }))
vi.mock('./workspace', () => ({ workspaceDoc: {} }))
vi.mock('@nodaro/core', () => ({ getNotes: () => m.notes, readNote: (n: unknown) => n }))

import { addToOpenNote, clearItemOpener, noteBeside, openItem, openNoteAddress, openPassage, openResultSource, passageFor, passageShown, returnItemJump, setItemOpener, takeItemJump } from './itemJump'

const opener = (noteId: string, items: string[] = []) => ({ noteId, has: (id: string) => items.includes(id), show: vi.fn(), open: vi.fn() })
const live = { trashedAt: null }

beforeEach(() => {
  m.api.mockReset()
  m.toast.mockReset()
  m.local = []
  m.notes = new Map([['old', live], ['new', live], ['here', live]])
})

describe('following a to-do', () => {
  it('opens the note it is in now, not the one the link names', async () => {
    const here = opener('here')
    setItemOpener(here)
    m.api.mockResolvedValue({ noteId: 'new' })
    await openItem('old', 'todo1', { from: 'here' })
    expect(here.open).toHaveBeenCalledExactlyOnceWith('new')
    expect(takeItemJump('new')).toMatchObject({ aiId: 'todo1', moved: true })
    // asked once, unless the editor went before it could show it
    expect(takeItemJump('new')).toBeNull()
    returnItemJump({ noteId: 'new', aiId: 'todo1', moved: true, at: Date.now() })
    expect(takeItemJump('new')?.aiId).toBe('todo1')
    returnItemJump({ noteId: 'new', aiId: 'todo1', moved: true, at: Date.now() - 60_000 })
    expect(takeItemJump('new')).toBeNull()
    clearItemOpener(here)
  })

  it('shows one in the open note without asking the server', async () => {
    const here = opener('here', ['todo1'])
    setItemOpener(here)
    await openItem('here', 'todo1')
    expect(here.show).toHaveBeenCalledWith('todo1')
    expect(m.api).not.toHaveBeenCalled()
    clearItemOpener(here)
  })

  it('works offline from what this device knows, also when the note it was in was deleted', async () => {
    m.notes.set('old', { trashedAt: 1 })
    m.local = ['old', 'new']
    m.api.mockRejectedValue(new Error('offline'))
    const open = vi.fn()
    await openItem('old', 'todo1', { open })
    expect(open).toHaveBeenCalledWith('new')
    takeItemJump('new')
  })

  it('says so when it is in the bin or gone', async () => {
    const open = vi.fn()
    m.api.mockResolvedValue({ noteId: null, binned: true })
    await openItem('old', 'todo1', { open })
    expect(m.toast).toHaveBeenLastCalledWith(expect.stringContaining('bin'))
    m.notes.delete('old')
    m.api.mockResolvedValue({ noteId: null })
    await openItem('old', 'todo1', { open })
    expect(m.toast).toHaveBeenLastCalledWith(expect.stringContaining('deleted'))
    expect(open).not.toHaveBeenCalled()
  })

  it('goes from an older result note to its to-do, or to the note when that is not known', async () => {
    const result = opener('here')
    setItemOpener(result)
    const open = vi.fn()
    m.api.mockResolvedValue({ noteId: 'new', aiId: 'todo1' })
    await openResultSource('here', 'old', open)
    expect(result.open).toHaveBeenCalledWith('new')
    expect(takeItemJump('new')?.aiId).toBe('todo1')
    m.api.mockResolvedValue({ noteId: null })
    await openResultSource('here', 'old', open)
    expect(open).toHaveBeenCalledWith('old')
    clearItemOpener(result)
  })
})

describe('following a passage in a book', () => {
  const to = { book: 'k', cfi: 'epubcfi(/6/4!/4/2)' }
  it('opens the note, which shows its book there', () => {
    const here = opener('here')
    setItemOpener(here)
    openPassage('new', to, 'here')
    expect(here.open).toHaveBeenCalledExactlyOnceWith('new')
    expect(passageFor('here')).toBeNull()
    expect(passageFor('new')).toBe(to)
    passageShown(to)
    expect(passageFor('new')).toBeNull()
    clearItemOpener(here)
  })
  it('uses the note when it is open already, and says so when it is gone', () => {
    const book = { ...opener('old'), read: vi.fn() }
    const here = opener('here')
    setItemOpener(book)
    setItemOpener(here)
    openPassage('old', to, 'here')
    expect(book.read).toHaveBeenCalledWith(to)
    expect(here.open).not.toHaveBeenCalled()
    openPassage('gone', to, 'here')
    expect(m.toast).toHaveBeenCalledWith(expect.stringContaining('deleted'))
    clearItemOpener(book)
    clearItemOpener(here)
  })
  it('a passage goes into the note beside it, when that can be changed', () => {
    const book = opener('old')
    const beside = { ...opener('here'), add: vi.fn(() => true) }
    setItemOpener(book)
    expect(noteBeside('old')).toBeNull()
    setItemOpener(beside)
    expect(noteBeside('old')).toBe('here')
    expect(addToOpenNote('here', [{}], true)).toBe(true)
    expect(addToOpenNote('old', [{}], true)).toBe(false)
    clearItemOpener(book)
    clearItemOpener(beside)
  })
})

describe('following a web address into a note', () => {
  it('opens the note from the one the address is in, at its text', () => {
    const here = opener('here')
    const beside = opener('beside')
    setItemOpener(here)
    setItemOpener(beside)
    openNoteAddress({ noteId: 'old', find: 'Pay rent' }, 'here')
    expect(here.open).toHaveBeenCalledExactlyOnceWith('old', 'Pay rent')
    expect(beside.open).not.toHaveBeenCalled()
    openNoteAddress({ noteId: 'missing' }, 'here')
    expect(here.open).toHaveBeenCalledOnce()
    expect(m.toast).toHaveBeenLastCalledWith(expect.stringContaining('deleted'))
    clearItemOpener(here)
    clearItemOpener(beside)
  })
})
