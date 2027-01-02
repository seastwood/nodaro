import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import * as Y from 'yjs'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { taskNodes, findAiTasks, WORKSPACE_DOC, setAiAttrs, setLinkAddress, createFolder, createNote, moveNote, updateFolder, extractTasks, getContent, getNotes, noteDocName, readNote, updateNote } from '@nodaro/core'
import { loadConfig } from '../src/config'
import { createApp, type App } from '../src/app'
import { lastSlot, oneLine, tidySummary } from '../src/digest'

const TOKEN = 'test-token-0123456789abcdef'
let app: App
let base: string
let dir: string

const api = async (method: string, p: string, body?: unknown) => {
  const r = await fetch(base + p, { method, headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  return { status: r.status, body: r.headers.get('content-type')?.includes('json') ? await r.json() : await r.text() }
}

const isoIn = (days: number) => {
  const d = new Date(Date.now() + days * 86_400_000)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function item(text: string, checked: boolean, due?: string, repeat?: string) {
  const li = new Y.XmlElement('taskItem')
  li.setAttribute('checked', checked as unknown as string)
  const p = new Y.XmlElement('paragraph')
  p.insert(0, [new Y.XmlText(text)])
  if (due) {
    const d = new Y.XmlElement('dueDate')
    d.setAttribute('id', `due${Math.random().toString(36).slice(2, 10)}`)
    d.setAttribute('date', due)
    if (repeat) d.setAttribute('repeat', repeat)
    p.push([d])
  }
  li.insert(0, [p])
  return li
}

beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-tasks-'))
  app = createApp(loadConfig({ NODARO_TOKEN: TOKEN, NODARO_DATA_DIR: dir, NODARO_AUTO_HANDWRITING: 'false' }), { backups: false })
  await new Promise<void>((r) => app.server.listen(0, '127.0.0.1', () => r()))
  base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`
  const id = 'notetasks00000001'
  await app.sync.change(WORKSPACE_DOC, (ws) => void createNote(ws, { id, title: 'Shop, plan' }))
  await app.sync.change(noteDocName(id), (doc) => {
    const list = new Y.XmlElement('taskList')
    list.insert(0, [item('Fix the gate', false, isoIn(-2)), item('Water plants', false, isoIn(1), 'weekly'), item('Buy milk', false), item('Paid rent', true)])
    getContent(doc).insert(0, [list])
  })
})

afterAll(async () => {
  await app.close()
  fs.rmSync(dir, { recursive: true, force: true })
})

describe('tasks', () => {
  it('lists every open to-do across notes, and ticks one', async () => {
    const open = (await api('GET', '/api/tasks')).body.tasks as { noteId: string; i: number; text: string; due?: string; title: string }[]
    expect(open.map((t) => t.text)).toEqual(['Fix the gate', 'Water plants', 'Buy milk'])
    expect(open[0].title).toBe('Shop, plan')
    expect((await api('GET', '/api/tasks?state=done')).body.tasks.map((t: { text: string }) => t.text)).toEqual(['Paid rent'])
    // changed since: refused
    expect((await api('POST', '/api/tasks/done', { noteId: open[2].noteId, i: 2, text: 'Buy bread' })).status).toBe(409)
    expect((await api('POST', '/api/tasks/done', { noteId: open[2].noteId, i: 2, text: 'Buy milk' })).status).toBe(200)
    expect((await api('GET', '/api/tasks')).body.tasks.map((t: { text: string }) => t.text)).toEqual(['Fix the gate', 'Water plants'])
  })

  it('moves a repeating one to its next date instead of ticking it', async () => {
    const before = (await api('GET', '/api/tasks')).body.tasks.find((t: { text: string }) => t.text === 'Water plants')
    expect((await api('POST', '/api/tasks/done', { noteId: before.noteId, i: before.i, text: 'Water plants' })).status).toBe(200)
    const doc = app.sync.getDoc(noteDocName(before.noteId))!
    const after = extractTasks(doc).find((t) => t.text === 'Water plants')!
    expect(after.done).toBe(false)
    expect(after.due! > before.due).toBe(true)
  })
})

describe('board', () => {
  const board = async (q = '') => (await api('GET', `/api/board${q}`)).body as { cards: { noteId: string; i: number; text: string; column: string; due?: string }[]; done: number }
  const card = async (text: string) => (await board()).cards.find((c) => c.text === text)!

  it('shows a note’s to-dos in columns and moves them', async () => {
    const gate = await card('Fix the gate')
    expect(gate.column).toBe('todo')
    const move = (c: { noteId: string; i: number; text: string }, column: string) => api('POST', '/api/board/move', { noteId: c.noteId, i: c.i, text: c.text, column })
    expect((await move(gate, 'doing')).status).toBe(200)
    expect((await card('Fix the gate')).column).toBe('doing')
    expect((await move(gate, 'nowhere')).status).toBe(400)
    expect((await move({ ...gate, text: 'Fix the fence' }, 'done')).status).toBe(409)
    expect((await board(`?note=${gate.noteId}`)).cards.length).toBeGreaterThan(0)
    expect((await board('?note=othernote0000001')).cards).toEqual([])
    expect((await board('?folders=nofolder00000001')).cards).toEqual([])
    // back as it was
    expect((await move(gate, 'todo')).status).toBe(200)
  })

  it('takes a column of the project the note is in, and no other', async () => {
    const gate = await card('Fix the gate')
    const move = () => api('POST', '/api/board/move', { noteId: gate.noteId, i: gate.i, text: gate.text, column: 'testing1' })
    await app.sync.change(WORKSPACE_DOC, (ws) => {
      const project = createFolder(ws, { name: 'Robot', id: 'projectfolder0001' })
      createFolder(ws, { name: 'Arm', id: 'projectfolder0002', parentId: project })
      moveNote(ws, gate.noteId, 'projectfolder0002')
    })
    expect((await move()).status).toBe(400)
    await app.sync.change(WORKSPACE_DOC, (ws) => updateFolder(ws, 'projectfolder0001', { project: { columns: [{ id: 'testing1', name: 'Testing' }] } }))
    expect((await move()).status).toBe(200)
    expect((await board('?folders=projectfolder0001')).cards.find((c) => c.text === 'Fix the gate')!.column).toBe('testing1')
    await app.sync.change(WORKSPACE_DOC, (ws) => moveNote(ws, gate.noteId, null))
    expect((await api('POST', '/api/board/move', { noteId: gate.noteId, i: gate.i, text: gate.text, column: 'todo' })).status).toBe(200)
  })

  it('sets dates and what comes after what, for the timeline', async () => {
    const [one, two] = ['notetimeline00001', 'notetimeline00002']
    await app.sync.change(WORKSPACE_DOC, (ws) => [one, two].forEach((id) => createNote(ws, { id, title: id })))
    const fill = (id: string, ...items: Y.XmlElement[]) =>
      app.sync.change(noteDocName(id), (doc) => {
        const list = new Y.XmlElement('taskList')
        list.insert(0, items)
        getContent(doc).insert(0, [list])
      })
    await fill(one, item('Design', false), item('Build', false))
    await fill(two, item('Drive', false))
    type C = { noteId: string; i: number; text: string; id?: string; start?: string; due?: string; ai?: unknown; waits?: string[]; after?: { ref: string; text: string; done: boolean }[] }
    const get = async (note: string, text: string) => ((await api('GET', `/api/board?note=${note}&links=1`)).body.cards as C[]).find((c) => c.text === text)!
    const at = (noteId: string, i: number, text: string) => ({ noteId, i, text })
    const post = async (p: string, body: unknown) => (await api('POST', `/api/board/${p}`, body)).status
    const [design, build, drive] = [at(one, 0, 'Design'), at(one, 1, 'Build'), at(two, 0, 'Drive')]

    expect(await post('dates', { ...design, start: '2026-03-02', due: '2026-03-06' })).toBe(200)
    expect(await get(one, 'Design')).toMatchObject({ start: '2026-03-02', due: '2026-03-06' })
    expect(await post('dates', { ...design, due: '2026-03-01' })).toBe(400)
    expect(await post('dates', { ...design, due: '2026-02-30' })).toBe(400)
    expect(await post('dates', { ...design, text: 'Else', due: null })).toBe(409)

    expect(await post('after', { ...build, after: design })).toBe(200)
    expect(await post('after', { ...drive, after: build })).toBe(200)
    const [d, b] = [await get(one, 'Design'), await get(one, 'Build')]
    expect(b.after).toEqual([{ ref: `${one}:${d.id}`, text: 'Design', done: false }])
    expect((await get(two, 'Drive')).after).toEqual([{ ref: `${one}:${b.id}`, text: 'Build', done: false }])
    // how many each holds up, however far down, and which one to start with
    type H = { holds?: number; stuck?: string }
    const held = async (note: string, text: string) => ((c: H) => [c.holds, c.stuck])((await get(note, text)) as H)
    expect([await held(one, 'Design'), await held(one, 'Build'), await held(two, 'Drive')]).toEqual([[2, 'todo'], [1, undefined], [undefined, undefined]])
    // neither is with AI by it
    expect([d.ai, b.ai]).toEqual([undefined, undefined])
    // no loops, however long, nor after itself
    expect(await post('after', { ...design, after: drive })).toBe(409)
    expect(await post('after', { ...design, after: design })).toBe(409)
    expect(await post('after', { ...build, remove: 'nonsense' })).toBe(400)
    expect(await post('after', { ...build, remove: b.after![0].ref })).toBe(200)
    expect((await get(one, 'Build')).after).toBeUndefined()

    // a read-only note stays as it is, also as the one another comes after
    await app.sync.change(WORKSPACE_DOC, (ws) => updateNote(ws, one, { readOnly: true }))
    expect(await post('dates', { ...design, due: null })).toBe(403)
    expect(await post('after', { ...build, after: drive })).toBe(403)
    await app.sync.change(WORKSPACE_DOC, (ws) => [one, two].forEach((id) => updateNote(ws, id, { trashedAt: Date.now() })))
  })

  it('shows all that came from one to-do or plan, across notes and with steps, and counts it', async () => {
    const [plan, work, more] = ['noterelated000001', 'noterelated000002', 'noterelated000003']
    await app.sync.change(WORKSPACE_DOC, (ws) => [plan, work, more].forEach((id) => createNote(ws, { id, title: id })))
    const made = (text: string, done: boolean, id: string, from?: string, ai?: string) => {
      const el = item(text, done)
      setAiAttrs(el, { id, ...(from ? { from } : {}), ...(ai ? { status: ai } : {}) })
      return el
    }
    const fill = (id: string, ...items: Y.XmlElement[]) =>
      app.sync.change(noteDocName(id), (doc) => {
        const list = new Y.XmlElement('taskList')
        list.insert(0, items)
        getContent(doc).insert(0, [list])
      })
    const first = made('First', false, 'relfirst01', plan, 'done')
    const steps = new Y.XmlElement('taskList')
    steps.insert(0, [made('A step', true, 'relstep001', `${work}:relfirst01`)])
    first.push([steps])
    await fill(work, first, made('Second', false, 'relsecond1', plan), made('Alone', false, 'relalone01'))
    await fill(more, made('Found', false, 'relfound01', `${work}:relfirst01`))
    type R = { text: string; step?: boolean; from?: { ref: string; note?: boolean } }
    const tree = async (ref: string) => ((await api('GET', `/api/board?related=${ref}`)).body.cards as R[]).map((c) => c.text).sort()
    const all = ['A step', 'First', 'Found', 'Second']
    for (const ref of [plan, `${work}:relfirst01`, `${more}:relfound01`]) expect(await tree(ref)).toEqual(all)
    expect(await tree(`${work}:relalone01`)).toEqual(['Alone'])
    expect((await api('GET', '/api/board?related=../x')).status).toBe(400)
    const counts = async (note: string) => (await api('GET', `/api/related-todos?note=${note}`)).body
    expect(await counts(plan)).toEqual({ items: {}, note: { made: 4, done: 2, of: 4 } })
    expect((await counts(work)).items).toEqual({ relfirst01: { made: 2, done: 1, of: 4 }, relstep001: { made: 0, done: 0, of: 4 }, relsecond1: { made: 0, done: 0, of: 4 } })
    // the plan is gone: what's left is still shown from the to-do
    await app.sync.change(WORKSPACE_DOC, (ws) => updateNote(ws, plan, { trashedAt: Date.now() }))
    expect(await tree(`${more}:relfound01`)).toEqual(['A step', 'First', 'Found'])
    await app.sync.change(WORKSPACE_DOC, (ws) => [work, more].forEach((id) => updateNote(ws, id, { trashedAt: Date.now() })))
  })

  it('sends a repeating one that is done to its next date, back in To do', async () => {
    const before = await card('Water plants')
    await api('POST', '/api/board/move', { noteId: before.noteId, i: before.i, text: before.text, column: 'done' })
    const after = await card('Water plants')
    expect(after.column).toBe('todo')
    expect(after.due! > before.due!).toBe(true)
  })
})

describe('calendar feed', () => {
  it('is a secret address with the dated to-dos as all-day events', async () => {
    const { url } = (await api('GET', '/api/calendar')).body as { url: string }
    const feedPath = new URL(url).pathname
    expect((await fetch(`${base}/calendar/wrongwrongwrongwrongwrong.ics`)).status).toBe(404)
    const res = await fetch(base + feedPath) // no key: the address is the secret
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toContain('text/calendar')
    const ics = await res.text()
    expect(ics).toContain('BEGIN:VCALENDAR')
    expect(ics).toContain(`DTSTART;VALUE=DATE:${isoIn(-2).replace(/-/g, '')}`)
    expect(ics).toContain('SUMMARY:Fix the gate')
    expect(ics).toContain('RRULE:FREQ=WEEKLY')
    expect(ics).toContain('From “Shop\\, plan”') // commas escaped
    expect(ics).not.toContain('Buy milk') // no date (and done)
    // links start with the address chosen for them, else the one asked at
    expect(ics.replace(/\r\n /g, '')).toContain(`URL:${base}/#note=`)
    await app.sync.change(WORKSPACE_DOC, (ws) => setLinkAddress(ws, 'https://notes.example.com'))
    expect((await (await fetch(base + feedPath)).text()).replace(/\r\n /g, '')).toContain('URL:https://notes.example.com/#note=')
    expect(((await api('GET', '/api/calendar')).body as { url: string }).url).toBe(`https://notes.example.com${feedPath}`)
    await app.sync.change(WORKSPACE_DOC, (ws) => setLinkAddress(ws, null))
    // a new address: the old one stops working
    const { url: fresh } = (await api('POST', '/api/calendar/reset')).body as { url: string }
    expect(fresh).not.toBe(url)
    expect((await fetch(base + feedPath)).status).toBe(404)
  })
})

