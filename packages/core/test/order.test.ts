import * as Y from 'yjs'
import { describe, expect, it } from 'vitest'
import { buildTree, createFolder, createNote, getNotes, listFolders, listNotes, moveFolder, moveNote, orderedBy, placeNotes, readingOrder, setOrdered, stepInOrder, trashFolder, updateFolder, updateNote } from '../src'

const setup = () => {
  const doc = new Y.Doc()
  const book = createFolder(doc, { name: 'Book' })
  const titles = (folderId = book) => readingOrder(listFolders(doc), listNotes(doc), folderId).map((e) => `${e.number} ${e.kind === 'note' ? e.note.title : `[${e.folder.name}]`}`)
  const note = (title: string, folderId = book) => createNote(doc, { title, folderId })
  return { doc, book, titles, note }
}

describe('notes read in order', () => {
  it('keeps the order the list had, then adds new notes at the end', () => {
    const { doc, book, titles, note } = setup()
    note('B')
    note('C')
    const a = note('A')
    updateNote(doc, a, { pinned: true })
    updateFolder(doc, book, { sort: 'title', sortReverse: true })
    setOrdered(doc, book, true)
    expect(titles()).toEqual(['1 A', '2 C', '3 B']) // pinned first, then Z to A
    note('D')
    expect(titles().at(-1)).toBe('4 D')
    expect(listFolders(doc)[0]).toMatchObject({ ordered: true, sort: 'manual', sortReverse: false })
    // a pin doesn't move it any more
    updateNote(doc, a, { pinned: false })
    expect(titles()[0]).toBe('1 A')
  })

  it('reads subfolders as parts, before the notes beside them', () => {
    const { doc, book, titles, note } = setup()
    setOrdered(doc, book, true)
    note('End')
    const one = createFolder(doc, { name: 'One', parentId: book })
    const two = createFolder(doc, { name: 'Two', parentId: book })
    note('1a', one)
    note('1b', one)
    note('2a', two)
    expect(titles()).toEqual(['1 [One]', '1.1 1a', '1.2 1b', '2 [Two]', '2.1 2a', '3 End'])
    expect(orderedBy(listFolders(doc), two)?.id).toBe(book)
    // a locked part is listed, without what's in it
    expect(readingOrder(listFolders(doc), listNotes(doc), book, (id) => id === one).map((e) => e.number)).toEqual(['1', '2', '2.1', '3'])
    // the folder panel shows the parts in that order too, whatever sort one was given
    updateFolder(doc, book, { sort: 'title', sortReverse: true })
    expect(buildTree(listFolders(doc))[0].children.map((c) => c.folder.name)).toEqual(['One', 'Two'])
    trashFolder(doc, one)
    expect(titles()[0]).toBe('1 [Two]')
  })

  it('moves notes and parts', () => {
    const { doc, book, titles, note } = setup()
    setOrdered(doc, book, true)
    const [a, b, c, d] = ['a', 'b', 'c', 'd'].map((t) => note(t))
    placeNotes(doc, [c, d], book, a)
    expect(titles()).toEqual(['1 c', '2 d', '3 a', '4 b'])
    placeNotes(doc, [c], book, null)
    expect(titles()).toEqual(['1 d', '2 a', '3 b', '4 c'])
    expect(stepInOrder(doc, 'notes', a, -1)).toBe(true)
    expect(stepInOrder(doc, 'notes', a, -1)).toBe(false)
    expect(stepInOrder(doc, 'notes', b, 1)).toBe(true)
    expect(stepInOrder(doc, 'notes', b, 1)).toBe(false)
    expect(titles()).toEqual(['1 a', '2 d', '3 c', '4 b'])
    placeNotes(doc, [a], book, a)
    expect(titles()[0]).toBe('1 a')
    const p = createFolder(doc, { name: 'P', parentId: book })
    const q = createFolder(doc, { name: 'Q', parentId: book })
    expect(stepInOrder(doc, 'folders', q, -1)).toBe(true)
    expect(titles().slice(0, 2)).toEqual(['1 [Q]', '2 [P]'])
    moveNote(doc, a, p)
    expect(titles(p)).toEqual(['1 a'])
  })

  it('moves among the ones a list shows', () => {
    const doc = new Y.Doc()
    const [a, b, c] = ['a', 'b', 'c'].map((name) => createFolder(doc, { name, parentId: null }))
    const names = () => listFolders(doc).sort((x, y) => (x.order < y.order ? -1 : 1)).map((f) => f.name).join('')
    // (b isn't shown: a goes past c, not only past b)
    expect(stepInOrder(doc, 'folders', a, 1, [a, c])).toBe(true)
    expect(names()).toBe('bca')
    expect(stepInOrder(doc, 'folders', a, 1, [a, c])).toBe(false)
    expect(stepInOrder(doc, 'folders', b, 1)).toBe(true)
    expect(names()).toBe('cba')
  })

  it('still moves notes that got the same place on two devices', () => {
    const { doc, book, titles, note } = setup()
    setOrdered(doc, book, true)
    const ids = ['a', 'b', 'c'].map((t) => note(t))
    const same = getNotes(doc).get(ids[0])!.get('order')
    ids.forEach((id) => getNotes(doc).get(id)!.set('order', same))
    const [first, second] = titles().map((t) => t.slice(2))
    const id = listNotes(doc).find((n) => n.title === first)!.id
    stepInOrder(doc, 'notes', id, 1)
    expect(titles().map((t) => t.slice(2)).slice(0, 2)).toEqual([second, first])
  })

  it('puts everything back with undo, and leaves an inner folder in order alone', () => {
    const { doc, book, titles, note } = setup()
    const part = createFolder(doc, { name: 'Part', parentId: book })
    setOrdered(doc, part, true)
    note('c1', part)
    updateNote(doc, note('c2', part), { pinned: true })
    note('A')
    note('B')
    updateFolder(doc, book, { sort: 'title', sortReverse: true })
    const before = [listFolders(doc), listNotes(doc)]
    const undo = setOrdered(doc, book, true)
    expect(titles()).toEqual(['1 [Part]', '1.1 c1', '1.2 c2', '2 B', '3 A'])
    undo()
    expect([listFolders(doc), listNotes(doc)]).toEqual(before)
  })

  it('a folder moved in is read as its list showed it', () => {
    const { doc, book, titles, note } = setup()
    setOrdered(doc, book, true)
    const other = createFolder(doc, { name: 'Other' })
    for (const t of ['1st', '2nd', '3rd']) note(t, other)
    updateFolder(doc, other, { sort: 'title' })
    moveFolder(doc, other, book)
    expect(titles()).toEqual(['1 [Other]', '1.1 1st', '1.2 2nd', '1.3 3rd'])
  })

  it('leaves other folders as they are', () => {
    const { doc, book, note } = setup()
    note('a')
    const b = note('b')
    expect(orderedBy(listFolders(doc), book)).toBeNull()
    expect(listNotes(doc).sort((x, y) => (x.order < y.order ? -1 : 1))[0].id).toBe(b) // new ones on top
    setOrdered(doc, book, true)
    setOrdered(doc, book, false)
    expect(orderedBy(listFolders(doc), book)).toBeNull()
  })
})
