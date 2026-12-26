import { chromium } from 'playwright'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { epub } from './e2e-book-file.mjs'

/**
 * Nodaro with a controller (a made-up one: the browser is told its buttons) and with the keyboard
 * only: lists, menus, notes, windows, flash cards, a book, choosing buttons, and a phone.
 *
 *   npm run build && npm run e2e:controller [screenshot-dir]
 */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SHOTS = process.argv[2] ?? fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-shots-'))
fs.mkdirSync(SHOTS, { recursive: true })
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-e2e-controller-'))
const TOKEN = 'e2e-token-0123456789abcdef'
const PORT = 8891
if (await fetch(`http://127.0.0.1:${PORT}/`).then(() => true, () => false)) throw new Error(`port ${PORT} is in use`)
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {})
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
const [A, B, X, Y, LB, RB, LT, RT, VIEW, MENU] = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]
const [UP, DOWN, LEFT, RIGHT] = [12, 13, 14, 15]
let failed = null
let page
try {
  const start = async (viewport, extra = {}) => {
    const ctx = await browser.newContext({ viewport, ...extra })
    const p = await ctx.newPage()
    p.setDefaultTimeout(6000)
    p.on('pageerror', (e) => errors.push(e.stack || e.message))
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
        axes: (...a) => (pad.axes = a),
      }
    }, [PORT, TOKEN])
    await p.goto(`http://127.0.0.1:${PORT}/`)
    await p.waitForSelector('.sync-online', { state: 'attached', timeout: 8000 })
    return p
  }
  const push = async (p, ...buttons) => {
    for (const b of buttons) {
      await p.evaluate((i) => window.testPad.set(i, true), b)
      await p.waitForTimeout(60)
      await p.evaluate((i) => window.testPad.set(i, false), b)
      await p.waitForTimeout(230)
    }
  }
  const p = (page = await start({ width: 1300, height: 820 }))
  const shot = (name, q = p) => q.screenshot({ path: path.join(SHOTS, `${name}.png`) })
  const title = (q = p) => q.locator('.note-main .note-content').evaluate((e) => e.firstElementChild?.textContent ?? '')
  /** what the ring is on */
  const ringed = (q = p) =>
    q.evaluate(() => {
      const r = document.querySelector('.pad-ring')?.getBoundingClientRect()
      if (!r) return null
      const all = [...document.querySelectorAll('button, a, input, select, textarea, [data-row]')].filter((e) => {
        const b = e.getBoundingClientRect()
        return Math.abs(b.left - 3 - r.left) < 2 && Math.abs(b.top - 3 - r.top) < 2 && Math.abs(b.width + 6 - r.width) < 2
      })
      return all.map((e) => e.getAttribute('aria-label') || e.textContent.trim()).join('|')
    })
  const add = async (name, text) => {
    await p.click('.list-head button[aria-label="New note"]')
    await p.waitForTimeout(350)
    await p.click('.note-content')
    await p.keyboard.type(name)
    await p.keyboard.press('Enter')
    await p.keyboard.insertText(text)
    await p.waitForSelector(`.note-row .note-title:has-text("${name}")`)
  }
  await add('Alpha', 'first')
  await until(async () => (await p.evaluate(() => getComputedStyle(document.querySelector('.note-content')).outlineStyle)) === 'none', 'no outline around a note being written')
  await add('Bravo', 'second')
  await add('Charlie', 'long')
  for (let i = 0; i < 60; i++) {
    await p.keyboard.press('Enter')
    await p.keyboard.insertText(`Line ${i} of a long note`)
  }

  // --- the keyboard only
  await p.evaluate(() => document.activeElement.blur())
  await p.keyboard.press('?')
  await until(() => p.locator('.controls-help').isVisible(), 'the ? key shows what the keys do')
  await shot('1-help-keyboard')
  for (let i = 0; i < 4; i++) await p.keyboard.press('Tab')
  await until(() => p.evaluate(() => Boolean(document.activeElement.closest('.controls-help'))), 'Tab stays in the open window')
  await p.keyboard.press('Escape')
  await until(async () => (await p.locator('.controls-help').count()) === 0, 'Escape closes it')
  await p.keyboard.press('Shift+F6')
  await until(() => p.evaluate(() => document.activeElement.dataset.row === 'note'), 'F6 goes to the notes list')
  await p.keyboard.press('ArrowDown')
  await p.keyboard.press('Enter')
  await until(async () => (await title()) === 'Bravo', 'the arrows and Enter open a note')
  await p.keyboard.press('Tab')
  await shot('2-keyboard-focus')
  await p.keyboard.press('Enter')
  await until(() => p.evaluate(() => Boolean(document.activeElement.closest('.menu'))), 'a menu opened with Enter has the focus')
  await p.keyboard.press('ArrowDown')
  await p.keyboard.press('Escape')
  await until(() => p.evaluate(() => document.activeElement.getAttribute('aria-label') === 'Note actions'), 'and gives it back to its button')
  await p.keyboard.press('Alt+PageDown')
  await until(async () => (await title()) === 'Alpha', 'Alt+Page Down opens the next note')
  await p.keyboard.press('Alt+PageUp')
  await p.keyboard.press('Alt+PageUp')
  await until(async () => (await title()) === 'Charlie', 'and Alt+Page Up the one before')
  await p.locator('.note-row', { hasText: 'Charlie' }).click()
  await until(() => p.evaluate(() => document.activeElement.dataset.row === undefined), 'a click leaves the focus off the row')

  // --- a controller
  await p.evaluate(() => window.testPad.connect())
  await until(() => p.locator('.toast', { hasText: 'Controller connected' }).isVisible(), 'a controller says hello')
  await push(p, VIEW)
  await until(() => p.locator('.controls-help', { hasText: 'Xbox Wireless Controller is connected' }).isVisible(), 'View shows what the buttons do')
  await shot('3-help-controller')
  await push(p, B)
  await until(async () => (await p.locator('.controls-help').count()) === 0, 'B closes it')
  const top = () => p.evaluate(() => document.querySelector('.note-main .editor-scroll').scrollTop)
  await push(p, B)
  await until(async () => ((await ringed()) ?? '').includes('Charlie'), 'B goes from the note to its list')
  await shot('4-ring-list')
  await push(p, DOWN)
  await until(async () => ((await ringed()) ?? '').includes('Bravo'), 'the D-pad moves in the list')
  // up and down stay in the column, all the way to its ends
  const inPart = (part) => p.evaluate((sel) => {
    const r = document.querySelector('.pad-ring')?.getBoundingClientRect()
    const c = document.querySelector(sel).getBoundingClientRect()
    return Boolean(r) && r.left + r.width / 2 > c.left && r.left + r.width / 2 < c.right
  }, part)
  const stays = async (part, times) => {
    for (const way of [DOWN, UP]) {
      for (let i = 0; i < times; i++) {
        await push(p, way)
        if (!(await inPart(part))) throw new Error(`left ${part} at press ${i + 1} ${way === UP ? 'up' : 'down'}: ${await ringed()}`)
      }
    }
    console.log(`✓ up and down stay in ${part}`)
  }
  await stays('.panel-list', 8)
  await push(p, LEFT)
  await until(() => inPart('.panel-sidebar'), 'left goes to the side panel')
  await stays('.panel-sidebar', 22)
  await p.evaluate(() => document.activeElement.blur())
  await p.locator('.note-row', { hasText: 'Charlie' }).click()
  await push(p, B)
  await push(p, DOWN)
  await until(async () => ((await ringed()) ?? '').includes('Bravo'), 'and back in the list')
  await push(p, X)
  await until(async () => p.locator('.menu.floating').isVisible(), 'X opens the menu of what you’re on')
  await until(async () => Boolean(await ringed()) && (await p.evaluate(() => Boolean(document.activeElement.closest('.menu')))), 'and goes into it')
  await push(p, B, A)
  await until(async () => (await title()) === 'Bravo' && (await ringed()) === null, 'A opens the note, ready to read')
  await push(p, RB)
  await until(async () => (await title()) === 'Alpha', 'RB goes to the next note')
  await push(p, LB, LB)
  await until(async () => (await title()) === 'Charlie', 'LB goes back')
  await p.evaluate(() => (document.querySelector('.note-main .editor-scroll').scrollTop = 0))
  await p.evaluate(() => window.testPad.axes(0, 0, 0, 1))
  await until(async () => (await top()) > 300, 'the right stick scrolls the note')
  await p.evaluate(() => window.testPad.axes(0, 0, 0, 0))
  const was = await top()
  await push(p, DOWN)
  await until(async () => (await top()) > was, 'so does the D-pad')
  const font = () => p.evaluate(() => parseFloat(getComputedStyle(document.querySelector('.note-content')).fontSize))
  const small = await font()
  await push(p, RT)
  await until(async () => (await font()) > small, 'RT makes the text larger')
  await push(p, LT)
  await until(async () => (await font()) === small, 'LT makes it smaller')
  await push(p, Y)
  await until(async () => (await p.locator('.command-palette').isVisible()) && Boolean(await ringed()), 'Y opens the commands, on the first')
  await push(p, B)
  await until(async () => (await p.locator('.command-palette').count()) === 0, 'B closes them')

  // choosing a button
  await p.evaluate(() => window.dispatchEvent(new CustomEvent('nodaro:settings', { detail: 'general' })))
  const swap = p.locator('.pad-buttons li', { hasText: 'Next page' }).locator('button')
  await swap.click()
  await push(p, Y)
  await until(async () => (await swap.innerText()) === 'Y', 'a button can be chosen in Settings')
  await until(async () => (await p.locator('.pad-buttons li', { hasText: 'Commands' }).locator('button').innerText()) === 'RB', 'and the two swap')
  await swap.scrollIntoViewIfNeeded()
  await shot('5-settings')
  await p.click('.controller-section >> text=Put the buttons back')
  await until(async () => (await swap.innerText()) === 'RB', 'and be put back')
  await push(p, B)
  await until(async () => (await p.locator('.settings-page').count()) === 0, 'B closes Settings')

  // flash cards
  await add('Cards', 'deck')
  await p.keyboard.press('Control+k')
  await p.keyboard.type('add flash cards')
  await p.waitForTimeout(250)
  await p.keyboard.press('Enter')
  await p.click('.fc-tools >> text=Import')
  await p.fill('.fc-import textarea', 'one :: 1\ntwo :: 2\nthree :: 3')
  await p.click('.fc-import .fc-primary')
  await p.click('.fc-tools >> text=Study')
  await p.waitForSelector('.fc-study')
  await p.keyboard.press('Space')
  await until(() => p.locator('.fc-card.flipped').isVisible(), 'space turns the card right after Study is clicked')
  await p.keyboard.press('Space')
  await push(p, A)
  await until(() => p.locator('.fc-card.flipped').isVisible(), 'A turns a flash card over')
  await shot('6-card')
  await push(p, RIGHT)
  await until(async () => (await p.locator('.fc-progress').innerText()).includes('✓ 1'), 'right says Good')
  await push(p, X, UP, RB, RIGHT)
  await until(async () => (await ringed()) === null, 'grading a card leaves no button waiting')
  await push(p, A, LEFT)
  await until(async () => (await p.locator('.fc-progress').innerText()).includes('✗ 1'), 'left says Again')
  await push(p, UP)
  await until(async () => Boolean(await ringed()), 'before turning it, the D-pad reaches the buttons')
  await push(p, B)
  await until(async () => (await p.locator('.fc-study').count()) === 0, 'B stops studying')

  // a book
  await p.keyboard.press('Control+k')
  await p.keyboard.type('import or paste')
  await p.waitForTimeout(300)
  await p.keyboard.press('Enter')
  const input = p.locator('.dialog input[type=file]:not([accept])').first()
  await input.waitFor({ state: 'attached' })
  await input.setInputFiles({ name: 'harbour.epub', mimeType: '', buffer: epub })
  await p.waitForSelector('.book-bottom', { state: 'attached', timeout: 15000 })
  await p.waitForTimeout(600)
  const at = () => p.evaluate(() => document.querySelector('foliate-view')?.lastLocation?.fraction ?? -1)
  let from = await at()
  await push(p, RIGHT)
  await until(async () => (await at()) > from, 'the D-pad turns a book’s page')
  await p.waitForTimeout(400)
  from = await at()
  await push(p, RB)
  await until(async () => (await at()) > from, 'so does RB')
  await p.waitForTimeout(400)
  from = await at()
  await push(p, LB)
  await until(async () => (await at()) < from, 'and LB turns back')
  const text = () => p.evaluate(() => { const d = document.querySelector('foliate-view').renderer.getContents()[0].doc; return parseFloat(d.defaultView.getComputedStyle(d.querySelector('p')).fontSize) })
  const size = await text()
  await push(p, RT)
  await until(async () => (await text()) > size, 'RT makes the book’s text larger')
  await push(p, A)
  await until(async () => (await p.locator('.book-reader.bars').count()) === 1 && Boolean(await ringed()), 'A goes to the book’s buttons')
  await shot('7-book')
  await push(p, MENU)
  await until(async () => (await p.locator('.book-toc').count()) > 0 && Boolean(await ringed()), 'Menu opens the contents')
  await push(p, DOWN, A)
  await until(async () => (await p.locator('.book-panel').count()) === 0, 'A goes to a chapter')
  await push(p, X)
  await until(() => p.locator('[aria-label="Remove the bookmark"]').count().then((n) => n === 1), 'X bookmarks the page')
  await push(p, B)
  await until(async () => (await p.locator('.book-reader').count()) === 0, 'B closes the book')

  // --- a phone
  const q = (page = await start({ width: 390, height: 800 }, { hasTouch: true, isMobile: true }))
  await q.evaluate(() => window.testPad.connect())
  await q.waitForTimeout(500)
  await push(q, A)
  await until(async () => Boolean(await ringed(q)), 'on a phone, A shows where you are')
  await shot('8-phone', q)
  await q.locator('.side-place', { hasText: 'All Notes' }).click()
  await q.waitForTimeout(400)
  await push(q, DOWN, A)
  await until(() => q.locator('.note-main .note-content').isVisible(), 'and opens a note from the list')
  await until(() => q.evaluate(() => !document.activeElement.isContentEditable), 'without the keyboard')
  const one = await title(q)
  await push(q, RB)
  await until(async () => (await title(q)) !== one, 'RB opens the next note there too')
  await push(q, B)
  await until(() => q.locator('.panel-list .note-row').first().isVisible(), 'B goes back to the list')
  await push(q, B)
  await until(() => q.locator('.panel-sidebar .folder-row').first().isVisible(), 'and to the folders')
  if (errors.length) throw new Error(`page errors:\n${errors.join('\n')}`)
} catch (e) {
  failed = e
  await page?.screenshot({ path: path.join(SHOTS, 'failed.png') }).catch(() => undefined)
} finally {
  await browser.close()
  server.kill()
}
console.log(`screenshots: ${SHOTS}`)
if (failed) {
  console.error(failed.message, errors.join('\n'))
  process.exit(1)
}
