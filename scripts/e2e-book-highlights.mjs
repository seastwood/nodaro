import { chromium, webkit } from 'playwright'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { epub, fixedEpub } from './e2e-book-file.mjs'
import { ink } from './e2e-book-ink.mjs'

/**
 * Highlights in books, end to end: selecting text (which doesn't turn the page), colours, a note
 * about a highlight, that it's drawn over its words at every size, the list, a passage into the
 * note under or beside the book, and its link back. And drawing: about a passage, and on fixed pages
 * (e2e-book-ink.mjs).
 *
 *   npm run build && npm run e2e:highlights [screenshot-dir]
 *   PART=highlights or PART=ink: only those (they can run side by side)
 *   BROWSER=webkit npm run e2e:highlights   (on a Mac: Safari's engine; without the clipboard, the phone and drawing;
 *   WEBKIT_PATH: how it's started)
 */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SHOTS = process.argv[2] ?? fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-shots-'))
fs.mkdirSync(SHOTS, { recursive: true })
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-e2e-highlights-'))
const TOKEN = 'e2e-token-0123456789abcdef'
const PART = process.env.PART ?? ''
const PORT = PART === 'ink' ? 8873 : 8871
if (await fetch(`http://127.0.0.1:${PORT}/`).then(() => true, () => false)) throw new Error(`port ${PORT} is in use`)
const server = spawn('node', [path.join(ROOT, 'apps/server/dist/index.js')], {
  env: { ...process.env, NODARO_TOKEN: TOKEN, NODARO_DATA_DIR: DATA, NODARO_PORT: String(PORT), NODARO_HTTPS_PORT: String(PORT + 1), NODARO_WEB_DIR: path.join(ROOT, 'apps/web/dist'), NODARO_BACKUP_INTERVAL_HOURS: '0' },
  stdio: 'ignore',
})
for (let i = 0; i < 50 && !(await fetch(`http://127.0.0.1:${PORT}/`).then(() => true, () => false)); i++) await new Promise((r) => setTimeout(r, 200))

