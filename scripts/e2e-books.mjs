import { chromium } from 'playwright'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * The book reader, end to end: the real server and a browser, with a book made here. Covers
 * importing, turning pages (tap, keys, the page flip), text size (buttons, pinch), nothing cut off, contents, search, bookmarks, look, the
 * place carried to a second device, and that a script in a book doesn't run.
 *
 *   npm run build && npm run e2e:books [screenshot-dir]
 */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SHOTS = process.argv[2] ?? fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-shots-'))
fs.mkdirSync(SHOTS, { recursive: true })
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-e2e-books-'))
const TOKEN = 'e2e-token-0123456789abcdef'
const PORT = 8861
// (another server there would be tested instead of this one)
if (await fetch(`http://127.0.0.1:${PORT}/`).then(() => true, () => false)) throw new Error(`port ${PORT} is in use`)

// --- a zip (stored, not compressed) and the book in it ---
const crc = (b) => {
  let c = ~0
  for (const x of b) {
    c ^= x
    for (let i = 0; i < 8; i++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1))
  }
  return ~c >>> 0
}
function zip(files) {
  const parts = []
  const dir = []
  let at = 0
  for (const [name, text] of files) {
    const n = Buffer.from(name)
    const d = Buffer.from(text)
    const h = Buffer.alloc(26)
    h.writeUInt16LE(20, 0)
    h.writeUInt32LE(crc(d), 10)
    h.writeUInt32LE(d.length, 14)
    h.writeUInt32LE(d.length, 18)
    h.writeUInt16LE(n.length, 22)
    const c = Buffer.alloc(16)
    c.writeUInt32LE(at, 12)
    dir.push(Buffer.concat([Buffer.from([0x50, 0x4b, 1, 2, 20, 0]), h, c.subarray(2), n]))
    const local = Buffer.concat([Buffer.from([0x50, 0x4b, 3, 4]), h, n, d])
    parts.push(local)
    at += local.length
  }
  const cd = Buffer.concat(dir)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(files.length, 8)
  end.writeUInt16LE(files.length, 10)
  end.writeUInt32LE(cd.length, 12)
  end.writeUInt32LE(at, 16)
  return Buffer.concat([...parts, cd, end])
}
const words = 'The harbour lights came on one by one while the tide went out and the boats settled into the mud, and nobody on the quay said anything about the storm. '
const chapter = (n) =>
  `<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>c${n}</title><link rel="stylesheet" href="s.css"/><script>parent.hacked=${n}</script></head><body onload="parent.hacked='onload'"><h1>Chapter ${n}</h1>${Array.from({ length: 24 }, (_, i) => `<p>${n}.${i} ${words.repeat(3)}${n === 3 && i === 20 ? 'A lighthouse keeper waved.' : ''}</p>`).join('')}<p><a href="c1.xhtml">To the start</a></p><img src="x" onerror="parent.hacked='img'"/></body></html>`
const N = 4
const epub = zip([
  ['mimetype', 'application/epub+zip'],
  ['META-INF/container.xml', '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="o/b.opf" media-type="application/oebps-package+xml"/></rootfiles></container>'],
  ['o/b.opf', `<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="i"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="i">x</dc:identifier><dc:title>The Quiet Harbour</dc:title><dc:creator>Ada Writer</dc:creator><dc:language>en</dc:language></metadata><manifest><item id="cover" href="cover.svg" media-type="image/svg+xml" properties="cover-image"/><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/><item id="s" href="s.css" media-type="text/css"/>${Array.from({ length: N }, (_, i) => `<item id="c${i + 1}" href="c${i + 1}.xhtml" media-type="application/xhtml+xml"/>`).join('')}</manifest><spine>${Array.from({ length: N }, (_, i) => `<itemref idref="c${i + 1}"/>`).join('')}</spine></package>`],
  ['o/nav.xhtml', `<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><body><nav epub:type="toc"><ol>${Array.from({ length: N }, (_, i) => `<li><a href="c${i + 1}.xhtml">Chapter ${i + 1}</a></li>`).join('')}</ol></nav></body></html>`],
  ['o/s.css', 'p{font-size:medium;color:#000} h1{font-size:x-large;color:#800}'],
  ['o/cover.svg', '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 60 90" width="60" height="90"><rect width="60" height="90" fill="#25506b"/><circle cx="30" cy="35" r="14" fill="#f2c14e"/></svg>'],
  ...Array.from({ length: N }, (_, i) => [`o/c${i + 1}.xhtml`, chapter(i + 1)]),
])

