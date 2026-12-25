import * as Y from 'yjs'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { SEALED_FILE_MIME, getContent, getTranscripts, newFolderKey, noteFileIds } from '@nodaro/core'

// jsdom's Blob can't be read back (no arrayBuffer): Node's can
import { Blob as NodeBlob } from 'node:buffer'
globalThis.Blob = NodeBlob as unknown as typeof Blob

// this device's file store, in memory
const blobs = new Map<string, { id: string; blob: Blob; name: string; uploaded: boolean; created?: number; pending?: boolean }>()
vi.mock('./db', () => ({
  metaDb: async () => ({
    get: async (_s: string, id: string) => blobs.get(id),
    getAll: async () => [...blobs.values()],
    put: async (_s: string, v: { id: string; blob: Blob; name: string; uploaded: boolean }) => void blobs.set(v.id, v),
    delete: async (_s: string, id: string) => void blobs.delete(id),
  }),
}))

const { addAttachment, attachmentBlob, copyFiles, sealAttachment, unsealAttachment } = await import('./attachments')
const { setFolderKey } = await import('./folderKeys')
const { FileMove, FileSealer, unsealFiles } = await import('./sealFiles')

const text = async (b: Blob | null) => (b ? new TextDecoder().decode(new Uint8Array(await b.arrayBuffer())) : null)

