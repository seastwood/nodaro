import { chromium } from 'playwright'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { epub } from './e2e-book-file.mjs'

/**
 * A phone's swipes from the edges of the screen: through the open tabs (notes and a book), to the notes list
 * before the first, and to Ask your notes or the workspace (the one last used) after the last.
 * Then putting the tabs in another order: a finger holds one and drags it, a mouse just drags.
 *
 *   npm run build && npm run e2e:edge-swipes [screenshot-dir]
 *
 * PART=swipes, PART=cut-short or PART=order runs one part (each with its own PORT, they can run at once).
 */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SHOTS = process.argv[2] ?? fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-shots-'))
fs.mkdirSync(SHOTS, { recursive: true })
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-e2e-edge-swipes-'))
const TOKEN = 'e2e-token-0123456789abcdef'
const PART = process.env.PART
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
  await page.locator('.side-place', { hasText: 'All Notes' }).click()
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
    await page.locator('.side-place', { hasText: 'All Notes' }).click()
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
  const swipe = async (edge, { far = 0.7, shot, y = 420 } = {}) => {
    const [from, sign] = edge === 'left' ? [6, 1] : [W - 6, -1]
    await touch('touchStart', from, y)
    for (let i = 1; i <= 8; i++) {
      await touch('touchMove', from + (sign * W * far * i) / 8, y)
      await page.waitForTimeout(16)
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
      return document.querySelector('.tab-coming, [data-place-coming]') ? `${place} (still moving)` : place
    })
  const goes = (where, what) => until(async () => (await at()) === where, what).catch(async (e) => { throw new Error(`${e.message} – at ${await at()}`) })

  if (!PART || PART === 'swipes') {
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
    await goes(ids[2], 'the workspace’s left edge: straight back to the book, not to the chat before it')
    await swipe('right')
    await goes('workspace', 'whose right edge brings the workspace back')
    await start(ids, ids[2])
    await swipe('right')
    await goes('workspace', 'the workspace was last: the book’s right edge opens it, after a restart too')
    await swipe('right')
    await goes('chat', 'from there, the chat')
    await swipe('left')
    await goes(ids[2], 'which a swipe right puts away')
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
  }

  if (!PART || PART === 'cut-short') {
    // a swipe between screens that never gets its proper end: whatever is opened next fills the screen
    const book = page.locator('.panel-list .note-row', { hasText: 'Harbour' }).first()
    const fills = (what) =>
      until(() => page.evaluate(() => {
        const e = document.querySelector('.app > .panel-editor')
        const r = e?.getBoundingClientRect()
        return r && Math.abs(r.left) < 1 && Math.abs(r.width - innerWidth) < 1 && getComputedStyle(e).opacity === '1'
      }), what).catch(async (e) => { throw new Error(`${e.message} – ${await page.evaluate(() => document.querySelector('.app > .panel-editor')?.getAttribute('style'))}`) })
    /** the list, with the note after it half pulled in */
    const pullNote = async () => {
      await start([ids[2], ids[0]], ids[2])
      await swipe('left')
      await goes('list', 'the notes list, before a swipe that’s cut short')
      await touch('touchStart', 300, 600)
      for (let i = 1; i <= 6; i++) await touch('touchMove', 300 - i * 20, 600)
      // (held a moment: not a flick)
      await page.waitForTimeout(300)
      await touch('touchMove', 181, 600)
    }
    await pullNote()
    const two = [{ x: 180, y: 600, id: 0 }, { x: 250, y: 700, id: 1 }]
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: two })
    await touch('touchEnd')
    await page.waitForTimeout(500)
    await book.tap()
    await page.waitForTimeout(500)
    await page.screenshot({ path: path.join(SHOTS, '5b-second-finger.png') })
    await fills('a second finger during the swipe: the book opened next fills the screen')
    await pullNote()
    // (its row redrawn under the finger: the page never hears that it let go)
    await page.evaluate(() => document.elementFromPoint(300, 600).remove())
    await touch('touchEnd')
    await page.waitForTimeout(500)
    await book.tap()
    await page.waitForTimeout(500)
    await fills('the touched row gone during the swipe: so does this one')
    await pullNote()
    // (the app put away: iOS keeps the rest of the touch)
    await page.evaluate(() => window.dispatchEvent(new Event('pagehide')))
    await page.waitForTimeout(500)
    await goes('list', 'the app put away during the swipe: back on the list')
    await until(() => page.evaluate(() => !document.querySelector('.app > .panel-editor')), 'with nothing left half-way')
    await touch('touchEnd')

    // Ask your notes, half pulled in or half put away when its swipe is cut short
    const noChat = async (what) => {
      await until(() => page.evaluate(() => !document.querySelector('.ask-chat')), what)
      await goes(ids[0], 'and the note is all there is')
    }
    /** `far` px of the chat coming in over a note (`out`: being put away again) */
    const pullChat = async ({ out = false, far = 120 } = {}) => {
      await page.evaluate(() => localStorage.setItem('nodaro.lastPlace', JSON.stringify({ v: 'chat' })))
      await start([ids[0]], ids[0])
      if (out) {
        await swipe('right')
        await goes('chat', 'the chat, before a swipe that’s cut short')
      }
      const [from, sign] = out ? [200, 1] : [W - 6, -1]
      await touch('touchStart', from, 420)
      for (let i = 1; i <= 6; i++) await touch('touchMove', from + (sign * far * i) / 6, 420)
      // (held a moment: not a flick)
      await page.waitForTimeout(300)
      await touch('touchMove', from + sign * (far - 1), 420)
      await until(async () => (await page.locator('.ask-chat').count()) === 1 && (await at()) !== 'chat', 'the chat is half-way')
      return from + sign * (far - 1)
    }
    const secondFinger = async (x) => {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y: 420, id: 0 }, { x: 250, y: 700, id: 1 }] })
      await touch('touchEnd')
    }
    // iOS keeps the rest of the touch: the page only hears that it's put away
    const hidden = () =>
      page.evaluate(() => {
        Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true })
        document.dispatchEvent(new Event('visibilitychange'))
        delete document.visibilityState
      })
    const pagehide = () => page.evaluate(() => window.dispatchEvent(new Event('pagehide')))

    await secondFinger(await pullChat())
    await noChat('a second finger while the chat comes in: it goes back')
    await pullChat({ far: 260 })
    await touch('touchCancel')
    await noChat('the touch taken away, far in: it goes back too')
    await pullChat()
    await pagehide()
    await noChat('the app put away: it goes back')
    await touch('touchEnd')
    await pullChat()
    await hidden()
    await noChat('another app in front: it goes back')
    await touch('touchEnd')
    await swipe('right')
    await goes('chat', 'and the next swipe opens it')

    await secondFinger(await pullChat({ out: true }))
    await goes('chat', 'a second finger while the chat is put away: it comes back')
    await pullChat({ out: true, far: 260 })
    await touch('touchCancel')
    await goes('chat', 'the touch taken away: it comes back')
    await pullChat({ out: true })
    await pagehide()
    await goes('chat', 'the app put away: it comes back')
    await touch('touchEnd')
    await pullChat({ out: true })
    // (what's under the finger redrawn: the page never hears that it let go)
    await page.evaluate(() => document.elementFromPoint(319, 420).remove())
    await touch('touchEnd')
    await goes('chat', 'the touched part gone: it comes back')
  }

  if (!PART || PART === 'order') {
    // the tabs in another order
    const order = (p = page) => p.evaluate(() => JSON.parse(localStorage.getItem('nodaro.tabs')).ids)
    const isOrder = (want, what, p = page) => until(async () => (await order(p)).join() === want.map((i) => ids[i]).join(), what).catch(async (e) => { throw new Error(`${e.message} – ${(await order(p)).map((x) => ids.indexOf(x))}`) })
    const box = async (i, p = page) => {
      const b = await p.locator(`.note-tab[data-tab="${ids[i]}"]`).boundingBox()
      return { l: b.x, r: b.x + b.width, x: b.x + b.width / 2, y: b.y + b.height / 2 }
    }
    await start(ids, ids[0])
    let a = await box(0)
    let b = await box(1)
    await touch('touchStart', a.x, a.y)
    for (let i = 1; i <= 6; i++) await touch('touchMove', a.x - i * 12, a.y)
    await touch('touchEnd')
    await isOrder([0, 1, 2], 'a quick finger on the bar moves no tab')
    await page.waitForTimeout(400)
    await page.evaluate(() => (document.querySelector('.note-tabs').scrollLeft = 0))
    a = await box(0)
    b = await box(1)
    await touch('touchStart', a.x, a.y)
    await page.waitForTimeout(400)
    await until(() => page.locator('.note-tab[data-lifted]').count(), 'held, a tab is lifted')
    for (let i = 1; i <= 8; i++) {
      await touch('touchMove', a.x + ((b.x - a.x) * i) / 8, a.y + 3)
      await page.waitForTimeout(16)
    }
    await page.waitForTimeout(200)
    await page.screenshot({ path: path.join(SHOTS, '6-tab-held.png') })
    await touch('touchEnd')
    await isOrder([1, 0, 2], 'and dropped after its neighbour')
    await goes(ids[0], 'the open note stays open')
    await until(() => page.evaluate(() => !document.querySelector('[data-lifted]') && [...document.querySelectorAll('.note-tab')].every((t) => !t.style.transform)), 'nothing left lifted')
    await swipe('left')
    await goes(ids[1], 'swipes follow the new order')
    const slow = await box(0)
    await touch('touchStart', slow.x, slow.y)
    await page.waitForTimeout(450)
    await touch('touchEnd')
    await goes(ids[0], 'a slow tap still opens a tab')
    // the last tab, from the screen's right edge to the left one: the bar scrolls along, no screen slides
    await start([1, 0, 2].map((i) => ids[i]), ids[2])
    const c = await box(2)
    const from = Math.min(W - 6, c.r - 4)
    await touch('touchStart', from, c.y)
    await page.waitForTimeout(400)
    for (let i = 1; i <= 8; i++) {
      await touch('touchMove', from + ((4 - from) * i) / 8, c.y)
      await page.waitForTimeout(16)
    }
    await page.waitForTimeout(900)
    await touch('touchEnd')
    await isOrder([2, 1, 0], 'held at the end of the bar, it scrolls: the last tab is first')
    await goes(ids[2], 'and no screen slid away')
    await swipe('right')
    await goes(ids[1], 'swipes follow that order too')
    await page.reload()
    await page.waitForSelector('.note-tab')
    await isOrder([2, 1, 0], 'kept after a restart')
    await page.locator('.note-tab.on .note-tab-go').focus()
    await page.keyboard.press('Alt+Shift+ArrowRight')
    await isOrder([2, 0, 1], 'Alt+Shift+→ moves a tab')

    // a computer: a mouse drags along the bar, or out of it
    const wide = await (await browser.newContext({ viewport: { width: 1300, height: 850 } })).newPage()
    wide.setDefaultTimeout(8000)
    wide.on('pageerror', (e) => errors.push(e.stack || e.message))
    await wide.addInitScript(([port, token, list]) => {
      localStorage.setItem('nodaro.tourSeen', '1')
      localStorage.setItem('nodaro.settings', JSON.stringify({ serverUrl: `http://127.0.0.1:${port}`, token }))
      localStorage.setItem('nodaro.tabs', JSON.stringify({ ids: list, side: null }))
      localStorage.setItem('nodaro.nav', JSON.stringify({ view: { kind: 'all' }, noteId: list[0] }))
    }, [PORT, TOKEN, ids])
    // (the notes have to be on this device before their tabs are)
    await wide.goto(`http://127.0.0.1:${PORT}/`)
    await wide.waitForSelector('.sync-online', { state: 'attached' })
    await wide.waitForTimeout(1500)
    await wide.reload()
    await wide.waitForSelector('.note-tab >> nth=2')
    await wide.waitForTimeout(700)
    const drag = async (i, points, up = true) => {
      // (a tab put back slides there first)
      await wide.waitForTimeout(250)
      const s = await box(i, wide)
      await wide.mouse.move(s.l + 20, s.y)
      await wide.mouse.down()
      for (const [x, y] of points) await wide.mouse.move(x, y, { steps: 6 })
      if (up) await wide.mouse.up()
      await wide.waitForTimeout(250)
    }
    b = await box(2, wide)
    await drag(1, [[b.x + 20, b.y]])
    await isOrder([0, 2, 1], 'a mouse drags a tab along the bar', wide)
    await until(() => wide.evaluate((id) => JSON.parse(localStorage.getItem('nodaro.nav')).noteId === id, ids[0]), 'which doesn’t open it')
    a = await box(0, wide)
    await drag(1, [[a.l + 5, a.y]], false)
    await wide.keyboard.press('Escape')
    await wide.mouse.up()
    await isOrder([0, 2, 1], 'Escape puts it back', wide)
    await drag(1, [[a.x, a.y + 300], [a.l + 5, a.y]])
    await isOrder([1, 0, 2], 'out of the bar and back in, it’s still dragged along', wide)
    await until(() => wide.evaluate(() => !document.querySelector('.side-note, .pane-drop-layer')), 'without opening it side by side')
    const area = await wide.locator('.note-split').boundingBox()
    await drag(1, [[area.x + area.width - 30, area.y + area.height / 2]], false)
    await wide.screenshot({ path: path.join(SHOTS, '7-out-of-bar.png') })
    await wide.mouse.up()
    await until(() => wide.locator('.side-note').count(), 'dropped at an edge of the note, it opens side by side')
    await isOrder([0, 2], 'its tab goes with it, the others keep their order', wide)
  }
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
