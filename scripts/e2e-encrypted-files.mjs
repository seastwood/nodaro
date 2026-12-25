import { chromium } from 'playwright'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import Database from 'better-sqlite3'
import * as Y from 'yjs'

/**
 * End-to-end check of adding files to an encrypted folder: the real server and a browser, with
 * everything the page sends (requests and sync messages) looked through. No file's name, title or
 * content may leave it readable, not even for a moment – nor a copy's or a meeting's title, or a
 * recording, also when the folder locks while it runs.
 *
 *   npm run build && node scripts/e2e-encrypted-files.mjs [screenshot-dir]
 */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SHOTS = process.argv[2] ?? fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-encf-shots-'))
fs.mkdirSync(SHOTS, { recursive: true })
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-encf-'))
const TOKEN = 'e2e-token-0123456789abcdef'
const PORT = 8817
const server = spawn('node', [path.join(ROOT, 'apps/server/dist/index.js')], {
  env: { ...process.env, NODARO_TOKEN: TOKEN, NODARO_DATA_DIR: DATA, NODARO_PORT: String(PORT), NODARO_WEB_DIR: path.join(ROOT, 'apps/web/dist'), NODARO_BACKUP_INTERVAL_HOURS: '0', NODARO_SHARE_PORT: '0' },
  stdio: ['ignore', 'ignore', 'inherit'],
})
const URL = `http://127.0.0.1:${PORT}/`
for (let i = 0; i < 60 && !(await fetch(URL).catch(() => null)); i++) await new Promise((r) => setTimeout(r, 250))
let browser = null
const PASSWORD = 'correct horse 42'
const errors = []

/** all the page sent, as text */
const sent = []
const sentWith = (text) => sent.filter((s) => s.includes(text)).map((s) => s.slice(0, 80).replace(/[^ -~]/g, '.'))

const row = (p, name) => p.locator('.folder-row', { has: p.locator('.folder-name', { hasText: new RegExp(`^${name}$`) }) })
async function folderMenu(p, name, item) {
  await row(p, name).hover()
  await row(p, name).locator('.row-menu').click()
  await p.click(`[role="menu"] >> text=${item}`)
}
async function newFolder(p, name) {
  await p.click('button[aria-label="New folder"]')
  await p.keyboard.type(name)
  await p.keyboard.press('Enter')
  await row(p, name).waitFor()
}
async function passwordDialog(p, { current, fresh, encrypt } = {}) {
  const d = p.locator('.password-dialog')
  await d.waitFor()
  if (current) await d.locator('input[autocomplete="current-password"]').fill(current)
  if (fresh) {
    const inputs = d.locator('input[autocomplete="new-password"]')
    await inputs.nth(0).fill(fresh)
    await inputs.nth(1).fill(fresh)
  }
  if (encrypt) await d.locator('label.check', { hasText: 'Encrypt its notes too' }).locator('input').check()
  await d.locator('button[type="submit"]').click()
  await d.waitFor({ state: 'detached', timeout: 20000 })
}

/** the notes' entries in the note list, as the server has it */
function entries() {
  const db = new Database(path.join(DATA, 'nodaro.db'), { readonly: true })
  try {
    const doc = new Y.Doc()
    for (const r of db.prepare("SELECT state FROM documents WHERE name = 'workspace'").all()) Y.applyUpdate(doc, new Uint8Array(r.state))
    return Object.values(doc.getMap('notes').toJSON())
  } finally {
    db.close()
  }
}
async function until(fn, ms = 15000) {
  for (const t = Date.now(); Date.now() - t < ms; await new Promise((r) => setTimeout(r, 250))) if (await fn()) return true
  return false
}

let failed = false
const check = (ok, msg) => {
  console.log(`${ok ? '✓' : '✗'} ${msg}`)
  if (!ok) failed = true
}

