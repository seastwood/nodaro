import { chromium } from 'playwright'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import Database from 'better-sqlite3'
import * as Y from 'yjs'

/**
 * End-to-end check of a template whose picture was never uploaded, used in an encrypted folder: the
 * new note gets its own encrypted copy, and the template keeps its picture, also on the server.
 *
 *   npm run build && node scripts/e2e-encrypted-templates.mjs [screenshot-dir]
 */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SHOTS = process.argv[2] ?? fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-enct-shots-'))
fs.mkdirSync(SHOTS, { recursive: true })
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-enct-'))
const TOKEN = 'e2e-token-0123456789abcdef'
const PORT = 8821
const server = spawn('node', [path.join(ROOT, 'apps/server/dist/index.js')], {
  env: { ...process.env, NODARO_TOKEN: TOKEN, NODARO_DATA_DIR: DATA, NODARO_PORT: String(PORT), NODARO_WEB_DIR: path.join(ROOT, 'apps/web/dist'), NODARO_BACKUP_INTERVAL_HOURS: '0', NODARO_SHARE_PORT: '0' },
  stdio: ['ignore', 'ignore', 'inherit'],
})
const URL = `http://127.0.0.1:${PORT}/`
for (let i = 0; i < 60 && !(await fetch(URL).catch(() => null)); i++) await new Promise((r) => setTimeout(r, 250))
let browser = null
const PASSWORD = 'correct horse 42'
const errors = []
/** a 1×1 picture; what's after its end tells one from another */
const png = (tag) => Buffer.concat([Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'), Buffer.from(tag)])

const row = (p, name) => p.locator('.folder-row', { has: p.locator('.folder-name', { hasText: new RegExp(`^${name}$`) }) })
async function folderMenu(p, name, item) {
  await row(p, name).hover()
  await row(p, name).locator('.row-menu').click()
  await p.click(`[role="menu"] >> text=${item}`)
}
async function password(p, { fresh } = {}) {
  const d = p.locator('.password-dialog')
  await d.waitFor()
  if (fresh) {
    for (const i of [0, 1]) await d.locator('input[autocomplete="new-password"]').nth(i).fill(PASSWORD)
    await d.locator('label.check', { hasText: 'Encrypt its notes too' }).locator('input').check()
  } else await d.locator('input[autocomplete="current-password"]').fill(PASSWORD)
  await d.locator('button[type="submit"]').click()
  await d.waitFor({ state: 'detached', timeout: 30000 })
}
async function newFolder(p, name) {
  await p.click('button[aria-label="New folder"]')
  await p.keyboard.type(name)
  await p.keyboard.press('Enter')
  await row(p, name).waitFor()
}
const noteRow = (p, text) => p.locator('li', { has: p.locator('.note-title', { hasText: text }) }).first()
async function until(fn, ms = 25000) {
  for (const t = Date.now(); Date.now() - t < ms; await new Promise((r) => setTimeout(r, 250))) if (await fn()) return true
  return false
}
/** the picture shows in its note */
const shows = async (p, folder, note) => {
  await row(p, folder).click()
  await noteRow(p, note).click()
  return until(() => p.evaluate(() => [...document.querySelectorAll('.note-content img')].some((i) => i.naturalWidth > 0)), 12000)
}

function read(fn) {
  const db = new Database(path.join(DATA, 'nodaro.db'), { readonly: true })
  try {
    return fn(db)
  } finally {
    db.close()
  }
}
const docOf = (name) =>
  read((db) => {
    const doc = new Y.Doc()
    const r = db.prepare('SELECT state FROM documents WHERE name = ?').get(name)
    if (r) Y.applyUpdate(doc, new Uint8Array(r.state))
    return doc
  })
const entry = (id) => docOf('workspace').getMap('notes').toJSON()[id]
const folderId = (name) => Object.values(docOf('workspace').getMap('folders').toJSON()).find((f) => f.name === name)?.id
/** a readable note's picture on the server: its id and bytes, as text */
const pictureOf = (id) => /attachmentid="([^"]+)"/i.exec(docOf(`note:${id}`).getXmlFragment('content').toString())?.[1] ?? null
const blob = async (id) => Buffer.from(await (await fetch(`${URL}api/attachments/${id}`, { headers: { authorization: `Bearer ${TOKEN}` } })).arrayBuffer()).toString('latin1')
const readable = async (id, tag) => {
  const pic = pictureOf(id)
  return Boolean(pic && (await blob(pic)).endsWith(tag))
}

