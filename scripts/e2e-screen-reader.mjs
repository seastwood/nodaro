import { chromium, webkit } from 'playwright'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { epub } from './e2e-book-file.mjs'

/**
 * What a screen reader is told, and selecting text in a book with the keyboard or a controller:
 * the folders as a tree, lists as grids, what's said aloud, and Move up and down in the menus.
 *
 *   npm run build && npm run e2e:screen-reader [screenshot-dir]
 *   BROWSER=webkit npm run e2e:screen-reader   (Safari's engine)
 */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SHOTS = process.argv[2] ?? fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-shots-'))
fs.mkdirSync(SHOTS, { recursive: true })
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-e2e-reader-'))
const TOKEN = 'e2e-token-0123456789abcdef'
const PORT = Number(process.env.PORT ?? 8899)
const SAFARI = process.env.BROWSER === 'webkit'
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
if (await fetch(`http://127.0.0.1:${PORT}/`).then(() => true, () => false)) throw new Error(`port ${PORT} is in use`)
const server = spawn('node', [path.join(ROOT, 'apps/server/dist/index.js')], {
  env: { ...process.env, NODARO_TOKEN: TOKEN, NODARO_DATA_DIR: DATA, NODARO_PORT: String(PORT), NODARO_HTTPS_PORT: String(PORT + 1), NODARO_WEB_DIR: path.join(ROOT, 'apps/web/dist'), NODARO_BACKUP_INTERVAL_HOURS: '0' },
  stdio: 'ignore',
})
for (let i = 0; i < 50 && !(await fetch(`http://127.0.0.1:${PORT}/`).then(() => true, () => false)); i++) await new Promise((r) => setTimeout(r, 200))
const errors = []
const until = async (fn, what, ms = 6000) => {
  const t = Date.now()
  let last
  while (Date.now() - t < ms) {
    if ((last = await fn()) === true) return console.log(`✓ ${what}`)
    await new Promise((r) => setTimeout(r, 60))
  }
  throw new Error(`check failed: ${what} (${JSON.stringify(last)})`)
}
let failed = null
let ctx
let p
try {
  // (Safari's engine keeps no files in a passing session: the book couldn't be imported)
  ctx = await (SAFARI ? webkit : chromium).launchPersistentContext(path.join(DATA, 'browser'), { viewport: { width: 1300, height: 820 }, executablePath: (SAFARI ? process.env.WEBKIT_PATH : process.env.CHROMIUM_PATH) || undefined })
  p = await ctx.newPage()
  p.setDefaultTimeout(6000)
  p.on('pageerror', (e) => errors.push(e.stack || e.message))
  p.on('dialog', (d) => void d.accept())
  await p.addInitScript(([port, token]) => {
    localStorage.setItem('nodaro.tourSeen', '1')
    localStorage.setItem('nodaro.workspaceShown', JSON.stringify({ v: false }))
    if (!localStorage.getItem('nodaro.settings')) localStorage.setItem('nodaro.settings', JSON.stringify({ serverUrl: `http://127.0.0.1:${port}`, token }))
    const pad = { connected: true, id: 'Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e)', index: 0, mapping: 'standard', axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })) }
    let on = false
    navigator.getGamepads = () => (on ? [pad] : [])
    window.testPad = {
      connect: () => {
        on = true
        const e = new Event('gamepadconnected')
        e.gamepad = pad
        window.dispatchEvent(e)
      },
      set: (i, v) => (pad.buttons[i] = { pressed: v, value: v ? 1 : 0 }),
    }
    // everything said aloud, in order
    window.said = []
    new MutationObserver(() => {
      const t = document.querySelector('.said-aloud')?.textContent
      if (t && window.said.at(-1) !== t) window.said.push(t)
    }).observe(document, { subtree: true, childList: true, characterData: true })
  }, [PORT, TOKEN])
  await p.goto(`http://127.0.0.1:${PORT}/`)
  await p.waitForSelector('.sync-online', { state: 'attached', timeout: 8000 })
  const shot = (name) => p.screenshot({ path: path.join(SHOTS, `${name}.png`) })
  const says = (re, what) => until(() => p.evaluate((s) => window.said.some((t) => new RegExp(s).test(t)) || window.said.slice(-4), re.source), what)
  const forget = () => p.evaluate(() => void (window.said = []))

  // --- folders: a tree
  for (const name of ['Work', 'Home', 'Garden']) {
    await p.click('[aria-label="New folder"]')
    await p.fill('.rename', name)
    await p.keyboard.press('Enter')
  }
  const folder = (name) => p.locator('[role=tree] [role=treeitem]', { hasText: name })
  await folder('Work').locator('.row-menu').click({ force: true })
  await p.click('.menu >> text=New subfolder')
  await p.fill('.rename', 'Inside')
  await p.keyboard.press('Enter')
  await until(async () => (await folder('Work').getAttribute('aria-expanded')) === 'true' && (await folder('Home').getAttribute('aria-expanded')) === null, 'a folder says whether it’s open')
  await until(async () => (await folder('Inside').getAttribute('aria-level')) === '2', 'and how deep it is')
  await folder('Inside').focus()
  await p.keyboard.press('ArrowLeft')
  await until(() => p.evaluate(() => /^Work/.test(document.activeElement.getAttribute('aria-label'))), 'left goes out to the folder it’s in')
  await p.keyboard.press('ArrowLeft')
  await until(async () => (await folder('Work').getAttribute('aria-expanded')) === 'false', 'and closes it')
  const order = () => p.evaluate(() => [...document.querySelectorAll('[role=tree] > li > [role=treeitem] .folder-name')].map((e) => e.textContent).join())
  const was = (await order()).split(',')
  await forget()
  await folder(was[0]).locator('.row-menu').click({ force: true })
  await p.click('.menu >> text=Move down')
  await until(async () => (await order()) === [was[1], was[0], ...was.slice(2)].join(), 'a folder moves down from its menu')
  await says(/Moved down: 2 of \d/, 'which is said')

  // --- notes: a grid
  await folder('Home').click()
  for (const name of ['Alpha', 'Bravo']) {
    await p.click('.list-head button[aria-label="New note"]')
    await p.waitForTimeout(350)
    await p.click('.note-content')
    await p.keyboard.type(name)
    await p.waitForSelector(`.note-row .note-title:has-text("${name}")`)
  }
  await until(() => p.evaluate(() => {
    const grid = document.querySelector('.panel-list [role=grid]')
    const rows = [...grid.querySelectorAll('[role=row]')]
    return rows.length === 2 && rows.every((r) => r.querySelectorAll('[role=gridcell]').length === 3 && r.querySelector('[role=gridcell] button[aria-label="Note actions"]')) && !grid.querySelector('[role=button] button')
  }), 'notes are rows, with their buttons in a cell')
  // nothing that can be pressed is hidden inside a button
  await until(() => p.evaluate(() => [...document.querySelectorAll('[role=button], button')].every((b) => !b.querySelector('button, input, a[href], [tabindex]'))), 'no button holds another')
  const names = () => p.evaluate(() => [...document.querySelectorAll('.panel-list .note-row .note-title')].map((e) => e.textContent.trim()).join())
  const [one, two] = (await names()).split(',')
  await p.locator('.panel-list .note-row').first().locator('.row-more').click({ force: true })
  await p.click('.menu >> text=Move down')
  await until(async () => (await names()) === `${two},${one}`, 'a note in manual order moves down from its menu')
  await p.locator('.panel-list .note-row').first().locator('.row-more').click({ force: true })
  await until(() => p.locator('.menu button', { hasText: 'Move up' }).isDisabled(), 'the first can’t go up')
  await p.keyboard.press('Escape')
  await shot('1-lists')

  // --- flash cards
  const command = async (words) => {
    await p.mouse.move(2, 2)
    await p.keyboard.press(`${MOD}+k`)
    await p.keyboard.type(words)
    await p.waitForTimeout(300)
    await p.keyboard.press('Enter')
  }
  await p.click('.note-content')
  await command('add flash cards')
  await p.click('.fc-tools >> text=Import')
  await p.fill('.fc-import textarea', 'capital of France :: Paris\ncapital of Italy :: Rome')
  await p.click('.fc-import .fc-primary')
  await p.click('.fc-tools >> text=Study')
  await p.waitForSelector('.fc-study')
  await p.keyboard.press('Space')
  await says(/^Answer: (Paris|Rome)/, 'a card turned over is said')
  await p.locator('.fc-good').focus()
  await p.keyboard.press('Enter')
  await says(/^Question: capital of/, 'and the next one')
  await until(() => p.evaluate(() => document.activeElement.classList.contains('fc-card')), 'with the focus on it')
  await p.keyboard.press('Escape')

  // --- a book, with the keyboard
  await command('import or paste')
  const input = p.locator('.dialog input[type=file]:not([accept])').first()
  await input.waitFor({ state: 'attached' })
  await forget()
  await input.setInputFiles({ name: 'harbour.epub', mimeType: '', buffer: epub })
  await p.waitForSelector('.book-bottom', { state: 'attached', timeout: 15000 })
  await says(/Harbour.*\d+%/, 'a book says its name and place when it opens')
  await p.keyboard.press('ArrowRight')
  await p.waitForTimeout(700)
  await forget()
  await p.keyboard.press('ArrowRight')
  await says(/^[^“]*\d+%\.$/, 'and its place when a page is turned')
  const selected = () => p.evaluate(() => document.querySelector('foliate-view').renderer.getContents()[0].doc.getSelection().toString().replace(/\s+/g, ' '))
  const place = () => p.evaluate(() => document.querySelector('foliate-view').lastLocation.fraction)
  const count = (t) => t.trim().split(/\s+/).length
  const from = await place()
  await p.keyboard.press('s')
  await until(() => p.locator('.book-choosing').isVisible(), 'S starts selecting text')
  await until(async () => count(await selected()) === 1 && (await selected()).length > 0, 'on a word')
  const first = await selected()
  await says(/^Select text\. On “/, 'which is said')
  await p.keyboard.press('ArrowRight')
  await until(async () => (await selected()) !== first && count(await selected()) === 1, 'an arrow goes to the next word')
  await p.keyboard.press('ArrowDown')
  await p.keyboard.press('Shift+ArrowRight')
  await p.keyboard.press('Shift+ArrowRight')
  await until(async () => count(await selected()) === 3, 'Shift with it selects')
  await p.keyboard.press('Shift+ArrowDown')
  await until(async () => count(await selected()) > 5, 'over lines')
  await shot('2-selecting')
  if ((await p.locator('.book-act').count()) > 0) throw new Error('the box opened too soon')
  const text = await selected()
  await p.keyboard.press('Enter')
  await until(() => p.evaluate(() => Boolean(document.activeElement.closest('.book-act'))), 'Enter opens what can be done with it, and goes there')
  await shot('3-selected')
  await says(/^Selected: /, 'and says it')
  await p.keyboard.press('ArrowRight')
  await until(() => p.evaluate(() => document.activeElement.getAttribute('aria-label')).then((l) => /^Highlight in/.test(l)), 'the arrows go along its buttons')
  await p.keyboard.press('Enter')
  await until(() => p.evaluate(() => document.querySelector('foliate-view').renderer.getContents()[0].overlayer.element.children.length === 1), 'one of them highlights it')
  if (Math.abs((await place()) - from) > 0.001) throw new Error('the page turned')
  // past the end of the page
  await p.keyboard.press('s')
  await p.waitForSelector('.book-choosing')
  await p.keyboard.press('Space')
  for (let i = 0; i < 60 && (await place()) === from; i++) await p.keyboard.press('ArrowDown')
  await until(async () => (await place()) > from && count(await selected()) > 20, 'selecting goes on over the page')
  await shot('4-next-page')
  await p.keyboard.press('Escape')
  await until(async () => (await p.locator('.book-choosing').count()) === 0 && (await selected()) === '', 'Escape lets go')

  // on into the next chapter; and a click only stops it
  const part = () => p.evaluate(() => document.querySelector('foliate-view').renderer.getContents()[0].index)
  const here = await part()
  await p.keyboard.press('s')
  await p.waitForSelector('.book-choosing')
  for (let i = 0; i < 400 && (await part()) === here; i++) await p.keyboard.press('ArrowDown')
  await until(async () => (await part()) === here + 1 && count(await selected()) === 1, 'the cursor goes on into the next chapter')
  await p.waitForTimeout(500)
  const now = await place()
  const box = await p.locator('.book-page').boundingBox()
  await p.mouse.click(box.x + box.width - 60, box.y + 300)
  await p.waitForTimeout(500)
  await until(async () => (await p.locator('.book-choosing').count()) === 0 && (await selected()) === '' && (await p.locator('.book-act').count()) === 0 && (await place()) === now, 'a click only stops selecting')

  // --- and with a controller
  await p.evaluate(() => window.testPad.connect())
  const push = async (...buttons) => {
    for (const b of buttons) {
      await p.evaluate((i) => window.testPad.set(i, true), b)
      await p.waitForTimeout(60)
      await p.evaluate((i) => window.testPad.set(i, false), b)
      await p.waitForTimeout(200)
    }
  }
  const [A, B, DOWN, RIGHT] = [0, 1, 13, 15]
  await p.waitForTimeout(300)
  await push(A)
  await p.locator('.book-top [aria-label="Ask, flash cards and read aloud"]').focus()
  await p.keyboard.press('Enter')
  await p.click('.book-study >> text=Select text with the controller')
  await until(() => p.locator('.book-choosing', { hasText: 'A starts there' }).isVisible(), 'the menu starts it for a controller')
  await push(DOWN, A, RIGHT, RIGHT)
  await until(async () => count(await selected()) === 3, 'the D-pad and A select')
  await push(A)
  await until(() => p.evaluate(() => Boolean(document.querySelector('.pad-ring') && document.activeElement.closest('.book-act'))), 'A again is done, on the buttons')
  await shot('5-controller')
  await push(B)
  await until(async () => (await p.locator('.book-act').count()) === 0 && (await p.locator('.book-reader').count()) === 1, 'B lets go')
  if (!text) throw new Error('nothing was selected')
  if (errors.length) throw new Error(`page errors:\n${errors.join('\n')}`)
} catch (e) {
  failed = e
  await p?.screenshot({ path: path.join(SHOTS, 'failed.png') }).catch(() => undefined)
} finally {
  await ctx?.close()
  server.kill('SIGKILL')
  fs.rmSync(DATA, { recursive: true, force: true })
}
console.log(`screenshots: ${SHOTS}`)
if (failed) console.error(failed.message, errors.join('\n'))
process.exit(failed ? 1 : 0)
