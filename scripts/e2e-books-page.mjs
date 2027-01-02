import { chromium } from 'playwright'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import * as Y from 'yjs'
import { HocuspocusProvider } from '@hocuspocus/provider'
import { words, zip } from './e2e-book-file.mjs'

/**
 * The Books page, end to end: the real server and a browser, with books made here. Covers importing
 * from the page, covers and details (also of a book from before they were kept), order and filters,
 * progress, marking and stars, going to the book in its note, a second device, a phone, and that
 * nothing about a book in an encrypted folder is sent readable.
 *
 *   npm run build && npm run e2e:books-page [screenshot-dir]
 */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SHOTS = process.argv[2] ?? fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-shots-'))
fs.mkdirSync(SHOTS, { recursive: true })
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-e2e-shelf-'))
const TOKEN = 'e2e-token-0123456789abcdef'
const PORT = 8867
const URL_ = `http://127.0.0.1:${PORT}`
if (await fetch(URL_).then(() => true, () => false)) throw new Error(`port ${PORT} is in use`)

const X = 'xmlns="http://www.w3.org/1999/xhtml"'
const bookOf = (title, author, { genres = [], series, colour }) =>
  zip([
    ['mimetype', 'application/epub+zip'],
    ['META-INF/container.xml', '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="b.opf" media-type="application/oebps-package+xml"/></rootfiles></container>'],
    ['b.opf', `<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="i"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="i">${title}</dc:identifier><dc:title>${title}</dc:title><dc:creator>${author}</dc:creator><dc:language>en</dc:language>${genres.map((g) => `<dc:subject>${g}</dc:subject>`).join('')}${series ? `<meta name="calibre:series" content="${series[0]}"/><meta name="calibre:series_index" content="${series[1]}"/>` : ''}</metadata><manifest>${colour ? '<item id="cover" href="cover.svg" media-type="image/svg+xml" properties="cover-image"/>' : ''}${[1, 2, 3].map((i) => `<item id="c${i}" href="c${i}.xhtml" media-type="application/xhtml+xml"/>`).join('')}</manifest><spine>${[1, 2, 3].map((i) => `<itemref idref="c${i}"/>`).join('')}</spine></package>`],
    ...(colour ? [['cover.svg', `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 60 90" width="60" height="90"><rect width="60" height="90" fill="${colour}"/><circle cx="30" cy="38" r="15" fill="#f2c14e"/><text x="30" y="74" font-size="6" text-anchor="middle" fill="#fff">${title.slice(0, 16)}</text></svg>`]] : []),
    ...[1, 2, 3].map((n) => [`c${n}.xhtml`, `<?xml version="1.0"?><html ${X}><head><title>${n}</title></head><body><h1>Chapter ${n}</h1>${Array.from({ length: 10 }, () => `<p>${words.repeat(3)}</p>`).join('')}</body></html>`]),
  ])
const file = (name, buffer) => ({ name, mimeType: '', buffer })
const BOOKS = [
  file('harbour.epub', bookOf('The Quiet Harbour', 'Ada Writer', { genres: ['Fiction / Sea Stories'], series: ['Coast', 1], colour: '#25506b' })),
  file('boat.epub', bookOf('The Last Boat', 'Ada Writer', { genres: ['Sea Stories'], series: ['Coast', 2], colour: '#7a3b2e' })),
  file('mars.epub', bookOf('A Garden on Mars', 'Zed Miller', { genres: ['Science Fiction'], colour: '#8c3a1f' })),
  file('plain.epub', bookOf('Notes Without a Cover', 'Bo Second', {})),
]
const OLD = bookOf('An Older Book', 'Cy Third', { genres: ['History'], colour: '#3d5a2c' })
const SECRET = bookOf('Zanzibar Confidential', 'Quentin Hidden', { genres: ['Espionage'], colour: '#222233' })

