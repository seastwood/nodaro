import * as Y from 'yjs'
import { beforeEach, describe, expect, it } from 'vitest'
import { createFolder, createNote, compareByOrder, dailyFolder, folderArchived, folderRules, foldersInUse, listFolders, listNotes, moveFolder, moveNote, noteArchived, trashFolder, updateFolder, updateNote } from '../src'

let ws: Y.Doc
const rules = () => folderRules(listFolders(ws))
const archived = () => listNotes(ws).filter((n) => noteArchived(n, rules())).map((n) => n.id).sort()

beforeEach(() => {
  ws = new Y.Doc()
  createFolder(ws, { id: 'work', name: 'Work' })
  createFolder(ws, { id: 'old', name: 'Old', parentId: 'work' })
  createFolder(ws, { id: 'older', name: 'Older', parentId: 'old' })
  createNote(ws, { id: 'a', folderId: 'work' })
  createNote(ws, { id: 'b', folderId: 'old' })
  createNote(ws, { id: 'c', folderId: 'older' })
  createNote(ws, { id: 'd' })
})

describe('the archive', () => {
  it('holds a note by itself, and a folder with everything in it', () => {
    expect(archived()).toEqual([])
    updateNote(ws, 'd', { archivedAt: 1 })
    updateFolder(ws, 'old', { archivedAt: 1 })
    expect(archived()).toEqual(['b', 'c', 'd'])
    expect(folderArchived('older', rules())).toBe(true)
    expect(folderArchived('work', rules())).toBe(false)
    expect(foldersInUse(listFolders(ws), rules()).map((f) => f.id)).toEqual(['work'])
    // added later: there too
    createNote(ws, { id: 'e', folderId: 'older' })
    expect(archived()).toContain('e')
  })

  it('gives a folder back as it was, a note archived on its own staying', () => {
    updateNote(ws, 'b', { archivedAt: 1 })
    updateFolder(ws, 'old', { archivedAt: 2 })
    updateFolder(ws, 'old', { archivedAt: null })
    expect(archived()).toEqual(['b'])
  })

  it('names the outermost archived folder', () => {
    updateFolder(ws, 'older', { archivedAt: 1 })
    updateFolder(ws, 'work', { archivedAt: 2 })
    expect(rules().get('older')?.archivedBy).toBe('work')
  })

  it('doesn’t have what was deleted', () => {
    updateFolder(ws, 'old', { archivedAt: 1 })
    trashFolder(ws, 'old')
    expect(archived()).toEqual([])
  })

  it('doesn’t shift where things are dropped: a place is counted among what’s shown', () => {
    for (const id of ['p', 'q', 'r', 's']) {
      createFolder(ws, { id, name: id, parentId: 'work' })
    }
    // (new notes go on top)
    for (const id of ['ns', 'nr', 'nq', 'np']) createNote(ws, { id, folderId: 'p' })
    updateFolder(ws, 'old', { archivedAt: 1 })
    updateNote(ws, 'np', { archivedAt: 1 })
    moveFolder(ws, 's', 'work', 1)
    moveNote(ws, 'ns', 'p', 1)
    expect(listFolders(ws).filter((f) => f.parentId === 'work' && !f.archivedAt).sort(compareByOrder).map((f) => f.id)).toEqual(['p', 's', 'q', 'r'])
    expect(listNotes(ws).filter((n) => n.folderId === 'p' && !n.archivedAt).sort(compareByOrder).map((n) => n.id)).toEqual(['nq', 'ns', 'nr'])
  })

  it('isn’t where new daily notes go', () => {
    const first = dailyFolder(ws)
    updateFolder(ws, first, { archivedAt: 1 })
    const next = dailyFolder(ws)
    expect(next).not.toBe(first)
    expect(dailyFolder(ws)).toBe(next)
  })
})
