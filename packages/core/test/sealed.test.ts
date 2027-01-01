import * as Y from 'yjs'
import { describe, expect, it } from 'vitest'
import {
  SealedNote,
  extractNote,
  getContent,
  getSealed,
  getTranscripts,
  hasPlainContent,
  newFolderKey,
  openMeta,
  fileNoteOf,
  sealMeta,
  sealedBy,
  resealNote,
  unsealNote,
  unwrapFolderKey,
  wrapFolderKey,
} from '../src'

const para = (text: string) => {
  const p = new Y.XmlElement('paragraph')
  p.insert(0, [new Y.XmlText(text)])
  return p
}
const write = (doc: Y.Doc, text: string) => getContent(doc).push([para(text)])
const text = (doc: Y.Doc) => extractNote(doc).text
/** the stored note as the server sees it */
const serverBytes = (doc: Y.Doc) => new TextDecoder('latin1').decode(Y.encodeStateAsUpdate(doc))

/** two stored docs kept in step, like two devices through the server */
function link(a: Y.Doc, b: Y.Doc) {
  a.on('update', (u: Uint8Array, origin: unknown) => origin !== b && Y.applyUpdate(b, u, a))
  b.on('update', (u: Uint8Array, origin: unknown) => origin !== a && Y.applyUpdate(a, u, b))
  Y.applyUpdate(b, Y.encodeStateAsUpdate(a), a)
  Y.applyUpdate(a, Y.encodeStateAsUpdate(b), b)
}
const settle = () => new Promise((r) => setTimeout(r, 30))

function device(stored: Y.Doc, key: CryptoKey) {
  const open = new Y.Doc()
  const s = new SealedNote(stored, open, key, 'folder1', 'note1')
  s.delayMs = 0
  return { open, s }
}