describe('weekly digest', () => {
  it('runs at the chosen day and hour in the person’s time zone', () => {
    // Sunday 18:00 in UTC-6 (tzOffset 360) = Monday 00:00 UTC
    const s = { enabled: true, day: 0, hour: 18, tzOffset: 360 }
    const wedNoonUtc = Date.UTC(2026, 9, 7, 12)
    expect(new Date(lastSlot(s, wedNoonUtc)).toISOString()).toBe('2026-10-05T00:00:00.000Z')
    // just before the slot: the week before
    expect(new Date(lastSlot(s, Date.UTC(2026, 9, 11, 23, 59))).toISOString()).toBe('2026-10-05T00:00:00.000Z')
    expect(new Date(lastSlot(s, Date.UTC(2026, 9, 12, 0, 1))).toISOString()).toBe('2026-10-12T00:00:00.000Z')
  })

  it('writes a note about the week, with links and what is overdue and coming up', async () => {
    // a note edited this week (yesterday: the digest covers the 7 days before today)
    await app.sync.change(WORKSPACE_DOC, (ws) => {
      const m = getNotes(ws).get('notetasks00000001')!
      updateNote(ws, 'notetasks00000001', { updatedAt: Date.now() - 86_400_000 })
      expect(readNote(m).title).toBe('Shop, plan')
    })
    const { body } = await api('POST', '/api/digest/run', { tzOffset: new Date().getTimezoneOffset() })
    const done = (await api('GET', `/api/jobs/${body.job.id}/wait`)).body.job
    expect(done.status).toBe('done')
    const noteId = done.result.noteId as string
    const md = app.sync.getDoc(noteDocName(noteId))!
    const text = getContent(md).toString()
    expect(text).toContain('Notes this week (1)')
    expect(text).toMatch(/notelink[^>]*shop, plan|noteLink[^>]*Shop, plan/i)
    expect(text).toContain('Overdue (1)')
    expect(text).toContain('Fix the gate')
    // the settings: on, at a time
    const s = (await api('PUT', '/api/digest', { enabled: true, day: 1, hour: 8, tzOffset: 300 })).body
    expect(s).toMatchObject({ enabled: true, day: 1, hour: 8, tzOffset: 300 })
    expect(s.lastRun).toBeGreaterThan(0) // no digest for a time already past
  })

  it('keeps the AI summary short, in three sections, with each point linked to its note', () => {
    // what a small model wrote
    const raw = `Here is a summary of your week based on the provided notes:
**Tasks and Decisions:**
- **Create Notes App**: Develop an app to record, attach files, and manage folders for various file types like PDFs, documents, spreadsheets, and much more besides that [1].
- Team Division:
  - Divide team members into A and B groups for Monday meetings [2].
  - Make decision on Leu tenant today [2][3].
- Mentor involvement in power tool training [4]
- Mentor involvement in power tool training [4]
- One [1]
- Two [1]
- Three [1]
### Still open
- Finalize team division [2]
Future Actions:
- Continue development of the notes app.
I hope this helps!`
    const out = tidySummary(raw, (n) => (n <= 3 ? `[[n${n}|Note ${n}]]` : null))
    expect(out).not.toMatch(/Here is|hope this|\*\*|Team Division:/)
    expect(out.startsWith('## Decisions\n- Create Notes App: Develop an app')).toBe(true)
    expect(out).toContain('- Make decision on Leu tenant today – [[n2|Note 2]], [[n3|Note 3]]')
    expect(out.match(/power tool/g)).toHaveLength(1) // the same point once
    expect(out.split('\n').every((l) => l.length <= 160)).toBe(true) // one line each
    expect(out.split('\n').filter((l) => l.startsWith('- ')).length).toBeLessThanOrEqual(14)
    expect(out).toContain('## Still open\n- Finalize team division – [[n2|Note 2]]')
    expect(oneLine('IRP Backwash Procedure\nPreparation Open main drain valve!\n1. Turn off wells')).toBe('IRP Backwash Procedure')
  })
})

