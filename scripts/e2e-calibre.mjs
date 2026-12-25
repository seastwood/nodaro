import { chromium } from 'playwright'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { epub } from './e2e-book-file.mjs'

/**
 * A Calibre library in Import, end to end: the real server, a browser and a made-up catalogue that
 * needs a login. Covers connecting it in Settings, browsing, covers, searching, importing and reading.
 *
 *   npm run build && npm run e2e:calibre [screenshot-dir]
 */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SHOTS = process.argv[2] ?? fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-shots-'))
fs.mkdirSync(SHOTS, { recursive: true })
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-e2e-calibre-'))
const TOKEN = 'e2e-token-0123456789abcdef'
const PORT = 8931
if (await fetch(`http://127.0.0.1:${PORT}/`).then(() => true, () => false)) throw new Error(`port ${PORT} is in use`)

const feed = (inner) => `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom"><title>Library</title><link type="application/atom+xml" rel="search" href="/opds/search/{searchTerms}"/>${inner}</feed>`
const nav = (title, href, about) => `<entry><title>${title}</title><link href="${href}" type="application/atom+xml;profile=opds-catalog"/><id>${href}</id><content type="text">${about}</content></entry>`
const book = (n, title, format = 'epub') =>
  `<entry><title>${title}</title><id>${n}</id><author><name>Ada Writer</name></author><summary>A harbour town, a storm, and the keeper who saw it all from the lighthouse. The first book about the coast, and the one everybody remembers.</summary><link type="image/png" href="/opds/cover/${n}" rel="http://opds-spec.org/image"/><link rel="http://opds-spec.org/acquisition" href="/opds/download/${n}/${format}/" title="${format.toUpperCase()}" type="application/x"/></entry>`
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkaPj/HwAEhQKAjQ9x3wAAAABJRU5ErkJggg==', 'base64')
let slow = 0
const library = http.createServer((req, res) => {
  if (req.headers.authorization !== `Basic ${Buffer.from('ada:s3cret').toString('base64')}`) return res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="x"' }).end()
  const atom = (s) => res.writeHead(200, { 'Content-Type': 'application/atom+xml' }).end(feed(s))
  if (req.url === '/opds') return atom(nav('Recently added', '/opds/new', 'The latest books') + nav('Authors', '/opds/author', 'Books ordered by author') + nav('Series', '/opds/series', 'Books ordered by series'))
  if (req.url === '/opds/new') return atom(`<link rel="next" href="/opds/new?offset=3"/>${book(1, 'The Quiet Harbour')}${book(2, 'The Lighthouse and Everything That Was Ever Seen From It')}${book(3, 'A scanned chart', 'djvu')}`)
  if (req.url === '/opds/new?offset=3') return atom(book(4, 'The Last Boat'))
  if (req.url.startsWith('/opds/search/')) return atom(/harbour/.test(req.url) ? book(1, 'The Quiet Harbour') : '')
  if (req.url.startsWith('/opds/cover/')) return res.writeHead(200, { 'Content-Type': 'image/png' }).end(PNG)
  if (req.url.startsWith('/opds/download/')) return void setTimeout(() => res.writeHead(200, { 'Content-Length': epub.length }).end(epub), slow)
  res.writeHead(404).end()
})
await new Promise((r) => library.listen(0, '127.0.0.1', r))
const CATALOGUE = `http://127.0.0.1:${library.address().port}/opds`

