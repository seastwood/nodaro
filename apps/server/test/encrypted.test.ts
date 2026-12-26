import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import * as Y from 'yjs'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { SealedNote, WORKSPACE_DOC, createNote, getContent, getNotes, newFolderKey, noteDocName } from '@nodaro/core'
import { loadConfig } from '../src/config'
import { createApp, type App } from '../src/app'
import { maybeSnapshot } from '../src/versions'
import { saveTurn } from '../src/askHistory'
import { EncryptedNoteError } from '../src/sync'

let app: App
let dir: string

beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-encrypted-'))
  app = createApp(loadConfig({ NODARO_TOKEN: 'test-token-0123456789abcdef', NODARO_DATA_DIR: dir }), { backups: false })
})
afterAll(async () => {
  await app.close()
  fs.rmSync(dir, { recursive: true, force: true })
})

describe('an encrypted note on the server', () => {
  it('forgets what it knew while the note was readable, and refuses to write into it', async () => {
    const id = 'encr00000000001'
    const name = noteDocName(id)
    const doc = new Y.Doc()
    const p = new Y.XmlElement('paragraph')
    p.insert(0, [new Y.XmlText('bank pin 9911')])
    getContent(doc).push([p])
    app.store.saveDocument(name, Y.encodeStateAsUpdate(doc))
    app.sync.indexNote(id, doc)
    maybeSnapshot(app.store, name, doc)
    expect(app.store.search('bank').map((h) => h.noteId)).toContain(id)
    expect(app.store.listVersions(name).length).toBe(1)

    // a device with the key encrypts it
    const s = new SealedNote(doc, new Y.Doc(), await newFolderKey(), 'folder1', id)
    await s.ready
    await s.destroy()
    app.store.saveDocument(name, Y.encodeStateAsUpdate(doc))
    app.sync.indexNote(id, doc)

    expect(app.store.search('bank')).toHaveLength(0)
    expect(app.store.listVersions(name)).toHaveLength(0)
    expect(Buffer.from(app.store.loadDocument(name)!).toString('latin1')).not.toContain('9911')
    await expect(app.sync.change(name, () => undefined)).rejects.toBeInstanceOf(EncryptedNoteError)
  })
})

