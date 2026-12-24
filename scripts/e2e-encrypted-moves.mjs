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
 * End-to-end check that a note's pictures go along when it leaves an encrypted folder: moved out,
 * moved to another encrypted folder, with a picture that can't be downloaded, left behind by an
 * older version (repaired on unlock), and the password removed – then seen on a second device.
 *
 *   npm run build && node scripts/e2e-encrypted-moves.mjs [screenshot-dir]
 */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SHOTS = process.argv[2] ?? fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-encm-shots-'))
fs.mkdirSync(SHOTS, { recursive: true })
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-encm-'))
const TOKEN = 'e2e-token-0123456789abcdef'
const PORT = 8819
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
async function moveTo(p, note, folder) {
  await noteRow(p, note).hover()
  await noteRow(p, note).locator('.row-more').click()
  await p.locator('[role="menu"]').getByText('Move to folder…', { exact: true }).click()
  await p.locator('.move-row', { hasText: folder }).click()
}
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

/** forget the files kept on a device */
const clearFiles = (p) =>
  p.evaluate(
    () =>
      new Promise((done, fail) => {
        const open = indexedDB.open('nodaro-meta')
        open.onsuccess = () => {
          const t = open.result.transaction('blobs', 'readwrite')
          t.objectStore('blobs').clear()
          t.oncomplete = () => (open.result.close(), done())
          t.onerror = fail
        }
      }),
  )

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
  for (const f of ['Vault', 'Safe']) {
    await newFolder(p, f)
    await folderMenu(p, f, 'Lock with password…')
    await password(p, { fresh: true })
  }
  const placed = (folder) => Object.values(docOf('workspace').getMap('notes').toJSON()).filter((n) => n.folderId === folderId(folder)).map((n) => n.id)
  const add = async (name) => {
    await row(p, 'Vault').click()
    await p.locator('button[aria-label="Add files"] ~ input[type="file"]').first().setInputFiles([{ name: `${name}.png`, mimeType: 'image/png', buffer: png(name) }])
    await noteRow(p, name).waitFor()
  }
  for (const n of ['outpic', 'safepic', 'failpic', 'staypic']) await add(n)
  check(await shows(p, 'Vault', 'outpic'), 'a picture added to the encrypted folder shows')
  const sealed = () => read((db) => db.prepare("SELECT id FROM attachments WHERE mime = 'application/x-nodaro-sealed'").all()).map((r) => r.id)
  check(await until(() => folderId('Safe') && placed('Vault').length === 4 && sealed().length === 4), 'all are on the server, encrypted')
  const vault = folderId('Vault')
  const sealedBefore = sealed()

  // moved out, and into the other encrypted folder
  await row(p, 'Vault').click()
  await moveTo(p, 'outpic', 'Plain')
  await row(p, 'Vault').click()
  await moveTo(p, 'safepic', 'Safe')
  check(await until(async () => placed('Plain')[0] && (await readable(placed('Plain')[0], 'outpic'))), 'moved out: the server has the picture readable, and the note points at it')
  const out = placed('Plain')[0]
  check(await shows(p, 'Plain', 'outpic'), 'and it shows')
  check(await until(() => entry(placed('Safe')[0])?.sealedMeta?.k === folderId('Safe')), 'moved to the other encrypted folder: under its key')

  // a picture that can't be downloaded: the note stays as it was, and goes once it can
  await p.route('**/api/attachments/*', (r) => (r.request().method() === 'GET' ? r.abort() : r.fallback()))
  await clearFiles(p)
  await row(p, 'Vault').click()
  await moveTo(p, 'failpic', 'Plain')
  check(await until(() => placed('Plain').length === 2), 'a note moved out whose picture can’t be downloaded')
  const fail = placed('Plain').find((id) => id !== out)
  await p.waitForTimeout(5000)
  check(entry(fail).sealedMeta?.k === vault && !JSON.stringify(entry(fail)).includes('failpic'), 'stays encrypted for now')
  await p.unroute('**/api/attachments/*')

  // left behind by an older version: a readable note pointing at the encrypted original
  await folderMenu(p, 'Vault', 'Lock now')
  const doc = new Y.Doc()
  const provider = new HocuspocusProvider({ url: `ws://127.0.0.1:${PORT}/sync`, name: `note:${out}`, document: doc, token: TOKEN })
  await new Promise((r) => provider.on('synced', r))
  const img = [...doc.getXmlFragment('content').createTreeWalker((n) => n.nodeName === 'image')][0]
  let old = null
  for (const id of sealedBefore) if ((await blob(id)).includes(vault)) old ??= id
  img.setAttribute('attachmentId', old)
  check(await until(() => pictureOf(out) === old), 'a readable note pointing at a picture still encrypted')
  provider.destroy()
  await row(p, 'Vault').click()
  await password(p)
  check(await until(async () => pictureOf(out) !== old && /pic$/.test(await blob(pictureOf(out)))), 'unlocking the folder repairs it')
  check(await until(() => readable(fail, 'failpic')), 'and the note that couldn’t be moved out before is readable, with its picture')

  // the password removed: everything opens without it, also on a device that never had it
  await folderMenu(p, 'Vault', 'Remove password…')
  await password(p)
  check(await until(() => !docOf('workspace').getMap('folders').toJSON()[vault].lock), 'the password is removed')
  const stay = placed('Vault')[0]
  check(await until(() => readable(stay, 'staypic')), 'its last note’s picture is readable on the server')
  const b = await device('B')
  check(await shows(b, 'Vault', 'staypic'), 'a second device shows it')
  check(await shows(b, 'Plain', 'failpic'), 'and the one moved out')
  await row(b, 'Safe').click()
  await password(b)
  check(await shows(b, 'Safe', 'safepic'), 'and the one in the other encrypted folder, with only that folder’s password')
  await b.screenshot({ path: path.join(SHOTS, 'b.png') })

  // a picture that's nowhere to be found: its note moves, but the key isn't thrown away without asking
  const lost = placed('Safe')[0]
  const safe = folderId('Safe')
  for (const id of sealed()) if ((await blob(id)).includes(safe)) await fetch(`${URL}api/attachments/${id}`, { method: 'DELETE', headers: { authorization: `Bearer ${TOKEN}` } })
  await clearFiles(b)
  await moveTo(b, 'safepic', 'Plain')
  check(await until(() => entry(lost).folderId === folderId('Plain') && !entry(lost).sealedMeta), 'a note whose picture is nowhere still moves out')
  await folderMenu(b, 'Safe', 'Delete')
  const asked = []
  b.on('dialog', (d) => (asked.push(d.message()), asked.length === 1 ? d.accept() : d.dismiss()))
  await b.getByText('Recently Deleted', { exact: true }).click()
  await b.locator('button.text.danger').click()
  check((await until(() => asked.length === 2)) && asked[1].includes('safepic'), 'emptying Recently Deleted asks before its key goes')
  await b.waitForTimeout(3500)
  const kept = docOf('workspace').getMap('folders').toJSON()[safe]
  check(Boolean(kept?.lock?.seal && kept.trashedAt), 'and keeps the folder when told to')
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
