import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import * as Y from 'yjs'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { WORKSPACE_DOC, createFolder, createNote, getContent, listNotes, noteDocName, updateFolder, updateNote } from '@nodaro/core'
import { loadConfig } from '../src/config'
import { createApp, type App } from '../src/app'
import { viewFor } from '../src/mcp'
import { ownView } from '../src/taskBrief'
import { TaskGraph } from '../src/taskGraph'
import type { AgentKeyRow } from '../src/agentKeys'

const TOKEN = 'test-token-0123456789abcdef'
const F = { work: 'folderwork000001', old: 'folderold0000001', inner: 'folderoldin00001' }
const N = { live: 'notelive00000001', own: 'noteowned0000001', old: 'noteinold0000001', inner: 'noteinner0000001' }
let app: App
let base: string
let dir: string

async function addNote(id: string, folderId: string, title: string) {
  await app.sync.change(WORKSPACE_DOC, (ws) => void createNote(ws, { id, title, folderId }))
  await app.sync.change(noteDocName(id), (doc) => {
    const p = new Y.XmlElement('paragraph')
    p.insert(0, [new Y.XmlText(`${title} pineapple`)])
    const list = new Y.XmlElement('taskList')
    const item = new Y.XmlElement('taskItem')
    item.setAttribute('aiId', `todo${id.slice(4, 12)}`)
    const text = new Y.XmlElement('paragraph')
    text.insert(0, [new Y.XmlText(`Do ${title}`)])
    item.insert(0, [text])
    list.insert(0, [item])
    getContent(doc).insert(0, [p, list])
  })
}

beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-archive-'))
  app = createApp(loadConfig({ NODARO_TOKEN: TOKEN, NODARO_DATA_DIR: dir }), { backups: false })
  await new Promise<void>((r) => app.server.listen(0, '127.0.0.1', () => r()))
  base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`
  await app.sync.change(WORKSPACE_DOC, (ws) => {
    createFolder(ws, { id: F.work, name: 'Work' })
    createFolder(ws, { id: F.old, name: 'Old job' })
    createFolder(ws, { id: F.inner, name: 'Inner', parentId: F.old })
  })
  await addNote(N.live, F.work, 'Plan')
  await addNote(N.own, F.work, 'Finished plan')
  await addNote(N.old, F.old, 'Old plan')
  await addNote(N.inner, F.inner, 'Older plan')
  await app.sync.change(WORKSPACE_DOC, (ws) => {
    updateNote(ws, N.own, { archivedAt: 1 })
    updateFolder(ws, F.old, { archivedAt: 1 })
  })
  app.sync.hocuspocus.flushPendingStores()
  await new Promise((r) => setTimeout(r, 400))
})

afterAll(async () => {
  await app.close()
  fs.rmSync(dir, { recursive: true, force: true })
})

const get = async (at: string) => (await fetch(`${base}${at}`, { headers: { Authorization: `Bearer ${TOKEN}` } })).json()
const search = async (params = '') => ((await get(`/api/search?q=pineapple${params}`)).hits as { noteId: string }[]).map((h) => h.noteId)
const key = (k: Partial<AgentKeyRow>) => ({ all: true, folders: [], ...k }) as AgentKeyRow

describe('the archive on the server', () => {
  it('is left out of search, unless asked for, after the rest', async () => {
    expect(await search()).toEqual([N.live])
    const all = await search('&archived=1')
    expect(all[0]).toBe(N.live)
    expect(all.slice(1).sort()).toEqual([N.inner, N.old, N.own].sort())
  })

  it('is searched when one of its folders is chosen', async () => {
    expect((await search(`&folders=${F.old}`)).sort()).toEqual([N.inner, N.old].sort())
    expect(await search(`&folders=${F.work}`)).toEqual([N.live])
  })

  it('is left out of Tasks, the to-do tree and the folder pickers', async () => {
    const { tasks } = (await get('/api/tasks?state=all')) as { tasks: { noteId: string }[] }
    expect([...new Set(tasks.map((t) => t.noteId))]).toEqual([N.live])
    expect([...TaskGraph.build(app.sync).all()].map((t) => t.noteId)).toEqual([N.live])
    const { folders } = (await get('/api/folders')) as { folders: { id: string }[] }
    expect(folders.map((f) => f.id)).toEqual([F.work])
  })

  it('can’t be seen by AI apps or your own AI, even with its folder shared', () => {
    for (const v of [viewFor(app.sync, key({})), viewFor(app.sync, key({ all: false, folders: [F.work, F.old] })), ownView(app.sync)]) {
      expect([...v.meta.values()].filter(v.canRead).map((n) => n.id)).toEqual([N.live])
      expect([...v.folders.keys()]).toEqual([F.work])
    }
  })

  it('comes back whole', async () => {
    await app.sync.change(WORKSPACE_DOC, (ws) => {
      updateFolder(ws, F.old, { archivedAt: null })
      for (const n of listNotes(ws)) updateNote(ws, n.id, { archivedAt: null })
    })
    expect((await search()).sort()).toEqual(Object.values(N).sort())
  })
})
