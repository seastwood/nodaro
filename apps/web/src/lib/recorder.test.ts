import * as Y from 'yjs'
import { Blob as NodeBlob } from 'node:buffer'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { SEALED_FILE_MIME, createFolder, createNote, getContent, newFolderKey, noteDocName, updateFolder } from '@nodaro/core'
globalThis.Blob = NodeBlob as unknown as typeof Blob

/** One note, its document, the files kept, and the iPhone's recorder. */
const fake = vi.hoisted(() => ({
  ws: null as unknown as Y.Doc,
  doc: null as unknown as Y.Doc,
  vault: '',
  keyHere: (): boolean => false,
  blobs: new Map<string, { id: string; blob: Blob; name: string; uploaded?: boolean }>(),
  native: false,
  full: false,
  removed: [] as string[],
  toasts: [] as string[],
  meetings: 0,
}))
vi.mock('./sync', () => ({
  sync: {
    get workspace() {
      return { doc: fake.ws, loaded: Promise.resolve() }
    },
    modeFor: () => (fake.vault ? { kind: 'sealed', folder: fake.vault, unlocked: fake.keyHere() } : { kind: 'plain' }),
    open: () => ({
      handle: { doc: fake.doc, loaded: Promise.resolve(), mode: { kind: fake.vault ? 'sealed' : 'plain' }, sealed: fake.vault && fake.keyHere() ? {} : null, retired: false },
      close: () => {},
    }),
  },
}))
vi.mock('./db', () => ({
  metaDb: async () => ({
    get: async (_s: string, id: string) => fake.blobs.get(id),
    getAll: async () => [...fake.blobs.values()],
    put: async (_s: string, v: { id: string; blob: Blob; name: string; uploaded?: boolean }) => {
      if (fake.full) throw new Error('disk full')
      fake.blobs.set(v.id, v)
    },
    delete: async (_s: string, id: string) => void fake.blobs.delete(id),
  }),
}))
vi.mock('./settings', async (orig) => ({ ...(await orig<object>()), isSyncConfigured: () => false }))
vi.mock('./toast', () => ({ showToast: (t: string) => fake.toasts.push(t) }))
vi.mock('./meeting', () => ({ writeMeetingNotes: async () => void fake.meetings++ }))
vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => fake.native, isPluginAvailable: () => true, convertFileSrc: (p: string) => p },
  registerPlugin: () => ({
    start: async () => ({ startedAt: 1000 }),
    stop: async () => ({ path: '/tmp/r.m4a', startedAt: 1000, endedAt: 61_000, mime: 'audio/mp4' }),
    status: async () => ({ recording: true, startedAt: 1000 }),
    remove: async (o: { path: string }) => void fake.removed.push(o.path),
    addListener: async () => ({}),
  }),
}))
class FakeRecorder extends EventTarget {
  static isTypeSupported = () => true
  state = 'inactive'
  mimeType = 'audio/webm'
  ondataavailable: ((e: { data: Blob }) => void) | null = null
  start() {
    this.state = 'recording'
  }
  stop() {
    this.ondataavailable?.({ data: new Blob(['spoken secret']) })
    this.state = 'inactive'
    this.dispatchEvent(new Event('stop'))
  }
}
vi.stubGlobal('MediaRecorder', FakeRecorder)
Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia: async () => ({ getTracks: () => [] }) }, configurable: true })
vi.stubGlobal('fetch', async () => new Response('spoken secret'))

const { setFolderKey, clearFolderKeys, folderKey } = await import('./folderKeys')
const { addWaitingRecordings, recorder, resumeRecording, startRecording, stopRecording } = await import('./recorder')

const inNote = () => (getContent(fake.doc).toString().match(/<audio /g) ?? []).length
const kept = async () => Promise.all([...fake.blobs.values()].map(async (b) => ({ type: b.blob.type, name: b.name, text: Buffer.from(await b.blob.arrayBuffer()).toString('latin1') })))
let note = ''
let key: CryptoKey