const server = spawn('node', [path.join(ROOT, 'apps/server/dist/index.js')], {
  env: { ...process.env, NODARO_TOKEN: TOKEN, NODARO_DATA_DIR: DATA, NODARO_PORT: String(PORT), NODARO_HTTPS_PORT: String(PORT + 1), NODARO_WEB_DIR: path.join(ROOT, 'apps/web/dist'), NODARO_BACKUP_INTERVAL_HOURS: '0' },
  stdio: 'ignore',
})
// (up before the first page: the browser's own error page would count as an error)
for (let i = 0; i < 50 && !(await fetch(`http://127.0.0.1:${PORT}/`).then(() => true, () => false)); i++) await new Promise((r) => setTimeout(r, 200))

const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {})
const errors = []
const check = (ok, what) => {
  if (!ok) throw new Error(`check failed: ${what}`)
  console.log(`✓ ${what}`)
}
const until = async (fn, what, ms = 8000) => {
  const t = Date.now()
  while (Date.now() - t < ms) {
    if (await fn()) return console.log(`✓ ${what}`)
    await new Promise((r) => setTimeout(r, 100))
  }
  throw new Error(`check failed: ${what}`)
}
const open = async (options) => {
  const ctx = await browser.newContext(options)
  const p = await ctx.newPage()
  p.on('pageerror', (e) => errors.push(e.stack || e.message))
  await p.addInitScript(([port, token]) => {
    localStorage.setItem('nodaro.tourSeen', '1')
    localStorage.setItem('nodaro.workspaceShown', JSON.stringify({ v: false }))
    localStorage.setItem('nodaro.settings', JSON.stringify({ serverUrl: `http://127.0.0.1:${port}`, token }))
  }, [PORT, TOKEN])
  await p.goto(`http://127.0.0.1:${PORT}/`)
  return p
}
const at = (p) => p.evaluate(() => document.querySelector('foliate-view')?.lastLocation?.fraction ?? -1)
const shot = (p, name) => p.screenshot({ path: path.join(SHOTS, `${name}.png`) })
const reading = (p) => p.waitForSelector('.book-bottom', { state: 'attached', timeout: 15000 })

