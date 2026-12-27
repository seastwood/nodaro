import { chromium, webkit } from 'playwright'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { epub, zip } from './e2e-book-file.mjs'

/**
 * How pages appear: one column or two, and a comic's pages (one or two at a time, wide ones alone, fitted to
 * the width, swiped, zoomed by two taps and by pinching, read from right to left).
 *
 *   npm run build && npm run e2e:book-pages [screenshot-dir]
 *   BROWSER=webkit: in Safari's engine (without the fingers, which it can't be sent)
 */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SHOTS = process.argv[2] ?? fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-shots-'))
fs.mkdirSync(SHOTS, { recursive: true })
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-e2e-book-pages-'))
const TOKEN = 'e2e-token-0123456789abcdef'
const SAFARI = process.env.BROWSER === 'webkit'
const PORT = SAFARI ? 8895 : 8893
if (await fetch(`http://127.0.0.1:${PORT}/`).then(() => true, () => false)) throw new Error(`port ${PORT} is in use`)
const server = spawn('node', [path.join(ROOT, 'apps/server/dist/index.js')], {
  env: { ...process.env, NODARO_TOKEN: TOKEN, NODARO_DATA_DIR: DATA, NODARO_PORT: String(PORT), NODARO_HTTPS_PORT: String(PORT + 1), NODARO_SHARE_PORT: '0', NODARO_WEB_DIR: path.join(ROOT, 'apps/web/dist'), NODARO_BACKUP_INTERVAL_HOURS: '0' },
  stdio: 'ignore',
})
for (let i = 0; i < 50 && !(await fetch(`http://127.0.0.1:${PORT}/`).then(() => true, () => false)); i++) await new Promise((r) => setTimeout(r, 200))
let browser
const errors = []
const check = (ok, what, more = '') => {
  if (!ok) throw new Error(`check failed: ${what} ${JSON.stringify(more)}`)
  console.log(`✓ ${what}`)
}
const until = async (fn, what, ms = 6000) => {
  const t = Date.now()
  while (Date.now() - t < ms) {
    if (await fn()) return console.log(`✓ ${what}`)
    await new Promise((r) => setTimeout(r, 60))
  }
  throw new Error(`check failed: ${what}`)
}
const open = async (options) => {
  // (Safari's engine keeps no files in a passing session: the book couldn't be imported)
  const p = await (SAFARI ? (browser = await webkit.launchPersistentContext(path.join(DATA, 'safari'), options)) : await browser.newContext(options)).newPage()
  p.setDefaultTimeout(8000)
  p.on('pageerror', (e) => errors.push(e.stack || e.message))
  await p.addInitScript(([port, token]) => {
    localStorage.setItem('nodaro.tourSeen', '1')
    localStorage.setItem('nodaro.workspaceShown', JSON.stringify({ v: false }))
    localStorage.setItem('nodaro.settings', JSON.stringify({ serverUrl: `http://127.0.0.1:${port}`, token }))
  }, [PORT, TOKEN])
  await p.goto(`http://127.0.0.1:${PORT}/`)
  return p
}
/** the comic's pages shown now (counting from 1), and which way they lie */
const laid = (p) => p.evaluate(() => {
  const r = document.querySelector('foliate-view')?.renderer
  if (!r?.laidOut) return ''
  // (a Mac's hidden files are counted, but aren't pages)
  const junk = r.book.sections.filter((s) => s.hidden).length
  return r.getContents().map((c) => [c.index + 1 - junk, c.doc.defaultView.frameElement.getBoundingClientRect().x]).sort((a, b) => a[1] - b[1]).map((x) => x[0]).join('+')
})
const size = (p) => p.evaluate(() => {
  const r = document.querySelector('foliate-view').renderer
  const b = r.getContents()[0].doc.defaultView.frameElement.getBoundingClientRect()
  return { scale: r.scale, fit: r.fitScale, x: b.x, y: b.y, w: b.width, h: b.height, W: r.clientWidth, H: r.clientHeight, down: r.room('down'), up: r.room('up') }
})
const looks = async (p, ...choices) => {
  if (!(await p.locator('.book-reader.bars').count())) {
    const b = await p.locator('.book-page').boundingBox()
    await p.mouse.click(b.x + b.width / 2, b.y + b.height / 2)
    await p.waitForSelector('.book-reader.bars')
  }
  await p.click('[aria-label="Text and page"]')
  for (const [group, choice] of choices) await p.click(`[role=radiogroup][aria-label="${group}"] [data-choice="${choice}"]`)
  await p.waitForTimeout(120)
  await p.screenshot({ path: path.join(SHOTS, `looks-${choices.map((c) => c.join('-')).join('_').replaceAll(' ', '')}.png`) })
  await p.click('[aria-label="Text and page"]')
}
const svg = (n, w = 600, h = 900) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}"><rect width="${w}" height="${h}" fill="hsl(${n * 40} 60% 75%)"/><rect x="20" y="20" width="${w - 40}" height="${h / 2 - 30}" fill="#fff" stroke="#000" stroke-width="6"/><text x="${w / 2}" y="${h * 0.7}" font-size="220" text-anchor="middle">${n}</text></svg>`
// (page 5 goes over two; there's a Mac's hidden file, and a name in capitals)
const comic = zip([...Array.from({ length: 10 }, (_, i) => [`${String(i + 1).padStart(2, '0')}.${i === 6 ? 'SVG' : 'svg'}`, i === 4 ? svg(5, 1200, 900) : svg(i + 1)]), ['__MACOSX/._01.svg', 'x']])
const manga = zip([...Array.from({ length: 5 }, (_, i) => [`${i + 1}.svg`, svg(i + 1)]), ['ComicInfo.xml', '<?xml version="1.0"?><ComicInfo><Manga>YesAndRightToLeft</Manga></ComicInfo>']])

