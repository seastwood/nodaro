import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import * as Y from 'yjs'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { WORKSPACE_DOC, chapterDeckTitle, chapterQuizTitle, noteQuizzes, createFolder, createNote, getContent, noteDocName, updateFolder, updateNote } from '@nodaro/core'
import { loadConfig } from '../src/config'
import { createApp, type App } from '../src/app'
import { pickPassages } from '../src/askBook'
import { bookTextFrom, hasBookText, passagesOf, saveBookText, textParts, type BookText } from '../src/bookText'
import { decksIn } from '../src/flashcardsWrite'

const TOKEN = 'test-token-0123456789abcdef'
const KEY = 'abc-def-ghi'
let app: App
let base: string
let dir: string
let llm: http.Server
let prompts: string[] = []

/** `each`: characters of filler in a passage */
const book = (each = 40): BookText => ({
  title: 'The Quiet Harbour',
  author: 'Ada Writer',
  chapters: [{ label: 'Part one', depth: 0 }, { label: 'The storm', depth: 1 }, { label: 'The keeper', depth: 1 }, { label: 'Part two', depth: 0 }],
  passages: Array.from({ length: 60 }, (_, i) => ({
    chapter: Math.floor(i / 15),
    cfi: `epubcfi(/6/${i})`,
    text: `${i === 33 ? 'Margaret hid the brass lantern under the stairs. ' : ''}Passage ${i}. ${'boats and tide '.repeat(Math.ceil(each / 15))}`.trim(),
  })),
})

beforeAll(async () => {
  llm = http.createServer(async (req, res) => {
    let body = ''
    for await (const c of req) body += c
    res.writeHead(200, { 'Content-Type': 'application/json' })
    if (req.url?.endsWith('/models')) return res.end(JSON.stringify({ data: [{ id: 'gen' }] }))
    const prompt = JSON.parse(body).messages[0].content.map((c: { text?: string }) => c.text ?? '').join('')
    prompts.push(prompt)
    const n = /\[(\d+)\][^\n]*\nMargaret hid/.exec(prompt)?.[1]
    const content = /quiz questions/.test(prompt) ? `[{"question":"Where is it ${prompts.length}?","choices":["Under the stairs","At sea"],"answer":"Under the stairs"}]` : /flash cards/.test(prompt) && /An index/.test(prompt) ? '[]' : /flash cards/.test(prompt) ? `[{"front":"Q${prompts.length}","back":"A"}]` : n ? `Under the stairs [${n}].` : 'It is about boats [1].'
    res.end(JSON.stringify({ choices: [{ message: { content } }] }))
  })
  await new Promise<void>((r) => llm.listen(0, '127.0.0.1', () => r()))
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-books-'))
  app = createApp(loadConfig({ NODARO_TOKEN: TOKEN, NODARO_DATA_DIR: dir }), { backups: false })
  await new Promise<void>((r) => app.server.listen(0, '127.0.0.1', () => r()))
  base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`
  app.ai.agents.save({ name: 'Gen', kind: 'openai', baseUrl: `http://127.0.0.1:${(llm.address() as AddressInfo).port}/v1`, model: 'gen', vision: false })
})
beforeEach(() => void (prompts = []))
afterAll(async () => {
  await app.close()
  llm.close()
  fs.rmSync(dir, { recursive: true, force: true })
})

const call = async (method: string, url: string, body?: unknown) => {
  const r = await fetch(base + url, { method, headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })
  return { status: r.status, body: (await r.json()) as Record<string, any> }
}
const wait = async (id: string) => (await call('GET', `/api/jobs/${id}/wait`)).body.job
const FILE = 'bookfile00001'
async function bookNote(id: string, folderId: string | null = null) {
  await app.sync.change(WORKSPACE_DOC, (ws) => void createNote(ws, { id, title: 'Harbour', folderId }))
  await app.sync.change(noteDocName(id), (d) => {
    const f = new Y.XmlElement('file')
    f.setAttribute('attachmentId', FILE)
    f.setAttribute('name', 'harbour.epub')
    getContent(d).insert(0, [f, new Y.XmlElement('paragraph')])
  })
}
const send = (noteId: string, more: object = {}, b = book()) => call('POST', '/api/books/text', { noteId, book: KEY, attachmentId: FILE, ...b, ...more })
const ask = async (noteId: string, question: string, more: object = {}, chapter?: { id: number; label: string }) =>
  wait((await call('POST', '/api/jobs', { kind: 'ask', title: question, input: { mode: 'book', notes: [noteId], question, book: { key: KEY, title: 'The Quiet Harbour', chapter }, ...more } })).body.job.id)