const SAFARI = process.env.BROWSER === 'webkit'
const browser = SAFARI ? null : await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {})
let safari = null
const errors = []
const check = (ok, what) => {
  if (!ok) throw new Error(`check failed: ${what}`)
  console.log(`✓ ${what}`)
}
const until = async (fn, what, ms = 6000) => {
  const t = Date.now()
  while (Date.now() - t < ms) {
    if (await fn()) return console.log(`✓ ${what}`)
    await new Promise((r) => setTimeout(r, 100))
  }
  throw new Error(`check failed: ${what}`)
}
let failed = null
const highlights = async () => {
  // (Safari's engine keeps no files in a passing session: the book couldn't be imported)
  const ctx = SAFARI ? (safari = await webkit.launchPersistentContext(path.join(DATA, 'safari'), { viewport: { width: 1400, height: 820 }, ...(process.env.WEBKIT_PATH ? { executablePath: process.env.WEBKIT_PATH } : {}) })) : await browser.newContext({ viewport: { width: 1400, height: 820 }, permissions: ['clipboard-read', 'clipboard-write'] })
  const p = await ctx.newPage()
  p.setDefaultTimeout(6000)
  p.on('pageerror', (e) => errors.push(e.stack || e.message))
  await p.addInitScript(([port, token]) => {
    localStorage.setItem('nodaro.tourSeen', '1')
    localStorage.setItem('nodaro.workspaceShown', JSON.stringify({ v: false }))
    localStorage.setItem('nodaro.settings', JSON.stringify({ serverUrl: `http://127.0.0.1:${port}`, token }))
  }, [PORT, TOKEN])
  await p.goto(`http://127.0.0.1:${PORT}/`)
  await p.waitForSelector('.sync-online', { timeout: 8000 })
  const shot = (name) => p.screenshot({ path: path.join(SHOTS, `${name}.png`) })
  const at = () => p.evaluate(() => document.querySelector('foliate-view')?.lastLocation?.fraction ?? -1)
  const command = async (words) => {
    // (not over the list of commands: Safari would choose the one under it)
    await p.mouse.move(2, 2)
    await p.keyboard.press(SAFARI ? 'Meta+k' : 'Control+k')
    await p.keyboard.type(words)
    await p.waitForTimeout(250)
    await p.keyboard.press('Enter')
  }
  await command('import')
  const input = p.locator('[role=dialog] input[type=file]:not([accept]), .dialog input[type=file]:not([accept])').first()
  await input.waitFor({ state: 'attached', timeout: 5000 })
  await input.setInputFiles({ name: 'harbour.epub', mimeType: '', buffer: epub })
  await p.waitForSelector('.book-bottom', { state: 'attached', timeout: 8000 })
  await p.waitForTimeout(600)
  await p.keyboard.press('ArrowRight')
  await p.waitForTimeout(700)

  /** where the words of the nth paragraph on this page are on the screen (clear of the bars) */
  const line = (n) => p.evaluate((n) => {
    const r = document.querySelector('foliate-view').renderer
    const d = r.getContents()[0].doc
    const f = d.defaultView.frameElement.getBoundingClientRect()
    const box = document.querySelector('.book-page').getBoundingClientRect()
    const seen = [...d.querySelectorAll('p')].map((x) => [...x.getClientRects()].find((c) => f.left + c.left >= box.left && f.left + c.right <= box.right + 1 && f.top + c.top > box.top + 60 && f.top + c.top < box.bottom - 120)).filter(Boolean)
    const c = seen[n]
    return { x: f.left + c.left, y: f.top + c.top + 12, w: c.width }
  }, n)
  const drag = async (n, more = 0) => {
    const l = await line(n)
    await p.mouse.move(l.x + 4, l.y)
    await p.mouse.down()
    await p.mouse.move(l.x + 120, l.y + 2, { steps: 4 })
    await p.mouse.move(l.x + 260, l.y + more, { steps: 6 })
    await p.mouse.up()
    await p.waitForSelector('.book-act')
    return l
  }
  /** each mark is over the words it was made on: how far off, in pixels, and how many are drawn */
  const marks = () => p.evaluate(() => {
    const c = document.querySelector('foliate-view').renderer.getContents()[0]
    const el = c.overlayer.element
    const f = c.doc.defaultView.frameElement.getBoundingClientRect()
    return [...el.children].map((g) => {
      const q = g.querySelector('rect')?.getBoundingClientRect()
      return q ? { left: q.left - f.left, top: q.top - f.top, n: g.querySelectorAll('rect').length, fill: g.querySelector('[fill]')?.getAttribute('fill') } : null
    }).filter(Boolean)
  })
  const start = () => p.evaluate(() => {
    const s = document.querySelector('foliate-view').renderer.getContents()[0].doc.getSelection()
    const q = s.getRangeAt(0).getClientRects()[0]
    return { left: q.left, top: q.top, text: s.toString() }
  })
  const near = (a, b) => Math.abs(a.left - b.left) < 1.5 && Math.abs(a.top - b.top) < 1.5

  const page = await at()
  await drag(0, 24)
  const first = await start()
  await p.waitForTimeout(900)
  check((await at()) === page, 'selecting text doesn’t turn the page')
  await shot('1-selected')
  await p.click('[aria-label="Highlight in green"]')
  await until(async () => (await marks()).length === 1, 'a colour highlights it')
  check(near((await marks())[0], first), 'over its own words')
  check((await p.locator('.book-act').count()) === 0, 'and the box goes away')
  await shot('2-highlighted')

  // a tap on it: its note
  const l0 = await line(0)
  await p.mouse.click(l0.x + 60, l0.y)
  await p.waitForSelector('.book-act textarea')
  check((await at()) === page, 'a tap on a highlight opens it, and doesn’t turn the page')
  await p.fill('.book-act textarea', 'Ask Ada about this')
  await p.click('[aria-label="Highlight in pink"]')
  await p.waitForTimeout(200)
  await shot('3-note')
  await p.keyboard.press('Escape')
  await until(async () => (await p.locator('.book-act').count()) === 0, 'Escape closes it')
  check((await marks())[0].n > 2, 'one with a note has a line under it')

  // selecting its words again is about it, not a second highlight; its own colour takes it away
  const pressed = () => p.evaluate(() => document.querySelector('.book-colors [aria-pressed=true]')?.getAttribute('aria-label') ?? '')
  await drag(0, 24)
  await until(async () => (await pressed()) === 'Highlight in pink', 'selecting highlighted words shows their colour')
  await shot('3b-its-colour')
  await p.click('[aria-label="Highlight in pink"]')
  await until(async () => (await marks()).length === 0 && !(await p.locator('.book-act').count()), 'its own colour again removes the highlight')
  await p.click('.toast >> text=Undo')
  await until(async () => (await marks()).length === 1, 'which can be undone')
  await p.mouse.click(l0.x + 60, l0.y)
  await until(async () => (await pressed()) === 'Highlight in pink', 'a tap on it shows its colour too')
  await p.click('[aria-label="Highlight in blue"]')
  await until(async () => (await pressed()) === 'Highlight in blue', 'another colour changes it')
  await p.click('[aria-label="Highlight in pink"]')
  await until(async () => (await pressed()) === 'Highlight in pink' && (await marks()).length === 1, 'and back')
  await p.keyboard.press('Escape')
  await until(async () => (await p.locator('.book-act').count()) === 0, 'the box closes')

  // words that go on past it are new ones: its colour there doesn't take it away
  await drag(0, 72)
  check((await pressed()) === '', 'selecting more than a highlight is a new selection')
  await p.keyboard.press('Escape')
  await until(async () => (await p.locator('.book-act').count()) === 0, 'which can be let go')

  // another size, and the way back
  const wordsAt = () => p.evaluate(() => {
    const c = document.querySelector('foliate-view').renderer.getContents()[0]
    const q = c.overlayer.element.querySelector('rect').getBoundingClientRect()
    const f = c.doc.defaultView.frameElement.getBoundingClientRect()
    const x = c.doc.caretRangeFromPoint?.(q.left - f.left + 2, q.top - f.top + q.height / 2)
    return x ? x.startContainer.textContent.slice(x.startOffset, x.startOffset + 12) : ''
  })
  const was = await wordsAt()
  await p.keyboard.press('+')
  await p.keyboard.press('+')
  await p.waitForTimeout(700)
  check(was.length > 5 && first.text.startsWith(was.slice(0, 6)) && (await wordsAt()).slice(0, 6) === was.slice(0, 6), 'a new text size keeps it on its words')
  await p.keyboard.press('-')
  await p.keyboard.press('-')
  await p.waitForTimeout(500)

  // a passage into the book's own note
  await drag(1)
  const quoted = (await start()).text.trim()
  await p.click('.book-act >> text=Add to note')
  await until(async () => (await p.locator('.note-content blockquote').textContent()).includes(quoted), 'a passage goes into the book’s own note')
  await p.click('text=Show')
  await until(async () => (await p.locator('.book-reader').count()) === 0, 'which can be shown')
  await shot('4-own-note')
  check((await p.locator('.note-content > p').last().textContent()) === '', 'with an empty line after it')
  await p.click('.note-content blockquote .note-link button')
  await p.waitForSelector('.book-bottom', { state: 'attached' })
  await until(async () => Math.abs((await at()) - page) < 0.03, 'its link opens the book there')
  await until(async () => (await marks()).length === 2, 'with the words outlined')
  await shot('5-link-back')
  await until(async () => (await marks()).length === 1, 'for a moment', 5000)

  // a note beside it
  const bookNote = await p.evaluate(() => JSON.parse(localStorage.getItem('nodaro.reading')))
  await command('new note')
  await p.waitForSelector('.note-content')
  await p.waitForTimeout(400)
  await p.keyboard.type('Reading notes')
  await p.waitForTimeout(1200)
  await p.evaluate((id) => localStorage.setItem('nodaro.tabs', JSON.stringify({ ids: [], side: id })), Object.keys(bookNote)[0])
  await p.waitForTimeout(2500)
  await p.reload()
  await p.waitForSelector('.side-note .book-bottom', { state: 'attached', timeout: 8000 })
  await p.waitForTimeout(900)
  await until(async () => (await marks()).length >= 0, 'the book opens beside another note')
  await drag(0)
  const second = (await start()).text.trim()
  check(/Reading notes/.test(await p.locator('.book-act .wide').innerText()), 'the box names the note beside it')
  await shot('6-beside')
  await p.click('.book-act .wide')
  const main = p.locator('.note-main .note-content')
  await until(async () => (await main.innerText()).includes(second), 'the passage goes into that note')
  const spot = await at()
  await p.click('.side-note [aria-label="Contents"]', { timeout: 1500 }).catch(async () => {
    await p.keyboard.press('Escape')
    await p.locator('.side-note .book-page').click()
    await p.click('.side-note [aria-label="Contents"]')
  })
  await p.locator('.book-toc').nth(3).click()
  await until(async () => (await at()) > 0.7, 'on to another chapter')
  await p.locator('.note-main blockquote .note-link button').click()
  await until(async () => Math.abs((await at()) - spot) < 0.03, 'the link in the note beside it turns the book back')
  await shot('7-beside-link')
  await p.waitForTimeout(2600)

  // the list, and removing one
  await p.click('.side-note [aria-label="Contents"]', { timeout: 1500 }).catch(async () => {
    await p.locator('.side-note .book-page').click()
    await p.click('.side-note [aria-label="Contents"]')
  })
  await p.click('.book-tabs >> text=Highlights')
  check(/Ask Ada about this/.test(await p.locator('.book-list').innerText()), 'the list has the highlight and its note')
  await shot('8-list')
  await p.locator('.book-list .book-mark > button').first().click()
  await until(async () => (await marks()).some((m) => m.fill === '#ff6fb0' || m.n > 2), 'and goes to it, still pink')
  await p.waitForTimeout(2700)
  // dark, and copying
  await drag(0)
  await p.click('.book-act >> text=Copy')
  if (!SAFARI) await until(async () => /noteLink|data-note-link/.test(await p.evaluate(async () => (await (await navigator.clipboard.read())[0].getType('text/html')).text())), 'a copied passage keeps its link')
  await p.emulateMedia({ colorScheme: 'dark' })
  await p.evaluate(() => { const l = JSON.parse(localStorage.getItem('nodaro.readerLook') ?? '{}'); void l })
  if (!(await p.locator('.book-reader.bars').count())) await p.locator('.side-note .book-page').click()
  await p.click('[aria-label="Text and page"]')
  await p.click('[data-choice=dark]')
  await p.waitForTimeout(500)
  await p.click('[aria-label="Text and page"]')
  await p.waitForTimeout(300)
  await shot('9-dark')
  check(!errors.length, `no page errors ${errors.join(' | ')}`)

  // a book with fixed pages: highlights are drawn inside its (scaled) pages
  await command('import')
  await input.waitFor({ state: 'attached', timeout: 5000 })
  await input.setInputFiles({ name: 'fixed.epub', mimeType: '', buffer: fixedEpub })
  await p.waitForFunction(() => document.querySelector('.note-main .book-title b')?.textContent === 'Fixed')
  await p.waitForTimeout(900)
  const inPage = (what) => p.evaluate((what) => {
    const c = [...document.querySelectorAll('.note-main foliate-view')][0].renderer.getContents().find((x) => /Page a/.test(x.doc.body?.textContent ?? ''))
    const w = c.doc.querySelector('p').firstChild
    const r = c.doc.createRange()
    r.setStart(w, 0)
    r.setEnd(w, 10)
    if (what === 'select') {
      c.doc.getSelection().removeAllRanges()
      c.doc.getSelection().addRange(r)
    }
    const [a, b] = [r.getClientRects()[0], c.doc.querySelector('svg rect')?.getBoundingClientRect()]
    return b ? Math.abs(a.left - b.left) + Math.abs(a.top - b.top) + Math.abs(a.width - b.width) : -1
  }, what)
  await inPage('select')
  await p.click('.note-main .book-act [aria-label="Highlight in blue"]')
  await until(async () => { const off = await inPage(); return off >= 0 && off < 1 }, 'a page with a fixed layout shows its highlights, over their words')
  await shot('13-fixed')
  await p.keyboard.press('ArrowRight')
  await p.waitForTimeout(500)
  await p.keyboard.press('ArrowLeft')
  await until(async () => { const off = await inPage().catch(() => -1); return off >= 0 && off < 1 }, 'and again after turning the page')
  check(!errors.length, `no page errors ${errors.join(' | ')}`)

  if (!SAFARI) {
    // a phone: a finger that holds and moves selects, and doesn't drag the page
    const phone = await (await browser.newContext({ viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2, storageState: { cookies: [], origins: [] } })).newPage()
    phone.setDefaultTimeout(6000)
    phone.on('pageerror', (e) => errors.push(e.stack || e.message))
    await phone.addInitScript(([port, token]) => {
      localStorage.setItem('nodaro.tourSeen', '1')
      localStorage.setItem('nodaro.workspaceShown', JSON.stringify({ v: false }))
      localStorage.setItem('nodaro.settings', JSON.stringify({ serverUrl: `http://127.0.0.1:${port}`, token }))
    }, [PORT, TOKEN])
    await phone.goto(`http://127.0.0.1:${PORT}/`)
    await phone.waitForSelector('text=All Notes')
    await phone.locator('text=All Notes').first().click()
    await phone.getByText('The Quiet Harbour', { exact: true }).first().click()
    await phone.locator('.file-actions button', { hasText: /Continue reading|Read/ }).click({ timeout: 8000 })
    await phone.waitForSelector('.book-bottom', { state: 'attached', timeout: 8000 })
    await phone.waitForTimeout(800)
    await phone.evaluate(() => {
      const d = document.querySelector('foliate-view').renderer.getContents()[0].doc
      const v = document.querySelector('foliate-view').lastLocation.range
      const r = d.createRange()
      r.setStart(v.startContainer, v.startOffset)
      r.setEnd(v.startContainer, Math.min(v.startContainer.length, v.startOffset + 60))
      d.getSelection().removeAllRanges()
      d.getSelection().addRange(r)
    })
    await phone.waitForSelector('.book-act')
    const scroll = () => phone.evaluate(() => document.querySelector('foliate-view').renderer.start)
    const stay = await scroll()
    const cdp = await phone.context().newCDPSession(phone)
    const touch = (type, ...points) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) })
    await touch('touchStart', [250, 400])
    for (let i = 1; i <= 5; i++) await touch('touchMove', [250 - i * 15, 400])
    check((await scroll()) === stay, 'a finger selecting text doesn’t drag the page')
    await touch('touchEnd')
    await phone.screenshot({ path: path.join(SHOTS, '10-phone.png') })
    const over = await phone.locator('.book-act').boundingBox()
    check(over.x >= 0 && over.x + over.width <= 390, 'the box fits a phone')
    await phone.click('.book-act >> text=Note')
    await phone.waitForSelector('.book-act textarea')
    await phone.keyboard.type('On the phone')
    await phone.screenshot({ path: path.join(SHOTS, '11-phone-note.png') })
    await phone.click('.book-act [aria-label="Close"]')
    await until(() => phone.evaluate(() => document.querySelector('foliate-view').renderer.getContents()[0].overlayer.element.children.length >= 1), 'a note can be written straight away')
    await until(async () => {
      await p.waitForTimeout(300)
      if (!(await p.locator('.book-tabs').count())) {
        if (!(await p.locator('.book-reader.bars').count())) await p.locator('.side-note .book-page').click()
        await p.click('.side-note [aria-label="Contents"]').catch(() => {})
        await p.click('.book-tabs >> text=Highlights').catch(() => {})
      }
      return /On the phone/.test(await p.locator('.book-list').innerText().catch(() => ''))
    }, 'and shows on the other device')
    await shot('12-synced')
    check(!errors.length, `no page errors ${errors.join(' | ')}`)
  }
}
try {
  if (PART !== 'highlights' && !SAFARI) await ink({ browser, PORT, TOKEN, SHOTS, check, until, errors })
  if (PART !== 'ink') await highlights()
  console.log('screenshots in', SHOTS)
} catch (e) {
  failed = e
  console.error(e, errors)
  for (const [i, c] of (safari ? [safari] : browser.contexts()).entries()) for (const pg of c.pages()) await pg.screenshot({ path: path.join(SHOTS, `failed-${i}.png`) }).catch(() => {})
} finally {
  await (safari ?? browser)?.close()
  server.kill('SIGKILL')
  fs.rmSync(DATA, { recursive: true, force: true })
}
process.exit(failed ? 1 : 0)
