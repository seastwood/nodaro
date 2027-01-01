import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import * as Y from 'yjs'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { PRESETS, WORKSPACE_DOC, addSet, createFolder, createNote, createTracker, getContent, noteDocName, setDayNote, updateFolder, updateTracker, withIds } from '@nodaro/core'
import { askNotes, noteContext } from '../src/ask'
import { asksAboutTracked } from '../src/trackers'
import { loadConfig } from '../src/config'
import { createApp, type App } from '../src/app'

let app: App
let dir: string
let llm: http.Server
let reply = ''
let locked = ''
const prompts: string[] = []
// Wednesday 23 December 2026, noon UTC
const when = { now: Date.UTC(2026, 11, 23, 12), tzOffset: 0 }
const ask = (q: string, scope = {}) => {
  prompts.length = 0
  return askNotes(app.store, app.sync, app.ai, q, null, when, scope)
}

beforeAll(async () => {
  llm = http.createServer(async (req, res) => {
    let body = ''
    for await (const c of req) body += c
    res.writeHead(200, { 'Content-Type': 'application/json' })
    if (req.url?.endsWith('/models')) return res.end(JSON.stringify({ data: [{ id: 'gen' }] }))
    prompts.push(JSON.parse(body).messages[0].content.map((c: { text?: string }) => c.text ?? '').join(''))
    res.end(JSON.stringify({ choices: [{ message: { content: reply } }] }))
  })
  await new Promise<void>((r) => llm.listen(0, '127.0.0.1', () => r()))
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-asktrack-'))
  app = createApp(loadConfig({ NODARO_TOKEN: 'test-token-0123456789abcdef', NODARO_DATA_DIR: dir }), { backups: false })
  app.ai.agents.save({ name: 'Gen', kind: 'openai', baseUrl: `http://127.0.0.1:${(llm.address() as AddressInfo).port}/v1`, model: 'gen', vision: false })

  const tracker = (ws: Y.Doc, id: string, name: string, logs: [string, number, number][]) => {
    const fields = withIds(PRESETS[0].fields)
    createTracker(ws, { id, name, fields })
    for (const [day, w, r] of logs) addSet(ws, id, { [fields[0].id]: w, [fields[1].id]: r }, { day })
  }
  await app.sync.change(WORKSPACE_DOC, (ws) => {
    tracker(ws, 'tbench', 'Bench Press', [['2026-12-15', 125, 8], ['2026-12-21', 135, 7]])
    tracker(ws, 'tsquat', 'Squat', [['2026-12-08', 185, 5]])
    tracker(ws, 'tlocked', 'Secret Lift', [['2026-12-21', 777, 5]])
    tracker(ws, 'tnowhere', 'Homeless Lift', [['2026-12-21', 888, 5]])
    tracker(ws, 'tdeleted', 'Deleted Lift', [['2026-12-21', 999, 5]])
    updateTracker(ws, 'tdeleted', { trashedAt: 1 })
    setDayNote(ws, 'tbench', '2026-12-15', 'with a spotter')
    locked = createFolder(ws, { name: 'Private' })
    updateFolder(ws, locked, { lock: { salt: 's', hash: 'h' } } as never)
    createNote(ws, { id: 'noteupper1', title: 'Upper Body A' })
    createNote(ws, { id: 'notelegs01', title: 'Legs day' })
    createNote(ws, { id: 'notelocked', title: 'Private gym', folderId: locked })
    createNote(ws, { id: 'noterobot1', title: 'Robot bumpers' })
  })
  const fill = (id: string, text: string, trackers: [string, string][]) =>
    app.sync.change(noteDocName(id), (doc) => {
      const p = new Y.XmlElement('paragraph')
      p.insert(0, [new Y.XmlText(text)])
      getContent(doc).insert(0, [
        p,
        ...trackers.map(([tid, name]) => {
          const el = new Y.XmlElement('tracker')
          el.setAttribute('trackerId', tid)
          el.setAttribute('name', name)
          return el
        }),
      ])
    })
  await fill('noteupper1', 'Upper Body A', [['tbench', 'Bench Press'], ['tdeleted', 'Deleted Lift']])
  await fill('notelegs01', 'Legs day', [['tsquat', 'Squat']])
  await fill('notelocked', 'Private gym', [['tlocked', 'Secret Lift']])
  await fill('noterobot1', 'The robot bumpers are red and padded', [])
})

afterAll(async () => {
  await app.close()
  llm.close()
  fs.rmSync(dir, { recursive: true, force: true })
})

describe('Ask and trackers', () => {
  it('knows a question about what is logged', () => {
    for (const q of ['How strong am I?', 'Can you assess my strength level?', 'is my workout working', 'how fit am I’m asking']) expect(asksAboutTracked(q)).toBe(true)
    for (const q of ['What did Sydney want me to do?', 'How strong is steel?', 'when is my dentist appointment']) expect(asksAboutTracked(q)).toBe(false)
  })

  it('gives a question that names no exercise every tracker it may read, and no other', async () => {
    reply = 'Your estimated bench max is 167 lb [1].'
    const r = await ask('How strong do you think I am?')
    expect(prompts[0]).toContain('estimated one-rep max 167 lb')
    expect(prompts[0]).toContain('📈 Squat')
    expect(prompts[0]).toContain('common strength standards')
    expect(prompts[0]).not.toMatch(/777|888|999/)
    expect(r.sources[0]?.section).toBe('Trackers')
  })

  it('keeps to the note asked about, and reads a locked note’s tracker only once unlocked', async () => {
    reply = 'Ok [1].'
    await ask('How strong am I?', { notes: ['notelegs01'] })
    expect(prompts[0]).toContain('185 lb')
    expect(prompts[0]).not.toContain('135 lb')
    await ask('How strong am I?', { unlocked: [locked] })
    expect(prompts[0]).toContain('777 lb')
  })

  it('asked about one note: its values are there, and what is missing needs no second look', async () => {
    reply = 'You bench 135 lb [1]. Your body weight is not mentioned.'
    const r = await ask('Can you assess my strength level?', { notes: ['noteupper1'] })
    expect(prompts).toHaveLength(1)
    expect(prompts[0]).toContain('135 lb × 7')
    expect(r.answer).toContain('135 lb')
    const about = noteContext(app.store, app.sync, 'noteupper1', 'How strong am I?')
    expect(about).toContain('135 lb × 7')
    expect(about).not.toContain('999')
  })

  it('finds a tracker by name, and what was logged in a time', async () => {
    reply = 'Ok [1].'
    await ask('What is the most for squats?')
    expect(prompts[0]).toContain('highest weight 185 lb × 5')
    await ask('What did I do last week?')
    expect(prompts[0]).toMatch(/logged in the time asked about: 2026-12-15.*: 125 lb × 8 \(note: with a spotter\)/)
    expect(prompts[0]).not.toContain('185 lb')
  })

  it('leaves other questions as they were', async () => {
    reply = 'Red [1].'
    await ask('What colour are the robot bumpers?')
    expect(prompts[0]).not.toContain('📈')
    expect(prompts[0]).not.toContain('strength standards')
  })
})
