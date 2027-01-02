import { chromium, webkit } from 'playwright'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * Fields of a folder's notes in a real browser: choosing them, filling them in under a note's title, the table
 * (edit, sort, filter, add), what the server and a second device get, and an encrypted folder.
 *
 *   npm run build && npm run e2e:fields [-- screenshot-dir]     (BROWSER=webkit: Safari's engine)
 */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SHOTS = process.argv[2] ?? fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-shots-'))
fs.mkdirSync(SHOTS, { recursive: true })
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-e2e-fields-'))
const TOKEN = 'e2e-token-0123456789abcdef'
const PORT = Number(process.env.PORT ?? 8897)
const URL = `http://127.0.0.1:${PORT}`
if (await fetch(URL).then(() => true, () => false)) throw new Error(`port ${PORT} is in use`)
const browser = await (process.env.BROWSER === 'webkit' ? webkit : chromium).launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {})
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
let failed = null
let p
try {
  for (let i = 0; i < 50 && !(await fetch(URL).then(() => true, () => false)); i++) await new Promise((r) => setTimeout(r, 200))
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
  p = await start({ viewport: { width: 1300, height: 760 } })
  const shot = (name, page = p) => page.screenshot({ path: path.join(SHOTS, `${name}.png`) })
  p.on('dialog', (d) => d.accept('Plants'))
  await p.keyboard.press('Control+k')
  await p.keyboard.type('new folder')
  await p.waitForTimeout(250)
  await p.keyboard.press('Enter')
  await p.waitForSelector('.list-title:has-text("Plants")')

  // --- choosing the fields ---
  const folder = p.locator('.sidebar :has(> .row-menu)', { hasText: 'Plants' }).first()
  const menu = async (label) => {
    await folder.hover()
    await folder.locator('.row-menu').click()
    await p.click(`.menu.floating button:has-text("${label}")`)
  }
  await menu('Fields…')
  const field = async (n, name, kind) => {
    await p.click('button:has-text("Add a field")')
    await p.locator('.fe-field').nth(n).getByLabel('Name', { exact: true }).fill(name)
    await p.locator('.fe-field').nth(n).getByLabel('Kind').selectOption(kind)
  }
  await field(0, 'Status', 'choice')
  await p.getByLabel('Choice 1').fill('Wanted')
  await p.keyboard.press('Enter')
  await p.keyboard.type('Planted')
  await field(1, 'Price', 'number')
  await p.getByLabel('Unit').fill('$')
  await field(2, 'Bought', 'date')
  await field(3, 'Stars', 'rating')
  await field(4, 'Shop', 'link')
  await shot('fields-editor')
  await p.click('.fields-editor button:has-text("Save")')
  await p.waitForSelector('.fields-table')
  await until(async () => (await p.locator('.fields-table thead th').allInnerTexts()).join() === 'Note,Status,Price,Bought,Stars,Shop', 'the table has a column for each field')

  // --- the table ---
  for (const title of ['Fern', 'Rose', 'Oak']) {
    await p.getByLabel('Title of a new note').fill(title)
    await p.keyboard.press('Enter')
    await p.waitForSelector(`.fields-table tbody th:has-text("${title}")`)
  }
  const set = async (title, column, value, choose) => {
    await p.locator(`.ft-value[aria-label^="${column} of ${title}:"]`).click()
    const at = p.getByLabel(`${column} of ${title}`, { exact: true })
    if (choose) await at.selectOption(value)
    else await at.fill(value)
    await at.blur()
  }
  await set('Fern', 'Price', '12.50')
  await set('Rose', 'Price', '$7')
  await set('Fern', 'Status', 'Planted', true)
  await set('Oak', 'Status', 'Wanted', true)
  await set('Oak', 'Bought', '2027-01-02')
  await p.locator('[aria-label="Stars of Rose"] button').nth(3).click()
  const titles = async () => (await p.locator('.fields-table tbody th').allInnerTexts()).join()
  await p.click('.fields-table thead button:has-text("Price")')
  await until(async () => (await titles()) === 'Rose,Fern,Oak' || titles(), 'sorted by price, the one without last')
  await p.click('.fields-table thead button:has-text("Price")')
  await until(async () => (await titles()) === 'Fern,Rose,Oak' || titles(), 'and turned around')
  await p.click('.fields-table button[aria-label="Filter"]')
  await shot('fields-table')
  await p.getByLabel('Show only: Status').selectOption({ label: 'Planted' })
  await until(async () => (await titles()) === 'Fern' || titles(), 'filtered by a choice')
  await p.click('.fields-table button:has-text("Show all")')
  await p.getByLabel('Price to').fill('10')
  await until(async () => (await titles()) === 'Rose' || titles(), 'filtered by an amount')
  await p.click('.fields-table button:has-text("Show all")')

  // --- in the note, under its title ---
  await p.click('.fields-table tbody th button:has-text("Fern")')
  await p.waitForSelector('.ProseMirror .note-fields')
  await until(async () => (await p.locator('.note-fields select').inputValue()) === 'Planted' && (await p.locator('.note-fields').getByLabel('Price').inputValue()) === '$12.50', 'the note shows what was filled in')
  const below = await p.evaluate(() => {
    const [title, fields] = [document.querySelector('.ProseMirror > h1'), document.querySelector('.note-fields')].map((e) => e.getBoundingClientRect())
    return fields.top >= title.bottom - 1
  })
  await until(async () => below, 'under its title')
  await p.locator('.note-fields').getByLabel('Price').fill('20')
  await p.locator('.ProseMirror > h1').first().click()
  await p.keyboard.press('End')
  await p.keyboard.type(' tree')
  await p.keyboard.press('Enter')
  await p.keyboard.type('Likes shade')
  await p.click('.field-pick:has-text("Choose")')
  await p.keyboard.type('ros')
  await p.click('.field-notes button:has-text("Rose")')
  await p.waitForSelector('.field-link-to:has-text("Rose")')
  const text = await p.evaluate(() => document.querySelector('.ProseMirror').editor.getText())
  await until(async () => /^Fern tree\s+Likes shade\s*$/.test(text) || text, 'typing in the title and the text goes on as before')
  await shot('fields-note')
  const fernId = await p.evaluate(() => document.querySelector('.ProseMirror').editor.extensionManager.extensions.find((e) => e.name === 'sectionFold').options.noteId)

  // --- what the server has ---
  const api = (at) => fetch(`${URL}${at}`, { headers: { Authorization: `Bearer ${TOKEN}` } })
  const md = async () => (await api(`/api/notes/${fernId}/markdown`)).text()
  await until(async () => (await md()).startsWith('---\nStatus: "Planted"\nPrice: 20\nShop: "[[Rose]]"\n---\n\n# Fern tree') || md(), 'its Markdown has them at the top')
  await until(async () => JSON.stringify(await (await api('/api/search?q=planted')).json()).includes(fernId), 'search finds it by a value')

  // --- a phone: the same, and a choice renamed ---
  const phone = await start({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
  await menu('Fields…')
  await p.getByLabel('Choice 2').fill('In the ground')
  await p.click('.fields-editor button:has-text("Save")')
  await until(async () => (await p.locator('.note-fields select').inputValue()) === 'In the ground', 'a choice’s new name is in the notes that have it')
  await phone.locator('.sidebar :has(> .row-menu)', { hasText: 'Plants' }).first().locator('.row-menu').tap()
  await phone.locator('.menu.floating button:has-text("Table…")').tap()
  await phone.waitForSelector('.fields-table')
  await until(async () => (await phone.locator('.ft-value[aria-label^="Status of Fern tree"]').innerText()) === 'In the ground', 'another device has it')
  await shot('fields-phone', phone)
  if (await phone.evaluate(() => document.documentElement.scrollWidth > innerWidth)) throw new Error('the page is wider than the phone')

  // --- removed, and brought back ---
  await menu('Fields…')
  await p.click('.fields-editor button[aria-label="Remove Price"]')
  await p.click('.fields-editor button:has-text("Save")')
  await until(async () => (await p.locator('.note-fields').getByLabel('Price').count()) === 0, 'a removed field is gone from the note')
  await menu('Fields…')
  await p.click('button:has-text("Bring back “Price”")')
  await p.click('.fields-editor button:has-text("Save")')
  await until(async () => (await p.locator('.note-fields').getByLabel('Price').inputValue()) === '$20', 'and comes back with what was filled in')
  // --- in an encrypted folder ---
  await p.click('button[aria-label="New folder"]')
  await p.keyboard.type('Vault')
  await p.keyboard.press('Enter')
  const vault = p.locator('.sidebar :has(> .row-menu)', { hasText: 'Vault' }).first()
  const inVault = async (label) => {
    await vault.hover()
    await vault.locator('.row-menu').click()
    await p.click(`.menu.floating button:has-text("${label}")`)
  }
  await vault.waitFor()
  await inVault('Lock with password…')
  const lock = p.locator('.password-dialog')
  for (const i of [0, 1]) await lock.locator('input[autocomplete="new-password"]').nth(i).fill('correct horse 42')
  await lock.locator('label.check', { hasText: 'Encrypt its notes too' }).locator('input').check()
  await lock.locator('button[type="submit"]').click()
  await lock.waitFor({ state: 'detached' })
  await inVault('Fields…')
  await field(0, 'Where', 'text')
  await p.click('.fields-editor button:has-text("Save")')
  await p.getByLabel('Title of a new note').fill('Spare key')
  await p.keyboard.press('Enter')
  await p.waitForSelector('.fields-table tbody th:has-text("Spare key")')
  await set('Spare key', 'Where', 'zebraflowerpot')
  await p.waitForTimeout(4000)
  await until(async () => (await p.locator('.ft-value[aria-label^="Where of Spare key"]').innerText()) === 'zebraflowerpot', 'an encrypted note’s values are in the table while it’s unlocked')
  // (past the server's longest wait before it stores a note)
  await p.waitForTimeout(9000)
  const stored = fs.readdirSync(DATA, { recursive: true }).map((f) => path.join(DATA, String(f))).filter((f) => fs.statSync(f).isFile())
  await until(async () => stored.some((f) => fs.readFileSync(f).includes('In the ground')) && !stored.some((f) => fs.readFileSync(f).includes('zebraflowerpot')), 'and never on the server')
  if (errors.length) throw new Error(errors.join('\n'))
} catch (e) {
  failed = e
  for (const [i, page] of browser.contexts().flatMap((c) => c.pages()).entries()) await page.screenshot({ path: path.join(SHOTS, `failed-${i}.png`) }).catch(() => undefined)
} finally {
  await browser.close()
  server.kill()
  fs.rmSync(DATA, { recursive: true, force: true })
}
console.log(`screenshots: ${SHOTS}`)
if (failed) {
  console.error(failed, errors)
  process.exit(1)
}
console.log('fields: all good')
