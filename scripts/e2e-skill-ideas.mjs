import Database from 'better-sqlite3'
import { chromium } from 'playwright'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { ready } from './e2e-server.mjs'

/**
 * A skill an AI suggests, in a real browser: read, added and declined under its to-do, and in Settings, also on a phone.
 * And what it suggests to always remember in a project, which goes in the project's memory note.
 *
 *   npm run build && npm run e2e:skill-ideas [-- screenshot-dir]
 */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SHOTS = process.argv[2] ?? fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-shots-'))
fs.mkdirSync(SHOTS, { recursive: true })
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-e2e-skills-'))
const TOKEN = 'e2e-token-0123456789abcdef'
const PORT = Number(process.env.PORT ?? 8931)
const URL = `http://127.0.0.1:${PORT}`
if (await fetch(URL).then(() => true, () => false)) throw new Error(`port ${PORT} is in use`)
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {})
const server = spawn('node', [path.join(ROOT, 'apps/server/dist/index.js')], {
  env: { ...process.env, NODARO_TOKEN: TOKEN, NODARO_DATA_DIR: DATA, NODARO_PORT: String(PORT), NODARO_HTTPS_PORT: String(PORT + 1), NODARO_SHARE_PORT: '0', NODARO_WEB_DIR: path.join(ROOT, 'apps/web/dist'), NODARO_BACKUP_INTERVAL_HOURS: '0' },
  stdio: 'ignore',
})
const errors = []
const until = async (fn, what, ms = 8000) => {
  const t = Date.now()
  let last
  while (Date.now() - t < ms) {
    if ((last = await fn()) === true) return console.log(`✓ ${what}`)
    await new Promise((r) => setTimeout(r, 100))
  }
  throw new Error(`check failed: ${what} (${JSON.stringify(last)})`)
}
const api = async (method, where, body) => {
  const r = await fetch(`${URL}${where}`, { method, headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) })
  if (!r.ok) throw new Error(`${where}: ${r.status} ${await r.text()}`)
  return r.json()
}
let key
const tool = async (name, args) => {
  const r = await fetch(`${URL}/mcp`, { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })
  const out = (await r.json()).result
  const text = out?.content?.[0]?.text ?? ''
  if (!out || out.isError) throw new Error(`${name}: ${text}`)
  return text
}
let failed = null
let p
try {
  await ready(server, PORT)
  key = (await api('POST', '/api/agent-keys', { name: 'Claude', all: true, tasks: true, write: true })).token
  await api('PUT', '/api/skills/auto', { on: false })
  await tool('create_note', { title: 'Shop', markdown: 'Things to do.' })
  for (const [text, name] of [['Release the app', 'Release an app'], ['Water the plants', 'Water plants'], ['Paint the fence', 'Paint a fence']]) {
    await tool('create_task', { text, note: 'Shop' })
    const task = /task id[^a-z0-9]*([a-z0-9]+:[a-z0-9]+)|([a-z0-9]{8,}:[a-z0-9]{8,})/.exec(await tool('list_tasks', {}))
    const ref = task[1] ?? task[2]
    await tool('claim_task', { task: ref })
    await tool('save_skill', { name, when: `Use when you ${text.toLowerCase()}.`, steps: '1. Look first\n2. Then do it', task: ref })
    await tool('complete_task', { task: ref, summary: 'Done.' })
  }
  const start = async (options) => {
    const page = await (await browser.newContext(options)).newPage()
    page.setDefaultTimeout(6000)
    page.on('pageerror', (e) => errors.push(e.stack || e.message))
    await page.addInitScript(([url, token]) => {
      localStorage.setItem('nodaro.tourSeen', '1')
      localStorage.setItem('nodaro.workspaceShown', JSON.stringify({ v: false }))
      localStorage.setItem('nodaro.settings', JSON.stringify({ serverUrl: url, token }))
    }, [URL, TOKEN])
    await page.goto(URL)
    await page.waitForSelector('.sync-online', { state: 'attached', timeout: 8000 })
    return page
  }
  p = await start({ viewport: { width: 1200, height: 900 } })
  const noteId = /id: ([a-z0-9]+)/.exec(await tool('search_notes', { query: 'Shop' }))[1]
  await p.goto(`${URL}/#note=${noteId}`)
  const box = (name, page = p) => page.locator('li', { hasText: name }).last().locator('.ai-skill-idea')
  await until(async () => (await p.locator('.ai-skill-idea').count()) === 3, 'each suggestion has its buttons')
  await box('Release an app').getByRole('button', { name: 'Read it' }).click()
  await until(async () => ((await box('Release an app').locator('pre').textContent()) ?? '').includes('2. Then do it'), 'its steps can be read first')
  await p.screenshot({ path: path.join(SHOTS, 'read.png') })
  await box('Release an app').getByRole('button', { name: 'Add', exact: true }).click()
  await until(async () => (await p.locator('.ProseMirror').innerText()).includes('added as'), 'one tap adds it, and the line says so')
  await until(async () => (await api('GET', '/api/skills')).skills.map((s) => s.title).join() === 'Release an app', 'only that one is a skill')
  await until(async () => (await p.locator('.ai-skill-idea').count()) === 2, 'its buttons are gone')

  const phone = await start({ viewport: { width: 390, height: 800 }, hasTouch: true, isMobile: true })
  await phone.goto(`${URL}/#note=${noteId}`)
  await phone.locator('.ai-skill-idea').first().waitFor()
  await until(async () => await phone.evaluate(() => [...document.querySelectorAll('.ai-skill-idea button')].every((b) => b.getBoundingClientRect().right <= innerWidth)), 'on a phone nothing is cut off')
  await phone.screenshot({ path: path.join(SHOTS, 'phone.png') })
  await box('Water plants', phone).getByRole('button', { name: 'No thanks' }).tap()
  await until(async () => (await phone.locator('.ProseMirror').innerText()).includes('not added'), 'a finger says no thanks')
  await until(async () => await phone.evaluate(() => document.activeElement?.closest('.ProseMirror') === null), 'without the keyboard coming up')

  await p.keyboard.press('Escape')
  await p.locator('button[aria-label="Settings"], button[title="Settings"], button:has-text("Settings")').first().click()
  await p.locator('.dialog >> text=AI agents').first().click()
  await p.getByLabel('Skills AI suggests').waitFor()
  await p.getByLabel('Skills AI suggests').scrollIntoViewIfNeeded()
  await p.screenshot({ path: path.join(SHOTS, 'settings.png') })
  await p.getByRole('button', { name: 'Add Paint a fence' }).click()
  await until(async () => (await api('GET', '/api/skills')).skills.length === 2 && (await p.getByLabel('Skills AI suggests').count()) === 0, 'added from Settings')

  // a project (as if made in the app), its memory note, and a to-do that suggests what to always remember
  const made = await api('POST', '/api/agent-keys', { name: 'Claude – Shop', all: true, tasks: true, write: true })
  const memory = /id: ([a-z0-9]+)/.exec(await tool('create_note', { title: 'Shop – memory', markdown: 'What AI learned.\n\n- 2026-12-10, an entry' }))[1]
  const db = new Database(path.join(DATA, fs.readdirSync(DATA).find((f) => /\.(db|sqlite)$/.test(f))))
  db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run('projects', JSON.stringify([{ id: 'e2eproject01', name: 'Shop', dir: '/srv/shop', folderId: null, memoryNoteId: memory, keyId: made.key.id, createdAt: 1 }]))
  db.close()
  key = made.token
  await tool('create_task', { text: 'Count the stock', note: noteId })
  const ref = new RegExp(`${noteId}:[a-z0-9]+`).exec(await tool('list_tasks', {}))[0]
  await tool('claim_task', { task: ref })
  await tool('suggest_memory', { text: '- Never sell the last one', why: 'A first one', task: ref })
  await tool('complete_task', { task: ref, summary: 'Counted.' })
  await p.goto(`${URL}/#note=${noteId}`)
  await p.reload()
  await box('Count the stock').getByRole('button', { name: 'Read it' }).click()
  await until(async () => ((await box('Count the stock').innerText()) ?? '').includes('The diary stays as it is'), 'what to always remember can be read first')
  await box('Count the stock').scrollIntoViewIfNeeded()
  await p.screenshot({ path: path.join(SHOTS, 'memory.png') })
  await box('Count the stock').getByRole('button', { name: 'Add', exact: true }).click()
  await until(async () => /Always true\s+- Never sell the last one\s+## Diary\s+- 2026-12-10, an entry/.test(await tool('read_note', { note: memory })), 'one tap puts it above the diary in the memory note')
  if (errors.length) throw new Error(errors.join('\n'))
} catch (e) {
  failed = e
  await p?.screenshot({ path: path.join(SHOTS, 'failed.png') }).catch(() => {})
} finally {
  await browser.close()
  server.kill()
  fs.rmSync(DATA, { recursive: true, force: true })
}
console.log(`screenshots: ${SHOTS}`)
if (failed) {
  console.error(failed)
  process.exit(1)
}