try {
  browser = await chromium.launch({
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
    ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}),
  })
  const p = await (await browser.newContext({ viewport: { width: 1180, height: 820 } })).newPage()
  p.setDefaultTimeout(15000)
  p.on('pageerror', (e) => errors.push(e.message))
  p.on('dialog', (d) => void d.accept()) // (moving a note into the encrypted folder asks first)
  p.on('request', (r) => sent.push(`${r.method()} ${decodeURIComponent(r.url())} ${decodeURIComponent(r.headers()['x-file-name'] ?? '')} ${r.postDataBuffer()?.toString('latin1') ?? ''}`))
  p.on('websocket', (w) => w.on('framesent', (f) => sent.push(`WS ${Buffer.from(f.payload).toString('latin1')}`)))
  // (a file's contents aren't in Playwright's requests: read in the page as they're handed to fetch)
  await p.exposeFunction('sawBody', (url, text) => void sent.push(`BODY ${url} ${text}`))
  await p.addInitScript(() => {
    const real = window.fetch
    window.fetch = async (input, init) => {
      if (init?.body) await window.sawBody(String(input?.url ?? input), await new Response(init.body).text())
      return real(input, init)
    }
  })
  await p.goto(URL)
  await p.evaluate(([u, t]) => {
    localStorage.setItem('nodaro.settings', JSON.stringify({ serverUrl: u, token: t }))
    localStorage.setItem('nodaro.workspaceShown', JSON.stringify({ v: false }))
    localStorage.setItem('nodaro.tourSeen', 'true')
  }, [URL.slice(0, -1), TOKEN])
  await p.reload()
  await p.waitForSelector('.sync-online')

  const pick = async (files) => {
    await p.locator('button[aria-label="Add files"] ~ input[type="file"]').first().setInputFiles(files.map(([name, mimeType, text]) => ({ name, mimeType, buffer: Buffer.from(text) })))
  }

  // an ordinary folder: as before (and proof that what's sent is seen here)
  await newFolder(p, 'Plain')
  await row(p, 'Plain').click()
  await pick([['openfile.bin', 'application/octet-stream', 'opencontent']])
  await p.locator('.note-content', { hasText: 'openfile.bin' }).waitFor()
  for (let i = 0; i < 40 && !(sentWith('openfile').length && sentWith('opencontent').length); i++) await p.waitForTimeout(250)
  check(sentWith('openfile').length > 0 && sentWith('opencontent').length > 0, 'an ordinary folder’s file goes up readable')

  await newFolder(p, 'Vault')
  await folderMenu(p, 'Vault', 'Lock with password…')
  await passwordDialog(p, { fresh: PASSWORD, encrypt: true })
  await row(p, 'Vault').click()
  const before = sent.length
  await pick([['hushfile.bin', 'application/octet-stream', 'hushcontent']])
  await p.locator('.note-content', { hasText: 'hushfile.bin' }).waitFor()
  check(true, 'a file added to the encrypted folder opens')
  await row(p, 'Vault').click()
  await pick([['hushnote.md', 'text/markdown', '# hushtitle\n\nhushwords']])
  await p.locator('.note-content', { hasText: 'hushwords' }).waitFor()
  check(true, 'a Markdown file becomes a note there')
  // a copy of it, and a meeting
  const noteRow = (text) => p.locator('li', { has: p.locator('.note-title', { hasText: text }) }).first()
  const noteMenu = async (text, item) => {
    await noteRow(text).hover()
    await noteRow(text).locator('.row-more').click()
    await p.locator('[role="menu"]').getByText(item, { exact: true }).click()
  }
  await noteMenu('hushfile.bin', 'Duplicate')
  check(await until(async () => (await p.locator('.note-title', { hasText: 'hushfile.bin' }).count()) === 2), 'a copy of the file note is listed')
  // a file note moved in: its file's details go from the note list on the server, and still show here
  await row(p, 'Plain').click()
  await noteMenu('openfile.bin', 'Move to folder…')
  await p.locator('.move-row', { hasText: 'Vault' }).click()
  check(await until(() => entries().every((n) => !n.file) && !JSON.stringify(entries()).includes('openfile')), 'a file note moved in leaves no file details readable on the server')
  await row(p, 'Vault').click()
  check(await until(async () => /BIN/.test(await noteRow('openfile.bin').locator('.note-snippet').innerText())), 'and its details still show in the list here')
  await p.waitForTimeout(12000) // past the wait for readable files, and the sync of the note's details
  check(sent.slice(before).some((s) => s.startsWith('PUT') && s.includes('/api/attachments/')), 'the encrypted file was uploaded')
  check(sentWith('hush').length === 0, `nothing readable was sent (found: ${sentWith('hush').join(' | ') || 'nothing'})`)
  await p.screenshot({ path: path.join(SHOTS, 'vault.png') })

  // a recording that's running as the folder locks
  await noteRow('hushnote').click()
  await p.locator('.note-content', { hasText: 'hushwords' }).waitFor()
  await p.click('button[aria-label="Record"]')
  await p.click('[role="menu"] >> text=Record audio')
  await p.locator('.tb.recording').waitFor()
  await p.waitForTimeout(2500)
  const uploads = () => sent.filter((s) => s.startsWith('PUT') && s.includes('/api/attachments/')).length
  const had = uploads()
  await folderMenu(p, 'Vault', 'Lock now')
  await p.waitForTimeout(500)
  check((await p.getByText('hushnote').count()) === 0, 'locked: the title is gone from the screen')
  await p.locator('.recording-pill-stop, .tb.recording').first().click()
  check(await until(() => uploads() > had), 'the recording is uploaded')
  await p.getByText('kept on this device, encrypted').first().waitFor()
  check(true, 'and waits for its folder to be unlocked')
  check(!sent.some((s) => /audio\/webm|audio\/mp4|Recording \d|webmB/.test(s)), 'nothing of it was sent readable')
  await row(p, 'Vault').click()
  await p.locator('input[type="password"]').first().fill(PASSWORD)
  await p.keyboard.press('Enter')
  await noteRow('hushnote').click()
  await p.locator('.audio-block').waitFor()
  await p.waitForTimeout(3000)
  check((await p.locator('.audio-block').count()) === 1, 'unlocked: the recording is in its note, once')
  await p.screenshot({ path: path.join(SHOTS, 'recording.png') })
} catch (e) {
  failed = true
  console.error(e)
  await browser?.contexts()[0]?.pages()[0]?.screenshot({ path: path.join(SHOTS, 'failed.png') }).catch(() => {})
} finally {
  if (errors.length) console.log('page errors:\n' + errors.join('\n'))
  console.log(`screenshots in ${SHOTS}`)
  await browser?.close()
  server.kill()
  fs.rmSync(DATA, { recursive: true, force: true })
  process.exit(failed || errors.length ? 1 : 0)
}
