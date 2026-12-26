import { chromium } from 'playwright'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { epub } from './e2e-book-file.mjs'

/**
 * A phone's swipes from the edges of the screen: through the open tabs (notes and a book), to the notes list
 * before the first, and to Ask your notes or the workspace (the one last used) after the last, and back through both.
 *
 *   npm run build && npm run e2e:edge-swipes [screenshot-dir]
 */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SHOTS = process.argv[2] ?? fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-shots-'))
fs.mkdirSync(SHOTS, { recursive: true })
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-e2e-edge-swipes-'))
const TOKEN = 'e2e-token-0123456789abcdef'
const PORT = Number(process.env.PORT ?? 8915)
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
  const W = 402
  page = await (await browser.newContext({ viewport: { width: W, height: 874 }, hasTouch: true, isMobile: true })).newPage()
  page.setDefaultTimeout(8000)
  page.on('pageerror', (e) => errors.push(e.stack || e.message))
  await page.addInitScript(([port, token]) => {
    localStorage.setItem('nodaro.tourSeen', '1')
    localStorage.setItem('nodaro.settings', JSON.stringify({ serverUrl: `http://127.0.0.1:${port}`, token }))
  }, [PORT, TOKEN])
  await page.goto(`http://127.0.0.1:${PORT}/`)
  await page.waitForSelector('.sync-online', { state: 'attached' })
  const noteId = () => page.evaluate(() => JSON.parse(localStorage.getItem('nodaro.nav') ?? '{}').noteId)

  // three tabs: two notes, and a book
  await page.locator('.folder-row', { hasText: 'All Notes' }).click()
  const ids = []
  for (const title of ['First note', 'Second note']) {
    await page.waitForTimeout(500)
    await page.locator('button[aria-label="New note"]:visible').first().click()
    await page.waitForSelector('.note-content')
    await page.waitForTimeout(400)
    await page.evaluate((t) => document.querySelector('.ProseMirror').editor.commands.setContent(`<h1>${t}</h1><p>Some words</p>`), title)
    await page.waitForTimeout(500)
    ids.push(await noteId())
    await page.goto(`http://127.0.0.1:${PORT}/`)
    await page.waitForSelector('.panel-editor')
    await page.evaluate(() => localStorage.setItem('nodaro.nav', JSON.stringify({ view: { kind: 'all' }, noteId: null })))
    await page.goto(`http://127.0.0.1:${PORT}/`)
    await page.locator('.folder-row', { hasText: 'All Notes' }).click()
  }
  await page.waitForTimeout(500)
  await page.keyboard.press('Control+k')
  await page.keyboard.type('import')
  await page.waitForTimeout(300)
  await page.keyboard.press('Enter')
  const input = page.locator('[role=dialog] input[type=file]:not([accept]), .dialog input[type=file]:not([accept])').first()
  await input.waitFor({ state: 'attached' })
  await input.setInputFiles({ name: 'harbour.epub', mimeType: '', buffer: epub })
  const reading = () => page.waitForSelector('.book-bottom', { state: 'attached', timeout: 15000 })
  await reading()
  await page.waitForTimeout(800)
  ids.push(await noteId())
  const start = async (all, at) => {
    await page.evaluate(([list, id]) => {
      localStorage.setItem('nodaro.tabs', JSON.stringify({ ids: list, side: null }))
      localStorage.setItem('nodaro.nav', JSON.stringify({ view: { kind: 'all' }, noteId: id }))
    }, [all, at])
    await page.goto(`http://127.0.0.1:${PORT}/`)
    await page.waitForSelector('.panel-editor .note-tabs, .panel-editor .note-content, .panel-editor .book-reader')
    await page.waitForTimeout(700)
  }
  await start(ids, ids[1])

  const cdp = await page.context().newCDPSession(page)
  const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: x === undefined ? [] : [{ x, y }] })
  /** from an edge, `far` across; `shot`: a picture half-way */
  const swipe = async (edge, { far = 0.7, shot, y = 420, from: x, under } = {}) => {
    const [from, sign] = edge === 'left' ? [x ?? 6, 1] : [x ?? W - 6, -1]
    await touch('touchStart', from, y)
    for (let i = 1; i <= 8; i++) {
      await touch('touchMove', from + (sign * W * far * i) / 8, y)
      await page.waitForTimeout(16)
      if (under && i === 5 && !(await page.evaluate((s) => Boolean(document.elementFromPoint(40, 420)?.closest(s)), under))) throw new Error(`check failed: ${under} is drawn under what slides off`)
      if (shot && i === 5) await page.screenshot({ path: path.join(SHOTS, `${shot}.png`) })
    }
    // (held a moment: not a flick)
    await page.waitForTimeout(120)
    await touch('touchMove', from + sign * W * far, y)
    await page.waitForTimeout(20)
    await touch('touchMove', from + sign * W * far - sign, y)
    await touch('touchEnd')
    await page.waitForTimeout(700)
  }
  const at = () =>
    page.evaluate(() => {
      const seen = (s) => [...document.querySelectorAll(s)].some((e) => e.getClientRects().length && Math.abs(e.getBoundingClientRect().left) < 2)
      const place = seen('.ws-overlay') ? 'workspace' : seen('.ask-browser') ? 'chats' : seen('.ask-chat') ? 'chat' : seen('.panel-editor') ? JSON.parse(localStorage.getItem('nodaro.nav')).noteId : seen('.panel-list') ? 'list' : 'folders'
      return document.querySelector('.tab-coming, [data-place-moving]') ? `${place} (still moving)` : place
    })
  const goes = (where, what) => until(async () => (await at()) === where, what).catch(async (e) => { throw new Error(`${e.message} – at ${await at()}`) })

  await swipe('left', { far: 0.15 })
  await goes(ids[1], 'let go too soon, the tab stays')
  await swipe('left', { shot: '1-tab' })
  await goes(ids[0], 'the left edge goes to the tab before')
  await until(async () => (await page.locator('.note-tab.on').innerText()).includes('First note'), 'which the tab bar shows')
  await swipe('left')
  await goes('list', 'before the first tab, the notes list')
  await start(ids, ids[0])
  await swipe('right')
  await goes(ids[1], 'the right edge goes to the tab after')
  await swipe('right')
  await goes(ids[2], 'and on to the book')
  await reading()
  await page.waitForTimeout(800)
  const spot = () => page.evaluate(() => document.querySelector('foliate-view').renderer.start)
  const was = await spot()
  await swipe('right', { shot: '2-chat' })
  await goes('chat', 'after the last tab, from the book: Ask your notes')
  await until(async () => (await spot()) === was, 'without turning its page')
  await swipe('right', { far: 0.15 })
  await goes('chat', 'let go too soon, the chat stays')
  await swipe('right', { shot: '3-workspace' })
  await goes('workspace', 'its right edge: the workspace')
  await page.screenshot({ path: path.join(SHOTS, '4-workspace-open.png') })
  await swipe('right', { far: 0.15 })
  await goes('workspace', 'let go too soon, the workspace stays')
  await swipe('right', { shot: '5-chat-over' })
  await goes('chat', 'its right edge: the chat again')
  await swipe('right')
  await swipe('left')
  await goes('chat', 'the workspace’s left edge: back to the chat, which came first')
  await swipe('right')
  await swipe('left', { far: 0.15 })
  await goes('workspace', 'let go too soon, the workspace stays')
  await until(async () => !(await page.locator('.ask-chat').count()), 'with no chat left under it')
  await swipe('left', { shot: '6-back-to-chat', under: '.ask-chat' })
  await goes('chat', 'then back to the chat')
  await swipe('left')
  await goes(ids[2], 'and from the chat to the book')
  await swipe('right')
  await swipe('right')
  await goes('workspace', 'on to the workspace again')
  await start(ids, ids[2])
  await swipe('right')
  await goes('workspace', 'the workspace was last: the book’s right edge opens it, after a restart too')
  await swipe('right')
  await goes('chat', 'from there, the chat')
  await swipe('left', { far: 0.15 })
  await goes('chat', 'let go too soon, the chat stays')
  await swipe('left', { shot: '7-back-to-workspace', under: '.ws-overlay' })
  await goes('workspace', 'the chat’s left edge: back to the workspace, which came first now')
  await swipe('left')
  await goes(ids[2], 'and from there to the book')
  await swipe('right')
  await swipe('right')
  await goes('chat', 'the workspace, then the chat')
  await swipe('left', { from: 150, far: 0.5, y: 300 })
  await goes('workspace', 'a swipe right in the middle of the chat goes back too')
  await swipe('left')
  await swipe('right')
  await swipe('right')
  await swipe('left')
  await swipe('left')
  await goes(ids[2], 'there and back again')
  await swipe('right')
  await swipe('right')
  await page.locator('.ask-chat button[title="Back"]').click()
  await goes(ids[2], 'the chat’s back button goes straight to the book')
  await swipe('right')
  await goes('chat', 'the chat was last: it opens now')
  await swipe('left')
  await swipe('left')
  await goes(ids[1], 'the book’s left edge goes to the tab before')
  await start([ids[0]], ids[0])
  await swipe('right')
  await goes('chat', 'one note open: the right edge is the chat’s')
  await swipe('left')
  await swipe('left')
  await goes('list', 'and the left edge the notes list’s')
  await start([ids[0]], ids[0])
  await swipe('right')
  await swipe('right')
  await swipe('left')
  await swipe('left')
  await page.locator('.phone-nav button', { hasText: 'Workspace' }).click()
  await goes('workspace', 'the workspace from the bar along the bottom')
  await swipe('left')
  await goes(ids[0], 'has the note before it, not the chat')
  if (errors.length) throw new Error(`page errors:\n${errors.join('\n')}`)
} catch (e) {
  failed = e
  await page?.screenshot({ path: path.join(SHOTS, 'failed.png') }).catch(() => {})
}
await browser?.close()
server.kill()
fs.rmSync(DATA, { recursive: true, force: true })
console.log(`pictures: ${SHOTS}`)
if (failed) {
  console.error(failed.message, errors)
  process.exit(1)
}
console.log('All good.')