describe('what the AI made of a note that is encrypted', () => {
  const A = 'encrnotea0000001'
  const B = 'encrnoteb0000001'
  const src = (noteId: string) => [{ n: 1, noteId, title: 'T' }]
  const say = (q: string, noteId: string | null, more = {}) => ({ question: q, answer: `answer ${q}`, sources: noteId ? src(noteId) : [], at: Date.now(), ...more })
  const write = async (id: string, text: string) =>
    app.sync.change(noteDocName(id), (d) => {
      const p = new Y.XmlElement('paragraph')
      p.insert(0, [new Y.XmlText(text)])
      getContent(d).push([p])
    })
  const encrypt = async (id: string) => {
    const doc = new Y.Doc()
    const state = app.store.loadDocument(noteDocName(id))
    if (state) Y.applyUpdate(doc, state)
    const s = new SealedNote(doc, new Y.Doc(), await newFolderKey(), 'folder1', id)
    await s.ready
    await s.destroy()
    app.store.saveDocument(noteDocName(id), Y.encodeStateAsUpdate(doc))
    app.sync.indexNote(id, doc)
  }
  const chats = () => Object.fromEntries(app.store.db.prepare('SELECT id, turns FROM ask_history').all().map((r) => [(r as { id: string }).id, JSON.parse((r as { turns: string }).turns).map((t: { question: string }) => t.question)]))
  const until = async (ok: () => boolean) => {
    for (let i = 0; i < 200 && !ok(); i++) await new Promise((r) => setTimeout(r, 10))
    expect(ok()).toBe(true)
  }

  it('removes its chats and job results, and leaves the others', async () => {
    await write(A, 'a')
    const { store, jobs } = app
    saveTurn(store, 'chatofnotea', { notes: [A] }, say('a1', A))
    saveTurn(store, 'chatofbook', { notes: [A] }, say('book', null, { book: { key: 'k', title: 'Book' } }))
    saveTurn(store, 'chatofnoteb', { notes: [B] }, say('b1', B))
    for (const [id, input] of [['chatfolder', { folders: ['folderx0001'] }], ['chatall', {}]] as const)
      for (const t of [say('1', B, { read: ['B', 'Secret heading'], readIds: [B, A] }), say('2', A), say('3', B)]) saveTurn(store, id, { ...input, thread: id }, t)
    // a model made from the note, and one an older version kept without saying so
    saveTurn(store, 'chatmodel', {}, say('model', null, { uses: [A] }))
    const old = jobs.record({ kind: 'model3d', title: 'm', input: { chat: true, about: { notes: [A] } }, result: {} })
    saveTurn(store, 'chatoldmodel', {}, say('old model', null, { model: { job: old.id, title: 'm' } }))

    const gone = [
      jobs.record({ kind: 'summary', title: 's', noteId: A, result: { text: 'secret' } }),
      jobs.record({ kind: 'ask', title: 'q', input: { notes: [A] }, result: { answer: 'secret' } }),
      jobs.record({ kind: 'ask', title: 'q', input: { folders: [] }, result: { answer: 'secret', sources: src(A) } }),
      jobs.record({ kind: 'flashcards', title: 'f', noteId: B, input: { fromNoteId: A }, result: { cards: [] } }),
      jobs.record({ kind: 'flashcards', title: 'f', input: { folderId: 'folderx0001' }, result: { cards: [] } }),
      old,
      // an "Anything" answer given its text, and a follow-up that carries that answer
      jobs.record({ kind: 'ask', title: 'q', input: { notes: [B] }, result: { answer: 'secret', sources: [], uses: [B, A] } }),
      jobs.record({ kind: 'ask', title: 'q', input: { notes: [B], history: [{ question: 'q', answer: 'secret', sources: [], uses: [A] }] }, result: { answer: 'fine' } }),
    ]
    fs.writeFileSync(jobs.filePath(gone[0].id), 'secret')
    const stays = jobs.record({ kind: 'summary', title: 's', noteId: B, result: { text: 'fine' } })

    await encrypt(A)
    expect(chats()).toEqual({ chatofnoteb: ['b1'], chatfolder: ['1'], chatall: ['1'] })
    expect(JSON.stringify(store.db.prepare('SELECT turns FROM ask_history').all())).not.toContain('Secret heading')
    for (const j of gone) expect(jobs.get(j.id)).toBeNull()
    expect(fs.existsSync(jobs.filePath(gone[0].id))).toBe(false)
    expect(jobs.get(stays.id)?.result).toEqual({ text: 'fine' })
  })

  it('keeps nothing of work that was going on, and hands over what is asked for later', async () => {
    const C = 'encrnotec0000001'
    await write(C, 'c')
    const { jobs, store } = app
    let answer!: () => void
    const hold = new Promise<void>((r) => (answer = r))
    // asked of all notes: only its answer says which ones it used
    jobs.register('ask', async (job) => {
      await hold
      saveTurn(store, job.id, job.input, say('late', C))
      return { result: { answer: 'secret', sources: src(C) } }
    })
    const all = jobs.submit({ kind: 'ask', title: 'secret question', input: { question: 'q' } })
    await until(() => jobs.get(all.id)?.status === 'running')
    const waiting = jobs.submit({ kind: 'summary', title: 'secret title', noteId: C, input: { noteId: C } })
    await encrypt(C)
    expect(JSON.stringify(jobs.get(waiting.id))).not.toMatch(/secret/)
    answer()
    const done = await jobs.wait(all.id)
    expect(done).toMatchObject({ status: 'failed', result: null })
    expect(JSON.stringify(done)).not.toMatch(/secret/)
    expect(chats()[all.id]).toBeUndefined()

    // cards for a deck in the encrypted note: the device adds them itself, so it must get them
    const cards = await jobs.run({ kind: 'flashcards', title: 'Verbs', noteId: C, input: { topic: 'verbs', deckNoteId: C } }, async () => (await encrypt(C), 1), () => ({ result: { cards: ['x'] } }))
    expect(cards).toBe(1)
    await encrypt(C)
    expect(jobs.list().find((j) => j.title === 'Verbs')?.result).toEqual({ cards: ['x'] })
    // a chat still open on a device: what it had from the note isn't sent on
    const next = jobs.submit({ kind: 'ask', title: 'q', input: { question: 'q', history: [say('ok', null), { question: 'x', answer: 'secret', sources: [C] }, say('after', null)] } })
    expect((next.input.history as { question: string }[]).map((h) => h.question)).toEqual(['ok'])
  })

  it('knows at start which notes are encrypted, and deletes nothing kept from before', async () => {
    const D = 'encrnoted0000001'
    const data = fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-encrypted-start-'))
    const config = loadConfig({ NODARO_TOKEN: 'test-token-0123456789abcdef', NODARO_DATA_DIR: data })
    let own = createApp(config, { backups: false })
    await own.sync.change(WORKSPACE_DOC, (ws) => {
      createNote(ws, { id: D, title: '' })
      getNotes(ws).get(D)!.set('sealedMeta', { k: 'folder1', d: 'x' })
    })
    saveTurn(own.store, 'chatofnoted', { notes: [D] }, say('d', D))
    const j = own.jobs.record({ kind: 'summary', title: 's', noteId: D, result: { text: 'secret' } })
    await own.close()
    own = createApp(config, { backups: false })
    expect(own.store.encryptedNotes.has(D)).toBe(true)
    expect(own.jobs.get(j.id)).not.toBeNull()
    expect(own.store.db.prepare('SELECT id FROM ask_history').all()).toHaveLength(1)
    // nor when every note is indexed again (an import, a new setup guide): only once the note is saved
    const doc = new Y.Doc()
    const sealed = new SealedNote(doc, new Y.Doc(), await newFolderKey(), 'folder1', D)
    await sealed.ready
    await sealed.destroy()
    own.store.saveDocument(noteDocName(D), Y.encodeStateAsUpdate(doc))
    own.sync.reindexAll()
    expect(own.jobs.get(j.id)).not.toBeNull()
    expect(own.store.db.prepare('SELECT id FROM ask_history').all()).toHaveLength(1)
    own.sync.indexNote(D, doc)
    expect(own.jobs.get(j.id)).toBeNull()
    expect(own.store.db.prepare('SELECT id FROM ask_history').all()).toHaveLength(0)
    await own.close()
    fs.rmSync(data, { recursive: true, force: true })
  })
})