describe('encrypted folders: files', () => {
  beforeEach(() => {
    blobs.clear()
    localStorage.clear()
  })

  it('seals a readable file under a new id, opens it only while unlocked, and makes it readable again', async () => {
    const key = await newFolderKey()
    setFolderKey('f1', key)
    const id = await addAttachment(new Blob(['holiday photo'], { type: 'image/jpeg' }), 'beach.jpg')
    const sid = await sealAttachment(id, 'f1', key)
    expect(sid).toBeTruthy()
    expect(sid).not.toBe(id)
    // the readable copy is gone from this device, and queued to go from the server
    expect(blobs.has(id)).toBe(false)
    expect(blobs.get(sid!)!.blob.type).toBe(SEALED_FILE_MIME)
    expect(await text(blobs.get(sid!)!.blob)).not.toContain('holiday')
    expect(JSON.parse(localStorage.getItem('nodaro:dropFiles')!)).toEqual([{ id, replacedBy: sid }])
    // already sealed: left as it is
    expect(await sealAttachment(sid!, 'f1', key)).toBe(sid)
    const open = await attachmentBlob(sid!)
    expect(open?.type).toBe('image/jpeg')
    expect(await text(open)).toBe('holiday photo')
    // made readable again
    const pid = await unsealAttachment(sid!)
    expect(pid).not.toBe(sid)
    expect(await text(blobs.get(pid!)!.blob)).toBe('holiday photo')
    expect(blobs.get(pid!)!.name).toBe('beach.jpg')
    // locked: nothing to show
    setFolderKey('f1', null)
    expect(await attachmentBlob(sid!)).toBeNull()
  })

  it('points an open encrypted note at sealed copies of its files', async () => {
    const key = await newFolderKey()
    setFolderKey('f2', key)
    const id = await addAttachment(new Blob(['a recording'], { type: 'audio/webm' }), 'talk.webm')
    const doc = new Y.Doc()
    const audio = new Y.XmlElement('audio')
    audio.setAttribute('attachmentId', id)
    getContent(doc).push([audio])
    getTranscripts(doc).set(`att:${id}`, 'what was said')
    const sealer = new FileSealer(doc, 'f2')
    await vi.waitFor(() => expect(noteFileIds(doc)[0]).not.toBe(id))
    const sid = noteFileIds(doc)[0]
    expect(blobs.get(sid)!.blob.type).toBe(SEALED_FILE_MIME)
    expect(getTranscripts(doc).get(`att:${sid}`)).toBe('what was said')
    expect(await text(await attachmentBlob(sid))).toBe('a recording')
    sealer.destroy()
  })

  const deckWith = (doc: Y.Doc, pics: string[]) => {
    const deck = new Y.XmlElement('flashcards')
    deck.setAttribute('cards', JSON.stringify(pics.map((id, i) => ({ id: `c${i}`, front: `q${i}`, back: 'a', [i % 2 ? 'backImgs' : 'frontImgs']: [id] }))))
    getContent(doc).push([deck])
  }

  it('seals the pictures on flash cards, and makes them readable again', async () => {
    const key = await newFolderKey()
    setFolderKey('f3', key)
    const pics: string[] = []
    for (let i = 0; i < 30; i++) pics.push(await addAttachment(new Blob([`picture ${i}`], { type: 'image/png' }), `${i}.png`))
    const doc = new Y.Doc()
    deckWith(doc, pics)
    let updates = 0
    doc.on('update', () => updates++)
    const sealer = new FileSealer(doc, 'f3')
    await vi.waitFor(() => expect(noteFileIds(doc).some((id) => pics.includes(id))).toBe(false))
    const sealed = noteFileIds(doc)
    expect(sealed).toHaveLength(30)
    expect(sealed.every((id) => blobs.get(id)!.blob.type === SEALED_FILE_MIME)).toBe(true)
    expect(pics.some((id) => blobs.has(id))).toBe(false)
    expect(await text(await attachmentBlob(sealed[29]))).toBe('picture 29')
    // the deck is written a few times, not once per picture
    expect(updates).toBeLessThan(10)
    sealer.destroy()
    await unsealFiles(doc)
    const open = noteFileIds(doc)
    expect(open).toHaveLength(30)
    expect(await text(blobs.get(open[29])!.blob)).toBe('picture 29')
  })

  it('points the note at the copies made so far when it closes midway', async () => {
    const key = await newFolderKey()
    setFolderKey('f4', key)
    const pics: string[] = []
    for (let i = 0; i < 10; i++) pics.push(await addAttachment(new Blob([`picture ${i}`], { type: 'image/png' }), `${i}.png`))
    const doc = new Y.Doc()
    deckWith(doc, pics)
    const sealer = new FileSealer(doc, 'f4')
    await vi.waitFor(() => expect(blobs.has(pics[2])).toBe(false), { interval: 1 })
    sealer.destroy()
    expect(noteFileIds(doc).slice(0, 2).some((id) => pics.includes(id))).toBe(false)
  })

  it('takes a note’s files along to another key, or out, leaving the originals', async () => {
    const [k1, k2] = [await newFolderKey(), await newFolderKey()]
    setFolderKey('m1', k1)
    const sid = (await sealAttachment(await addAttachment(new Blob(['a cat'], { type: 'image/png' }), 'cat.png'), 'm1', k1))!
    const plain = await addAttachment(new Blob(['just added'], { type: 'image/png' }), 'new.png')
    const doc = new Y.Doc()
    deckWith(doc, [sid, plain, 'nowhere1'])
    const move = new FileMove({ folder: 'm2', key: k2 })
    expect(move.files([sid])).toBeNull() // not copied yet
    expect(await move.copy(doc)).toBe(true)
    expect(noteFileIds(doc)).toEqual([sid, plain, 'nowhere1']) // the note is left alone
    expect([...blobs.values()].filter((b) => b.pending)).toHaveLength(2) // nor sent before it points at them
    const to = move.files([sid, plain, 'nowhere1'])!
    expect(move.missing).toEqual(['nowhere1'])
    expect(to.has('nowhere1')).toBe(false)
    await move.finish()
    expect([...blobs.values()].some((b) => b.pending)).toBe(false)
    expect(blobs.has(sid)).toBe(true)
    expect(blobs.has(plain)).toBe(false) // readable, and sealed now
    setFolderKey('m1', null)
    setFolderKey('m2', k2)
    expect(await text(await attachmentBlob(to.get(sid)!))).toBe('a cat')
    expect(await text(await attachmentBlob(to.get(plain)!))).toBe('just added')
    // out of it, and given up: only the copies made go
    const out = await copyFiles([to.get(sid)!, sid], null)
    expect(out.failed.get(sid)).toBe('locked')
    expect(await text(blobs.get(out.made[0])!.blob)).toBe('a cat')
    const back = new FileMove(null)
    const n = blobs.size
    await back.copy(doc)
    expect(back.failed.has(plain)).toBe(false) // sealed here before, with no server to ask: its sealed copy is known
    await back.cancel()
    expect(blobs.size).toBe(n)
    expect(blobs.has(sid)).toBe(true)
  })

  it('makes no copies while one of the files can’t be reached', async () => {
    const key = await newFolderKey()
    setFolderKey('m3', key)
    const sid = (await sealAttachment(await addAttachment(new Blob(['here'], { type: 'image/png' }), 'a.png'), 'm3', key))!
    const { settings } = await import('./settings')
    settings.set({ serverUrl: 'http://server', token: 'x' })
    const answer = vi.fn(async (): Promise<Response> => new Response('', { status: 503 }))
    vi.stubGlobal('fetch', answer)
    try {
      const n = blobs.size
      const made = await copyFiles([sid, 'faraway1'], null)
      expect(made.failed.get('faraway1')).toBe('later')
      expect([made.made, made.copies.size, blobs.size]).toEqual([[], 0, n])
      // gone, but whether a sealed copy replaced it can't be asked
      answer.mockImplementation((async (url: string) => new Response('', { status: url.endsWith('/replaced') ? 502 : 404 })) as never)
      expect((await copyFiles(['faraway1'], null)).failed.get('faraway1')).toBe('later')
      answer.mockImplementation(async () => new Response('', { status: 404 }))
      const then = await copyFiles([sid, 'faraway1'], null)
      expect(then.failed.get('faraway1')).toBe('missing')
      expect(then.copies.has(sid)).toBe(true)
    } finally {
      settings.set({ serverUrl: '', token: '' })
      vi.unstubAllGlobals()
    }
  })
})