let failed = false
const check = (ok, msg) => {
  console.log(`${ok ? '✓' : '✗'} ${msg}`)
  if (!ok) failed = true
}
async function device(name) {
  const p = await (await browser.newContext({ viewport: { width: 1180, height: 820 }, serviceWorkers: 'block' })).newPage()
  p.setDefaultTimeout(15000)
  p.on('pageerror', (e) => errors.push(`${name}: ${e.message}`))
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

try {
  browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {})
  const p = await device('A')
  await newFolder(p, 'Plain')
  await newFolder(p, 'Vault')
  await folderMenu(p, 'Vault', 'Lock with password…')
  await password(p, { fresh: true })
  // files can't go up (notes still sync)
  const files = '**/api/attachments/**'
  await p.route(files, (r) => r.abort())
  await row(p, 'Plain').click()
  await p.locator('button[aria-label="Add files"] ~ input[type="file"]').first().setInputFiles([{ name: 'formpic.png', mimeType: 'image/png', buffer: png('formpic') }])
  await noteRow(p, 'formpic').hover()
  await noteRow(p, 'formpic').locator('.row-more').click()
  await p.locator('[role="menu"]').getByText('Save as template', { exact: true }).click()
  const notes = () => Object.values(docOf('workspace').getMap('notes').toJSON())
  check(await until(() => notes().some((n) => n.template)), 'a note with a picture is saved as a template')
  const template = notes().find((n) => n.template).id
  const pic = pictureOf(template)

  await row(p, 'Vault').click()
  await p.locator('button[aria-label="More"]:visible').first().click() // (the list is narrow: its buttons are in here)
  await p.locator('.menu-label:text("New note from template") ~ button', { hasText: 'formpic' }).click()
  check(await shows(p, 'Vault', 'formpic'), 'a note made from it in the encrypted folder shows the picture')
  await p.waitForTimeout(3000) // (the open note's own sealing looks at its files)
  const kept = () =>
    p.evaluate(
      () =>
        new Promise((done, fail) => {
          const open = indexedDB.open('nodaro-meta')
          open.onerror = fail
          open.onsuccess = () => {
            const all = open.result.transaction('blobs').objectStore('blobs').getAll()
            all.onsuccess = () => (open.result.close(), done(all.result.map((b) => ({ id: b.id, type: b.blob.type, uploaded: b.uploaded }))))
          }
        }),
    )
  const here = await kept()
  check(here.some((b) => b.id === pic && !b.uploaded), 'the template’s picture is still on this device')
  check(here.filter((b) => b.type === 'application/x-nodaro-sealed').length === 1, 'and the note has one encrypted copy')
  check(await shows(p, 'Plain', 'formpic'), 'the original still shows it')

  await p.unroute(files)
  await p.reload()
  await p.waitForSelector('.sync-online')
  const stored = () => read((db) => db.prepare('SELECT id, mime FROM attachments').all())
  check(await until(() => stored().length === 2), 'connected: both files go up')
  check(stored().filter((f) => f.mime !== 'application/x-nodaro-sealed').map((f) => f.id).join() === pic, 'only the template’s is readable')
  check(await readable(template, 'formpic'), 'and it’s the picture the template points at')
  await p.screenshot({ path: path.join(SHOTS, 'template.png') })
} catch (e) {
  failed = true
  console.error(e)
  for (const [i, c] of (browser?.contexts() ?? []).entries()) await c.pages()[0]?.screenshot({ path: path.join(SHOTS, `failed-${i}.png`) }).catch(() => {})
} finally {
  if (errors.length) console.log('page errors:\n' + errors.join('\n'))
  console.log(`screenshots in ${SHOTS}`)
  await browser?.close()
  server.kill()
  fs.rmSync(DATA, { recursive: true, force: true })
  process.exit(failed || errors.length ? 1 : 0)
}