describe('encrypted folders', () => {
  it('wraps the folder key with the password', async () => {
    const key = await newFolderKey()
    const seal = await wrapFolderKey(key, 'hunter22', 1000)
    expect(await unwrapFolderKey(seal, 'wrong')).toBeNull()
    const back = await unwrapFolderKey(seal, 'hunter22')
    expect(back).not.toBeNull()
    const sealed = await sealMeta(key, 'folder1', 'n', { title: 'Secret', snippet: '', tags: ['x'], links: [], due: [] })
    expect((await openMeta(back!, 'n', sealed))?.title).toBe('Secret')
    // bound to its note
    expect(await openMeta(back!, 'other', sealed)).toBeNull()
  })

  it('knows whether all that is stored was read', async () => {
    const key = await newFolderKey()
    const first = device(new Y.Doc(), key)
    write(first.open, 'secret')
    await first.s.ready
    await first.s.flush()
    // empty here until the pieces arrive; then read by the time it says so
    const late = device(new Y.Doc(), key)
    expect(await late.s.caughtUp()).toBe(true)
    Y.applyUpdate(late.s.stored, Y.encodeStateAsUpdate(first.s.stored))
    expect(await late.s.caughtUp()).toBe(true)
    expect(text(late.open)).toContain('secret')
    // a piece that can't be opened, or a closed note: not known
    expect(await device(first.s.stored, await newFolderKey()).s.caughtUp()).toBe(false)
    await late.s.destroy()
    expect(await late.s.caughtUp()).toBe(false)
  })

  it('syncs edits between devices as sealed pieces only', async () => {
    const key = await newFolderKey()
    const sa = new Y.Doc()
    const sb = new Y.Doc()
    link(sa, sb)
    const a = device(sa, key)
    const b = device(sb, key)
    await Promise.all([a.s.ready, b.s.ready])
    write(a.open, 'the launch code is 1234')
    await a.s.flush()
    await settle()
    expect(text(b.open)).toContain('launch code is 1234')
    write(b.open, 'and a reply')
    await b.s.flush()
    await settle()
    expect(text(a.open)).toContain('and a reply')
    expect(sealedBy(sa)).toBe('folder1')
    expect(serverBytes(sa)).not.toContain('launch code')
    expect(serverBytes(sa)).not.toContain('reply')
    expect(hasPlainContent(sa)).toBe(false)
  })

  it('a device without the key gets nothing readable', async () => {
    const key = await newFolderKey()
    const other = await newFolderKey()
    const stored = new Y.Doc()
    const a = device(stored, key)
    await a.s.ready
    write(a.open, 'private')
    await a.s.flush()
    const copy = new Y.Doc()
    Y.applyUpdate(copy, Y.encodeStateAsUpdate(stored))
    const c = device(copy, other)
    await c.s.ready
    expect(text(c.open)).toBe('')
    expect(c.s.unreadableCount).toBe(1)
  })

  it('moves a readable note in, once, even when two devices do it at once', async () => {
    const key = await newFolderKey()
    const plain = new Y.Doc()
    write(plain, 'shopping list')
    getTranscripts(plain).set('att:x', 'words from a photo')
    const sa = new Y.Doc()
    const sb = new Y.Doc()
    Y.applyUpdate(sa, Y.encodeStateAsUpdate(plain))
    Y.applyUpdate(sb, Y.encodeStateAsUpdate(plain))
    const a = device(sa, key)
    const b = device(sb, key)
    await Promise.all([a.s.ready, b.s.ready])
    link(sa, sb)
    await settle()
    expect(text(a.open).match(/shopping list/g)).toHaveLength(1)
    expect(text(b.open).match(/shopping list/g)).toHaveLength(1)
    expect(getTranscripts(a.open).get('att:x')).toBe('words from a photo')
    expect(hasPlainContent(sa)).toBe(false)
    expect(serverBytes(sa)).not.toContain('shopping')
    expect(serverBytes(sa)).not.toContain('photo')
  })

  it('moves in content written into the stored note later (the server, an older app)', async () => {
    const key = await newFolderKey()
    const stored = new Y.Doc()
    const a = device(stored, key)
    await a.s.ready
    write(stored, 'from the server')
    await settle()
    await a.s.flush()
    await settle()
    expect(text(a.open)).toContain('from the server')
    expect(hasPlainContent(stored)).toBe(false)
  })

  it('compacts many pieces into one, and a new device still reads it all', async () => {
    const key = await newFolderKey()
    const stored = new Y.Doc()
    const a = device(stored, key)
    a.s.compactAt = 10
    await a.s.ready
    for (let i = 0; i < 25; i++) {
      write(a.open, `line ${i}`)
      await a.s.flush()
    }
    expect(getSealed(stored).length).toBeLessThan(10)
    const copy = new Y.Doc()
    Y.applyUpdate(copy, Y.encodeStateAsUpdate(stored))
    const c = device(copy, key)
    await c.s.ready
    for (let i = 0; i < 25; i++) expect(text(c.open)).toContain(`line ${i}`)
    await a.s.compact()
    expect(getSealed(stored).length).toBe(1)
  })

  it('turns back into a readable note', async () => {
    const key = await newFolderKey()
    const plain = new Y.Doc()
    write(plain, 'first')
    const stored = new Y.Doc()
    Y.applyUpdate(stored, Y.encodeStateAsUpdate(plain))
    const a = device(stored, key)
    await a.s.ready
    write(a.open, 'second')
    await a.s.destroy()
    expect(text(stored)).toBe('')
    expect(await unsealNote(stored, await newFolderKey(), 'note1')).toBe(false)
    expect(await unsealNote(stored, key, 'note1')).toBe(true)
    expect(text(stored)).toContain('first')
    expect(text(stored)).toContain('second')
    expect(sealedBy(stored)).toBeNull()
    expect(getSealed(stored).length).toBe(0)
  })
  it('moves under another folder’s key', async () => {
    const k1 = await newFolderKey()
    const k2 = await newFolderKey()
    const stored = new Y.Doc()
    const a = device(stored, k1)
    await a.s.ready
    write(a.open, 'moved along')
    await a.s.destroy()
    expect(await resealNote(stored, k2, k2, 'folder2', 'note1')).toBe(false)
    expect(await resealNote(stored, k1, k2, 'folder2', 'note1')).toBe(true)
    expect(sealedBy(stored)).toBe('folder2')
    const open = new Y.Doc()
    const b = new SealedNote(stored, open, k2, 'folder2', 'note1')
    await b.ready
    expect(text(open)).toContain('moved along')
    expect(b.unreadableCount).toBe(0)
  })
})

