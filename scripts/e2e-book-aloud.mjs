import { chromium, webkit } from 'playwright'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { zip } from './e2e-book-file.mjs'

/**
 * Your place in a book: reading aloud starts on the page you see and leaves its words where they are, and another
 * device opens the book, or goes along in it, at the page you were on last.
 *
 *   npm run build && npm run e2e:book-aloud [screenshot-dir]
 *   PART=pages, scroll or devices: one of its parts, so that they can run side by side
 *   BROWSER=webkit: in Safari's engine (not `devices`: it has only one session; WEBKIT_PATH: how it's started)
 */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-e2e-aloud-'))
const TOKEN = 'e2e-token-0123456789abcdef'
const SAFARI = process.env.BROWSER === 'webkit'
const PART = process.env.PART ?? ''
const PORT = { pages: 8897, scroll: 8901, devices: 8905 }[PART || 'pages'] + (SAFARI ? 2 : 0)
if (await fetch(`http://127.0.0.1:${PORT}/`).then(() => true, () => false)) throw new Error(`port ${PORT} is in use`)
const X = 'xmlns="http://www.w3.org/1999/xhtml"'
// prose with sentences of every length, in long paragraphs with new lines in them
let seed = 7
const rnd = (n) => (seed = (seed * 48271) % 2147483647) % n
const W = 'harbour light tide boat mud quay storm keeper window lantern rope gull evening slowly quietly between against morning sailor weather remember nothing because'.split(' ')
let count = 0
const sentence = () => `S${++count} ${Array.from({ length: 4 + rnd(rnd(5) ? 22 : 60) }, () => W[rnd(W.length)]).join(rnd(3) ? ' ' : '\n   ')}. `
const para = () => `<p>\n  ${Array.from({ length: 1 + rnd(14) }, sentence).join('')}\n</p>`
const chapter = (n) => `<?xml version="1.0"?><html ${X}><head><title>c${n}</title><link rel="stylesheet" href="s.css"/></head><body><div class="wrap"><a id="top${n}"></a><section><h1>Chapter ${n}</h1>${Array.from({ length: 22 }, para).join('\n')}</section></div></body></html>`
const book = zip([
  ['mimetype', 'application/epub+zip'],
  ['META-INF/container.xml', '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="b.opf" media-type="application/oebps-package+xml"/></rootfiles></container>'],
  ['b.opf', `<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="i"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="i">al</dc:identifier><dc:title>Long Sentences</dc:title><dc:language>en</dc:language></metadata><manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/><item id="s" href="s.css" media-type="text/css"/>${[1, 2, 3].map((i) => `<item id="c${i}" href="c${i}.xhtml" media-type="application/xhtml+xml"/>`).join('')}</manifest><spine>${[1, 2, 3].map((i) => `<itemref idref="c${i}"/>`).join('')}</spine></package>`],
  ['nav.xhtml', `<?xml version="1.0"?><html ${X} xmlns:epub="http://www.idpf.org/2007/ops"><body><nav epub:type="toc"><ol>${[1, 2, 3].map((i) => `<li><a href="c${i}.xhtml">Chapter ${i}</a></li>`).join('')}</ol></nav></body></html>`],
  ['s.css', 'p{margin:0;text-indent:1.4em;text-align:justify}'],
  ...[1, 2, 3].map((i) => [`c${i}.xhtml`, chapter(i)]),
])
const server = spawn('node', [path.join(ROOT, 'apps/server/dist/index.js')], { env: { ...process.env, NODARO_TOKEN: TOKEN, NODARO_DATA_DIR: DATA, NODARO_PORT: String(PORT), NODARO_HTTPS_PORT: String(PORT + 1), NODARO_SHARE_PORT: '0', NODARO_WEB_DIR: path.join(ROOT, 'apps/web/dist'), NODARO_BACKUP_INTERVAL_HOURS: '0' }, stdio: 'ignore' })
for (let i = 0; i < 50 && !(await fetch(`http://127.0.0.1:${PORT}/`).then(() => true, () => false)); i++) await new Promise((r) => setTimeout(r, 200))
const check = (ok, what, more = '') => {
  if (!ok) throw new Error(`check failed: ${what} ${JSON.stringify(more)}`)
  console.log(`✓ ${what}`)
}
const until = async (fn, what, ms = 8000) => {
  const t = Date.now()
  while (Date.now() - t < ms) {
    if (await fn()) return console.log(`✓ ${what}`)
    await new Promise((r) => setTimeout(r, 80))
  }
  throw new Error(`check failed: ${what}`)
}
const errors = []
let browser
let failed = null
const open = async () => {
  const size = { viewport: { width: 390, height: 780 } }
  const c = SAFARI ? (browser = await webkit.launchPersistentContext(path.join(DATA, 'safari'), { ...size, ...(process.env.WEBKIT_PATH ? { executablePath: process.env.WEBKIT_PATH } : {}) })) : await (browser ??= await chromium.launch()).newContext(size)
  const p = await c.newPage()
  p.setDefaultTimeout(8000)
  p.on('pageerror', (e) => errors.push(e.stack || e.message))
  await p.addInitScript(([port, token]) => {
    localStorage.setItem('nodaro.tourSeen', '1')
    localStorage.setItem('nodaro.workspaceShown', JSON.stringify({ v: false }))
    localStorage.setItem('nodaro.settings', JSON.stringify({ serverUrl: `http://127.0.0.1:${port}`, token }))
    // a voice that says nothing, until told that a sentence is over. As strict as Safari's: it drops what's said right
    // after a cancel, and only begins in a tap until it has spoken once
    window.said = []
    let now = null
    let free = false
    let cancelled = -1000
    const speak = (u) => {
      if (!free && !['click', 'pointerup', 'keydown'].includes(window.event?.type)) return void u.onerror?.({ error: 'not-allowed' })
      free = true
      if (performance.now() - cancelled < 40) return
      now = u
      window.said.push(u.text)
      u.onstart?.()
    }
    Object.defineProperty(navigator, 'audioSession', { value: { type: 'auto' }, configurable: true })
    window.sayOn = () => {
      const u = now
      now = null
      u?.onend?.()
    }
    const voices = [{ name: 'Here', voiceURI: 'Here', lang: 'en-US', localService: true, default: false }]
    Object.defineProperty(window, 'speechSynthesis', { value: { getVoices: () => voices, speak, cancel: () => ((now = null), (cancelled = performance.now())), get speaking() { return Boolean(now) }, pending: false, addEventListener() {}, removeEventListener() {} } })
    window.SpeechSynthesisUtterance = class { constructor(text) { this.text = text } }
  }, [PORT, TOKEN])
  await p.goto(`http://127.0.0.1:${PORT}/`)
  await p.waitForSelector('.sync-online', { timeout: 15000, state: 'attached' })
  return p
}
const ready = async (p) => {
  await p.waitForSelector('.book-bottom', { state: 'attached', timeout: 15000 })
  await p.waitForFunction(() => document.querySelector('foliate-view')?.lastLocation?.range, null, { timeout: 8000 })
  await p.waitForTimeout(700)
}
/** the words on the page, and how far down the screen the first of them are */
const now = (p) => p.evaluate(() => {
  const v = document.querySelector('foliate-view')
  const tidy = (r) => r.toString().replace(/\s+/g, ' ').trim()
  const f = v.renderer.getContents()[0].doc.defaultView.frameElement.getBoundingClientRect()
  return { words: tidy(v.lastLocation.range), pages: v.renderer.pages, start: Math.round(v.renderer.start), top: Math.round(f.top) }
})
const bars = async (p) => {
  for (let i = 0; i < 4 && !(await p.locator('.book-reader.bars').count()); i++) {
    await p.keyboard.press('Escape')
    await p.waitForTimeout(100)
  }
}
const aloud = async (p) => {
  await p.evaluate(() => (window.said.length = 0))
  if (await p.locator('.book-act').count()) await p.click('.book-act [aria-label="Read aloud from here"]')
  else {
    await bars(p)
    await p.click('[aria-label="Ask, flash cards and read aloud"]')
    await p.click('text=Read aloud from this page')
  }
  await p.waitForSelector('.book-aloud')
  await p.waitForTimeout(350)
  if ((await p.evaluate(() => navigator.audioSession.type)) !== 'playback') throw new Error('the sound isn’t for listening while it reads')
  return p.evaluate(() => window.said[0].replace(/\s+/g, ' '))
}
const stop = async (p) => {
  await p.click('[aria-label="Stop reading aloud"]')
  await p.waitForTimeout(250)
  if ((await p.evaluate(() => navigator.audioSession.type)) !== 'auto') throw new Error('the sound isn’t as it was after reading')
}
/** the first words of a page, selected */
const select = (p) => p.evaluate(() => {
  const r = document.querySelector('foliate-view').lastLocation.range.cloneRange()
  // (a page can start with a whole paragraph)
  if (r.startContainer.nodeType === 1) r.setStart(r.startContainer.childNodes[r.startOffset], 0)
  r.setEnd(r.startContainer, Math.min(r.startContainer.length, r.startOffset + 30))
  const s = r.startContainer.ownerDocument.getSelection()
  s.removeAllRanges()
  s.addRange(r)
})
try {
  const p = await open()
  await p.keyboard.press('Control+k')
  await p.keyboard.type('import')
  await p.waitForTimeout(400)
  await p.keyboard.press('Enter')
  const f = p.locator('[role=dialog] input[type=file]:not([accept]), .dialog input[type=file]:not([accept])').first()
  await f.waitFor({ state: 'attached' })
  await f.setInputFiles({ name: 'long.epub', mimeType: '', buffer: book })
  await ready(p)

  if (!PART || PART === 'pages') {
    // (the further into a chapter, the more a page laid out anew would differ)
    for (let n = 1; n <= 21; n++) {
      await p.keyboard.press('ArrowRight')
      await p.waitForTimeout(450)
      if (n % 4 !== 1) continue
      const was = await now(p)
      const said = await aloud(p)
      const is = await now(p)
      check(is.words === was.words && is.pages === was.pages, `page ${n}: reading aloud leaves the page as it is`, { was, is })
      check(was.words.replace(/\S+$/, '').includes(said.slice(0, 25)), 'and starts on it', { said, was })
      const [bar, line] = await p.evaluate(() => {
        const r = document.querySelector('foliate-view').lastLocation.range
        const f = r.startContainer.ownerDocument.defaultView.frameElement.getBoundingClientRect()
        const all = [...r.getClientRects()].filter((x) => x.width > 0 && f.left + x.left >= 0 && f.left + x.left < innerWidth)
        return [document.querySelector('.book-aloud').getBoundingClientRect().top, f.top + Math.max(...all.map((x) => x.bottom))]
      })
      check(line <= bar + 1, 'its last line clear of the buttons', { line, bar })
      if (n === 5 && process.argv[2]) await p.screenshot({ path: path.join(process.argv[2], 'aloud.png') })
      await stop(p)
      check((await now(p)).words === was.words, 'also once it stops')
      await select(p)
      await p.waitForSelector('.book-act')
      const from = await aloud(p)
      check((await now(p)).words === was.words, 'and from chosen words', { from, was })
      check(was.words.includes(from.slice(0, 25)), 'which it starts at')
      await stop(p)
    }
    // reading on: the page goes along, and there's a way back
    const was = await now(p)
    await aloud(p)
    for (let i = 0; i < 25; i++) await p.evaluate(() => (window.sayOn(), new Promise((r) => setTimeout(r, 30))))
    check((await now(p)).words !== was.words, 'the page turns along with the voice')
    await stop(p)
    await p.click('.book-pill >> text=Back to')
    await until(async () => (await now(p)).words === was.words, 'with a way back to the page it began on')
  }

  if (!SAFARI && (!PART || PART === 'pages')) {
    // an iPhone's home bar takes room at the bottom
    const cdp = await p.context().newCDPSession(p)
    for (const bottom of [34, 21]) {
      await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { bottom, bottomMax: bottom } })
      await p.waitForTimeout(500)
      const was = await now(p)
      await aloud(p)
      const [bar, page, height] = await p.evaluate(() => {
        const b = document.querySelector('.book-aloud').getBoundingClientRect()
        return [b.top, document.querySelector('.book-page').getBoundingClientRect().bottom - 24, b.height]
      })
      check(height === 24 + Math.max(24, bottom) && page <= bar + 0.5, `with a home bar of ${bottom}px the buttons cover no text`, { bar, page, height })
      check((await now(p)).words === was.words, 'and the page stays')
      if (process.argv[2]) await p.screenshot({ path: path.join(process.argv[2], `home-${bottom}.png`) })
      await stop(p)
    }
  }

  if (!PART || PART === 'scroll') {
    await bars(p)
    await p.click('[aria-label="Text and page"]')
    await p.locator('.book-look button', { hasText: 'Scroll' }).first().click()
    await p.keyboard.press('Escape')
    await p.waitForTimeout(500)
    await p.mouse.move(200, 400)
    for (let n = 1; n <= 6; n++) {
      const before = await now(p)
      await p.mouse.wheel(0, 610)
      await p.waitForTimeout(700)
      const was = await now(p)
      check(was.start > before.start + 300 && was.words !== before.words, `scrolling ${n}: the place is noticed`, { before, was })
      const said = await aloud(p)
      const is = await now(p)
      check(Math.abs(is.start - was.start) < 40, 'reading aloud stays there', { was, is })
      // (a first line that's half in sight counts, though not among the words)
      const nth = (t) => Number(/S(\d+)/.exec(t)?.[1])
      check(was.words.includes(said.slice(-20)) || nth(said) === nth(was.words) - 1, 'and starts there', { said, was })
      await stop(p)
      check(Math.abs((await now(p)).start - was.start) < 40, 'also once it stops')
    }
  }

  if (!SAFARI && (!PART || PART === 'devices')) {
    const forth = async (q, n) => {
      for (let i = 0; i < n; i++) {
        await q.keyboard.press('ArrowRight')
        await q.waitForTimeout(450)
      }
    }
    await forth(p, 3)
    await p.waitForTimeout(3000)
    const first = await now(p)
    const q = await open()
    // (as if the last page turned there was a while ago)
    const later = (x, ms) => x.evaluate((ms) => { const real = Date.now.bind(Date); Date.now = () => real() + ms }, ms)
    await q.locator('text=All Notes').first().click()
    await q.getByText('Long Sentences', { exact: true }).first().click()
    await q.locator('.file-actions button', { hasText: /Continue reading|Read/ }).first().click()
    await ready(q)
    check((await now(q)).words === first.words, 'another device opens the book where you were')
    await forth(q, 2)
    const second = await now(q)
    await until(() => p.locator('.book-pill', { hasText: 'Go there' }).count(), 'the first one, just used, offers to go on from there')
    check((await now(p)).words === first.words, 'and stays where it is meanwhile')
    await p.click('.book-pill [aria-label="Stay here"]')
    await later(p, 120_000)
    await later(q, 120_000)
    await forth(q, 1)
    const third = await now(q)
    check(third.words !== second.words, '(the second reads on)')
    await until(async () => (await now(p)).words === third.words, 'left alone, it goes along by itself')
    check(await p.locator('.book-pill', { hasText: /This is where you were on .*Back to/ }).count(), 'and says so, with a way back')
    await p.waitForTimeout(3000)
    check((await now(q)).words === third.words && !(await q.locator('.book-pill').count()), 'which the other one doesn’t take for reading')
    // while it's read aloud here, nothing takes it away
    await aloud(p)
    await forth(q, 2)
    await until(() => p.locator('.book-pill', { hasText: 'Go there' }).count(), 'being read aloud, it only offers')
    check((await now(p)).words === third.words, 'and the page stays')
    await stop(p)
    // closed and opened again: the latest, not its own
    await p.click('.book-pill [aria-label="Stay here"]')
    await bars(p)
    await p.click('[aria-label="Back to the note"]')
    await p.locator('.file-actions button', { hasText: /Continue reading/ }).first().click()
    await ready(p)
    check((await now(p)).words === (await now(q)).words, 'opened again, it’s where you were last, on whichever device')
  }
  check(!errors.length, `no page errors ${errors.join(' | ')}`)
} catch (e) {
  failed = e
  console.error(e, errors)
} finally {
  await browser?.close().catch(() => {})
  server.kill('SIGKILL')
  fs.rmSync(DATA, { recursive: true, force: true })
}
process.exit(failed ? 1 : 0)