const server = spawn('node', [path.join(ROOT, 'apps/server/dist/index.js')], {
  env: { ...process.env, NODARO_TOKEN: TOKEN, NODARO_DATA_DIR: DATA, NODARO_PORT: String(PORT), NODARO_HTTPS_PORT: String(PORT + 1), NODARO_SHARE_PORT: '0', NODARO_WEB_DIR: path.join(ROOT, 'apps/web/dist'), NODARO_BACKUP_INTERVAL_HOURS: '0' },
  stdio: 'ignore',
})
const errors = []
const sent = []
const check = (ok, what, got) => {
  if (!ok) throw new Error(`check failed: ${what}${got === undefined ? '' : ` (${JSON.stringify(got)})`}`)
  console.log(`✓ ${what}`)
}
const until = async (fn, what, ms = 10000) => {
  const t = Date.now()
  while (Date.now() - t < ms) {
    if (await fn()) return console.log(`✓ ${what}`)
    await new Promise((r) => setTimeout(r, 100))
  }
  throw new Error(`check failed: ${what}`)
}
let browser = null
let failed = null
let p
const providers = []
const docOf = async (name) => {
  const doc = new Y.Doc()
  const provider = new HocuspocusProvider({ url: `ws://127.0.0.1:${PORT}/sync`, name, document: doc, token: TOKEN })
  providers.push(provider)
  await new Promise((r) => provider.on('synced', r))
  return doc
}
try {
  for (let i = 0; i < 50 && !(await fetch(URL_).then(() => true, () => false)); i++) await new Promise((r) => setTimeout(r, 200))
  browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {})
  const open = async (options) => {
    const page = await (await browser.newContext(options)).newPage()
    page.setDefaultTimeout(10_000)
    page.on('pageerror', (e) => errors.push(e.stack || e.message))
    page.on('websocket', (ws) => ws.on('framesent', (f) => sent.push(Buffer.isBuffer(f.payload) ? f.payload.toString('latin1') : String(f.payload))))
    page.on('request', (r) => r.postDataBuffer() && sent.push(`${JSON.stringify(r.headers())} ${r.postDataBuffer().toString('latin1')}`))
    await page.addInitScript(([url, token]) => {
      localStorage.setItem('nodaro.tourSeen', '1')
      localStorage.setItem('nodaro.workspaceShown', JSON.stringify({ v: false }))
      localStorage.setItem('nodaro.settings', JSON.stringify({ serverUrl: url, token }))
    }, [URL_, TOKEN])
    await page.goto(URL_)
    await page.waitForSelector('.sync-online', { timeout: 15000 })
    return page
  }
  p = await open({ viewport: { width: 1200, height: 860 } })
  const shot = (name, page = p) => page.screenshot({ path: path.join(SHOTS, `${name}.png`) })
  const shelf = async (page = p) => {
    if (await page.locator('.books-page').count()) return
    const own = page.locator('.side-place', { hasText: 'Books' })
    if (!(await own.count())) await page.locator('.side-place', { hasText: 'More' }).click()
    await page.locator('.side-place, .menu button').filter({ hasText: 'Books' }).first().click()
    await page.waitForSelector('.books-page')
  }
  const titles = (page = p) => page.locator('.shelf-grid .shelf-title').allTextContents()
  const book = (title, page = p) => page.locator('.shelf-book', { has: page.locator('.shelf-title', { hasText: title }) })
  const add = async (files) => {
    await p.click('.books-page [aria-label="Add books"]')
    await p.click('.menu >> text=From files')
    await p.locator('.web-import-dialog input[type=file]:not([accept])').first().setInputFiles(files)
  }

  // a book from before the page: only a file in a note, its details not kept anywhere
  await fetch(`${URL_}/api/attachments/oldbook000000001`, { method: 'PUT', headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/epub+zip', 'X-File-Name': 'old.epub' }, body: OLD })
  const oldNote = await docOf('note:oldnote000000001')
  const par = (s) => {
    const el = new Y.XmlElement('paragraph')
    el.insert(0, [new Y.XmlText(s)])
    return el
  }
  const el = new Y.XmlElement('file')
  for (const [k, v] of Object.entries({ attachmentId: 'oldbook000000001', name: 'old.epub', mime: 'application/epub+zip', size: OLD.length })) el.setAttribute(k, v)
  oldNote.getXmlFragment('content').insert(0, [par('My reading list'), ...Array.from({ length: 60 }, (_, i) => par(`Line ${i}`)), el, par('')])
  const ws = await docOf('workspace')
  const meta = new Y.Map()
  for (const [k, v] of Object.entries({ id: 'oldnote000000001', title: 'My reading list', snippet: '', folderId: null, order: 'a5', createdAt: 1000, updatedAt: 1000, pinned: false, trashedAt: null })) meta.set(k, v)
  ws.getMap('notes').set('oldnote000000001', meta)

  await shelf()
  await shot('0-first')
  await add(BOOKS)
  await until(async () => (await titles()).filter((t) => BOOKS.length && /Harbour|Boat|Mars|Without/.test(t)).length === 4, 'books added on the page show up there')
  await shot('1-imported')
  await p.click('.web-import-dialog >> text=Done')
  check(await p.locator('.books-page').count(), 'closing the import leaves the page')
  await p.reload()
  await p.waitForSelector('.sync-online', { timeout: 15000 })
  await shelf()
  await until(() => book('An Older Book').locator('img').count(), 'a book from before is found, with its cover and title', 20000)
  await until(async () => (await p.locator('.shelf-grid img').count()) === 4, 'the others have their covers')
  check((await book('Without a Cover').locator('.shelf-plain').count()) === 1, 'one without a cover shows its title')
  check(ws.getMap('notes').get('oldnote000000001').get('updatedAt') === 1000, 'looking into it isn’t an edit of its note', ws.getMap('notes').get('oldnote000000001').get('updatedAt'))
  await shot('2-shelf')

  // to the book in its note
  await book('An Older Book').locator('.shelf-open').click()
  await p.waitForSelector('.file-card.book')
  await until(() => p.locator('.file-card.book').evaluate((e) => { const r = e.getBoundingClientRect(); return r.top > 0 && r.bottom < innerHeight }), 'a cover goes to the book in its note, far down in it')
  check(!(await p.locator('.books-page').count()) && !(await p.locator('foliate-view').count()), 'and the note shows, not the reader')
  await p.waitForTimeout(700)
  await shot('3-in-note')

  // reading
  await shelf()
  await book('The Quiet Harbour').locator('[aria-label^="More for"]').click()
  await shot('4-menu')
  await p.click('.menu >> text=Start reading')
  await p.waitForSelector('.book-bottom', { state: 'attached', timeout: 15000 })
  await p.waitForTimeout(900)
  await p.keyboard.press('ArrowRight')
  await p.waitForTimeout(5700)
  await p.keyboard.press('ArrowRight')
  await p.waitForTimeout(3200)
  await p.evaluate(() => document.querySelector('[aria-label="Back to the note"]').click())
  await shelf()
  await until(async () => /% read/.test(await book('The Quiet Harbour').textContent()), 'the page shows how far you are')
  check((await titles())[0] === 'The Quiet Harbour', 'the book read last is first', await titles())
  check(/The Quiet Harbour/.test(await p.locator('.shelf-now').innerText()), 'and is at the top to go on in')
  await shot('5-reading')
  await p.click('.books-page [aria-label="Reading statistics"]')
  await p.click('.stats-days button:enabled')
  check(/The Quiet Harbour/.test(await p.innerText('.reading-stats')) && /About .* left/.test(await p.innerText('.reading-stats')), 'a timed page gives a daily total and a pace estimate')
  await p.keyboard.press('Escape')
  await book('The Quiet Harbour').locator('[aria-label^="More for"]').click()
  await p.click('.menu >> text=Reading statistics')
  check(/The Quiet Harbour/.test(await p.innerText('.reading-stats')), 'reading time opens from the book menu')
  await p.click('[aria-label="Close statistics"]')

  // finished, stars
  await book('A Garden on Mars').locator('[aria-label^="More for"]').click()
  await p.click('.menu [aria-label="4 stars"]')
  await p.click('.menu >> text=Mark as finished')
  await until(() => book('A Garden on Mars').locator('.shelf-done').count(), 'a book can be marked as finished')
  await p.waitForTimeout(4500)
  check((await book('A Garden on Mars').locator('.shelf-stars[aria-label="4 of 5 stars"]').count()) === 1 && (await book('A Garden on Mars').locator('.shelf-done').count()) === 1, 'the mark and the stars are kept')
  const filter = (name) => p.locator('.shelf-filters button', { hasText: name }).click()
  await filter('Finished')
  check((await titles()).join() === 'A Garden on Mars', 'finished ones can be shown alone', await titles())
  await filter('Not started')
  check((await titles()).length === 3, 'and those not started', await titles())
  await filter('All')

  // genre, order, search
  await filter('Genre')
  await shot('6-genres')
  await p.click('.menu >> text=Sea Stories')
  check((await titles()).sort().join() === 'The Last Boat,The Quiet Harbour', 'and a genre', await titles())
  await filter('Sea Stories')
  await p.click('.menu >> text=Every genre')
  const sort = async (name) => {
    await p.click('[aria-label^="Sort by"]')
    await p.locator('.menu button', { hasText: name }).click()
  }
  await sort('Title')
  check((await titles()).join() === 'A Garden on Mars,The Last Boat,Notes Without a Cover,An Older Book,The Quiet Harbour', 'sorted by title', await titles())
  await sort('Genre')
  check((await p.locator('.shelf-body h3').allInnerTexts()).some((t) => /Sea Stories/.test(t)), 'sorted by genre, with headings')
  await shot('7-by-genre')
  await sort('Rating')
  check((await titles())[0] === 'A Garden on Mars', 'sorted by rating')
  await p.fill('.shelf-search input', 'writer coast')
  await until(async () => (await titles()).length === 2, 'searched by author and series')
  await p.keyboard.press('Escape')
  check((await titles()).length === 5 && (await p.locator('.books-page').count()) === 1, 'Escape clears the search first')
  await p.keyboard.press('Escape')
  check(!(await p.locator('.books-page').count()), 'and then closes the page')

  // the same book added twice
  await shelf()
  await sort('Title')
  const far = async () => (await book('The Quiet Harbour').textContent()).match(/\d+% read/)?.[0]
  const was = await far()
  await add([BOOKS[0]])
  // (one book alone opens in the reader)
  await p.waitForSelector('.book-bottom', { state: 'attached', timeout: 15000 })
  await p.waitForTimeout(900)
  await p.keyboard.press('ArrowRight')
  await p.waitForTimeout(3200)
  await p.evaluate(() => document.querySelector('[aria-label="Back to the note"]').click())
  // (something of yours under the book that was there first)
  const first = [...ws.getMap('notes').values()].filter((m) => m.get('title') === 'The Quiet Harbour').sort((a, b) => a.get('createdAt') - b.get('createdAt'))[0]
  const firstDoc = await docOf(`note:${first.get('id')}`)
  firstDoc.getXmlFragment('content').push([par('What I thought of it')])
  await p.waitForTimeout(500)
  await shelf()
  await until(async () => /2 copies/.test(await book('The Quiet Harbour').textContent()), 'a book added twice is there once, and says so')
  check((await titles()).length === 5 && (await p.locator('.shelf-now li').count()) === 1, 'also among those being read', await titles())
  await book('The Quiet Harbour').locator('[aria-label^="More for"]').click()
  check((await p.locator('.shelf-copy').count()) === 2, 'its menu has both copies')
  await shot('7b-copies')
  check((await far()) !== was, '(the new copy, opened last, isn’t as far)', [await far(), was])
  const asked = []
  let yes = false
  p.on('dialog', (d) => (asked.push(d.message()), yes ? d.accept() : d.dismiss()))
  await p.locator('.shelf-copy .danger').last().click()
  await until(() => asked.length === 1, 'a copy with something of yours in it asks first')
  check(/What you wrote/.test(asked[0]) && !first.get('trashedAt') && /2 copies/.test(await book('The Quiet Harbour').textContent()), 'and stays when you say no', asked)
  yes = true
  await book('The Quiet Harbour').locator('[aria-label^="More for"]').click()
  await p.locator('.shelf-copy .danger').last().click()
  await until(async () => !/copies/.test(await book('The Quiet Harbour').textContent()), 'one can be deleted there')
  await until(async () => (await far()) === was, 'and how far you were is kept')
  p.removeAllListeners('dialog')
  await p.keyboard.press('Escape')

  // another device, a phone
  const phone = await open({ viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)' })
  await phone.waitForTimeout(1500)
  if (!(await phone.locator('.side-place').first().isVisible())) await phone.locator('.phone-nav button').first().click()
  await shelf(phone)
  await until(async () => (await phone.locator('.shelf-grid img').count()) >= 3, 'a phone shows the covers')
  await until(async () => /% read/.test(await book('The Quiet Harbour', phone).textContent()), 'and how far you are on the other device')
  await phone.waitForTimeout(400)
  await shot('8-phone', phone)
  check(await phone.evaluate(() => document.querySelector('.books-page').scrollWidth <= innerWidth), 'nothing is wider than a phone')
  await phone.locator('.shelf-body').evaluate((e) => (e.scrollTop = 1e6))
  await phone.waitForTimeout(400)
  await shot('9-phone-end', phone)
  await phone.locator('.shelf-now button').first().scrollIntoViewIfNeeded()
  await phone.locator('.shelf-now button').first().click()
  await phone.waitForSelector('.book-bottom', { state: 'attached', timeout: 15000 })
  check(true, 'a book at the top goes straight on')
  await phone.context().close()

  // encrypted
  await p.click('button[aria-label="New folder"]')
  await p.keyboard.type('Vault')
  await p.keyboard.press('Enter')
  const vault = p.locator('.folder-row', { has: p.locator('.folder-name', { hasText: /^Vault$/ }) })
  await vault.hover()
  await vault.locator('.row-menu').click()
  await p.click('[role="menu"] >> text=Lock with password')
  const d = p.locator('.password-dialog')
  await d.waitFor()
  for (const i of [0, 1]) await d.locator('input[autocomplete="new-password"]').nth(i).fill('correct horse 42')
  await d.locator('label.check', { hasText: 'Encrypt its notes too' }).locator('input').check()
  await d.locator('button[type="submit"]').click()
  await d.waitFor({ state: 'detached' })
  await vault.click()
  const from = sent.length
  await p.keyboard.press('Control+k')
  await p.keyboard.type('import or paste')
  await p.waitForTimeout(300)
  await p.keyboard.press('Enter')
  await p.locator('.web-import-dialog input[type=file]:not([accept])').first().setInputFiles(file('zanzibar.epub', SECRET))
  await p.waitForSelector('.book-bottom', { state: 'attached', timeout: 15000 })
  await p.waitForTimeout(3000)
  await shelf()
  await until(() => book('Zanzibar Confidential').locator('img').count(), 'a book in an encrypted folder is there while it’s unlocked, with its cover')
  await book('Zanzibar Confidential').locator('[aria-label^="More for"]').click()
  await p.click('.menu [aria-label="5 stars"]')
  await p.keyboard.press('Escape')
  await p.waitForTimeout(2500)
  const leaked = ['Zanzibar', 'zanzibar.epub', 'Quentin', 'Espionage', 'cover.jpg'].filter((w) => sent.slice(from).some((s) => s.includes(w)))
  check(sent.some((s) => s.includes('A Garden on Mars')), '(what is sent for a readable book can be seen here)')
  check(!leaked.length, 'nothing about it was sent readable', leaked)
  const notes = [...ws.getMap('notes').values()].filter((m) => m.get('sealedMeta'))
  check(notes.length === 1 && !notes[0].get('books'), 'nor is it in the note list')
  await p.keyboard.press('Escape')
  await vault.hover()
  await vault.locator('.row-menu').click()
  await p.locator('[role="menu"] button', { hasText: /^\s*Lock/ }).first().click()
  await shelf()
  check(!(await titles()).some((t) => /Zanzibar/.test(t)), 'locked, it’s gone from the page')
  check(!errors.length, 'no errors on the page', errors)
} catch (e) {
  failed = e
  await p?.screenshot({ path: path.join(SHOTS, 'failed.png') }).catch(() => {})
} finally {
  for (const x of providers) x.destroy()
  await browser?.close()
  server.kill()
  fs.rmSync(DATA, { recursive: true, force: true })
}
if (failed) {
  console.error(failed, errors)
  process.exit(1)
}
console.log(`screenshots in ${SHOTS}`)
process.exit(0)
