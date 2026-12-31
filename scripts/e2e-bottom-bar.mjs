import { chromium } from 'playwright'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * The bar along the bottom of a phone, with the places you choose (Settings › General › Bottom bar): taking some
 * out, adding others and a folder, their order, what each tab does, and that the swipe to a place that isn't in
 * the bar is off too.
 *
 *   npm run build && npm run e2e:bottom-bar [screenshot-dir]
 */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SHOTS = process.argv[2] ?? fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-shots-'))
fs.mkdirSync(SHOTS, { recursive: true })
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-e2e-bottom-bar-'))
const TOKEN = 'e2e-token-0123456789abcdef'
const PORT = Number(process.env.PORT ?? 8931)
const up = () => fetch(`http://127.0.0.1:${PORT}/`).then(() => true, () => false)
if (await up()) throw new Error(`port ${PORT} is in use`)
const server = spawn('node', [path.join(ROOT, 'apps/server/dist/index.js')], {
  env: { ...process.env, NODARO_TOKEN: TOKEN, NODARO_DATA_DIR: DATA, NODARO_PORT: String(PORT), NODARO_HTTPS_PORT: String(PORT + 1), NODARO_SHARE_PORT: '0', NODARO_WEB_DIR: path.join(ROOT, 'apps/web/dist'), NODARO_BACKUP_INTERVAL_HOURS: '0' },
  stdio: 'ignore',
})
const errors = []
let browser
let page
let failed = null
const until = async (fn, what, ms = 8000) => {
  const t = Date.now()
  while (Date.now() - t < ms) {
    if (await fn()) return console.log(`✓ ${what}`)
    await new Promise((r) => setTimeout(r, 60))
  }
  throw new Error(`check failed: ${what}`)
}
try {
  for (let i = 0; i < 50 && !(await up()); i++) await new Promise((r) => setTimeout(r, 200))
  browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {})
  const W = 375
  page = await (await browser.newContext({ viewport: { width: W, height: 740 }, hasTouch: true, isMobile: true })).newPage()
  page.setDefaultTimeout(8000)
  page.on('pageerror', (e) => errors.push(e.stack || e.message))
  await page.addInitScript(([port, token]) => {
    localStorage.setItem('nodaro.tourSeen', '1')
    localStorage.setItem('nodaro.settings', JSON.stringify({ serverUrl: `http://127.0.0.1:${port}`, token }))
  }, [PORT, TOKEN])
  await page.goto(`http://127.0.0.1:${PORT}/`)
  await page.waitForSelector('.sync-online', { state: 'attached' })
  const shot = (name) => page.screenshot({ path: path.join(SHOTS, `${name}.png`) })
  const bar = () => page.locator('.phone-nav-label').allTextContents().then((l) => l.join())
  const on = () => page.locator('.phone-nav-tab.on .phone-nav-label').textContent()
  const tab = (name) => page.locator('.phone-nav-tab', { hasText: name }).tap()
  const button = (name) => page.getByRole('button', { name, exact: true }).tap()
  const cdp = await page.context().newCDPSession(page)
  const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: x === undefined ? [] : [{ x, y }] })
  const swipeFromRight = async () => {
    await touch('touchStart', W - 6, 350)
    for (let i = 1; i <= 8; i++) {
      await touch('touchMove', W - 6 - (W * 0.7 * i) / 8, 350)
      await page.waitForTimeout(16)
    }
    await touch('touchEnd')
    await page.waitForTimeout(700)
  }

  await until(async () => (await bar()) === 'Notes,Tasks,Search,Chats,Workspace', 'the usual bar')
  page.once('dialog', (d) => d.accept('Garden plans'))
  await page.keyboard.press('Control+k')
  await page.keyboard.type('new folder')
  await page.waitForTimeout(300)
  await page.keyboard.press('Enter')
  await until(async () => (await page.locator('.panel-list').textContent()).includes('Garden plans'), 'a folder is made')

  // a finger held on the bar opens the choice, and lifting it isn't a tap
  const box = await page.locator('.phone-nav-tab', { hasText: 'Tasks' }).boundingBox()
  await touch('touchStart', box.x + box.width / 2, box.y + 20)
  await page.waitForTimeout(800)
  await touch('touchEnd')
  await page.waitForSelector('.bar-places')
  await page.waitForTimeout(900)
  await until(() => page.locator('.bar-section').evaluate((e) => e.getBoundingClientRect().top < 400), 'holding a finger on the bar opens Settings at Bottom bar')
  await shot('bar-settings-full')
  if (!(await page.locator('.bar-more button').first().isDisabled())) throw new Error('a sixth place can be added')
  await button('Take Chats out of the bar')
  await button('Take Workspace out of the bar')
  await button('Calendar')
  await page.locator('.bar-section select').first().selectOption({ label: 'Garden plans' })
  await button('Move Garden plans earlier')
  await button('Take Tasks out of the bar')
  await button('Books')
  await shot('bar-settings')
  await page.getByRole('button', { name: 'Close settings' }).tap()
  const mine = 'Notes,Search,Garden plans,Calendar,Books'
  await until(async () => (await bar()) === mine, 'the bar has the chosen places in their order')
  if (await page.locator('.phone-nav-tab').evaluateAll((els) => els.some((e) => e.getBoundingClientRect().right > innerWidth))) throw new Error('the bar is cut off')

  await tab('Calendar')
  await until(async () => (await on()) === 'Calendar', 'Calendar opens, and its tab is on')
  await shot('bar-calendar')
  await tab('Garden plans')
  await until(async () => (await on()) === 'Garden plans' && (await page.locator('.panel-list').textContent()).includes('Garden plans'), 'the folder opens, and its tab is on')
  await page.locator('button[aria-label="New note"]:visible').first().tap()
  await page.waitForSelector('.note-content')
  await page.evaluate(() => document.activeElement?.blur())
  await page.waitForTimeout(500)
  await swipeFromRight()
  if (await page.locator('.ask-chat:visible, .ws-overlay:visible').count()) throw new Error('the swipe still opens the chat or the workspace')
  console.log('✓ the swipe from the right edge opens nothing')
  await tab('Garden plans')
  await until(() => page.locator('.panel-list:visible').count(), 'its tab again: from the note to the folder’s list')
  await page.waitForTimeout(400)
  await tab('Notes')
  await until(async () => (await on()) === 'Notes', 'Notes goes back to your notes')
  await tab('Books')
  await until(() => page.locator('.books-page').count(), 'Books opens')
  await page.locator('.books-page').getByRole('button', { name: 'Close' }).first().tap()

  // Today: its note opens, and Notes (also by way of Search) goes back to your notes
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('nodaro:settings', { detail: 'general' })))
  await button('Take Garden plans out of the bar')
  await button('Today')
  await page.getByRole('button', { name: 'Close settings' }).tap()
  await tab('Today')
  await until(async () => (await on()) === 'Today' && (await page.locator('.note-content:visible').count()) > 0, 'Today opens today’s note, and its tab is on')
  await page.evaluate(() => document.activeElement?.blur())
  await page.waitForTimeout(500)
  await tab('Search')
  await page.evaluate(() => document.activeElement?.blur())
  await until(async () => (await on()) === 'Search', 'Search opens over it')
  await page.waitForTimeout(400)
  await tab('Notes')
  await until(async () => (await on()) === 'Notes' && (await page.locator('.panel-list:visible').count()) > 0, 'Notes goes to your notes, not back to Today')
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('nodaro:settings', { detail: 'general' })))
  await button('Take Today out of the bar')
  await page.locator('.bar-section select').first().selectOption({ label: 'Garden plans' })
  await page.getByRole('button', { name: 'Close settings' }).tap()

  // kept on this device; the usual bar is one tap away
  await page.reload()
  await until(async () => (await bar()) === 'Notes,Search,Calendar,Books,Garden plans', 'the choice is kept')
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('nodaro:settings', { detail: 'general' })))
  await button('Back to the usual bar')
  await page.getByRole('button', { name: 'Close settings' }).tap()
  await until(async () => (await bar()) === 'Notes,Tasks,Search,Chats,Workspace', 'back to the usual bar')
  if (errors.length) throw new Error(errors.join('\n'))
} catch (e) {
  failed = e
  await page?.screenshot({ path: path.join(SHOTS, 'failed.png') }).catch(() => undefined)
} finally {
  await browser?.close()
  server.kill()
  fs.rmSync(DATA, { recursive: true, force: true })
}
console.log(`Screenshots: ${SHOTS}`)
if (failed) {
  console.error(failed, errors)
  process.exit(1)
}
console.log('All good.')