describe('a note’s files as it is converted', async () => {
  const { noteFileIds, openStored } = await import('../src')
  const sealedWithPicture = async (key: CryptoKey) => {
    const stored = new Y.Doc()
    const a = device(stored, key)
    await a.s.ready
    const img = new Y.XmlElement('image')
    img.setAttribute('attachmentId', 'old1')
    getContent(a.open).push([img])
    getTranscripts(a.open).set('att:old1', 'a beach')
    await a.s.destroy()
    return stored
  }
  it('points at the copies in the same step, or changes nothing', async () => {
    const key = await newFolderKey()
    const stored = await sealedWithPicture(key)
    const before = Y.encodeStateAsUpdate(stored)
    expect(await unsealNote(stored, key, 'note1', () => null)).toBe(false)
    expect(Y.encodeStateAsUpdate(stored)).toEqual(before)
    expect(await unsealNote(stored, key, 'note1', (ids) => new Map(ids.map((id) => [id, 'new1'])))).toBe(true)
    expect(noteFileIds(stored)).toEqual(['new1'])
    expect(getTranscripts(stored).get('att:new1')).toBe('a beach')
  })
  it('also from one encrypted folder to another', async () => {
    const k1 = await newFolderKey()
    const k2 = await newFolderKey()
    const stored = await sealedWithPicture(k1)
    expect(await resealNote(stored, k1, k2, 'folder2', 'note1', () => null)).toBe(false)
    expect(sealedBy(stored)).toBe('folder1')
    expect(await resealNote(stored, k1, k2, 'folder2', 'note1', () => new Map([['old1', 'new1']]))).toBe(true)
    expect(noteFileIds((await openStored(stored, k2, 'note1'))!)).toEqual(['new1'])
    expect(await openStored(stored, k1, 'note1')).toBeNull()
  })
})

