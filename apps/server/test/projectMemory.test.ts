import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import * as Y from 'yjs'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { WORKSPACE_DOC, createFolder, createNote, getContent, noteDocName, noteToMarkdown, updateNote } from '@nodaro/core'
import { loadConfig } from '../src/config'
import { createApp, type App } from '../src/app'
import { markdownToNodes } from '../src/importNotes'
import { ALWAYS_MAX, alwaysText, findEntries, memoryDue } from '../src/projectMemory'
import { START_CHARS } from '../src/projects'

const TOKEN = 'test-token-0123456789abcdef'
const FOLDER = 'foldermemory0001'
const MEMORY = 'notememory000001'
const fill = (doc: Y.Doc, md: string) => {
  const root = getContent(doc)
  if (root.length) root.delete(0, root.length)
  root.insert(0, markdownToNodes(md, { attach: () => null, noteFor: () => null }))
}
const docOf = (md: string) => {
  const d = new Y.Doc()
  fill(d, md)
  return d
}

describe('“Always true” in a memory note', () => {
  it('is what’s under that heading, up to the diary', () => {
    expect(alwaysText(docOf('# M\n\n- old entry'))).toBeNull()
    expect(alwaysText(docOf('# M\n\n## Always true\n\n## Diary\n\n- x'))).toBe('')
    expect(alwaysText(docOf('# M\n\n## always true:\n\n- **Never** push\n\n### Places\n\n- here\n\n## 2026-12-10\n\n- x'))).toBe('- **Never** push\n\n### Places\n\n- here')
    // a heading that's higher than the diary's doesn't take the diary in
    expect(alwaysText(docOf('# Always true\n\n- rule\n\n## 2026-12-10\n\n- x'))).toBe('- rule')
  })

  it('finds entries of the diary by words, the last ones first when there are too many', () => {
    const md = '# M\n\n## 2026-12-10\n\n- Updater: broke\n  on restart\n- Login\n\n## 2026-12-11\n\n- The updater again\n\n```\n# updater not a heading\n```'
    const out = findEntries(md, 'UPDATER')
    expect(out).toContain('3 parts')
    expect(out).toContain('## 2026-12-10\n- Updater: broke\n  on restart')
    expect(out).not.toContain('Login')
    expect(findEntries(md, '2026-12-10 login')).toContain('1 part ')
    expect(findEntries(md, 'zebra')).toContain('Nothing in this note')
    const many = findEntries(Array.from({ length: 50 }, (_, i) => `- word ${i} ${'x'.repeat(100)}`).join('\n'), 'word', 1000)
    expect(many).toContain('- word 49')
    expect(many).not.toContain('- word 1 ')
  })
})

