import { chromium, webkit } from 'playwright'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { words, zip } from './e2e-book-file.mjs'

/**
 * A book on a tablet: large first letters stay whole at the top of a page (at several text sizes, in one and two
 * columns, without losing the place), the notes column swiped in over an open book arrives, and the
 * book's bar has the button for the columns.
 *
 *   npm run build && npm run e2e:book-letters [-- screenshot-dir]     (BROWSER=webkit: Safari's engine, without the swipes)
 */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SAFARI = process.env.BROWSER === 'webkit'
const SHOTS = process.argv[2] ?? fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-shots-'))
fs.mkdirSync(SHOTS, { recursive: true })
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-e2e-letters-'))
const TOKEN = 'e2e-token-0123456789abcdef'
const PORT = Number(process.env.PORT ?? (SAFARI ? 8935 : 8931))
const URL = `http://127.0.0.1:${PORT}/`
const up = () => fetch(URL).then(() => true, () => false)
if (await up()) throw new Error(`port ${PORT} is in use`)

const kinds = ['tight', 'raised', 'first', 'inline']
const css = `.new{page-break-before:always} p{margin:0 0 1em}
.tight .d{float:left;font-size:3.2em;line-height:.7;padding-right:4px}
.raised .d{float:left;font-size:3em;line-height:1;margin-top:-.25em}
.first::first-letter{float:left;font-size:3em;line-height:.7}
.inline .d{font-size:3em;line-height:0}`
const letter = (k) => (k === 'first' ? 'I ' : '<span class="d">I</span> ')
const para = (k, cls = '') => `<p class="cap ${k} ${cls}">${letter(k)}${words.repeat(3)}</p>`
const body = `<p>Two men came to a hole in the sky.</p>${kinds.map((k) => para(k, 'new')).join('')}${Array.from({ length: 24 }, (_, i) => `<p>${i} ${words.repeat(1 + (i % 3))}</p>${para(kinds[i % 4])}`).join('')}`
const book = zip([
  ['mimetype', 'application/epub+zip'],
  ['META-INF/container.xml', '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="b.opf" media-type="application/oebps-package+xml"/></rootfiles></container>'],
  ['b.opf', '<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="i"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="i">letters</dc:identifier><dc:title>Large Letters</dc:title><dc:language>en</dc:language></metadata><manifest><item id="a" href="a.xhtml" media-type="application/xhtml+xml"/><item id="s" href="s.css" media-type="text/css"/></manifest><spine><itemref idref="a"/></spine></package>'],
  ['s.css', css],
  ['a.xhtml', `<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>a</title><link rel="stylesheet" href="s.css"/></head><body>${body}</body></html>`],
])

