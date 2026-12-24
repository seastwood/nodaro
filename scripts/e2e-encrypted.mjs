import { chromium } from 'playwright'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import Database from 'better-sqlite3'

/**
 * End-to-end check of encrypted folders: the real server and two browser
 * "devices". A folder locked and encrypted on one device: its note's text
 * never reaches the server's database (documents, search, versions, the note
 * list), the other device reads and edits it once unlocked, and an existing
 * readable folder can be encrypted and made readable again.
 *
 *   npm run build && node scripts/e2e-encrypted.mjs [screenshot-dir]
 */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SHOTS = process.argv[2] ?? fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-enc-shots-'))
fs.mkdirSync(SHOTS, { recursive: true })
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-enc-'))
const TOKEN = 'e2e-token-0123456789abcdef'
const PORT = 8813
const server = spawn('node', [path.join(ROOT, 'apps/server/dist/index.js')], {
  env: { ...process.env, NODARO_TOKEN: TOKEN, NODARO_DATA_DIR: DATA, NODARO_PORT: String(PORT), NODARO_WEB_DIR: path.join(ROOT, 'apps/web/dist'), NODARO_BACKUP_INTERVAL_HOURS: '0', NODARO_SHARE_PORT: '0' },
  stdio: ['ignore', 'ignore', 'inherit'],
})
const URL = `http://127.0.0.1:${PORT}/`
for (let i = 0; i < 60 && !(await fetch(URL).catch(() => null)); i++) await new Promise((r) => setTimeout(r, 250))
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {})
const errors = []
const PASSWORD = 'correct horse 42'