describe('a project’s memory, from suggestion to session', () => {
  let app: App
  let base: string
  let dir: string
  let token: string
  beforeAll(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-memory-'))
    app = createApp(loadConfig({ NODARO_TOKEN: TOKEN, NODARO_DATA_DIR: dir, NODARO_AUTO_HANDWRITING: 'false' }), { backups: false })
    await new Promise<void>((r) => app.server.listen(0, '127.0.0.1', () => r()))
    base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`
    await app.sync.change(WORKSPACE_DOC, (ws) => {
      createFolder(ws, { id: FOLDER, name: 'Site' })
      createNote(ws, { id: MEMORY, title: 'Site – memory', folderId: FOLDER })
      createNote(ws, { id: 'noteshop00000001', title: 'Shop', folderId: FOLDER })
    })
    const made = (await call('POST', '/api/agent-keys', { name: 'Claude – Site', folders: [FOLDER], tasks: true, write: true })).body
    token = made.token
    app.store.setSetting('projects', [{ id: 'proj000000000001', name: 'Site', dir: '/srv/site', folderId: FOLDER, memoryNoteId: MEMORY, keyId: made.key.id, createdAt: 1 }])
  })
  afterAll(async () => {
    await app.close()
    fs.rmSync(dir, { recursive: true, force: true })
  })
  const call = async (method: string, p: string, body?: unknown, key = TOKEN) => {
    const r = await fetch(base + p, { method, headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })
    return { status: r.status, body: await r.json() }
  }
  const rpc = (key: string, method: string, params: unknown) => call('POST', '/mcp', { jsonrpc: '2.0', id: 1, method, params }, key)
  const tool = async (name: string, args: unknown) => {
    const { result } = (await rpc(token, 'tools/call', { name, arguments: args })).body
    return { error: Boolean(result.isError), text: result.content[0].text as string }
  }
  const session = async (assigned = true) => (await fetch(`${base}/mcp/context${assigned ? '?assigned=1' : ''}`, { headers: { Authorization: `Bearer ${token}` } })).text()
  const memory = () => noteToMarkdown(app.sync.getDoc(noteDocName(MEMORY))!)
  const ideas = async () => (await call('GET', '/api/skills')).body.ideas as { id: string; memory?: boolean; steps: string }[]
  const diary = Array.from({ length: 80 }, (_, i) => `- Entry ${i} ${'z'.repeat(100)}`).join('\n')

  it('asks for a first one once the diary is long, and changes nothing until it’s added', async () => {
    await app.sync.change(noteDocName(MEMORY), (d) => fill(d, '# Site – memory\n\nWhat AI learned.\n\n- short'))
    expect(await session()).not.toContain('suggest_memory')
    await app.sync.change(noteDocName(MEMORY), (d) => fill(d, `# Site – memory\n\nWhat AI learned.\n\n## 2026-12-10\n\n${diary}`))
    expect(await session()).toContain('has no “Always true” part yet')
    expect(await session()).toContain('- Entry 79')
    expect(await session(false)).not.toContain('suggest_memory')
    // only a project's own key has the tool
    const names = async (k: string) => ((await rpc(k, 'tools/list', {})).body.result.tools as { name: string }[]).map((t) => t.name)
    expect(await names(token)).toContain('suggest_memory')
    const other = (await call('POST', '/api/agent-keys', { name: 'Other', all: true, write: true })).body.token
    expect(await names(other)).not.toContain('suggest_memory')

    expect((await tool('suggest_memory', { text: 'x'.repeat(ALWAYS_MAX + 1) })).error).toBe(true)
    expect((await tool('suggest_memory', { text: '- rule\n\n### 2026-12-10\n\n- x' })).error).toBe(true)
    expect((await tool('suggest_memory', { text: '- rule #ai-context' })).error).toBe(true)
    // nor can it begin that part itself
    for (const markdown of ['## Always true\n\n- rule', 'Always true\n---\n\n- rule']) expect((await tool('append_to_note', { note: MEMORY, markdown })).text).toContain('suggest_memory')
    // (with a to-do: a line under it)
    await tool('create_task', { text: 'Fix the footer', note: 'Shop' })
    const ref = /noteshop00000001:[a-z0-9]+/.exec((await tool('list_tasks', {})).text)![0]
    await tool('claim_task', { task: ref })
    const before = memory()
    expect(await tool('suggest_memory', { text: '# Rules\n\n- Never push on Friday, see [[Shop]]\n\n```\n# a comment\n```', why: 'A first one', task: ref })).toMatchObject({ error: false })
    await tool('complete_task', { task: ref, summary: 'Done.' })
    expect(noteToMarkdown(app.sync.getDoc(noteDocName('noteshop00000001'))!)).toContain('Suggests what AI should always know in this project, for [[Site – memory]]: A first one')
    expect(memory()).toBe(before)
    expect(await session()).not.toContain('suggest_memory')

    const [idea] = await ideas()
    expect(idea.memory).toBe(true)
    expect((await call('POST', `/api/skills/ideas/${idea.id}`, { add: true })).status).toBe(200)
    const after = memory()
    expect(after).toMatch(/What AI learned\.\n\n## Always true\n\n### Rules\n\n- Never push on Friday, see \[\[Shop\]\]\n\n```\n# a comment\n```\n\n## 2026-12-10\n\n- Entry 0/)
    expect(after).toContain('- Entry 79')
    expect(app.store.listVersions(noteDocName(MEMORY)).some((x) => x.label?.includes('Always true'))).toBe(true)
    expect(noteToMarkdown(app.sync.getDoc(noteDocName('noteshop00000001'))!)).toContain('A first one · added')
    // it isn't a skill
    expect((await call('GET', '/api/skills')).body.skills).toEqual([])
  })

  it('then gives every session that part, and the diary only when it’s looked up', async () => {
    const text = await session()
    expect(text).toContain('Never push on Friday')
    expect(text).not.toContain('- Entry 79')
    expect(text).toContain('find:')
    const found = await tool('read_note', { note: MEMORY, find: 'entry 42' })
    expect(found.text).toContain('- Entry 42')
    expect(found.text).not.toContain('- Entry 41')
    // whatever it holds and whatever else there is, a session's start stays within its limit
    await app.sync.change(WORKSPACE_DOC, (ws) => {
      createNote(ws, { id: 'notecontext00001', title: 'Rules', folderId: FOLDER })
      updateNote(ws, 'notecontext00001', { tags: ['ai-context'] })
    })
    await app.sync.change(noteDocName('notecontext00001'), (d) => fill(d, `# Rules\n\n${'rule '.repeat(1100)}`))
    await app.sync.change(noteDocName(MEMORY), (d) => fill(d, `# Site – memory\n\n## Always true\n\n- First rule\n${`- ${'y'.repeat(97)}\n`.repeat(60)}\n## Diary\n\n${diary}`))
    for (const a of [true, false]) {
      const full = await session(a)
      expect(full.length).toBeLessThanOrEqual(START_CHARS + 1)
      expect(full).toContain('- First rule')
      expect(full).toContain('cut off here')
    }
  })

  it('keeps its limit when AI adds to it, and the diary’s entries out of it', async () => {
    expect((await tool('append_to_note', { note: MEMORY, under: 'Always true', markdown: '- one more' })).text).toContain('room for 0 more')
    await app.sync.change(noteDocName(MEMORY), (d) => fill(d, '# Site – memory\n\n## Always true\n\n- A rule'))
    expect((await tool('append_to_note', { note: MEMORY, under: 'Always true', markdown: '- Another' })).error).toBe(false)
    expect((await tool('append_to_note', { note: MEMORY, markdown: '- 2027-01-02, did it' })).error).toBe(false)
    expect((await tool('append_to_note', { note: MEMORY, markdown: '- 2027-01-03, and this' })).error).toBe(false)
    expect(alwaysText(app.sync.getDoc(noteDocName(MEMORY))!)).toBe('- A rule\n\n- Another')
    expect(memory().match(/## Diary/g)).toHaveLength(1)
    // whatever the heading looks like, and with headings of its own
    await app.sync.change(noteDocName(MEMORY), (d) => fill(d, `# Always true:\n\n- A rule\n\n### Places\n\n- ${'p'.repeat(3900)}\n\n## 2026-12-10\n\n- x`))
    expect((await tool('append_to_note', { note: MEMORY, under: 'Always true', markdown: '- Another' })).error).toBe(false)
    expect(alwaysText(app.sync.getDoc(noteDocName(MEMORY))!)).toContain('- Another')
    expect((await tool('append_to_note', { note: MEMORY, under: 'Places', markdown: '- ' + 'q'.repeat(200) })).text).toContain('more characters')
    const whole = (await tool('read_note', { note: MEMORY, images: false })).text.split('---\n\n')[1]
    expect((await tool('read_note', { note: MEMORY, images: false, from: 100 })).text.split('---\n\n')[1]).toBe(whole.slice(100))
  })

  it('doesn’t undo what you changed meanwhile, and asks for a tidy-up only now and then', async () => {
    await tool('suggest_memory', { text: '- New rule' })
    await tool('append_to_note', { note: MEMORY, under: 'Always true', markdown: '- Yours' })
    const [idea] = await ideas()
    expect((await call('POST', `/api/skills/ideas/${idea.id}`, { add: true })).status).toBeGreaterThanOrEqual(400)
    expect(memory()).toContain('- Yours')
    const due = (size: number, days: number) => memoryDue(app.store, app.sync, MEMORY, size, '- x', Date.now() + days * 86_400_000)
    expect(due(90_000, 15)).toBeNull() // one waits
    expect((await call('POST', `/api/skills/ideas/${idea.id}`, { add: false })).status).toBe(200)
    expect(due(90_000, 1)).toBeNull()
    expect(due(1_000, 15)).toBeNull()
    expect(due(90_000, 15)).toMatchObject({ first: false })
  })
})