const server = spawn('node', [path.join(ROOT, 'apps/server/dist/index.js')], {
  env: { ...process.env, NODARO_TOKEN: TOKEN, NODARO_DATA_DIR: DATA, NODARO_PORT: String(PORT), NODARO_HTTPS_PORT: String(PORT + 1), NODARO_SHARE_PORT: '0', NODARO_WEB_DIR: process.env.WEB_DIR ?? path.join(ROOT, 'apps/web/dist'), NODARO_BACKUP_INTERVAL_HOURS: '0' },
  stdio: 'ignore',
})
const errors = []
const check = (ok, what) => {
  if (!ok) throw new Error(`check failed: ${what}`)
  console.log(`✓ ${what}`)
}
const until = async (fn, what, ms = 8000) => {
  const t = Date.now()
  while (Date.now() - t < ms) {
    if (await fn()) return console.log(`✓ ${what}`)
    await new Promise((r) => setTimeout(r, 60))
  }
  throw new Error(`check failed: ${what}`)
}
let browser
let page
let failed = null
try {
  for (let i = 0; i < 50 && !(await up()); i++) await new Promise((r) => setTimeout(r, 200))
  const executablePath = (SAFARI ? process.env.WEBKIT_PATH : process.env.CHROMIUM_PATH) || undefined
  // (a profile of its own: Safari's engine keeps no files in a private window)
  const ctx = await (SAFARI ? webkit : chromium).launchPersistentContext(path.join(DATA, 'browser'), { executablePath, viewport: { width: 1180, height: 820 }, hasTouch: true })
  browser = ctx
  page = ctx.pages()[0] ?? (await ctx.newPage())
  page.setDefaultTimeout(10000)
  // (room made for a letter during a resize is a second change of size, which the browser reports a frame later)
  page.on('pageerror', (e) => /ResizeObserver loop/.test(e.message) || errors.push(e.stack || e.message))
  await page.addInitScript(([url, token]) => {
    localStorage.setItem('nodaro.tourSeen', '1')
    localStorage.setItem('nodaro.workspaceShown', JSON.stringify({ v: false }))
    localStorage.setItem('nodaro.settings', JSON.stringify({ serverUrl: url.slice(0, -1), token }))
  }, [URL, TOKEN])
  await page.goto(URL)
  await page.waitForSelector('.sync-online', { state: 'attached' })
  // (Safari's engine may greet a new device after all, a moment later)
  if (SAFARI) await page.locator('.dialog-backdrop >> text=Skip').click({ timeout: 4000 }).catch(() => {})
  await page.keyboard.press('Control+k')
  await page.locator('input[placeholder^="Type a command"]').fill('import')
  await page.getByText('Import or paste…').first().click()
  const input = page.locator('[role=dialog] input[type=file]:not([accept]), .dialog input[type=file]:not([accept])').first()
  await input.waitFor({ state: 'attached' })
  await input.setInputFiles({ name: 'letters.epub', mimeType: '', buffer: book })
  await page.waitForSelector('.book-bottom', { state: 'attached', timeout: 15000 })
  await page.waitForTimeout(700)

  /** each large letter: where its ink starts (from the top of its page), and whether the text beside it is on its page */
  const letters = () =>
    page.evaluate(() => {
      const { doc } = document.querySelector('foliate-view').renderer.getContents()[0]
      const c = document.createElement('canvas').getContext('2d')
      const column = parseFloat(getComputedStyle(doc.documentElement).columnWidth) + parseFloat(getComputedStyle(doc.documentElement).columnGap)
      return [...doc.querySelectorAll('.cap')].map((p) => {
        const d = p.querySelector('.d')
        const s = doc.defaultView.getComputedStyle(d ?? p, d ? null : '::first-letter')
        const rect = (node, a, b) => { const r = doc.createRange(); r.setStart(node, a); r.setEnd(node, b); return r.getClientRects()[0] }
        const at = rect((d ?? p).firstChild, 0, 1)
        const text = d ? rect(p.lastChild, 1, 4) : rect(p.firstChild, 2, 5)
        c.font = `${s.fontWeight} ${s.fontSize} ${s.fontFamily}`
        const m = c.measureText('I')
        return { kind: p.className, top: at.top + m.fontBoundingBoxAscent - m.actualBoundingBoxAscent, beside: Math.floor(at.left / column) === Math.floor(text.left / column), room: p.style.paddingTop }
      })
    })
  const whole = async (what) => {
    const all = await letters()
    const bad = all.filter((l) => l.top < -0.5 || !l.beside)
    if (bad.length) console.log(bad)
    check(!bad.length && all.length === 28, `${what}: every large letter is whole, beside its text (${all.filter((l) => l.room).length} needed room)`)
  }
  await whole('at first')
  await page.keyboard.press('ArrowRight')
  await page.waitForTimeout(600)
  await page.screenshot({ path: path.join(SHOTS, `1-first-${SAFARI ? 'webkit' : 'chromium'}.png`) })
  // the place in the book survives other text sizes, though the room over the letters changes
  await page.evaluate(() => document.querySelector('foliate-view').goToFraction(0.5))
  await page.waitForTimeout(500)
  const place = () => page.evaluate(() => { const l = document.querySelector('foliate-view').lastLocation; return { cfi: l.cfi, text: l.range?.toString().slice(0, 40) } })
  const before = await place()
  let at = 100
  for (const size of [90, 130, 170, 230, 100]) {
    await page.focus('.book-reader button', { timeout: 500 }).catch(() => {})
    const steps = (size - at) / 10
    for (let i = 0; i < Math.abs(steps); i++) await page.keyboard.press(steps > 0 ? '+' : '-')
    at = size
    await page.waitForTimeout(350)
    await whole(`${size}% text`)
  }
  const after = await place()
  check(after.cfi === before.cfi, 'back at the first size, it is at the same place')
  await page.setViewportSize({ width: 820, height: 1180 })
  await page.waitForTimeout(600)
  await whole('an upright screen')
  await page.setViewportSize({ width: 1180, height: 820 })
  await page.waitForTimeout(600)

  // the button for the columns
  const list = () => page.evaluate(() => { const e = document.querySelector('.panel-list'); const r = e?.getBoundingClientRect(); return r && r.width ? { left: Math.round(r.left), right: Math.round(r.right) } : null })
  const shows = async () => { const l = await list(); return Boolean(l && l.right > 100) }
  const bars = async () => { if (!(await page.locator('.book-reader.bars').count())) { const b = await page.locator('.book-page').boundingBox(); await page.mouse.click(b.x + b.width / 2, b.y + 300) } }
  await bars()
  await page.screenshot({ path: path.join(SHOTS, `2-bar-${SAFARI ? 'webkit' : 'chromium'}.png`) })
  for (let i = 0; i < 3 && (await shows()); i++) {
    await page.click('.book-top [aria-label="Hide panels"]')
    await page.waitForTimeout(400)
  }
  check(!(await shows()), 'the button in the book’s bar puts the columns away')
  await until(() => page.locator('.book-top [aria-label="Show notes"]').count(), 'and then offers them again')
  const laidOut = await page.evaluate(async () => {
    const { doc } = document.querySelector('foliate-view').renderer.getContents()[0]
    let n = 0
    const o = new MutationObserver((l) => (n += l.length))
    o.observe(doc.documentElement, { attributes: true, subtree: true, attributeFilter: ['style'] })
    await new Promise((r) => setTimeout(r, 1000))
    o.disconnect()
    return n
  })
  check(laidOut === 0, 'the pages come to rest: nothing is laid out over and over')

  if (!SAFARI) {
    const cdp = await ctx.newCDPSession(page)
    const touch = (type, ...at) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: at.map(([x, y], id) => ({ x, y, id })) })
    const slide = async (to) => {
      await touch('touchStart', [6, 420])
      for (let i = 1; i <= 10; i++) {
        await touch('touchMove', [6 + (to * i) / 10, 420])
        await page.waitForTimeout(25)
      }
    }
    const settled = async (what, open) => {
      await page.waitForTimeout(700)
      const l = await list()
      check(open ? l && Math.abs(l.left) < 2 : !l || l.right <= 2, what)
    }
    await slide(200)
    await touch('touchEnd')
    await settled('the notes swiped in over the book come all the way', true)
    await bars()
    for (let i = 0; i < 3 && (await shows()); i++) {
      await page.click('.book-top [aria-label="Hide panels"]')
      await page.waitForTimeout(400)
    }
    await slide(60)
    await page.waitForTimeout(150)
    await touch('touchMove', [66, 420])
    await touch('touchEnd')
    await settled('let go too soon, they go back', false)
    await slide(200)
    await touch('touchStart', [206, 420], [500, 500])
    await touch('touchEnd')
    await settled('a second finger doesn’t leave them half-way', true)
    // what was touched goes away during the swipe
    await bars()
    for (let i = 0; i < 3 && (await shows()); i++) {
      await page.click('.book-top [aria-label="Hide panels"]')
      await page.waitForTimeout(400)
    }
    await slide(120)
    await page.evaluate(() => { const e = document.querySelector('.book-edge'); e.replaceWith(e.cloneNode()) })
    for (const x of [160, 200, 220]) await touch('touchMove', [x, 420])
    await touch('touchEnd')
    await settled('nor does losing what was touched', true)
  }
  check(!errors.length, `no errors on the page ${errors[0] ?? ''}`)
} catch (e) {
  failed = e
  await page?.screenshot({ path: path.join(SHOTS, 'failed.png') }).catch(() => {})
} finally {
  await browser?.close().catch(() => {})
  server.kill()
  fs.rmSync(DATA, { recursive: true, force: true })
}
if (failed) {
  console.error(failed, errors, SHOTS)
  process.exit(1)
}
console.log('screenshots:', SHOTS)