describe('choosing passages', () => {
  const b = book(900)
  it('reads a short text whole', () => {
    expect(pickPassages(book(20).passages, b.chapters, 'who?')).toMatchObject({ how: 'all' })
  })
  it('finds the ones about the question, in the book’s order', () => {
    const r = pickPassages(b.passages, b.chapters, 'Where did Margaret hide the lantern?')
    expect(r.how).toBe('matched')
    expect(r.read.map((p) => b.passages.indexOf(p))).toEqual([32, 33, 34])
  })
  it('goes to a quoted passage, whatever its spacing', () => {
    const r = pickPassages(b.passages, b.chapters, 'Explain this passage: “Margaret hid the\nbrass lantern under the stairs.”')
    expect(r.read).toContain(b.passages[33])
    expect(r.read).toContain(b.passages[31])
  })
  it('finds selected words with quotes and a word like “plot” in them', () => {
    const said = { ...b, passages: b.passages.map((p, i) => (i === 40 ? { ...p, text: `“The plot thickens,” said the keeper of the light. ${p.text}` } : p)) }
    const r = pickPassages(said.passages, b.chapters, 'Explain this passage: “"The plot thickens," said the keeper of the light.”')
    expect(r.how).toBe('matched')
    expect(r.read).toContain(said.passages[40])
  })
  it('spreads over all of it for a summary, or when nothing matches', () => {
    for (const q of ['Summarise this book', 'What is the book about?', 'zzz qqq']) {
      const r = pickPassages(b.passages, b.chapters, q)
      expect(r.how).toBe('spread')
      expect(r.read).toContain(b.passages[0])
      expect(r.read).toContain(b.passages[59])
      expect(r.read.reduce((n, p) => n + p.text.length, 0)).toBeLessThanOrEqual(16_000)
    }
  })
})

describe('chapters', () => {
  it('include what’s nested in them', () => {
    const b = book()
    expect(passagesOf(b, 0)).toHaveLength(45)
    expect(passagesOf(b, 1)).toHaveLength(15)
    expect(passagesOf(b, 3)).toHaveLength(15)
    expect(passagesOf(b, 9)).toHaveLength(0)
    expect(passagesOf(b)).toHaveLength(60)
  })
  it('go in parts when they’re long', () => {
    const parts = textParts(book(900).passages, 20_000)
    expect(parts.length).toBeGreaterThan(2)
    expect(parts.every((p) => p.length <= 20_000)).toBe(true)
  })
  it('are checked as they arrive', () => {
    expect(bookTextFrom({ passages: [{ text: '  ' }] })).toBeNull()
    expect(bookTextFrom({ chapters: [{ label: ' A\n b ' }], passages: [{ chapter: 7, cfi: 3, text: 'x' }, null] })).toEqual({ title: '', author: '', chapters: [{ label: 'A b', depth: 0 }], passages: [{ chapter: -1, cfi: '', text: 'x' }] })
  })
})