describe('AI queue', () => {
  const ai = (text: string, attrs: Record<string, string | number>) => {
    const li = item(text, attrs.aiStatus === 'done')
    for (const [k, v] of Object.entries(attrs)) li.setAttribute(k, v as unknown as string)
    return li
  }

  it('lists to-dos handed to AI by what they need, across notes', async () => {
    const id = 'noteaiqueue000001'
    const now = Date.now()
    await app.sync.change(WORKSPACE_DOC, (ws) => void createNote(ws, { id, title: 'Robot' }))
    await app.sync.change(noteDocName(id), (doc) => {
      const list = new Y.XmlElement('taskList')
      list.insert(0, [
        ai('Wire the arm', { aiStatus: 'ready', aiId: 'aitask1' }),
        ai('Test the arm', { aiStatus: 'ready', aiId: 'aitask2', aiAfter: 'aitask1' }),
        ai('Paint it', { aiStatus: 'working', aiId: 'aitask3', aiBy: 'Claude', aiLease: now + 600_000, aiNote: 'Mixing colours' }),
        ai('Pick a name', { aiStatus: 'question', aiId: 'aitask4', aiBy: 'Claude', aiAt: now }),
        ai('Order bolts', { aiStatus: 'ready', aiId: 'aitask5', aiPri: 'high' }),
        ai('Old one', { aiStatus: 'done', aiId: 'aitask6', aiAt: now - 3 * 86_400_000 }),
        ai('Fresh one', { aiStatus: 'done', aiId: 'aitask7', aiAt: now - 60_000 }),
        ai('Stalled', { aiStatus: 'working', aiId: 'aitask8', aiLease: now - 1000 }),
      ])
      getContent(doc).insert(0, [list])
    })
    const r = await api('GET', '/api/ai-queue')
    expect(r.status).toBe(200)
    const items = r.body.items as { text: string; state: string; title: string; after: { text: string }[]; note: string | null }[]
    expect(items.map((t) => [t.text, t.state])).toEqual([
      ['Pick a name', 'question'],
      ['Paint it', 'working'],
      ['Order bolts', 'queued'],
      ['Wire the arm', 'queued'],
      ['Stalled', 'queued'],
      ['Test the arm', 'waiting'],
      ['Fresh one', 'done'],
    ])
    expect(items[0].title).toBe('Robot')
    expect(items[1].note).toBe('Mixing colours')
    expect(items[5].after).toEqual([{ noteId: id, text: 'Wire the arm' }])
    expect(r.body.automations).toEqual({ onReady: [], running: [] })
    expect(r.body.projects).toEqual([])
  })

  it('follows each wait down to what holds it up, and settles it', async () => {
    const id = 'noteaiwaits000001'
    const other = 'noteaiwaits000002'
    const now = Date.now()
    await app.sync.change(WORKSPACE_DOC, (ws) => (createNote(ws, { id, title: 'Waits' }), createNote(ws, { id: other, title: 'Other' })))
    const fill = (note: string, items: Y.XmlElement[]) =>
      app.sync.change(noteDocName(note), (doc) => {
        const list = new Y.XmlElement('taskList')
        list.insert(0, items)
        getContent(doc).insert(0, [list])
      })
    // Ready for AI in a locked folder: no AI ever gets to it, and its text isn't told
    const locked = 'noteaiwaits000003'
    await app.sync.change(WORKSPACE_DOC, (ws) => {
      const f = createFolder(ws, { name: 'Private' })
      updateFolder(ws, f, { lock: { salt: 'x', hash: 'y' } as never })
      createNote(ws, { id: locked, title: 'Hidden title', folderId: f })
    })
    await fill(locked, [ai('Hidden text', { aiStatus: 'ready', aiId: 'waithid1' })])
    await fill(other, [ai('Pay for it', { aiId: 'waitpay1' })])
    await fill(id, [
      ai('Choose', { aiStatus: 'question', aiId: 'waitask1', aiAt: now }),
      ai('Build', { aiStatus: 'ready', aiId: 'waitbuild1', aiAfter: 'waitask1' }),
      ai('Ship', { aiStatus: 'ready', aiId: 'waitship1', aiAfter: `waitbuild1 ${other}:waitpay1` }),
      ai('Gave up', { aiStatus: 'dropped', aiId: 'waitdrop1', aiAt: now }),
      ai('Next', { aiStatus: 'ready', aiId: 'waitnext1', aiAfter: 'waitdrop1' }),
      ai('Round', { aiStatus: 'ready', aiId: 'waitloopa', aiAfter: 'waitloopb' }),
      ai('And round', { aiStatus: 'ready', aiId: 'waitloopb', aiAfter: 'waitloopa' }),
      ai('After the circle', { aiStatus: 'ready', aiId: 'waitloopc', aiAfter: 'waitloopa' }),
      ai('Locked in', { aiStatus: 'ready', aiId: 'waitlock1', aiAfter: `${locked}:waithid1` }),
      ai('Going', { aiStatus: 'working', aiId: 'waitwork1', aiLease: now + 600_000 }),
      ai('After it', { aiStatus: 'ready', aiId: 'waitlast1', aiAfter: 'waitwork1' }),
    ])
    const look = async () => {
      const items = (await api('GET', '/api/ai-queue')).body.items as { noteId: string; aiId: string; state: string; why: { kind: string; aiId: string }[] }[]
      return Object.fromEntries(items.filter((t) => t.noteId === id).map((t) => [t.aiId, t.state === 'waiting' ? t.why.map((w) => `${w.kind}:${w.aiId}`) : t.state]))
    }
    expect(await look()).toMatchObject({
      waitbuild1: ['question:waitask1'],
      waitship1: ['question:waitask1', 'todo:waitpay1'],
      waitnext1: ['dropped:waitdrop1'],
      waitloopa: ['loop:waitloopa'],
      waitloopb: ['loop:waitloopa'],
      waitlast1: ['working:waitwork1'],
      waitloopc: ['loop:waitloopa'],
      waitlock1: ['unreachable:waithid1'],
    })
    expect(JSON.stringify((await api('GET', '/api/ai-queue')).body)).not.toContain('Hidden')
    // the board's cards say what they wait for too, and no more than that
    const onBoard = await api('GET', `/api/board?note=${id}`)
    const waits = Object.fromEntries((onBoard.body.cards as { text: string; waits?: string[] }[]).map((c) => [c.text, c.waits]))
    expect(waits).toMatchObject({ Build: ['Choose'], Ship: ['Build', 'Pay for it'], 'Locked in': [''] })
    expect(waits.Going).toBeUndefined()
    expect(JSON.stringify(onBoard.body)).not.toContain('Hidden')
    const unblock = async (noteId: string, aiId: string, how: string) => (await api('POST', '/api/ai-queue/unblock', { noteId, aiId, how })).status
    // a question can't be ticked away from here, nor one an AI has
    expect(await unblock(id, 'waitask1', 'tick')).toBe(409)
    expect(await unblock(id, 'waitwork1', 'hand')).toBe(409)
    expect(await unblock(id, 'waitask1', 'nonsense')).toBe(400)
    expect(await unblock(locked, 'waithid1', 'tick')).toBe(404)
    expect(await unblock(locked, 'waithid1', 'skip')).toBe(200)
    expect(await unblock(other, 'waitpay1', 'tick')).toBe(200)
    expect(await unblock(id, 'waitdrop1', 'hand')).toBe(200)
    expect(await unblock(id, 'waitloopa', 'skip')).toBe(200)
    // (what comes after the circle still does)
    expect(await unblock(id, 'waitlast1', 'start')).toBe(200)
    expect(await look()).toMatchObject({
      waitship1: ['question:waitask1'],
      waitdrop1: 'queued',
      waitnext1: ['ready:waitdrop1'],
      waitloopa: ['ready:waitloopb'],
      waitloopb: 'queued',
      waitloopc: ['ready:waitloopb'],
      waitlast1: 'queued',
    })
    // marked done yourself: a question and one an AI is on too, and what waited for them goes on
    expect(await unblock(id, 'waitask1', 'done')).toBe(200)
    expect(await unblock(id, 'waitwork1', 'done')).toBe(200)
    expect(await look()).toMatchObject({ waitask1: 'done', waitwork1: 'done', waitbuild1: 'queued' })
    const marked = findAiTasks(app.sync.getDoc(noteDocName(id))!).find((t) => t.id === 'waitask1')
    expect(marked).toMatchObject({ status: 'done', by: 'you', checked: true })
    // a repeating one moves to its next date instead, and is AI's no more
    await app.sync.change(noteDocName(id), (doc) => {
      const weekly = ai('Water', { aiStatus: 'question', aiId: 'waitrep01' })
      const due = new Y.XmlElement('dueDate')
      due.setAttribute('date', '2027-01-02')
      due.setAttribute('repeat', 'weekly')
      due.setAttribute('id', 'waterdue1')
      const list = new Y.XmlElement('taskList')
      list.insert(0, [weekly])
      getContent(doc).push([list])
      ;(weekly.get(0) as Y.XmlElement).push([due])
    })
    expect(await unblock(id, 'waitrep01', 'done')).toBe(200)
    const water = taskNodes(app.sync.getDoc(noteDocName(id))!).find((t) => t.id === 'waitrep01')!
    expect(water).toMatchObject({ status: null, done: false })
    await app.sync.change(WORKSPACE_DOC, (ws) => [id, other, locked].forEach((n) => updateNote(ws, n, { trashedAt: now })))
  })

  it('keeps to-dos for AI out of To do and Done, and lists the ones not handed over yet', async () => {
    const id = 'noteaiqueue000003'
    await app.sync.change(WORKSPACE_DOC, (ws) => void createNote(ws, { id, title: 'Ideas' }))
    await app.sync.change(noteDocName(id), (doc) => {
      const forAi = new Y.XmlElement('taskList')
      forAi.setAttribute('kind', 'ai')
      forAi.insert(0, [item('Try a new gripper', false), ai('Sort the wires', { aiStatus: 'ready', aiId: 'aiidea1' })])
      const mine = new Y.XmlElement('taskList')
      mine.insert(0, [item('Call the sponsor', false)])
      getContent(doc).insert(0, [forAi, mine])
    })
    const texts = async (state: string) => ((await api('GET', `/api/tasks?state=${state}`)).body.tasks as { text: string }[]).map((t) => t.text)
    const open = await texts('open')
    expect(open).toContain('Call the sponsor')
    for (const t of ['Try a new gripper', 'Sort the wires', 'Wire the arm', 'Pick a name']) expect(open).not.toContain(t)
    expect(await texts('done')).not.toContain('Fresh one')
    expect((await api('GET', '/api/ai-queue')).body.notHanded).toEqual([{ noteId: id, title: 'Ideas', folder: [], i: 0, text: 'Try a new gripper' }])
  })

  it('lists what waits for your go-ahead apart, until you give it', async () => {
    const id = 'noteaiqueue000004'
    await app.sync.change(WORKSPACE_DOC, (ws) => void createNote(ws, { id, title: 'Follow-ups' }))
    await app.sync.change(noteDocName(id), (doc) => {
      const list = new Y.XmlElement('taskList')
      list.setAttribute('kind', 'ai')
      list.insert(0, [ai('Tidy the logs', { aiId: 'aifiled01', aiFrom: 'noteaiqueue000003:aiidea1' })])
      getContent(doc).insert(0, [list])
    })
    const queue = async () => (await api('GET', '/api/ai-queue')).body as { items: { aiId: string; state: string }[]; notHanded: { noteId: string }[]; goAhead: { noteId: string; aiId: string; text: string }[] }
    const q = await queue()
    expect(q.goAhead.filter((t) => t.noteId === id)).toEqual([{ noteId: id, title: 'Follow-ups', folder: [], aiId: 'aifiled01', text: 'Tidy the logs' }])
    expect(q.notHanded.some((t) => t.noteId === id)).toBe(false)
    expect(q.items.some((t) => t.aiId === 'aifiled01')).toBe(false)
    expect(((await api('GET', '/api/tasks?state=open')).body.tasks as { text: string }[]).map((t) => t.text)).not.toContain('Tidy the logs')
    const open = async () => ((await api('GET', '/api/tasks?state=open')).body.tasks as { text: string }[]).map((t) => t.text)
    // yours: with your own to-dos, and nowhere in Tasks › AI
    expect((await api('POST', '/api/board/move', { noteId: id, i: 0, text: 'Tidy the logs', column: 'todo' })).status).toBe(200)
    expect(await open()).toContain('Tidy the logs')
    const mine = await queue()
    expect([...mine.goAhead, ...mine.notHanded].some((t) => t.noteId === id)).toBe(false)
    expect((await api('POST', '/api/ai-queue/unblock', { noteId: id, aiId: 'aifiled01', how: 'hand' })).status).toBe(200)
    const after = await queue()
    expect(after.goAhead.some((t) => t.noteId === id)).toBe(false)
    expect(after.items.find((t) => t.aiId === 'aifiled01')?.state).toBe('queued')
  })

  it('says what a finished one did, and where its commit is', async () => {
    const id = 'noteaiqueue000002'
    await app.sync.change(WORKSPACE_DOC, (ws) => void createNote(ws, { id, title: 'Commits' }))
    await app.sync.change(noteDocName(id), (doc) => {
      const pushed = ai('Fix the login', { aiStatus: 'done', aiId: 'aicommit1', aiBy: 'Claude', aiAt: Date.now() - 1000 })
      const local = ai('Tidy', { aiStatus: 'done', aiId: 'aicommit2', aiAt: Date.now() - 2000 })
      const none = ai('Explain', { aiStatus: 'done', aiId: 'aicommit3', aiAt: Date.now() - 3000 })
      const list = new Y.XmlElement('taskList')
      list.insert(0, [pushed, local, none])
      getContent(doc).insert(0, [list])
      // in the doc first: text added to a paragraph that isn't in one yet is lost
      const line = (el: Y.XmlElement) => {
        const p = new Y.XmlElement('paragraph')
        el.push([p])
        const t = new Y.XmlText()
        p.push([t])
        return t
      }
      const t = line(pushed)
      t.insert(0, '✅ Fixed the login form. → [[Result: Fix]] · committed ')
      t.insert(t.length, 'abc1234', { link: { href: 'https://github.com/x/y/commit/abc1234def' } })
      t.insert(t.length, ' pushed to main', {})
      line(local).insert(0, '✅ Tidied. · committed def5678 on dev (not pushed)')
      line(none).insert(0, '✅ It works like this.')
    })
    const items = (await api('GET', '/api/ai-queue')).body.items as { aiId: string; summary: string | null; commit: unknown }[]
    const of = (aiId: string) => items.find((t) => t.aiId === aiId)!
    expect(of('aicommit1')).toMatchObject({ summary: 'Fixed the login form.', commit: { hash: 'abc1234', branch: 'main', pushed: true, pr: false, url: 'https://github.com/x/y/commit/abc1234def' } })
    expect(of('aicommit2')).toMatchObject({ summary: 'Tidied.', commit: { hash: 'def5678', branch: 'dev', pushed: false, url: null } })
    expect(of('aicommit3')).toMatchObject({ summary: 'It works like this.', commit: null })
  })

  it('moves a queued one up or down by its priority', async () => {
    const pri = async () => ((await api('GET', '/api/ai-queue')).body.items as { aiId: string; priority: string | null }[]).find((t) => t.aiId === 'aitask1')?.priority
    expect((await api('POST', '/api/ai-queue/priority', { noteId: 'noteaiqueue000001', aiId: 'aitask1', priority: 'high' })).status).toBe(200)
    expect(await pri()).toBe('high')
    expect((await api('POST', '/api/ai-queue/priority', { noteId: 'noteaiqueue000001', aiId: 'aitask1', priority: null })).status).toBe(200)
    expect(await pri()).toBeNull()
    expect((await api('POST', '/api/ai-queue/priority', { noteId: 'noteaiqueue000001', aiId: 'aitask1', priority: 'force' })).status).toBe(200)
    expect(await pri()).toBe('force')
    expect((await api('POST', '/api/ai-queue/priority', { noteId: 'noteaiqueue000001', aiId: 'aitask1', priority: 'urgent' })).status).toBe(400)
  })
})
