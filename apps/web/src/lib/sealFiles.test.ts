import * as Y from 'yjs'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { SEALED_FILE_MIME, getContent, getTranscripts, newFolderKey, noteFileIds } from '@nodaro/core'

// jsdom's Blob can't be read back (no arrayBuffer): Node's can
import { Blob as NodeBlob } from 'node:buffer'
globalThis.Blob = NodeBlob as unknown as typeof Blob

// the look for other notes using a file comes 2 seconds after the last one is sealed: sooner here
const realTimeout = globalThis.setTimeout
globalThis.setTimeout = ((fn: () => void, ms?: number) => realTimeout(fn, ms === 2000 ? 100 : ms)) as typeof setTimeout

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

const { addAttachment, attachmentBlob, checkDropsSoon, copyFiles, flushUploads, sealAttachment, setFileUse, unsealAttachment } = await import('./attachments')
const { setFolderKey } = await import('./folderKeys')
const { FileMove, FileSealer, unsealFiles } = await import('./sealFiles')

const text = async (b: Blob | null) => (b ? new TextDecoder().decode(new Uint8Array(await b.arrayBuffer())) : null)

/** the other readable notes on this device (see sync.ts), and whether they can be looked at */
let others: Y.Doc[] = []
let toSeal: Y.Doc[] = []
let canTell = true
const looks = vi.fn(async (ids: string[]) => {
  const by = (docs: Y.Doc[]) => new Set(docs.flatMap(noteFileIds).filter((id) => ids.includes(id)))
  return canTell ? { used: by(others), unsure: by(toSeal) } : null
})
setFileUse(looks)
type Drop = { id: string; replacedBy: string; check?: string }
const drops = () => JSON.parse(localStorage.getItem('nodaro:dropFiles') ?? '[]') as Drop[]
/** the look through the notes comes a moment after the last file */
const soon = { timeout: 6000 }
const noteWith = (...ids: string[]) => {
  const doc = new Y.Doc()
  getContent(doc).push(
    ids.map((id) => {
      const el = new Y.XmlElement('image')
      el.setAttribute('attachmentId', id)
      return el
    }),
  )
  return doc
}