describe('encrypted files', async () => {
  const { sealFile, openFile, sealedFileFolder, noteFileIds, replaceFileId, replaceFileIds } = await import('../src')

  it('seals a file with its type and name, bound to its id and key', async () => {
    const key = await newFolderKey()
    const other = await newFolderKey()
    const bytes = new TextEncoder().encode('secret photo bytes')
    const sealed = await sealFile(key, 'folder1', 'att1', bytes, 'image/png', 'beach.png')
    expect(sealedFileFolder(sealed)).toBe('folder1')
    expect(sealedFileFolder(bytes)).toBeNull()
    expect(new TextDecoder('latin1').decode(sealed)).not.toContain('secret')
    expect(new TextDecoder('latin1').decode(sealed)).not.toContain('beach')
    const back = await openFile(key, 'att1', sealed)
    expect(back?.mime).toBe('image/png')
    expect(back?.name).toBe('beach.png')
    expect(new TextDecoder().decode(back!.bytes)).toBe('secret photo bytes')
    expect(await openFile(key, 'att2', sealed)).toBeNull()
    expect(await openFile(other, 'att1', sealed)).toBeNull()
    expect(await openFile(key, 'att1', bytes)).toBeNull()
  })

  it('finds and re-points a note’s files, with what is kept with them', () => {
    const doc = new Y.Doc()
    const img = new Y.XmlElement('image')
    img.setAttribute('attachmentId', 'old1')
    const model = new Y.XmlElement('model3d')
    model.setAttribute('png', 'old2')
    model.setAttribute('versions', JSON.stringify([{ glb: 'g1', png: 'old2' }]))
    getContent(doc).push([img, model, para('hi')])
    getTranscripts(doc).set('att:old1', 'what was said')
    getTranscripts(doc).set('timing:att:old1', '[]')
    expect(noteFileIds(doc).sort()).toEqual(['g1', 'old1', 'old2'])
    replaceFileId(doc, 'old1', 'new1')
    replaceFileId(doc, 'old2', 'new2')
    expect(noteFileIds(doc).sort()).toEqual(['g1', 'new1', 'new2'])
    expect(getTranscripts(doc).get('att:new1')).toBe('what was said')
    expect(getTranscripts(doc).get('timing:att:new1')).toBe('[]')
    expect(getTranscripts(doc).has('att:old1')).toBe(false)
  })

  it('finds and re-points the pictures on flash cards, leaving the rest of the deck alone', () => {
    const doc = new Y.Doc()
    const deck = new Y.XmlElement('flashcards')
    const cards = [
      { id: 'c1', front: 'pic00001', back: 'b', box: 2, due: 5, frontImgs: ['pic00001', 'pic00002'], extra: 'kept' },
      { id: 'c2', front: 'q', back: '', backImgs: ['pic00001'] },
      { id: 'c3', front: 'no', back: 'pictures' },
    ]
    deck.setAttribute('cards', JSON.stringify(cards))
    const broken = new Y.XmlElement('flashcards')
    broken.setAttribute('cards', '[{')
    getContent(doc).push([deck, broken])
    expect(noteFileIds(doc)).toEqual(['pic00001', 'pic00002'])
    let updates = 0
    doc.on('update', () => updates++)
    replaceFileIds(doc, new Map([['pic00001', 'new00001'], ['pic00002', 'new00002']]))
    expect(updates).toBe(1)
    expect(JSON.parse(deck.getAttribute('cards')!)).toEqual([
      { ...cards[0], frontImgs: ['new00001', 'new00002'] },
      { ...cards[1], backImgs: ['new00001'] },
      cards[2],
    ])
    // nothing to change: nothing written
    replaceFileIds(doc, new Map([['pic00001', 'other001']]))
    expect(updates).toBe(1)
    expect(broken.getAttribute('cards')).toBe('[{')
  })
})

describe('the file a note was made from', () => {
  const note = (line: string, kind: string, attrs: Record<string, unknown>) => {
    const doc = new Y.Doc()
    const p = new Y.XmlElement('paragraph')
    p.insert(0, [new Y.XmlText(line)])
    const b = new Y.XmlElement(kind)
    for (const [k, v] of Object.entries({ attachmentId: 'a1', ...attrs })) b.setAttribute(k, v as string)
    getContent(doc).insert(0, [p, b])
    return fileNoteOf(doc)
  }
  it('is read from its block when the first line is its name', () => {
    expect(note('tax.pdf', 'file', { name: 'tax.pdf', mime: 'application/pdf', size: 7 })).toEqual({ name: 'tax.pdf', mime: 'application/pdf', size: 7 })
    expect(note('cat.JPG', 'image', { alt: 'cat' })).toEqual({ name: 'cat.JPG', mime: 'image/jpeg', size: 0 })
    expect(note('Taxes', 'file', { name: 'tax.pdf' })).toBeNull()
    expect(note('My cat', 'image', { alt: 'cat' })).toBeNull()
    expect(fileNoteOf(new Y.Doc())).toBeNull()
  })
})

describe('flash cards made from a file in the note', () => {
  it('still name it once it has another id, without the deck counting as having it', async () => {
    const { noteFileIds, replaceFileIds } = await import('../src')
    const doc = new Y.Doc()
    const deck = new Y.XmlElement('flashcards')
    deck.setAttribute('cards', JSON.stringify([{ id: '1', front: 'a', back: 'b', src: { noteId: 'note00000001', file: 'oldfile00001' } }]))
    getContent(doc).insert(0, [deck])
    expect(noteFileIds(doc)).toEqual([])
    replaceFileIds(doc, new Map([['oldfile00001', 'newfile00001']]))
    expect(JSON.parse(String(deck.getAttribute('cards')))[0].src.file).toBe('newfile00001')
  })
})
