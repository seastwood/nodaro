import { chromium } from 'playwright'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import Database from 'better-sqlite3'
import * as Y from 'yjs'
import { HocuspocusProvider } from '@hocuspocus/provider'

/**
 * End-to-end check of daily notes in an encrypted folder: nothing of one is sent readable but its day,
 * none is made while the folder is locked, a second device opens the same one, and one left empty by
 * an older version is filled when it's next opened.
 *
 *   npm run build && node scripts/e2e-encrypted-daily.mjs [screenshot-dir]
 */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SHOTS = process.argv[2] ?? fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-encd-shots-'))
fs.mkdirSync(SHOTS, { recursive: true })
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-encd-'))
const TOKEN = 'e2e-token-0123456789abcdef'
const PORT = 8823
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

const now = new Date()
const DAY = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
const TITLE = now.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })
const days = () => entries().filter((n) => n.daily === DAY && !n.trashedAt)

async function device(name) {
  const p = await (await browser.newContext({ viewport: { width: 1180, height: 820 }, serviceWorkers: 'block', locale: 'en-US' })).newPage()
  p.setDefaultTimeout(8000)
  p.on('pageerror', (e) => errors.push(`${name}: ${e.message}`))
  p.on('request', (r) => sent.push(`${r.method()} ${r.url()} ${r.postDataBuffer()?.toString('latin1') ?? ''}`))
  p.on('websocket', (w) => w.on('framesent', (f) => sent.push(`WS ${Buffer.from(f.payload).toString('latin1')}`)))
  await p.goto(URL)
  await p.evaluate(([u, t]) => {
    localStorage.setItem('nodaro.settings', JSON.stringify({ serverUrl: u, token: t }))
    localStorage.setItem('nodaro.workspaceShown', JSON.stringify({ v: false }))
    localStorage.setItem('nodaro.tourSeen', 'true')
  }, [URL.slice(0, -1), TOKEN])
  await p.reload()
  await p.waitForSelector('.sync-online')
  return p
}
const today = (p) => p.evaluate(() => void (location.hash = '#today'))
const heading = (p, text = TITLE) => p.locator('.note-content h1', { hasText: text }).first().waitFor().then(() => true, () => false)
async function unlock(p) {
  await row(p, 'Daily notes').click()
  await p.locator('input[type="password"]').first().fill(PASSWORD)
  await p.keyboard.press('Enter')
  await p.locator('input[type="password"]').first().waitFor({ state: 'detached' })
}

let client = null
try {
  browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {})
  const p = await device('A')
  await newFolder(p, 'Daily notes')
  await folderMenu(p, 'Daily notes', 'Lock with password…')
  await passwordDialog(p, { fresh: PASSWORD, encrypt: true })

  await folderMenu(p, 'Daily notes', 'Lock now')
  await today(p)
  check(await p.getByText('Its folder is locked').first().waitFor().then(() => true, () => false), 'locked: it says to unlock the folder first')
  await p.screenshot({ path: path.join(SHOTS, 'locked.png') })
  await p.waitForTimeout(1500)
  check(days().length === 0 && !JSON.stringify(entries()).includes(TITLE), 'and no note is made')

  await unlock(p)
  await today(p)
  check(await heading(p), 'unlocked: today’s note opens with the day as heading')
  check(await until(() => days().length === 1 && days()[0].sealedMeta), 'it’s on the server with sealed details')
  await p.waitForTimeout(3000)
  check(sentWith(TITLE).length === 0, `its title was never sent readable (found: ${sentWith(TITLE).join(' | ') || 'nothing'})`)

  // a second device
  const b = await device('B')
  await today(b)
  await b.locator('.locked-screen button').click()
  await b.locator('input[type="password"]').first().waitFor()
  check(true, 'another device, locked: the same note asks for the password')
  await b.locator('input[type="password"]').first().fill(PASSWORD)
  await b.keyboard.press('Enter')
  check(await heading(b), 'and opens with the text')
  check(days().length === 1, 'still one note for the day')
  await b.context().close()

  // one left empty by an older version: made while locked, with a readable title and no text
  await folderMenu(p, 'Daily notes', 'Lock now')
  const doc = new Y.Doc()
  client = new HocuspocusProvider({ url: `ws://127.0.0.1:${PORT}/sync`, name: 'workspace', document: doc, token: TOKEN })
  check(await until(() => client.isSynced && days().length === 1), 'the note list is read')
  const old = [...doc.getMap('notes').values()].find((n) => n.get('daily') === DAY)
  const empty = new Y.Map()
  doc.transact(() => {
    old.set('trashedAt', Date.now())
    for (const [k, v] of Object.entries({ id: 'leftempty01', title: TITLE, snippet: '', folderId: old.get('folderId'), order: 5, createdAt: Date.now(), updatedAt: Date.now(), pinned: false, trashedAt: null, daily: DAY })) empty.set(k, v)
    doc.getMap('notes').set('leftempty01', empty)
  })
  check(await until(() => days()[0]?.id === 'leftempty01'), 'a day’s note left empty is there')
  await unlock(p)
  check(await until(() => days()[0]?.sealedMeta), 'unlocking seals its details')
  await p.locator('.note-title').first().click()
  check(await heading(p), 'opened from the list, it gets the day as heading')
  await row(p, 'Nodaro Setup').click()
  await p.locator('.note-title').first().click()
  await today(p)
  await heading(p)
  await p.waitForTimeout(1500)
  check((await p.locator('.note-content h1', { hasText: TITLE }).count()) === 1, 'once')
  await p.screenshot({ path: path.join(SHOTS, 'filled.png') })
} catch (e) {
  failed = true
  console.error(e)
  for (const [i, c] of (browser?.contexts() ?? []).entries()) await c.pages()[0]?.screenshot({ path: path.join(SHOTS, `failed-${i}.png`) }).catch(() => {})
} finally {
  if (errors.length) console.log('page errors:\n' + errors.join('\n'))
  console.log(`screenshots in ${SHOTS}`)
  client?.destroy()
  await browser?.close()
  server.kill()
  fs.rmSync(DATA, { recursive: true, force: true })
  process.exit(failed || errors.length ? 1 : 0)
}