async function device(name) {
  const ctx = await browser.newContext({ viewport: { width: 1180, height: 820 } })
  const page = await ctx.newPage()
  page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`))
  await page.goto(URL)
  await page.evaluate(([u, t]) => {
    localStorage.setItem('nodaro.settings', JSON.stringify({ serverUrl: u, token: t }))
    localStorage.setItem('nodaro.workspaceShown', JSON.stringify({ v: false }))
    localStorage.setItem('nodaro.tourSeen', 'true')
  }, [URL.slice(0, -1), TOKEN])
  await page.reload()
  await page.waitForSelector('.app')
  await page.waitForSelector('.sync-online', { timeout: 15000 })
  return page
}

/** everything the server keeps that could hold note text */
function serverHas(text) {
  const db = new Database(path.join(DATA, 'nodaro.db'), { readonly: true, fileMustExist: false })
  try {
    const where = []
    for (const r of db.prepare('SELECT name, state FROM documents').all()) if (Buffer.from(r.state).includes(text)) where.push(`document ${r.name}`)
    for (const r of db.prepare('SELECT note_id, title, body FROM notes_fts').all()) if (`${r.title} ${r.body}`.includes(text)) where.push(`search ${r.note_id}`)
    for (const r of db.prepare('SELECT doc_name, state FROM versions').all()) if (Buffer.from(r.state).includes(text)) where.push(`version ${r.doc_name}`)
    return where
  } finally {
    db.close()
  }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
/** the server stores a few seconds after edits settle */
async function until(fn, what, ms = 25000) {
  const t0 = Date.now()
  for (;;) {
    if (await fn()) return
    if (Date.now() - t0 > ms) throw new Error(`timed out: ${what}`)
    await sleep(500)
  }
}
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
async function newNote(p, folder, lines) {
  await row(p, folder).click()
  await p.click('button[aria-label="New note"]')
  await p.waitForSelector('.note-content')
  await p.click('.note-content')
  for (const [i, l] of lines.entries()) {
    if (i) await p.keyboard.press('Enter')
    await p.keyboard.type(l)
  }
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
  await p.screenshot({ path: path.join(SHOTS, `dialog-${Date.now()}.png`) })
  await d.locator('button[type="submit"]').click()
  await d.waitFor({ state: 'detached', timeout: 20000 })
}

let failed = false
const check = (ok, msg) => {
  console.log(`${ok ? '✓' : '✗'} ${msg}`)
  if (!ok) failed = true
}

try {
  const a = await device('A')

  // 1. a new folder, locked and encrypted from the start
  await newFolder(a, 'Vault')
  await folderMenu(a, 'Vault', 'Lock with password…')
  await passwordDialog(a, { fresh: PASSWORD, encrypt: true })
  await newNote(a, 'Vault', ['Bank PIN', 'the code is 4417 zebra'])
  await sleep(1500)
  await until(() => serverHas('Encrypted note').length > 0, 'the note list says "Encrypted note"')
  // and its stored note has sealed pieces
  await until(() => {
    const db = new Database(path.join(DATA, 'nodaro.db'), { readonly: true })
    const n = db.prepare("SELECT COUNT(*) c FROM documents WHERE name LIKE 'note:%' AND length(state) > 60").get().c
    db.close()
    return n > 0
  }, 'the note stored')
  await sleep(12000) // past the server's longest store delay
  check(serverHas('4417').length === 0, `server never had the text (found: ${serverHas('4417').join(', ') || 'nothing'})`)
  check(serverHas('Bank PIN').length === 0, `server never had the title (found: ${serverHas('Bank PIN').join(', ') || 'nothing'})`)
  await a.screenshot({ path: path.join(SHOTS, 'a-vault.png') })

  // 2. a second device: locked until the password; then reads and edits it
  const b = await device('B')
  await row(b, 'Vault').waitFor()
  check((await b.locator('.note-row, .note-item', { hasText: 'Bank PIN' }).count()) === 0, 'B: nothing shows while locked')
  await row(b, 'Vault').click()
  await passwordDialog(b, { current: PASSWORD })
  await b.getByText('Bank PIN').first().waitFor({ timeout: 15000 })
  check(true, 'B: the title opens once unlocked')
  await b.getByText('Bank PIN').first().click()
  await b.waitForSelector('.note-content')
  await until(async () => (await b.locator('.note-content').innerText()).includes('4417 zebra'), 'B reads the note')
  check(true, 'B: reads the encrypted note')
  // (the editor isn't replaced under the cursor while typing)
  await b.evaluate(() => ((document.querySelector('.note-content .ProseMirror') ?? document.querySelector('.note-content')).dataset.mark = '1'))
  await b.locator('.note-content p', { hasText: '4417 zebra' }).click()
  await b.keyboard.press('End')
  await b.keyboard.press('Enter')
  await b.keyboard.type('reply from B 8822')
  check(await b.evaluate(() => Boolean(document.querySelector('[data-mark="1"]'))), 'B: the editor stayed put while typing')
  await until(async () => (await a.locator('.note-content').innerText()).includes('8822'), 'A sees B’s edit')
  check(true, 'A: sees B’s edit, synced encrypted')
  await sleep(12000)
  check(serverHas('8822').length === 0, `server never had B’s edit (found: ${serverHas('8822').join(', ') || 'nothing'})`)
  await b.screenshot({ path: path.join(SHOTS, 'b-vault.png') })

  // 2b. the same in a plain folder, keys pressed right after the click (before Chrome's late
  // "selection changed"): Enter and the text go where B clicked, not to the start of the note
  await newFolder(a, 'Plain')
  await newNote(a, 'Plain', ['Shopping', 'milk and 3391 eggs'])
  await row(b, 'Plain').waitFor({ timeout: 15000 })
  await row(b, 'Plain').click()
  await b.getByText('Shopping').first().waitFor({ timeout: 15000 })
  await b.getByText('Shopping').first().click()
  await until(async () => (await b.locator('.note-content').innerText()).includes('3391 eggs'), 'B reads the plain note')
  await b.locator('.note-content p', { hasText: '3391 eggs' }).click()
  await b.keyboard.press('End')
  await b.keyboard.press('Enter')
  await b.keyboard.type('bread 7710')
  const plain = await b.locator('.note-content').innerText()
  check(/Shopping\s+milk and 3391 eggs\s+bread 7710/.test(plain), `B: the new line went below the clicked one (${JSON.stringify(plain)})`)

  // 3. an existing readable folder, locked, then encrypted
  await newFolder(a, 'Diary')
  await newNote(a, 'Diary', ['Dear diary', 'plain secret 5531 walrus'])
  await until(() => serverHas('5531').length > 0, 'the readable note on the server')
  await folderMenu(a, 'Diary', 'Lock with password…')
  await passwordDialog(a, { fresh: PASSWORD })
  await folderMenu(a, 'Diary', 'Encrypt its notes…')
  await passwordDialog(a, { current: PASSWORD })
  await until(() => serverHas('5531').length === 0, `the readable text gone from the server (still: ${serverHas('5531').join(', ')})`, 40000)
  check(true, 'encrypting an existing folder removes its text from the server (document, search, versions)')
  await row(a, 'Diary').click()
  await a.getByText('Dear diary').first().click()
  await until(async () => (await a.locator('.note-content').innerText()).includes('5531 walrus'), 'A still reads it')
  check((await a.locator('.note-content').innerText()).split('5531 walrus').length === 2, 'its text is there once, not twice')

  // 4. stop encrypting: readable (and searchable) on the server again
  await folderMenu(a, 'Diary', 'Stop encrypting…')
  await passwordDialog(a, { current: PASSWORD })
  await until(() => serverHas('5531').some((w) => w.startsWith('search')), 'searchable on the server again', 40000)
  check(true, 'stop encrypting: readable and searchable on the server again')
  await row(a, 'Diary').click()
  await a.getByText('Dear diary').first().click()
  await until(async () => (await a.locator('.note-content').innerText()).includes('5531 walrus'), 'A reads it')
  check((await a.locator('.note-content').innerText()).split('5531 walrus').length === 2, 'made readable once, not twice')

  // 5. locking forgets the key: the note closes and its title hides
  await folderMenu(a, 'Vault', 'Lock now')
  await sleep(500)
  check((await a.getByText('Bank PIN').count()) === 0, 'locked again: the title is gone from the screen')
} catch (e) {
  failed = true
  console.error(e)
} finally {
  if (errors.length) console.log('page errors:\n' + errors.join('\n'))
  console.log(`screenshots in ${SHOTS}`)
  await browser.close()
  server.kill()
  fs.rmSync(DATA, { recursive: true, force: true })
  process.exit(failed ? 1 : 0)
}