const server = spawn('node', [path.join(ROOT, 'apps/server/dist/index.js')], {
  env: { ...process.env, NODARO_TOKEN: TOKEN, NODARO_DATA_DIR: DATA, NODARO_PORT: String(PORT), NODARO_HTTPS_PORT: String(PORT + 1), NODARO_WEB_DIR: path.join(ROOT, 'apps/web/dist'), NODARO_BACKUP_INTERVAL_HOURS: '0' },
  stdio: 'ignore',
})
const errors = []
const check = (ok, what) => {
  if (!ok) throw new Error(`check failed: ${what}`)
  console.log(`✓ ${what}`)
}
let failed = null
let browser
try {
  for (let i = 0; i < 50 && !(await fetch(`http://127.0.0.1:${PORT}/`).then(() => true, () => false)); i++) await new Promise((r) => setTimeout(r, 200))
  browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {})
  const ctx = await browser.newContext({ viewport: { width: 1200, height: 820 } })
  const p = await ctx.newPage()
  p.setDefaultTimeout(10_000)
  p.on('pageerror', (e) => errors.push(e.stack || e.message))
  await p.addInitScript(([port, token]) => {
    localStorage.setItem('nodaro.tourSeen', '1')
    localStorage.setItem('nodaro.workspaceShown', JSON.stringify({ v: false }))
    localStorage.setItem('nodaro.settings', JSON.stringify({ serverUrl: `http://127.0.0.1:${port}`, token }))
  }, [PORT, TOKEN])
  await p.goto(`http://127.0.0.1:${PORT}/`)
  await p.waitForSelector('.sync-online', { timeout: 15000 })
  const shot = (name) => p.screenshot({ path: path.join(SHOTS, `${name}.png`) })
  const openImport = async (command = 'import') => {
    await p.keyboard.press('Control+k')
    await p.keyboard.type(command)
    await p.waitForTimeout(300)
    await p.keyboard.press('Enter')
    await p.waitForSelector('.web-import-dialog')
  }
  const tab = (name) => p.locator('.import-tabs button', { hasText: name })

  await openImport()
  check(!(await tab('Calibre').count()), 'no Calibre tab before a library is connected')
  await tab('Files').click()
  await p.click('text=Connect it in Settings')
  const form = p.locator('section', { has: p.locator('h3', { hasText: 'Calibre library' }) })
  await form.scrollIntoViewIfNeeded()
  await form.locator('input').nth(0).fill(CATALOGUE)
  await form.locator('input').nth(1).fill('ada')
  await form.locator('input').nth(2).fill('wrong')
  await form.locator('button[type=submit]').click()
  await form.locator('text=didn’t accept').waitFor()
  check(true, 'a wrong password is refused')
  await form.locator('input').nth(2).fill('s3cret')
  await form.locator('button[type=submit]').click()
  await form.locator('text=Import now has a Calibre tab').waitFor()
  check((await form.locator('input').nth(2).inputValue()) === '', 'connected, and the password isn’t kept in the page')
  await form.scrollIntoViewIfNeeded()
  await shot('1-settings')
  check(!(await p.evaluate(() => JSON.stringify({ ...localStorage }))).includes('s3cret'), 'nor on the device')
  await p.keyboard.press('Escape')
  await p.waitForTimeout(300)

  await openImport()
  await tab('Calibre').click()
  await p.click('.calibre-folder:has-text("Recently added")')
  await p.waitForSelector('.calibre-book')
  await p.waitForSelector('.calibre-cover img')
  check((await p.locator('.calibre-book').count()) === 3, 'a folder shows its books, with covers')
  check(await p.locator('.calibre-book', { hasText: 'chart' }).locator('text=Can’t be read here (DJVU)').count(), 'a format the reader doesn’t open says so')
  await shot('2-books')
  await p.click('.calibre-more')
  await p.locator('.calibre-book', { hasText: 'The Last Boat' }).waitFor()
  check(!(await p.locator('.calibre-more').count()), 'more books are added below, to the last')
  await p.setViewportSize({ width: 375, height: 740 })
  await p.waitForTimeout(300)
  await shot('3-phone')
  check(await p.evaluate(() => { const d = document.querySelector('.web-import-dialog'); return d.scrollWidth <= d.clientWidth && [...d.querySelectorAll('.import-tabs button')].every((b) => b.scrollWidth <= b.clientWidth) }), 'it fits a phone')
  await p.setViewportSize({ width: 1200, height: 820 })
  await p.click('.calibre-trail button')
  await p.locator('.calibre-folder', { hasText: 'Authors' }).waitFor()
  check(true, 'the path leads back')
  await p.fill('.calibre-search input', 'nothing like it')
  await p.keyboard.press('Enter')
  await p.locator('text=No books match that').waitFor()
  await p.fill('.calibre-search input', 'harbour')
  await p.keyboard.press('Enter')
  await p.waitForSelector('.calibre-book')
  check((await p.locator('.calibre-book').count()) === 1, 'searching finds a book')
  await p.click('[aria-label="Import The Quiet Harbour"]')
  await p.waitForSelector('[aria-label="Open The Quiet Harbour"]')
  await shot('4-imported')
  await p.click('[aria-label="Open The Quiet Harbour"]')
  await p.waitForSelector('.book-bottom', { state: 'attached', timeout: 15000 })
  check((await p.locator('.book-title b').innerText()) === 'The Quiet Harbour', 'an imported book opens in the reader')
  await shot('5-reading')

  slow = 3000
  await p.keyboard.press('Escape')
  await openImport('calibre library')
  check((await tab('Calibre').getAttribute('aria-selected')) === 'true', '⌘K opens the library')
  await p.click('.calibre-folder:has-text("Recently added")')
  await p.click('[aria-label^="Import The Lighthouse"]')
  await tab('Files').click()
  await tab('Calibre').click()
  await p.click('.calibre-folder:has-text("Recently added")')
  await p.waitForSelector('[aria-label^="Importing The Lighthouse"], [aria-label^="Open The Lighthouse"]')
  check(true, 'another tab and back: it’s still importing, not offered again')
  await p.click('.web-import-dialog [aria-label=Close]')
  await p.locator('text=Imported “').first().waitFor()
  check(true, 'closing it lets the download finish, and says so')
  check(!errors.length, `no page errors ${errors.join(' | ')}`)
  console.log('screenshots in', SHOTS)
} catch (e) {
  failed = e
  console.error(e, errors)
  for (const [i, c] of (browser?.contexts() ?? []).entries()) for (const pg of c.pages()) await pg.screenshot({ path: path.join(SHOTS, `failed-${i}.png`) }).catch(() => {})
} finally {
  await browser?.close()
  library.close()
  server.kill('SIGKILL')
  fs.rmSync(DATA, { recursive: true, force: true })
}
process.exit(failed ? 1 : 0)