describe('asking about a book', () => {
  it('answers from its passages, each source with its place, and keeps the chat', async () => {
    await bookNote('booknote0001')
    expect((await call('GET', `/api/books/text?note=booknote0001&book=${KEY}`)).body).toEqual({ stored: false })
    expect((await send('booknote0001', {}, book(900))).status).toBe(200)
    expect((await call('GET', `/api/books/text?note=booknote0001&book=${KEY}`)).body).toEqual({ stored: true })
    const job = await ask('booknote0001', 'Where did Margaret hide the lantern?')
    expect(job.status).toBe('done')
    expect(job.result.sources).toEqual([expect.objectContaining({ noteId: 'booknote0001', title: 'The Quiet Harbour', section: 'The keeper', place: { book: KEY, cfi: 'epubcfi(/6/33)' } })])
    expect(prompts[0]).toContain('by Ada Writer')
    const chats = (await call('GET', '/api/ask/history?noteId=booknote0001')).body.conversations
    expect(chats[0].turns[0].book).toMatchObject({ key: KEY })
  })
  it('says how much it read for a summary, and keeps to the chapter', async () => {
    const all = await ask('booknote0001', 'Summarise this book')
    expect(all.result.answer).toMatch(/spread over the book, about \d+% of it/)
    const one = await ask('booknote0001', 'What is this chapter about?', {}, { id: 3, label: 'Part two' })
    expect(prompts.at(-1)).toContain('Passage 50')
    expect(prompts.at(-1)).not.toContain('Passage 20.')
    expect(one.status).toBe('done')
  })
  it('fails plainly when the text isn’t there', async () => {
    await bookNote('booknote0002')
    expect(await ask('booknote0002', 'Who?')).toMatchObject({ status: 'failed', error: expect.stringMatching(/Open the book/) })
  })
})

describe('flash cards from a chapter', () => {
  it('have a deck of their own, also when two chapters have the same name', () => {
    const b = { title: 'Book', author: '', passages: [], chapters: [['One', 0], ['Chapter 1', 1], ['Two', 0], ['Chapter 1', 1], ['Notes', 0], ['Notes', 0]].map(([label, depth]) => ({ label: String(label), depth: Number(depth) })) }
    expect([0, 1, 3, 4, 5, null].map((c) => chapterDeckTitle(b, c))).toEqual(['One – Book', 'One › Chapter 1 – Book', 'Two › Chapter 1 – Book', 'Notes – Book (1)', 'Notes – Book (2)', 'Book'])
  })
  it('go in a deck at the end of the book’s note, and into the same one the next time', async () => {
    const make = async () => wait((await call('POST', '/api/ai/flashcards', { noteId: 'booknote0001', book: { key: KEY, chapter: 2 } })).body.jobId)
    expect(await make()).toMatchObject({ status: 'done', result: { added: 1 } })
    expect(prompts[0]).toContain('Margaret hid')
    expect(prompts[0]).not.toContain('Passage 50')
    const root = () => getContent(app.sync.getDoc(noteDocName('booknote0001'))!)
    expect(root().toArray().map((c) => (c as Y.XmlElement).nodeName)).toEqual(['file', 'flashcards', 'paragraph'])
    await make()
    expect(prompts[1]).toContain('already has these')
    expect(decksIn(app.sync.getDoc(noteDocName('booknote0001'))!)).toEqual([expect.objectContaining({ title: 'The keeper – The Quiet Harbour', count: 2 })])
    // (its own edits don't take the book's text away)
    expect(hasBookText(app.store, 'booknote0001', KEY)).toBe(true)
  })
  it('are kept when one part of a long chapter gives none', async () => {
    await bookNote('booknote0009')
    const b = book(4000)
    b.passages[44].text = 'An index.'
    b.passages.splice(44, 0, ...Array.from({ length: 5 }, () => ({ ...b.passages[43] })))
    expect((await send('booknote0009', {}, b)).status).toBe(200)
    const j = await wait((await call('POST', '/api/ai/flashcards', { noteId: 'booknote0009', book: { key: KEY, chapter: 2 } })).body.jobId)
    expect(j).toMatchObject({ status: 'done', result: { added: 1, missed: 1, parts: 2 } })
  })
  it('are refused in a read-only note', async () => {
    await app.sync.change(WORKSPACE_DOC, (ws) => updateNote(ws, 'booknote0001', { readOnly: true }))
    expect((await call('POST', '/api/ai/flashcards', { noteId: 'booknote0001', book: { key: KEY, chapter: 2 } })).status).toBe(409)
  })
})