describe('encrypted folders: files', () => {
  beforeEach(() => {
    blobs.clear()
    localStorage.clear()
    others = []
    toSeal = []
    canTell = true
    looks.mockClear()
  })

  it.each(['sealAttachment', 'FileMove'])('keeps a readable file another note still uses (%s)', async (how) => {
    const key = await newFolderKey()
    setFolderKey('s1', key)
    const shared = await addAttachment(new Blob(['shared'], { type: 'image/png' }), 's.png')
    const own = await addAttachment(new Blob(['own'], { type: 'image/png' }), 'o.png')
    others = [noteWith(shared)]
    if (how === 'FileMove') {
      const move = new FileMove({ folder: 's1', key })
      await move.copy(noteWith(shared, own))
      await move.finish()
    } else for (const id of [shared, own]) await sealAttachment(id, 's1', key)
    await vi.waitFor(() => expect(blobs.has(own)).toBe(false), soon)
    expect(await text(await attachmentBlob(shared))).toBe('shared')
    await vi.waitFor(() => expect(drops().map((d) => [d.id, d.check])).toEqual([[own, undefined]]))
    expect(looks).toHaveBeenCalledTimes(1) // once for both
    // its other note is encrypted too, later: now it goes
    others = []
    await sealAttachment(shared, 's1', key)
    await vi.waitFor(() => expect(blobs.has(shared)).toBe(false), soon)
  }, 15_000)

  it('keeps it while that can’t be told, also when the app is closed meanwhile, and uses one encrypted copy per folder', async () => {
    const key = await newFolderKey()
    setFolderKey('s2', key)
    const id = await addAttachment(new Blob(['shared'], { type: 'image/png' }), 's.png')
    canTell = false
    const sid = await sealAttachment(id, 's2', key)
    await vi.waitFor(() => expect(looks).toHaveBeenCalled(), soon)
    expect(blobs.has(id)).toBe(true)
    // a second note there, not sealed yet
    canTell = true
    toSeal = [noteWith(id)]
    setFileUse(looks) // (as when the app starts)
    await vi.waitFor(() => expect(looks).toHaveBeenCalledTimes(2), soon)
    expect(blobs.has(id)).toBe(true)
    expect(await sealAttachment(id, 's2', key)).toBe(sid)
    toSeal = []
    checkDropsSoon()
    await vi.waitFor(() => expect(blobs.has(id)).toBe(false), soon)
    expect(drops()).toEqual([{ id, replacedBy: sid }])
  }, 20_000)

  it('looks again when a second note’s file is sealed during a look', async () => {
    const key = await newFolderKey()
    setFolderKey('s4', key)
    const id = await addAttachment(new Blob(['shared']), 's')
    let answer = () => {}
    looks.mockImplementationOnce((ids) => new Promise((r) => (answer = () => r({ used: new Set(ids), unsure: new Set() }))))
    const sid = await sealAttachment(id, 's4', key)
    await vi.waitFor(() => expect(looks).toHaveBeenCalledTimes(1), soon)
    // the other note was readable when it was looked at, and is encrypted now
    expect(await sealAttachment(id, 's4', key)).toBe(sid)
    answer()
    await vi.waitFor(() => expect(blobs.has(id)).toBe(false), soon)
    expect(looks).toHaveBeenCalledTimes(2)
    expect(drops()).toEqual([{ id, replacedBy: sid }])
  })

  it('doesn’t send a readable file that went while the ones before it were sent', async () => {
    const key = await newFolderKey()
    setFolderKey('s5', key)
    const [first, id] = [await addAttachment(new Blob(['a video']), 'v'), await addAttachment(new Blob(['own']), 'o')]
    const { settings } = await import('./settings')
    const sent: string[] = []
    let go = () => {}
    vi.stubGlobal('fetch', async (url: string, o?: RequestInit) => {
      sent.push(`${o?.method ?? 'GET'} ${/attachments\/(\w+)/.exec(url)?.[1]}`)
      if (sent.length === 1) await new Promise<void>((r) => (go = r))
      return new Response('{}', { status: 200 })
    })
    settings.set({ serverUrl: 'http://server', token: 'x' })
    try {
      const round = flushUploads()
      await vi.waitFor(() => expect(sent).toEqual([`PUT ${first}`]))
      await sealAttachment(id, 's5', key)
      await vi.waitFor(() => expect(blobs.has(id)).toBe(false), soon)
      go()
      await round
      expect(sent).not.toContain(`PUT ${id}`)
    } finally {
      go()
      settings.set({ serverUrl: '', token: '' })
      vi.unstubAllGlobals()
    }
  })

  it('sends a readable file that was sealed only once another note is known to use it', async () => {
    const key = await newFolderKey()
    setFolderKey('s3', key)
    const [shared, own] = [await addAttachment(new Blob(['shared']), 's'), await addAttachment(new Blob(['own']), 'o')]
    const sealed = [await sealAttachment(shared, 's3', key), await sealAttachment(own, 's3', key)]
    const { settings } = await import('./settings')
    const sent: string[] = []
    vi.stubGlobal('fetch', async (url: string, o?: RequestInit) => {
      sent.push(`${o?.method ?? 'GET'} ${/attachments\/(\w+)/.exec(url)?.[1]}`)
      return new Response('{}', { status: 200 })
    })
    settings.set({ serverUrl: 'http://server', token: 'x' })
    try {
      await flushUploads()
      expect(sent.sort()).toEqual(sealed.map((id) => `PUT ${id}`).sort())
      others = [noteWith(shared)]
      await vi.waitFor(() => expect(sent).toContain(`DELETE ${own}`), soon)
      expect(sent).toContain(`PUT ${shared}`)
      expect(sent).not.toContain(`PUT ${own}`)
      expect(sent).not.toContain(`DELETE ${shared}`)
    } finally {
      settings.set({ serverUrl: '', token: '' })
      vi.unstubAllGlobals()
    }
  }, 15_000)

  it('seals a readable file under a new id, opens it only while unlocked, and makes it readable again', async () => {
    const key = await newFolderKey()
    setFolderKey('f1', key)
    const id = await addAttachment(new Blob(['holiday photo'], { type: 'image/jpeg' }), 'beach.jpg')
    const sid = await sealAttachment(id, 'f1', key)
    expect(sid).toBeTruthy()
    expect(sid).not.toBe(id)
    // the readable copy is gone from this device, and queued to go from the server
    await vi.waitFor(() => expect(blobs.has(id)).toBe(false), soon)
    expect(blobs.get(sid!)!.blob.type).toBe(SEALED_FILE_MIME)
    expect(await text(blobs.get(sid!)!.blob)).not.toContain('holiday')
    expect(drops()).toEqual([{ id, replacedBy: sid }])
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
    await vi.waitFor(() => expect(pics.some((id) => blobs.has(id))).toBe(false), soon)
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
    await vi.waitFor(() => expect(drops().length).toBeGreaterThan(2), { interval: 1 })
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
    await vi.waitFor(() => expect(blobs.has(plain)).toBe(false), soon) // readable, and sealed now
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
