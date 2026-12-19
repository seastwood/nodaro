import * as Y from 'yjs'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { SEALED_FILE_MIME, getContent, getTranscripts, newFolderKey, noteFileIds } from '@nodaro/core'

// jsdom's Blob can't be read back (no arrayBuffer): Node's can
import { Blob as NodeBlob } from 'node:buffer'
globalThis.Blob = NodeBlob as unknown as typeof Blob

// this device's file store, in memory
const blobs = new Map<string, { id: string; blob: Blob; name: string; uploaded: boolean; created?: number }>()
vi.mock('./db', () => ({
  metaDb: async () => ({
    get: async (_s: string, id: string) => blobs.get(id),
    getAll: async () => [...blobs.values()],
    put: async (_s: string, v: { id: string; blob: Blob; name: string; uploaded: boolean }) => void blobs.set(v.id, v),
    delete: async (_s: string, id: string) => void blobs.delete(id),
  }),
}))

const { addAttachment, attachmentBlob, sealAttachment, unsealAttachment } = await import('./attachments')
const { setFolderKey } = await import('./folderKeys')
const { FileSealer } = await import('./sealFiles')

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
})