describe('a quiz on a chapter', () => {
  it('goes at the end of the book’s note, by a name the app finds it by; asked again, it gets other questions', async () => {
    await bookNote('booknote0010')
    await send('booknote0010')
    const make = async (chapter?: number) => call('POST', '/api/ai/quiz', { noteId: 'booknote0010', book: { key: KEY, chapter } })
    const title = chapterQuizTitle({ title: 'The Quiet Harbour', chapters: book().chapters }, 2)
    expect(title).toBe('Quiz: The keeper – The Quiet Harbour')
    const [one, same] = await Promise.all([make(2), make(2)])
    expect(same.body.jobId).toBe(one.body.jobId)
    expect(await wait(one.body.jobId)).toMatchObject({ kind: 'quiz', status: 'done', noteId: 'booknote0010', result: { added: 1 } })
    expect(prompts[0]).toContain('Margaret hid')
    expect(prompts[0]).not.toContain('Passage 50')
    const quizzes = () => noteQuizzes(app.sync.getDoc(noteDocName('booknote0010'))!)
    expect(quizzes()).toMatchObject([{ title, tries: [], questions: [{ q: 'Where is it 1?', src: { noteId: 'booknote0010', book: KEY, label: 'The keeper' } }] }])
    await wait((await make(2)).body.jobId)
    expect(prompts[1]).toContain('- Where is it 1?')
    expect(quizzes()).toMatchObject([{ questions: [{}, { q: 'Where is it 2?' }] }])
    expect((await make()).status).toBe(400)
    await app.sync.change(WORKSPACE_DOC, (ws) => updateNote(ws, 'booknote0010', { readOnly: true }))
    expect((await make(2)).status).toBe(409)
  })
})

describe('who may read a book', () => {
  const folder = async (lock: object) => {
    let id = ''
    await app.sync.change(WORKSPACE_DOC, (ws) => {
      id = createFolder(ws, { name: 'Private' })
      updateFolder(ws, id, { lock: { salt: '00', hash: '00', iter: 1, ...lock } as never })
    })
    return id
  }
  it('a locked folder’s: only where it’s unlocked', async () => {
    const f = await folder({})
    await bookNote('booknote0003', f)
    expect((await send('booknote0003')).status).toBe(403)
    expect((await send('booknote0003', { unlocked: [f] })).status).toBe(200)
    expect((await call('POST', '/api/ai/flashcards', { noteId: 'booknote0003', book: { key: KEY, chapter: 2 } })).status).toBe(403)
    expect((await call('POST', '/api/ai/quiz', { noteId: 'booknote0003', book: { key: KEY, chapter: 2 } })).status).toBe(403)
    expect((await ask('booknote0003', 'Who?')).status).toBe('failed')
    expect((await ask('booknote0003', 'Who?', { unlocked: [f] })).status).toBe('done')
  })
  it('an encrypted folder’s: nobody’s, and what was kept goes', async () => {
    const f = await folder({ seal: { key: 'x' } })
    await bookNote('booknote0004')
    await send('booknote0004')
    await app.sync.change(WORKSPACE_DOC, (ws) => updateNote(ws, 'booknote0004', { folderId: f }))
    await expect.poll(() => hasBookText(app.store, 'booknote0004', KEY), { timeout: 8000 }).toBe(false)
    expect((await send('booknote0004', { unlocked: [f] })).status).toBe(403)
    // even if it were there
    saveBookText(app.store, 'booknote0004', KEY, FILE, book())
    expect(await ask('booknote0004', 'Who?', { unlocked: [f] })).toMatchObject({ status: 'failed', error: expect.stringMatching(/encrypted/) })
    expect(prompts).toHaveLength(0)
  })
  it('goes when the note is deleted, or the book is taken out of it', async () => {
    await bookNote('booknote0005')
    await bookNote('booknote0006')
    await send('booknote0005')
    await send('booknote0006')
    await app.sync.change(WORKSPACE_DOC, (ws) => updateNote(ws, 'booknote0005', { trashedAt: Date.now() }))
    await app.sync.change(noteDocName('booknote0006'), (d) => getContent(d).delete(0, 1))
    await expect.poll(() => hasBookText(app.store, 'booknote0005', KEY) || hasBookText(app.store, 'booknote0006', KEY), { timeout: 8000 }).toBe(false)
  })
})