let failed = null
try {
  const p = await open({ viewport: { width: 1300, height: 820 } })
  await p.waitForSelector('.sync-online', { timeout: 15000 })
  await p.keyboard.press('Control+k')
  await p.keyboard.type('import')
  await p.waitForTimeout(300)
  await shot(p, '0-import-command')
  await p.keyboard.press('Enter')
  const input = p.locator('[role=dialog] input[type=file]:not([accept]), .dialog input[type=file]:not([accept])').first()
  await input.waitFor({ state: 'attached', timeout: 5000 })
  await input.setInputFiles({ name: 'harbour.epub', mimeType: '', buffer: epub })
  await reading(p)
  check((await p.locator('.book-title b').innerText()) === 'The Quiet Harbour', 'an imported book opens in the reader, with its own title')
  await p.waitForTimeout(600)
  await shot(p, '1-open')
  const first = await at(p)
  await p.keyboard.press('ArrowRight')
  await until(async () => (await at(p)) > first, 'the arrow key turns the page')
  await p.waitForTimeout(500)
  await shot(p, '2-reading')
  const second = await at(p)
  const box = await p.locator('.book-page').boundingBox()
  await p.mouse.click(box.x + box.width - 20, box.y + 300)
  await until(async () => (await at(p)) > second, 'a click at the edge turns the page')
  await p.waitForTimeout(400)
  await p.mouse.click(box.x + box.width / 2, box.y + 300)
  await until(() => p.locator('.book-reader.bars').count(), 'a click in the middle shows the bars')
  await p.click('[aria-label="Bookmark this page"]')
  await until(() => p.locator('[aria-label="Remove the bookmark"]').count(), 'a page can be bookmarked')
  await p.click('[aria-label="Text and page"]')
  await p.click('[data-choice=sepia]')
  await p.click('[data-choice=flip]')
  const size = () => p.evaluate(() => { const d = document.querySelector('foliate-view').renderer.getContents()[0].doc; return ['p', 'h1'].map((t) => parseFloat(d.defaultView.getComputedStyle(d.querySelector(t)).fontSize)) })
  const small = await size()
  await p.click('[aria-label="Larger text"]')
  await until(async () => (await size()).every((n, i) => n > small[i] * 1.05), 'larger text makes sizes with a name larger too')
  await p.waitForTimeout(500)
  await shot(p, '3-look-sepia')
  const before = await at(p)
  await p.click('[aria-label="Text and page"]')
  await p.keyboard.press('PageDown')
  await p.waitForTimeout(400)
  await shot(p, '4-flip')
  await until(async () => (await at(p)) > before, 'the page flip turns the page')
  await until(() => p.locator('.book-sheet').isHidden(), 'and its sheet goes away')
  await p.keyboard.press('Control+f')
  await p.fill('.book-find input', 'lighthouse keeper')
  await p.keyboard.press('Enter')
  await p.waitForSelector('.book-hit', { timeout: 8000 })
  await shot(p, '5-search')
  await p.click('.book-hit')
  await until(async () => (await at(p)) > 0.55, 'a search result opens at its place')
  await p.waitForTimeout(400)
  await shot(p, '6-found')
  check(await p.locator('.book-pill', { hasText: 'Back to' }).count(), 'with a way back')
  await p.keyboard.press('Escape')
  await p.click('[aria-label="Contents"]')
  await p.waitForSelector('.book-toc')
  await shot(p, '7-contents')
  check((await p.locator('.book-toc').count()) === N, 'the contents lists the chapters')
  await p.locator('.book-toc').nth(1).click()
  await until(async () => (await p.evaluate(() => document.querySelector('foliate-view').lastLocation.section.current)) === 1, 'a chapter opens from the contents')
  await p.waitForTimeout(400)
  await p.click('[aria-label="Text and page"]')
  await p.click('[data-choice=scroll]')
  await p.click('[data-choice=dark]')
  await p.waitForTimeout(600)
  await shot(p, '8-scroll-dark')
  const s = await at(p)
  await p.mouse.move(box.x + box.width / 2, box.y + 500)
  await p.mouse.wheel(0, 900)
  await until(async () => (await at(p)) > s, 'scrolling moves the place')
  await p.click('[data-choice=pages]')
  await p.waitForTimeout(500)
  check((await p.evaluate(() => window.hacked)) === undefined, 'scripts in the book don’t run')
  // whatever the window's size, nothing is cut off at the edges of a page
  const cut = (q = p) => q.evaluate(() => {
    const r = document.querySelector('foliate-view').renderer
    const d = r.getContents()[0].doc
    const [a, z] = [r.start - r.size, r.start]
    const high = d.defaultView.frameElement.getBoundingClientRect().height
    let n = r.size % 2 || r.start % r.size ? 1 : 0
    const walk = d.createTreeWalker(d.body, 4)
    for (let t = walk.nextNode(); t; t = walk.nextNode()) {
      if (!t.data.trim()) continue
      const g = d.createRange()
      g.selectNodeContents(t)
      for (const q of g.getClientRects()) if (q.width > 1 && q.right > a + 0.6 && q.left < z - 0.6 && (q.left < a - 0.6 || q.right > z + 0.6 || q.bottom > high + 1)) n++
    }
    return n
  })
  // how much of the page's width the text takes
  const used = (q) => q.evaluate(() => {
    const d = document.querySelector('foliate-view').renderer.getContents()[0].doc
    return Math.max(...[...d.querySelectorAll('p')].flatMap((x) => [...x.getClientRects()].map((c) => c.width))) / document.querySelector('.book-page').clientWidth
  })
  const whole = await at(p)
  for (const [width, height] of [[1301, 777], [1173, 821], [1511, 863]]) {
    await p.setViewportSize({ width, height })
    await p.waitForTimeout(400)
    check((await cut()) === 0, `no text is cut off at ${width} × ${height}`)
  }
  await p.setViewportSize({ width: 1300, height: 820 })
  await p.waitForTimeout(400)
  check(Math.abs((await at(p)) - whole) < 0.04, 'and the place is kept')
  // kept, and on another device
  await p.waitForTimeout(3500)
  const mine = await at(p)
  await p.setViewportSize({ width: 900, height: 700 })
  await p.waitForTimeout(600)
  check(Math.abs((await at(p)) - mine) < 0.04, 'another size keeps the place')
  await p.keyboard.press('Escape')
  if (!(await p.locator('.book-reader.bars').count())) await p.keyboard.press('Escape')
  await p.click('[aria-label="Back to the note"]')
  await p.waitForSelector('.file-card.book .book-cover')
  check(/Continue reading/.test(await p.locator('.file-card.book').innerText()), 'the note shows the book, its cover and how far you are')
  await shot(p, '9-card')

  const phone = await open({ viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)' })
  await phone.waitForTimeout(2500)
  await phone.locator('text=All Notes').first().click()
  await phone.locator('text=The Quiet Harbour').first().click()
  await phone.locator('.file-actions button', { hasText: /Continue reading|Read/ }).click({ timeout: 15000 })
  await reading(phone)
  await until(async () => Math.abs((await at(phone)) - mine) < 0.05, 'another device opens at the same place')
  await phone.waitForTimeout(500)
  await shot(phone, '10-phone')
  check((await used(phone)) > 0.89, 'the text takes nearly the whole width of a phone')
  check((await cut(phone)) === 0, 'with nothing cut off')
  // the book alone on a wider screen, without the lists beside it
  const tab = await phone.context().newPage()
  tab.on('pageerror', (e) => errors.push(e.stack || e.message))
  await phone.evaluate(() => localStorage.setItem('nodaro.layout', JSON.stringify({ v: 1 })))
  await tab.setViewportSize({ width: 820, height: 1180 })
  await tab.goto(`http://127.0.0.1:${PORT}/`)
  await reading(tab)
  await until(async () => (await at(tab)) > 0, 'the book opens on an upright tablet')
  for (const [width, height, least, name] of [[820, 1180, 0.86, '10b-tablet'], [844, 390, 0, '10c-phone-sideways']]) {
    await tab.setViewportSize({ width, height })
    await tab.waitForTimeout(600)
    await shot(tab, name)
    check((await tab.locator('.book-page').boundingBox()).width > 800 && (await used(tab)) > least, `the text uses the width at ${width} × ${height}`)
    check((await cut(tab)) === 0, 'with nothing cut off')
  }
  await tab.close()
  const ph = await at(phone)
  await phone.touchscreen.tap(360, 400)
  await until(async () => (await at(phone)) > ph, 'a tap at the side turns the page')
  for (let i = 0; i < 6; i++) {
    await phone.waitForTimeout(700)
    const was = await at(phone)
    await phone.touchscreen.tap(i % 2 ? 360 : 30, 400)
    await phone.waitForTimeout(700)
    if ((await at(phone)) === was) throw new Error(`check failed: tap ${i} didn’t turn the page`)
  }
  console.log('✓ every time')
  // two fingers: larger text, on the same page of the story; the left edge is the swipe back's, not the page's
  const cdp = await phone.context().newCDPSession(phone)
  const touch = (type, ...points) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) })
  const lookNow = () => phone.evaluate(() => JSON.parse(localStorage.getItem('nodaro.readerLook') ?? '{}').size ?? 100)
  const [was, spot] = [await lookNow(), await at(phone)]
  await touch('touchStart', [150, 400], [240, 400])
  for (let i = 1; i <= 6; i++) await touch('touchMove', [150 - i * 5, 400], [240 + i * 5, 400])
  await until(() => phone.locator('.book-size').count(), 'pinching shows the text size')
  await touch('touchEnd')
  await until(async () => (await lookNow()) >= was + 40, 'and makes the text larger')
  await phone.waitForTimeout(500)
  check(Math.abs((await at(phone)) - spot) < 0.05, 'at the same place')
  const still = await phone.evaluate(() => document.querySelector('foliate-view').renderer.start)
  await touch('touchStart', [8, 400])
  for (let i = 1; i <= 5; i++) await touch('touchMove', [8 + i * 12, 400])
  check((await phone.evaluate(() => document.querySelector('foliate-view').renderer.start)) === still, 'a swipe from the left edge doesn’t drag the page')
  check(await phone.evaluate(() => /translateX/.test(document.querySelector('.panel-editor').style.transform)), 'it goes back to the notes')
  await touch('touchMove', [10, 400])
  await phone.waitForTimeout(150)
  await touch('touchMove', [9, 400])
  await touch('touchEnd')
  await phone.waitForTimeout(700)
  await shot(phone, '11-phone-reading')
  await phone.keyboard.press('PageDown')
  await phone.waitForTimeout(700)
  await phone.keyboard.press('PageDown')
  await phone.waitForTimeout(4500)
  await p.locator('.file-actions button', { hasText: 'Continue reading' }).click()
  await reading(p)
  await until(() => p.locator('.book-pill', { hasText: 'on your iPhone' }).count(), 'and the first one offers to go on from there')
  await shot(p, '12-offer')
  await p.click('.book-pill >> text=Go there')
  const there = await at(phone)
  await until(async () => Math.abs((await at(p)) - there) < 0.06, 'which it does')
  await p.click('[aria-label="Contents"]').catch(() => {})
  await p.click('.book-tabs >> text=Bookmarks')
  check((await p.locator('.book-mark').count()) === 1, 'the bookmark is still there')
  await p.keyboard.press('Escape')

  // the other formats: a comic, FB2, a damaged file and a protected book
  const add = async (name, buffer) => {
    await p.keyboard.press('Control+k')
    await p.keyboard.type('import')
    await p.waitForTimeout(300)
    await p.keyboard.press('Enter')
    const f = p.locator('[role=dialog] input[type=file]:not([accept]), .dialog input[type=file]:not([accept])').first()
    await f.waitFor({ state: 'attached' })
    await f.setInputFiles({ name, mimeType: '', buffer })
    await p.waitForFunction((n) => document.querySelector('.book-title b')?.textContent?.toLowerCase().includes(n), name.split('.')[0].toLowerCase(), { timeout: 10000 }).catch(() => {})
  }
  const svg = (c) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 450" width="300" height="450"><rect width="300" height="450" fill="${c}"/></svg>`
  await add('Panels.cbz', zip([['1.svg', svg('#a33')], ['2.svg', svg('#3a3')], ['3.svg', svg('#33a')]]))
  await reading(p)
  const comic = await at(p)
  await p.keyboard.press('ArrowRight')
  await until(async () => (await at(p)) > comic, 'a comic opens and turns')
  await p.waitForTimeout(900)
  await shot(p, '13-comic')
  check(await p.evaluate(() => document.querySelector('foliate-view').renderer.getContents().some((c) => c.doc.querySelector('img')?.naturalWidth > 0)), 'with its pictures')
  await p.keyboard.press('Equal')
  const zoomed = () => p.evaluate(() => Number(document.querySelector('foliate-view').renderer.getAttribute('zoom')))
  await until(async () => (await zoomed()) > 0, 'a comic can be zoomed')
  await p.waitForTimeout(300)
  await shot(p, '13b-comic-zoomed')
  await p.keyboard.press('Minus')
  await until(async () => (await zoomed()) === 0, 'and fits the page again')
  await add('Rivers.fb2', Buffer.from(`<?xml version="1.0" encoding="utf-8"?><FictionBook xmlns="http://www.gribuser.ru/xml/fictionbook/2.0"><description><title-info><author><first-name>Bo</first-name><last-name>Reed</last-name></author><book-title>Rivers</book-title><lang>en</lang></title-info></description><body><section><title><p>One</p></title>${`<p>${words}</p>`.repeat(40)}</section></body></FictionBook>`))
  await reading(p)
  await until(async () => /Bo Reed/.test(await p.locator('.book-title').innerText()), 'an FB2 book opens, with its author')
  await add('Broken.epub', Buffer.from('not a book'))
  await until(async () => /couldn’t be read as a book/.test(await p.locator('.book-message').innerText().catch(() => '')), 'a damaged file says so')
  await add('Locked.epub', zip([['META-INF/container.xml', '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="b.opf" media-type="application/oebps-package+xml"/></rootfiles></container>'], ['META-INF/encryption.xml', '<encryption xmlns="urn:oasis:names:tc:opendocument:xmlns:container" xmlns:e="http://www.w3.org/2001/04/xmlenc#"><e:EncryptedData><e:EncryptionMethod Algorithm="http://www.w3.org/2001/04/xmlenc#aes128-cbc"/><e:CipherData><e:CipherReference URI="c.xhtml"/></e:CipherData></e:EncryptedData></encryption>'], ['b.opf', '<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="i"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Locked</dc:title></metadata><manifest><item id="c" href="c.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="c"/></spine></package>'], ['c.xhtml', 'xx']]))
  await until(async () => /copy-protected/.test(await p.locator('.book-message').innerText().catch(() => '')), 'a copy-protected book says so')
  await shot(p, '14-protected')

  // a book made to run scripts, with a chapter missing; scrolled past its start
  const X = 'xmlns="http://www.w3.org/1999/xhtml"'
  const run = (n) => `<script>parent.hacked='${n}'</script>`
  const tricky = [
    ['o/t1.xhtml', `<?xml version="1.0"?><?xml-stylesheet type="text/xsl" href="x.xsl"?><html ${X}><head><title>1</title></head><body><p>First part. ${words.repeat(60)}</p></body></html>`],
    ['o/t2.xhtml', `<?xml version="1.0"?><html ${X}><head xmlns="urn:x"/><body><p>Second part. ${words}</p>${run('head')}<svg xmlns="http://www.w3.org/2000/svg"><script>parent.hacked='svg'</script></svg></body></html>`],
    ['o/t4.xhtml', `<?xml version="1.0"?><html ${X}><head><title>4</title></head><body><p>Last part.</p></body></html>`],
  ]
  await add('Tricky.epub', zip([
    ['META-INF/container.xml', '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="o/b.opf" media-type="application/oebps-package+xml"/></rootfiles></container>'],
    ['o/b.opf', `<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="i"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="i">t</dc:identifier><dc:title>Tricky</dc:title></metadata><manifest><item id="x" href="x.xsl" media-type="application/xslt+xml"/>${[1, 2, 3, 4].map((n) => `<item id="t${n}" href="t${n}.xhtml" media-type="application/xhtml+xml"/>`).join('')}</manifest><spine>${[1, 2, 3, 4].map((n) => `<itemref idref="t${n}"/>`).join('')}</spine></package>`],
    ['o/x.xsl', `<xsl:stylesheet version="1.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform"><xsl:template match="/"><html ${X}><body>${run('xsl')}</body></html></xsl:template></xsl:stylesheet>`],
    ...tricky,
  ]))
  await reading(p)
  const text = () => p.evaluate(() => document.querySelector('foliate-view').renderer.getContents().map((c) => c.doc.body.textContent).join(' '))
  const section = () => p.evaluate(() => document.querySelector('foliate-view')?.lastLocation?.section?.current ?? -1)
  await until(async () => /First part/.test(await text()), 'a chapter with a style sheet instruction shows its own text')
  if (!(await p.locator('.book-reader.bars').count())) await p.mouse.click(box.x + 300, box.y + 300)
  if (!(await p.locator('[data-choice=scroll]').count())) await p.click('[aria-label="Text and page"]')
  await p.click('[data-choice=scroll]')
  await p.waitForTimeout(500)
  await p.click('[aria-label="Text and page"]')
  await p.keyboard.press('ArrowUp')
  await p.waitForTimeout(500)
  await p.keyboard.press('ArrowUp')
  await p.waitForTimeout(500)
  const seen = new Set()
  for (let i = 0; i < 40 && (await section()) < 3; i++) {
    await p.keyboard.press('PageDown')
    await p.waitForTimeout(250)
    if (/can’t be read/.test(await text())) seen.add('missing')
    if (/Second part/.test(await text())) seen.add('second')
  }
  check((await section()) === 3, 'scrolling up at the start doesn’t get stuck')
  check(seen.has('second') && seen.has('missing'), 'a missing chapter says so, and the ones after it open')
  check((await p.evaluate(() => window.hacked)) === undefined, 'and nothing in it ran')
  check(!errors.length, `no page errors ${errors.join(' | ')}`)
  console.log('screenshots in', SHOTS)
} catch (e) {
  failed = e
  console.error(e, errors)
  for (const [i, c] of browser.contexts().entries()) for (const pg of c.pages()) await pg.screenshot({ path: path.join(SHOTS, `failed-${i}.png`) }).catch(() => {})
} finally {
  await browser.close()
  server.kill('SIGKILL')
  fs.rmSync(DATA, { recursive: true, force: true })
}
process.exit(failed ? 1 : 0)