beforeEach(async () => {
  fake.ws = new Y.Doc()
  fake.doc = new Y.Doc()
  fake.blobs.clear()
  Object.assign(fake, { native: false, full: false, removed: [], toasts: [], meetings: 0, vault: '' })
  localStorage.clear()
  clearFolderKeys()
  recorder.set({ active: null, saving: false })
  const vault = createFolder(fake.ws, { name: 'Vault' })
  updateFolder(fake.ws, vault, { lock: { salt: '', hash: '', iter: 1, seal: { v: 1, salt: '', iter: 1, iv: '', key: '' } } })
  note = createNote(fake.ws, { folderId: vault })
  fake.vault = vault
  fake.keyHere = () => Boolean(folderKey(vault))
  key = await newFolderKey()
})
const unlock = () => setFolderKey(fake.vault, key)

describe('recording', () => {
  it('in an ordinary note is kept as it is', async () => {
    fake.vault = ''
    await startRecording(note, { meeting: true })
    await stopRecording()
    expect(await kept()).toMatchObject([{ text: 'spoken secret' }])
    expect(inNote()).toBe(1)
    expect(fake.meetings).toBe(1)
  })
  it('in an encrypted note is sealed before it is kept', async () => {
    unlock()
    await startRecording(note)
    await stopRecording()
    const [f] = await kept()
    expect(f).toMatchObject({ type: SEALED_FILE_MIME, name: '' })
    expect(f.text).not.toContain('secret')
    expect(inNote()).toBe(1)
  })
  it('doesn’t start in a locked folder', async () => {
    await expect(startRecording(note)).rejects.toThrow(/locked/)
    expect(recorder.get().active).toBeNull()
  })
  it('waits, sealed, when the folder locked meanwhile, and goes in once when it’s unlocked', async () => {
    unlock()
    await startRecording(note, { meeting: true })
    clearFolderKeys()
    await stopRecording(true)
    expect(await kept()).toMatchObject([{ type: SEALED_FILE_MIME }])
    expect(inNote()).toBe(0)
    expect(fake.toasts.join()).toMatch(/kept on this device, encrypted/)
    expect(fake.meetings).toBe(0)
    unlock()
    await vi.waitFor(() => expect(inNote()).toBe(1))
    await addWaitingRecordings()
    expect(inNote()).toBe(1)
    expect(fake.blobs.size).toBe(1)
  })
  it('on an iPhone that restarted the app: goes to the note it was started in, and it stays on the device until it can be sealed', async () => {
    fake.native = true
    unlock()
    await startRecording(note)
    // the app starts again: no key, another note open
    clearFolderKeys()
    recorder.set({ active: null })
    resumeRecording('othernote1')
    await vi.waitFor(() => expect(recorder.get().active?.noteId).toBe(note))
    // (a restart also forgets the key held for the recording)
    vi.resetModules()
    const again = await import('./recorder')
    again.recorder.set({ active: { noteId: note, startedAt: 1000 } })
    await again.stopRecording()
    // (kept in this device's file store, marked so it never goes up as it is)
    expect([...fake.blobs.values()]).toMatchObject([{ uploaded: true }])
    expect(fake.removed).toEqual(['/tmp/r.m4a'])
    const keys = await import('./folderKeys')
    fake.keyHere = () => Boolean(keys.folderKey(fake.vault))
    keys.setFolderKey(fake.vault, key)
    await vi.waitFor(() => expect(inNote()).toBe(1))
    expect(await kept()).toMatchObject([{ type: SEALED_FILE_MIME }])
  })
  it('stopped after a restart, its note deleted: still never kept as an ordinary file', async () => {
    fake.native = true
    vi.resetModules()
    const again = await import('./recorder')
    again.recorder.set({ active: { noteId: 'gone', startedAt: 1000, sealedIn: fake.vault } })
    await again.stopRecording()
    expect([...fake.blobs.values()]).toMatchObject([{ uploaded: true }])
  })
  it('that can’t be saved keeps the iPhone’s file, and goes in later', async () => {
    fake.native = true
    unlock()
    await startRecording(note)
    fake.full = true
    await stopRecording()
    expect(fake.removed).toEqual([])
    expect(fake.toasts.join()).toMatch(/kept on this device: disk full/)
    await addWaitingRecordings()
    expect(inNote()).toBe(0)
    fake.full = false
    await addWaitingRecordings()
    expect(inNote()).toBe(1)
    expect(fake.removed).toEqual(['/tmp/r.m4a'])
  })
})
