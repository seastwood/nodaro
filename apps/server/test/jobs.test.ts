import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import * as Y from 'yjs'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { updateFolder, createFolder, updateNote, WORKSPACE_DOC, createNote, getContent, getNotes, getStrokes, getTranscripts, newTry, noteDocName, readNote, readQuestions, readTries, writeTries } from '@nodaro/core'
import { loadConfig } from '../src/config'
import { createApp, type App } from '../src/app'
import type { Job } from '../src/jobs'

const TOKEN = 'test-token-0123456789abcdef'
let app: App
let base: string
let dir: string
let ollama: http.Server
/** how long the fake model takes to answer */
let delay = 0
const prompts: string[] = []

const NOTE = 'notejobs000000000001'
const DRAWING = 'drawingjobs0000001'

beforeAll(async () => {
  ollama = http.createServer(async (req, res) => {
    let body = ''
    for await (const c of req) body += c
    const json = JSON.parse(body || '{}')
    if (req.url === '/api/show') {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      return res.end(JSON.stringify({ capabilities: ['completion', 'vision'] }))
    }
    const prompt: string = req.url === '/api/generate' ? json.prompt : (json.messages?.[0]?.content ?? '')
    prompts.push(prompt)
    if (delay) await new Promise((r) => setTimeout(r, delay))
    // answer differently when given extra instructions, so a redo is visible
    const content = /Say what each word/.test(prompt) && /unsaid/.test(prompt) ? 'I would rather not.' : /Say what each word/.test(prompt) && /obscure/.test(prompt) ? '[]' : /Say what each word/.test(prompt) ? '[{"n": 1, "meaning": "short-lived"}, {"n": 7, "meaning": "no such word"}]' : /passages someone highlighted/.test(prompt) ? '## Tides\n- The moon does it [1]' : /Mark these quiz answers/.test(prompt) ? '[{"n": 1, "mark": "partly", "note": "And eggs."}]' : /quiz questions/.test(prompt) ? '[{"question": "What to buy?", "choices": ["Milk", "Ink", "Rope"], "answer": "Milk"}, {"question": "Why?", "answer": "For breakfast"}]' : /flash cards/.test(prompt) ? '[{"front": "What to buy?", "back": "Milk"}]' : /LOUDER/.test(prompt) ? 'BUY MILK' : /Summarise/.test(prompt) ? '- Milk is needed' : 'Buy milk'
    if (res.destroyed) return
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify(req.url === '/api/generate' ? { response: content, done_reason: 'stop', eval_count: 5 } : { message: { role: 'assistant', content }, done_reason: 'stop', eval_count: 5 }))
  })
  await new Promise<void>((r) => ollama.listen(0, '127.0.0.1', () => r()))
  const ollamaUrl = `http://127.0.0.1:${(ollama.address() as AddressInfo).port}`
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-jobs-'))
  app = createApp(loadConfig({ NODARO_TOKEN: TOKEN, NODARO_DATA_DIR: dir, NODARO_AUTO_HANDWRITING: 'false' }), { backups: false })
  await new Promise<void>((r) => app.server.listen(0, '127.0.0.1', () => r()))
  base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`
  const agent = app.ai.agents.save({ name: 'Local', kind: 'ollama', baseUrl: ollamaUrl, model: 'qwen2.5vl:7b' })
  app.ai.agents.updateSettings({ routing: { ...app.ai.agents.settings().routing, handwriting: [agent.id], compile: [agent.id] } })
  await app.sync.change(WORKSPACE_DOC, (ws) => createNote(ws, { id: NOTE, title: 'Shopping' }))
  await app.sync.change(noteDocName(NOTE), (doc) => {
    const title = new Y.XmlElement('paragraph')
    title.insert(0, [new Y.XmlText('Shopping #home')])
    const d = new Y.XmlElement('drawing')
    d.setAttribute('drawingId', DRAWING)
    const rec = new Y.XmlElement('audio')
    rec.setAttribute('attachmentId', 'attjobsaudio000001')
    rec.setAttribute('name', 'Memo.m4a')
    const end = new Y.XmlElement('paragraph')
    end.insert(0, [new Y.XmlText('The end')])
    getContent(doc).insert(0, [title, d, rec, end])
    getStrokes(doc, DRAWING).push([{ id: 's1', tool: 'pen', color: '#000000', size: 3, pts: [10, 10, 0.5, 90, 40, 0.5] }])
  })
})

afterAll(async () => {
  await app.close()
  ollama.close()
  fs.rmSync(dir, { recursive: true, force: true })
})

// each test reads afresh (the server keeps readings of unchanged images)
beforeEach(() => {
  app.store.db.exec('DELETE FROM ai_readings')
})

const api = async (method: string, p: string, body?: unknown) => {
  const res = await fetch(base + p, {
    method,
    headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  return { status: res.status, body: (await res.json()) as Record<string, any> }
}
const waitFor = async (id: string): Promise<Job> => (await api('GET', `/api/jobs/${id}/wait`)).body.job
/** the note's top-level blocks as "name:text[job]" */
const blocks = (noteId = NOTE) =>
  getContent(app.sync.getDoc(noteDocName(noteId))!)
    .toArray()
    .map((n) => {
      const el = n as Y.XmlElement
      const job = el.getAttribute('job')
      return `${el.nodeName}:${el.toArray().map((c) => c.toString().replace(/<[^>]+>/g, '')).join('')}${job ? '*' : ''}`
    })

describe('jobs', () => {
  let convertJob: Job

  it('converts handwriting as a job and writes the text right below the drawing', async () => {
    const { status, body } = await api('POST', '/api/jobs', { kind: 'convert-drawing', noteId: NOTE, input: { drawingId: DRAWING } })
    expect(status).toBe(201)
    expect(body.job.status).toMatch(/queued|running/)
    convertJob = await waitFor(body.job.id)
    expect(convertJob.status).toBe('done')
    expect(convertJob.agent).toMatch(/Local/)
    expect(convertJob.title).toBe('Shopping')
    expect(convertJob.startedAt).toBeGreaterThan(0)
    expect(convertJob.finishedAt).toBeGreaterThanOrEqual(convertJob.startedAt!)
    expect(blocks()).toEqual(['paragraph:Shopping #home', 'drawing:', 'paragraph:Buy milk*', 'audio:', 'paragraph:The end'])
    const list = (await api('GET', '/api/jobs')).body
    expect(list.jobs.find((j: Job) => j.id === convertJob.id)).toBeTruthy()
  })

  it('redoes a job with extra instructions, replacing its result in place', async () => {
    prompts.length = 0
    const { body } = await api('POST', `/api/jobs/${convertJob.id}/redo`, { prompt: 'Write it LOUDER' })
    const redo = await waitFor(body.job.id)
    expect(redo.status).toBe('done')
    expect(redo.prompt).toBe('Write it LOUDER')
    expect(redo.parentId).toBe(convertJob.id)
    expect(prompts.some((p) => p.includes('Write it LOUDER'))).toBe(true)
    expect(blocks()).toEqual(['paragraph:Shopping #home', 'drawing:', 'paragraph:BUY MILK*', 'audio:', 'paragraph:The end'])
    expect((await api('GET', `/api/jobs/${convertJob.id}`)).body.job.replacedBy).toBe(redo.id)
    // redoing the old run again replaces the newest result, not adds another
    const again = await waitFor((await api('POST', `/api/jobs/${convertJob.id}/redo`, { prompt: '' })).body.job.id)
    expect(blocks()).toEqual(['paragraph:Shopping #home', 'drawing:', 'paragraph:Buy milk*', 'audio:', 'paragraph:The end'])
    expect((await api('GET', `/api/jobs/${redo.id}`)).body.job.replacedBy).toBe(again.id)
    // and its result can be removed
    const removed = await api('POST', `/api/jobs/${again.id}/remove-result`)
    expect(removed.body.job.result.removed).toBe(true)
    expect(blocks()).toEqual(['paragraph:Shopping #home', 'drawing:', 'audio:', 'paragraph:The end'])
  })

  it('converts a picture by tidying what the server read when it was added (no second reading)', async () => {
    const { sampleHandwritingPng } = await import('../src/ai')
    const put = await fetch(`${base}/api/attachments/attjobspicture0001`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'image/png' },
      body: new Uint8Array(sampleHandwritingPng()),
    })
    expect(put.status).toBe(201)
    app.store.setAttachmentText('attjobspicture0001', 'Buy milk\nDescription: a handwritten shopping list', 'done')
    await app.sync.change(noteDocName(NOTE), (doc) => {
      const img = new Y.XmlElement('image')
      img.setAttribute('attachmentId', 'attjobspicture0001')
      getContent(doc).push([img])
    })
    prompts.length = 0
    const job = await waitFor((await api('POST', '/api/jobs', { kind: 'convert-picture', noteId: NOTE, input: { attachmentId: 'attjobspicture0001' } })).body.job.id)
    expect(job.status).toBe('done')
    expect(job.agent).toMatch(/Read when the picture was added/)
    // the picture wasn't read again (here no separate text model tidies it), and the search description is left out
    expect(prompts.every((p) => !/Transcribe all the text/.test(p))).toBe(true)
    expect(blocks().slice(-2)).toEqual(['image:', 'paragraph:Buy milk*'])
    await api('POST', `/api/jobs/${job.id}/remove-result`)
    await app.sync.change(noteDocName(NOTE), (doc) => getContent(doc).delete(getContent(doc).length - 1, 1))
  })

  it('adds a summary under the title', async () => {
    const { body } = await api('POST', '/api/jobs', { kind: 'summary', noteId: NOTE })
    const job = await waitFor(body.job.id)
    expect(job.status).toBe('done')
    expect(blocks().slice(0, 3)).toEqual(['paragraph:Shopping #home', 'paragraph:Summary*', 'bulletList:Milk is needed*'])
    await api('POST', `/api/jobs/${job.id}/remove-result`)
  })

  it('cancels a running job straight away and runs the next one', async () => {
    delay = 3000
    const slow = (await api('POST', '/api/jobs', { kind: 'convert-drawing', noteId: NOTE, input: { drawingId: DRAWING } })).body.job
    const next = (await api('POST', '/api/jobs', { kind: 'summary', noteId: NOTE })).body.job
    await new Promise((r) => setTimeout(r, 300))
    expect((await api('GET', `/api/jobs/${slow.id}`)).body.job.status).toBe('running')
    expect((await api('GET', `/api/jobs/${next.id}`)).body.job.status).toBe('queued')
    const t = Date.now()
    delay = 0
    await api('POST', `/api/jobs/${slow.id}/cancel`)
    expect((await waitFor(slow.id)).status).toBe('cancelled')
    expect(Date.now() - t).toBeLessThan(1500)
    expect((await waitFor(next.id)).status).toBe('done')
    expect(blocks().filter((b) => b.includes('BUY') || b === 'paragraph:Buy milk*')).toEqual([]) // the cancelled one wrote nothing
    await api('POST', `/api/jobs/${next.id}/remove-result`)
  })

  it('pauses the queue and single jobs, and runs a job next', async () => {
    await api('POST', '/api/jobs/pause-all', { paused: true })
    const a = (await api('POST', '/api/jobs', { kind: 'summary', noteId: NOTE })).body.job
    const b = (await api('POST', '/api/jobs', { kind: 'todos', noteId: NOTE })).body.job
    await api('POST', `/api/jobs/${a.id}/pause`)
    await api('POST', `/api/jobs/${b.id}/run-next`)
    let list = (await api('GET', '/api/jobs')).body
    expect(list.paused).toBe(true)
    expect(list.counts).toEqual({ queued: 1, paused: 1, running: 0 })
    expect(list.jobs[0].id).toBe(b.id) // moved to the front
    await api('POST', '/api/jobs/pause-all', { paused: false })
    expect((await waitFor(b.id)).status).toBe('done')
    expect((await api('GET', `/api/jobs/${a.id}`)).body.job.status).toBe('paused')
    await api('POST', `/api/jobs/${a.id}/resume`)
    expect((await waitFor(a.id)).status).toBe('done')
    for (const j of [a, b]) await api('POST', `/api/jobs/${j.id}/remove-result`)
    list = (await api('GET', '/api/jobs')).body
    expect(list.counts).toEqual({ queued: 0, paused: 0, running: 0 })
  })

  it('compiles into a new note that keeps the recording, and a redo updates that note', async () => {
    const job = await waitFor((await api('POST', '/api/jobs', { kind: 'compile', noteId: NOTE })).body.job.id)
    expect(job.status).toBe('done')
    const compiled = job.result!.noteId as string
    expect(compiled).not.toBe(NOTE)
    expect(blocks(compiled)).toContain('audio:')
    // the handwriting itself comes along, ink and all
    expect(blocks(compiled)).toContain('drawing:')
    expect(getStrokes(app.sync.getDoc(noteDocName(compiled))!, DRAWING).length).toBe(1)
    expect(blocks(compiled).join('\n')).toMatch(/#home/)
    expect(readNote(getNotes(app.sync.getDoc(WORKSPACE_DOC)!).get(compiled)!).trashedAt).toBeFalsy()
    const redo = await waitFor((await api('POST', `/api/jobs/${job.id}/redo`, { prompt: 'LOUDER please' })).body.job.id)
    expect(redo.result!.noteId).toBe(compiled)
    // removing a compile's result moves the note to Recently Deleted
    await api('POST', `/api/jobs/${redo.id}/remove-result`)
    expect(readNote(getNotes(app.sync.getDoc(WORKSPACE_DOC)!).get(compiled)!).trashedAt).toBeTruthy()
  })

  it('reads unchanged handwriting only once (a redo reads it again)', async () => {
    const first = await waitFor((await api('POST', '/api/jobs', { kind: 'convert-drawing', noteId: NOTE, input: { drawingId: DRAWING } })).body.job.id)
    await api('POST', `/api/jobs/${first.id}/remove-result`)
    prompts.length = 0
    const second = await waitFor((await api('POST', '/api/jobs', { kind: 'convert-drawing', noteId: NOTE, input: { drawingId: DRAWING } })).body.job.id)
    expect(second.status).toBe('done')
    expect(prompts.filter((p) => /Transcribe the handwriting/.test(p))).toHaveLength(0) // not read again
    prompts.length = 0
    const redo = await waitFor((await api('POST', `/api/jobs/${second.id}/redo`, {})).body.job.id)
    expect(redo.status).toBe('done')
    expect(prompts.filter((p) => /Transcribe the handwriting/.test(p)).length).toBeGreaterThan(0) // read afresh
    await api('POST', `/api/jobs/${redo.id}/remove-result`)
  })

  it('runs jobs for the model that is already loaded first', async () => {
    const order: string[] = []
    app.jobs.register('test-x', async (j) => (order.push(j.title), {}))
    app.jobs.register('test-y', async (j) => (order.push(j.title), {}))
    const saved = app.jobs.modelsOf
    app.jobs.modelsOf = (j) => ({ first: j.kind === 'test-x' ? 'X' : 'Y', last: j.kind === 'test-x' ? 'X' : 'Y' })
    await api('POST', '/api/jobs/pause-all', { paused: true })
    const ids = [
      app.jobs.submit({ kind: 'test-x', title: 'x1' }).id,
      app.jobs.submit({ kind: 'test-y', title: 'y1' }).id,
      app.jobs.submit({ kind: 'test-x', title: 'x2' }).id,
      app.jobs.submit({ kind: 'test-y', title: 'y2' }).id,
    ]
    await api('POST', '/api/jobs/pause-all', { paused: false })
    for (const id of ids) await app.jobs.wait(id)
    app.jobs.modelsOf = saved
    // x1 loads model X, so x2 runs before y1; then y1, y2
    expect(order).toEqual(['x1', 'x2', 'y1', 'y2'])
  })

  it('waits and tries again by itself when the AI server is unreachable', async () => {
    const agent = app.ai.agents.agents().find((a) => a.name === 'Local')!
    const good = agent.baseUrl
    app.ai.agents.save({ ...agent, baseUrl: 'http://127.0.0.1:9' }) // nothing listens there
    const job = (await api('POST', '/api/jobs', { kind: 'summary', noteId: NOTE })).body.job
    const waiting = (await api('GET', `/api/jobs/${job.id}/wait`)).body.job
    expect(waiting.status).toBe('queued')
    expect(waiting.retryAt).toBeGreaterThan(Date.now())
    expect(waiting.attempts).toBe(1)
    expect(waiting.error).toMatch(/connection refused|could not connect/)
    // the server is back; "try now" (or the timer) runs it
    app.ai.agents.save({ ...agent, baseUrl: good })
    await api('POST', `/api/jobs/${job.id}/resume`)
    const done = await waitFor(job.id)
    expect(done.status).toBe('done')
    expect(done.error).toBeNull()
    await api('POST', `/api/jobs/${job.id}/remove-result`)
  })

  it('lists work done on a device, and the old AI routes show up as jobs too', async () => {
    const rec = await api('POST', '/api/jobs/record', { kind: 'convert-drawing', title: 'Shopping', noteId: NOTE, input: { drawingId: DRAWING }, agent: 'Apple (on this device)', startedAt: Date.now() - 800 })
    expect(rec.body.job.origin).toBe('device')
    expect(rec.body.job.redoable).toBe(true)
    const r = await api('POST', '/api/ai/note-action', { action: 'clean', text: 'buy  milk' })
    expect(r.status).toBe(200)
    const jobs = (await api('GET', '/api/jobs')).body.jobs as Job[]
    expect(jobs.some((j) => j.kind === 'clean' && j.status === 'done')).toBe(true)
    await api('POST', '/api/jobs/clear-finished')
    expect((await api('GET', '/api/jobs')).body.jobs).toEqual([])
  })
})

describe('converting part of a drawing (lasso selection)', () => {
  it('reads only the selected strokes, and not as the drawing’s transcript', async () => {
    const before = getTranscripts(app.sync.getDoc(noteDocName(NOTE))!).get(DRAWING)
    const gone = await waitFor((await api('POST', '/api/jobs', { kind: 'convert-drawing', noteId: NOTE, input: { drawingId: DRAWING, strokeIds: ['missing'] } })).body.job.id)
    expect(gone.status).toBe('failed')
    expect(gone.error).toMatch(/select it again/)
    const part = await waitFor((await api('POST', '/api/jobs', { kind: 'convert-drawing', noteId: NOTE, input: { drawingId: DRAWING, strokeIds: ['s1'] } })).body.job.id)
    expect(part.status).toBe('done')
    expect(getTranscripts(app.sync.getDoc(noteDocName(NOTE))!).get(DRAWING)).toBe(before)
  })
})

describe('a quiz from your AI', () => {
  const ID = 'notejobsquiz00000001'
  const block = () => getContent(app.sync.getDoc(noteDocName(ID))!).get(1) as Y.XmlElement

  it('is made from selected text in a new block at the end of its note, and added to after that', async () => {
    await app.sync.change(WORKSPACE_DOC, (ws) => createNote(ws, { id: ID, title: 'Shop' }))
    await app.sync.change(noteDocName(ID), (doc) => getContent(doc).insert(0, [new Y.XmlElement('heading')]))
    const src = { noteId: ID, find: 'Buy milk' }
    const ask = (more: object) => api('POST', '/api/ai/quiz', { noteId: ID, count: 2, text: 'Buy milk', src, ...more })
    expect(await waitFor((await ask({ newDeck: 'Shop' })).body.jobId)).toMatchObject({ kind: 'quiz', status: 'done', noteId: ID, result: { added: 2 } })
    expect(prompts.at(-1)).toContain('Buy milk')
    expect(block().nodeName).toBe('flashcards')
    const questions = readQuestions(block().getAttribute('quiz'))
    expect(questions).toMatchObject([{ q: 'What to buy?', src }, { q: 'Why?', answer: 'For breakfast' }])
    // asked again: nothing it has already
    const deckId = block().getAttribute('deckId')
    expect(await waitFor((await ask({ deck: { noteId: ID, deckId }, avoid: ['Why?'] })).body.jobId)).toMatchObject({ result: { added: 0 } })
    expect(prompts.at(-1)).toContain('- Why?')
    // it's no deck to move cards to
    expect((await api('GET', '/api/flashcards/decks')).body.decks.filter((d: { noteId: string }) => d.noteId === ID)).toEqual([])
    // no such quiz: the app is told to add them itself
    expect(await waitFor((await ask({ deck: { noteId: ID, deckId: 'gone0001' } })).body.jobId)).toMatchObject({ result: { added: null, count: 2 } })
    expect((await ask({ text: ' ' })).status).toBe(400)
    expect((await api('POST', '/api/ai/quiz', {})).status).toBe(400)
  })

  it('has written answers marked, on the try they are from; never in an encrypted note', async () => {
    const questions = readQuestions(block().getAttribute('quiz'))
    const t = newTry(questions, { [questions[1].id]: ['Because'] })
    await app.sync.change(noteDocName(ID), () => block().setAttribute('tries', writeTries([t])))
    const deck = { noteId: ID, deckId: block().getAttribute('deckId') }
    const mark = (more: object = {}) => api('POST', '/api/ai/quiz/marks', { deck, tryId: t.id, items: [{ id: questions[1].id, q: 'Why?', answer: 'For breakfast', said: 'Because' }], ...more })
    expect(await waitFor((await mark()).body.jobId)).toMatchObject({ status: 'done', result: { saved: true } })
    expect(readTries(block().getAttribute('tries'))[0].answers).toMatchObject({ [questions[0].id]: { mark: 0 }, [questions[1].id]: { mark: 0.5, note: 'And eggs.' } })
    expect(await waitFor((await mark({ tryId: 'other' })).body.jobId)).toMatchObject({ result: { saved: false, marks: { [questions[1].id]: { mark: 0.5 } } } })
    expect((await mark({ items: [] })).status).toBe(400)
    let f = ''
    await app.sync.change(WORKSPACE_DOC, (ws) => {
      f = createFolder(ws, { name: 'Private quiz' })
      updateFolder(ws, f, { lock: { salt: '00', hash: '00', iter: 1, seal: { key: 'x' } } as never })
      updateNote(ws, ID, { folderId: f })
    })
    expect((await mark()).status).toBe(403)
    expect((await mark({ unlocked: [f] })).status).toBe(403)
  })
})

describe('saved words and highlights', () => {
  const ID = 'notejobswords0000001'
  const words = (more: object = {}) => api('POST', '/api/ai/words', { noteId: ID, words: [{ word: 'ephemeral', sentence: 'An ephemeral joy.' }, { word: 'ebb' }], ...more })
  const sum = (items: unknown, more: object = {}) => api('POST', '/api/ai/highlights', { items, ...more })
  const one = { noteId: ID, text: 'The moon pulls the sea.', note: 'Remember!', label: 'One' }

  it('have their meanings looked up and are summed up', async () => {
    await app.sync.change(WORKSPACE_DOC, (ws) => createNote(ws, { id: ID, title: 'Tides' }))
    expect(await waitFor((await words()).body.jobId)).toMatchObject({ kind: 'words', status: 'done', result: { meanings: { 0: 'short-lived' }, count: 1 } })
    expect(prompts.at(-1)).toContain('An ephemeral joy.')
    expect((await words({ words: [] })).status).toBe(400)
    // ones it doesn't know, or an answer that makes no sense, don't lose the others
    const ten = (word: string) => Array.from({ length: 10 }, () => ({ word }))
    expect(await waitFor((await words({ words: ten('obscure') })).body.jobId)).toMatchObject({ status: 'done', result: { count: 0 } })
    expect(await waitFor((await words({ words: [...ten('ebb'), ...ten('unsaid'), ...ten('obscure')] })).body.jobId)).toMatchObject({ status: 'done', result: { meanings: { 0: 'short-lived' }, count: 2 } })
    expect((await waitFor((await words({ words: ten('unsaid') })).body.jobId)).status).toBe('failed')
    expect(await waitFor((await sum([one, { ...one, text: 'x'.repeat(4000) }])).body.jobId)).toMatchObject({ kind: 'highlights', status: 'done', result: { answer: '## Tides\n- The moon does it [1]', used: 2 } })
    expect(prompts.at(-1)).toContain('=== 1 === Tides, One\nThe moon pulls the sea.\n(Their note: Remember!)')
    // no more than fits is sent, and it's said how many that was
    const long = await waitFor((await sum(Array.from({ length: 40 }, () => ({ ...one, text: 'x'.repeat(4000) })))).body.jobId)
    expect(long.result!.used).toBe(14)
    expect((await sum([])).status).toBe(400)
  })

  it('never go to an AI from an encrypted folder, or a locked one', async () => {
    let f = ''
    await app.sync.change(WORKSPACE_DOC, (ws) => {
      f = createFolder(ws, { name: 'Private words' })
      updateFolder(ws, f, { lock: { salt: '00', hash: '00', iter: 1 } as never })
      updateNote(ws, ID, { folderId: f })
    })
    expect([(await words()).status, (await sum([one])).status]).toEqual([403, 403])
    expect((await words({ unlocked: [f] })).status).toBe(202)
    await app.sync.change(WORKSPACE_DOC, (ws) => updateFolder(ws, f, { lock: { salt: '00', hash: '00', iter: 1, seal: { key: 'x' } } as never }))
    expect([(await words({ unlocked: [f] })).status, (await sum([one], { unlocked: [f] })).status]).toEqual([403, 403])
    expect((await sum([{ ...one, noteId: 'nosuchnote01' }])).status).toBe(404)
  })
})

describe('flash cards from your AI', () => {
  it('answers at once with a job (no proxy timeout on a slow model); the cards come with the finished job', async () => {
    delay = 300
    try {
      const r = await api('POST', '/api/ai/flashcards', { noteId: NOTE, count: 3, background: true })
      expect(r.status).toBe(202)
      const job = await waitFor(r.body.jobId)
      expect(job.status).toBe('done')
      expect(job.result?.cards).toMatchObject([{ front: 'What to buy?', back: 'Milk' }])
    } finally {
      delay = 0
    }
    // older apps still wait on the request itself
    const old = await api('POST', '/api/ai/flashcards', { topic: 'shopping', count: 3 })
    expect(old.status).toBe(200)
    expect(old.body.cards).toHaveLength(1)
  })

  it('makes them from selected text only, in a new deck at the end of its note, each with its place', async () => {
    const ID = 'notejobspart00000001'
    await app.sync.change(WORKSPACE_DOC, (ws) => createNote(ws, { id: ID, title: 'Harbour' }))
    await app.sync.change(noteDocName(ID), (doc) => getContent(doc).insert(0, [new Y.XmlElement('heading')]))
    const src = { noteId: ID, find: 'Buy milk' }
    const ask = (more: object) => api('POST', '/api/ai/flashcards', { noteId: ID, count: 3, background: true, text: 'Buy milk', src, newDeck: 'Harbour', ...more })
    const job = await waitFor((await ask({})).body.jobId)
    expect(job).toMatchObject({ status: 'done', result: { added: 1 } })
    const deck = getContent(app.sync.getDoc(noteDocName(ID))!).get(1) as Y.XmlElement
    expect(deck.getAttribute('title')).toBe('Harbour')
    expect(JSON.parse(String(deck.getAttribute('cards')))).toMatchObject([{ back: 'Milk', src }])
    expect((await ask({ text: '  ' })).status).toBe(400)
    let f = ''
    await app.sync.change(WORKSPACE_DOC, (ws) => {
      updateNote(ws, ID, { readOnly: true })
      f = createFolder(ws, { name: 'Private' })
      updateFolder(ws, f, { lock: { salt: '00', hash: '00', iter: 1, seal: { key: 'x' } } as never })
    })
    expect((await ask({})).status).toBe(409)
    await app.sync.change(WORKSPACE_DOC, (ws) => updateNote(ws, ID, { readOnly: false, folderId: f }))
    expect((await ask({ unlocked: [f] })).status).toBe(403)
  })

  it('puts the cards in the deck itself (it may be in another note, or not open any more), and the job links to that note', async () => {
    const DECK_NOTE = 'notejobsdeck00000001'
    await app.sync.change(WORKSPACE_DOC, (ws) => createNote(ws, { id: DECK_NOTE, title: 'Study' }))
    await app.sync.change(noteDocName(DECK_NOTE), (doc) => {
      const deck = new Y.XmlElement('flashcards')
      deck.setAttribute('deckId', 'deckjobs01')
      deck.setAttribute('title', '')
      deck.setAttribute('cards', '[]')
      getContent(doc).insert(0, [deck])
    })
    const r = await api('POST', '/api/ai/flashcards', { noteId: NOTE, count: 3, background: true, deck: { noteId: DECK_NOTE, deckId: 'deckjobs01' } })
    const job = await waitFor(r.body.jobId)
    expect(job.status).toBe('done')
    expect(job.noteId).toBe(DECK_NOTE)
    expect(job.input).toMatchObject({ fromNoteId: NOTE, deckNoteId: DECK_NOTE })
    expect(job.result?.added).toBe(1)
    const deck = getContent(app.sync.getDoc(noteDocName(DECK_NOTE))!).get(0) as Y.XmlElement
    expect(JSON.parse(String(deck.getAttribute('cards')))).toMatchObject([{ front: 'What to buy?', back: 'Milk' }])
    expect(deck.getAttribute('title')).toBe('Shopping')
  })
})