let failed = null
try {
  if (!SAFARI) browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {})
  const p = await open({ viewport: { width: 1400, height: 820 } })
  await p.waitForSelector('.sync-online', { timeout: 15000 })
  const add = async (name, buffer) => {
    await p.keyboard.press('Control+k')
    await p.keyboard.type('import')
    await p.waitForTimeout(300)
    await p.keyboard.press('Enter')
    const f = p.locator('[role=dialog] input[type=file]:not([accept]), .dialog input[type=file]:not([accept])').first()
    await f.waitFor({ state: 'attached' })
    await f.setInputFiles({ name, mimeType: '', buffer })
    await p.waitForFunction((n) => document.querySelector('.book-title b')?.textContent?.toLowerCase().includes(n), name.split('.')[0], { timeout: 10000 })
    await p.waitForSelector('.book-bottom', { state: 'attached' })
    await p.waitForTimeout(400)
  }
  const press = async (key, want, what) => {
    await p.keyboard.press(key)
    await until(async () => (await laid(p)) === want, what)
  }
  const shot = (name) => p.screenshot({ path: path.join(SHOTS, `${name}.png`) })

  // --- a book of text ---
  await add('harbour.epub', epub).catch(async (e) => {
    if (!/Quiet Harbour/.test(await p.locator('.book-title b').textContent())) throw e
  })
  const columns = () => p.evaluate(() => {
    const d = document.querySelector('foliate-view').renderer.getContents()[0].doc
    const w = parseFloat(d.defaultView.getComputedStyle(d.documentElement).columnWidth)
    return Math.round(document.querySelector('foliate-view').clientWidth / w)
  })
  await until(async () => (await columns()) === 2, 'text has two columns when there’s room')
  await looks(p, ['Columns', 'one'])
  await until(async () => (await columns()) === 1, 'or one, when that’s chosen')
  await shot('1-one-column')
  await p.reload()
  await p.waitForSelector('.book-bottom', { state: 'attached' })
  await until(async () => (await columns().catch(() => 0)) === 1, 'which it remembers')

  await looks(p, ['Reading', 'scroll'])
  await until(() => p.evaluate(() => document.querySelector('foliate-view').renderer.getAttribute('flow') === 'scrolled'), 'scrolling instead')
  await looks(p, ['Columns', 'auto'])
  await until(async () => (await columns()) === 2, 'the choice is there while scrolling too, and two columns go back to pages')

  // --- a comic, with a mouse and keys ---
  await add('panels.cbz', comic)
  await until(async () => (await laid(p)) === '1', 'a comic starts with its cover')
  const c = await size(p)
  const host = await p.locator('.book-page').boundingBox()
  check(Math.abs(c.x + c.w / 2 - host.x - host.width / 2) < 2, 'in the middle', c)
  await press('ArrowRight', '2+3', 'then two pages side by side')
  await p.waitForTimeout(400)
  await press('ArrowRight', '4', 'the page before a wide picture by itself')
  await press('ArrowRight', '5', 'the wide picture by itself')
  await shot('2-wide')
  await press('ArrowRight', '6+7', 'and two again after it')
  await shot('3-two')
  await press('ArrowRight', '8+9', 'and on')
  await press('ArrowRight', '10', 'to the last')
  await p.keyboard.press('ArrowRight')
  await p.waitForTimeout(300)
  check((await laid(p)) === '10', 'which is the end')
  for (const want of ['8+9', '6+7', '5', '4', '2+3', '1']) await press('ArrowLeft', want, `back to ${want}`)
  await p.waitForTimeout(400)
  await p.keyboard.press('ArrowRight')
  await p.waitForTimeout(80)
  await p.keyboard.press('ArrowLeft')
  await p.waitForTimeout(700)
  check((await laid(p)) === '1', 'on and at once back: where it was', await laid(p))
  for (let i = 0; i < 4; i++) await p.keyboard.press('ArrowRight')
  await until(async () => (await laid(p)) === '6+7', 'keys pressed quickly all count')
  await looks(p, ['Side by side', 'one'])
  await until(async () => (await laid(p)) === '6', 'one page at a time, on the same page')
  await p.waitForTimeout(300)
  await looks(p, ['Fit', 'width'])
  await until(async () => { const s = await size(p); return s.w > s.W * 0.97 && s.down > 100 }, 'as wide as the screen')
  await shot('4-width')
  await p.mouse.move(host.x + host.width / 2, host.y + 300)
  await p.mouse.wheel(0, 300)
  await until(async () => (await size(p)).up > 100, 'the wheel scrolls it')
  check((await laid(p)) === '6', 'and doesn’t turn')
  for (let i = 0; i < 8 && (await laid(p)) === '6'; i++) {
    await p.keyboard.press('PageDown')
    await p.waitForTimeout(450)
  }
  check((await laid(p)) === '7' && (await size(p)).up === 0, 'Page Down goes down the page, then to the top of the next')
  await p.keyboard.press('PageUp')
  await until(async () => (await laid(p)) === '6' && (await size(p)).down === 0, 'Page Up to the end of the one before')
  await looks(p, ['Fit', 'page'], ['Side by side', 'auto'])
  await until(async () => (await laid(p)) === '6+7', 'back to two')
  // from right to left
  await looks(p, ['Read from', 'rtl'])
  await until(async () => (await laid(p)) === '7+6' || (await laid(p)) === '6', 'read from the right')
  await p.keyboard.press('ArrowLeft')
  await p.waitForTimeout(500)
  check(/8/.test(await laid(p)), 'the left arrow goes on', await laid(p))
  await shot('5-rtl')
  await p.waitForTimeout(700)
  await p.reload()
  await p.waitForSelector('.book-bottom', { state: 'attached' })
  await until(() => p.evaluate(() => document.querySelector('foliate-view')?.book?.dir === 'rtl'), 'the book remembers it')
  await add('manga.cbz', manga)
  await press('ArrowLeft', '3+2', 'a manga that says so is read from the right by itself')

  // --- a phone: fingers ---
  if (!SAFARI) {
  const q = await open({ viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 })
  await q.locator('text=All Notes').first().click()
  await q.getByText('manga', { exact: true }).first().click()
  await q.locator('.file-actions button', { hasText: /Continue reading|Read/ }).click()
  await q.waitForSelector('.book-bottom', { state: 'attached' })
  await until(async () => (await laid(q)) !== '', 'opens on a phone')
  await q.evaluate(() => document.querySelector('foliate-view').goTo(0))
  await until(async () => (await laid(q)) === '1', 'one page on an upright screen')
  await q.waitForTimeout(500)
  const cdp = await q.context().newCDPSession(q)
  const touch = (type, ...points) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) })
  const swipe = async (from, to, { y = 400, hold = 0, dy = 0, steps = 8, mid } = {}) => {
    await touch('touchStart', [from, y])
    for (let i = 1; i <= steps; i++) {
      await touch('touchMove', [from + ((to - from) * i) / steps, y + (dy * i) / steps])
      await q.waitForTimeout(12)
      if (i === steps / 2) await mid?.()
    }
    if (hold) await q.waitForTimeout(hold)
    await touch('touchEnd')
  }
  await swipe(100, 320, { mid: () => q.screenshot({ path: path.join(SHOTS, '6-swiping.png') }) })
  await until(async () => (await laid(q)) === '2', 'a swipe to the right goes on in a manga')
  check((await size(q)).x >= -1, 'and the page lies where it should', await size(q))
  await swipe(100, 320)
  await swipe(100, 320)
  await until(async () => (await laid(q)) === '4', 'swipes one after the other all count')
  await q.waitForTimeout(400)
  await swipe(200, 150, { hold: 200 })
  await q.waitForTimeout(400)
  check((await laid(q)) === '4' && Math.abs((await size(q)).x) < 2, 'a short, slow one goes back', await size(q))
  await swipe(320, 100)
  await until(async () => (await laid(q)) === '3', 'the other way goes back')
  await q.waitForTimeout(400)
  const twice = async (x, y) => {
    await q.touchscreen.tap(x, y)
    await q.waitForTimeout(60)
    await q.touchscreen.tap(x, y)
    await q.waitForTimeout(450)
  }
  const at = async (x, y) => { const s = await size(q); return [(x - s.x) / s.w, (y - s.y) / s.h] }
  const spot = await at(260, 450)
  await twice(260, 450)
  const big = await size(q)
  const now = await at(260, 450)
  check(big.scale > big.fit * 2 && (await laid(q)) === '3', 'two taps zoom in', big)
  check(Math.abs(now[0] - spot[0]) < 0.02 && Math.abs(now[1] - spot[1]) < 0.05, 'on that spot', { spot, now })
  await q.screenshot({ path: path.join(SHOTS, '7-zoomed.png') })
  const left = (await size(q)).x
  await swipe(250, 150)
  await q.waitForTimeout(500)
  check((await size(q)).x < left - 40 && (await laid(q)) === '3', 'a swipe moves a zoomed page', { left, now: await size(q) })
  for (let i = 0; i < 4 && (await laid(q)) === '3'; i++) {
    await swipe(320, 60)
    await q.waitForTimeout(500)
  }
  check((await laid(q)) === '2', 'and turns it at its edge')
  check(Math.abs((await size(q)).scale / (await size(q)).fit - 1) < 0.01, 'the next page is whole again')
  await twice(200, 400)
  await twice(200, 400)
  check(!(await q.evaluate(() => document.querySelector('foliate-view').renderer.hasAttribute('zoom'))), 'two taps more: the whole page')
  // pinching
  const before = await at(195, 400)
  await touch('touchStart', [165, 400], [225, 400])
  const seen = []
  for (let i = 1; i <= 10; i++) {
    await touch('touchMove', [165 - i * 6, 400], [225 + i * 6, 400])
    await q.waitForTimeout(16)
    seen.push((await size(q)).scale)
  }
  const after = await at(195, 400)
  await touch('touchEnd')
  check(new Set(seen.map((s) => s.toFixed(3))).size >= 8 && seen.at(-1) > seen[0] * 1.5, 'pinching zooms smoothly', seen)
  check(Math.abs(after[0] - before[0]) < 0.03 && Math.abs(after[1] - before[1]) < 0.05, 'about the fingers', { before, after })
  await twice(200, 400)
  await q.touchscreen.tap(12 + 24, 400)
  await until(async () => (await laid(q)) === '3', 'a tap at the edge still turns')
  await q.waitForTimeout(400)
  if (await q.locator('.book-reader.bars').count()) await q.touchscreen.tap(195, 400)
  await until(async () => !(await q.locator('.book-reader.bars').count()), 'the bars go')
  await q.waitForTimeout(400)
  await q.touchscreen.tap(195, 400)
  await until(() => q.locator('.book-reader.bars').count(), 'one tap in the middle shows them')
  await q.click('[aria-label="Text and page"]')
  await q.waitForTimeout(150)
  await q.screenshot({ path: path.join(SHOTS, '8-phone-looks.png') })
  await q.click('[role=radiogroup][aria-label="Side by side"] [data-choice="two"]')
  await until(async () => (await laid(q)) === '3+2', 'two pages on an upright screen, when chosen')
  await q.click('[role=radiogroup][aria-label="Side by side"] [data-choice="auto"]')
  await q.click('[aria-label="Text and page"]')
  await q.setViewportSize({ width: 667, height: 375 })
  await until(async () => (await laid(q)) === '3+2', 'turned on its side: two')
  await q.setViewportSize({ width: 390, height: 780 })
  await until(async () => /^[23]$/.test(await laid(q)), 'and upright: one')
  }
  check(!errors.length, `no page errors ${errors.join(' | ')}`)
  console.log('screenshots in', SHOTS)
} catch (e) {
  failed = e
  console.error(e, errors)
  for (const [i, c] of (SAFARI ? [browser].filter(Boolean) : browser?.contexts() ?? []).entries()) for (const pg of c.pages()) await pg.screenshot({ path: path.join(SHOTS, `failed-${i}.png`) }).catch(() => {})
} finally {
  await browser?.close()
  server.kill('SIGKILL')
  fs.rmSync(DATA, { recursive: true, force: true })
}
process.exit(failed ? 1 : 0)
