import { chromium } from 'playwright'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

/**
 * Your own newspaper, end to end: the real server, a small news site of its own, and a browser. Adds the site in
 * Settings, makes a paper, reads it in the book reader, and downloads it as KOReader would.
 *
 *   npm run build && npm run e2e:newspaper [screenshot-dir]
 */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SHOTS = process.argv[2] ?? fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-shots-'))
fs.mkdirSync(SHOTS, { recursive: true })
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-e2e-newspaper-'))
const TOKEN = 'e2e-token-0123456789abcdef'
const PORT = 8967
if (await fetch(`http://127.0.0.1:${PORT}/`).then(() => true, () => false)) throw new Error(`port ${PORT} is in use`)

const STORIES = ['Ferry runs late, nobody minds', 'Lighthouse gets a new lamp', 'Gulls & chips: a truce']
const picture = fs.readFileSync(path.join(ROOT, 'apps/web/public/icon-512.png'))
const site = http.createServer((req, res) => {
  const at = `http://127.0.0.1:${site.address().port}`
  if (req.url === '/') return res.writeHead(200, { 'Content-Type': 'text/html' }).end('<head><link rel="alternate" type="application/rss+xml" href="/feed.xml"></head>')
  if (req.url === '/feed.xml')
    return res.writeHead(200, { 'Content-Type': 'application/rss+xml' }).end(`<rss version="2.0"><channel><title>The Harbour Post</title><language>en</language>${STORIES.map((s, i) => `<item><title>${s.replace('&', '&amp;')}</title><link>${at}/s/${i}</link><pubDate>${new Date(Date.now() - i * 3600e3).toUTCString()}</pubDate><description>In short.</description></item>`).join('')}</channel></rss>`)
  if (req.url === '/pic.png') return res.writeHead(200, { 'Content-Type': 'image/png' }).end(picture)
  const n = /^\/s\/(\d)$/.exec(req.url)?.[1]
  if (!n) return res.writeHead(404).end()
  res.writeHead(200, { 'Content-Type': 'text/html' }).end(`<nav>Menu</nav><article><h1>${STORIES[n]}</h1><p>${'The boats came in one by one, and the quay filled up with crates. '.repeat(9)}</p><img src="/pic.png" alt="A boat"><p>${'By noon it was quiet again, but for the gulls. '.repeat(12)}</p></article>`)
})
await new Promise((r) => site.listen(0, '127.0.0.1', r))
const SITE = `127.0.0.1:${site.address().port}`

const server = spawn('node', [path.join(ROOT, 'apps/server/dist/index.js')], {
  env: { ...process.env, NODARO_TOKEN: TOKEN, NODARO_DATA_DIR: DATA, NODARO_PORT: String(PORT), NODARO_HTTPS_PORT: String(PORT + 1), NODARO_SHARE_PORT: '0', NODARO_WEB_DIR: path.join(ROOT, 'apps/web/dist'), NODARO_BACKUP_INTERVAL_HOURS: '0' },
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
  const p = await (await browser.newContext({ viewport: { width: 1200, height: 820 } })).newPage()
  p.setDefaultTimeout(8000)
  p.on('pageerror', (e) => errors.push(e.stack || e.message))
  await p.addInitScript(([port, token]) => {
    localStorage.setItem('nodaro.tourSeen', '1')
    localStorage.setItem('nodaro.workspaceShown', JSON.stringify({ v: false }))
    localStorage.setItem('nodaro.settings', JSON.stringify({ serverUrl: `http://127.0.0.1:${port}`, token }))
  }, [PORT, TOKEN])
  await p.goto(`http://127.0.0.1:${PORT}/`)
  await p.waitForSelector('.sync-online', { timeout: 15000 })
  await p.keyboard.press('Control+k')
  await p.keyboard.type('newspaper')
  await p.waitForTimeout(300)
  await p.keyboard.press('Enter')
  const s = p.locator('.newspaper')
  await s.locator('input[inputmode=url]').fill(`http://${SITE}`)
  await s.locator('button[type=submit]').click()
  await s.locator('.newspaper-feeds li', { hasText: 'The Harbour Post' }).waitFor()
  check(true, 'a website is enough to find its feed')
  await s.getByText('Choose from popular feeds').click()
  await s.getByText('World · BBC', { exact: false }).waitFor()
  await s.getByText('Choose from popular feeds').click()
  p.once('dialog', dialog => dialog.accept('Weekend'))
  await s.getByText('New newspaper', { exact: true }).click()
  await s.getByText('Remove newspaper').waitFor()
  check(await s.locator('.newspaper-feeds li').count() === 0, 'a new paper starts with no feeds')
  await s.locator('input[inputmode=url]').fill(`http://${SITE}`)
  await s.locator('button[type=submit]').click()
  const kind = s.locator('select[aria-label^="Article type"]')
  await kind.selectOption('Analysis')
  const picker = s.locator('select[aria-label="Newspaper"]')
  await picker.selectOption('first')
  await s.getByText('Remove newspaper').waitFor({ state: 'hidden' })
  check(await kind.inputValue() === 'Reporting', 'the same feed can have a different label in another paper')
  await picker.selectOption({ index: 1 })
  await s.getByText('Remove newspaper').waitFor()
  check(await kind.inputValue() === 'Analysis', 'the label is saved')
  await s.getByText('Read on Kindle with KOReader').click()
  check((await s.locator('.full-address code').textContent()).endsWith('/papers/' + await picker.inputValue()), 'the paper has its own catalog address')
  await s.getByText('Read on Kindle with KOReader').click()
  await picker.selectOption('first')
  await s.getByText('Remove newspaper').waitFor({ state: 'hidden' })
  await s.locator('input[inputmode=url]').fill(`http://${SITE}/nothing`)
  await s.locator('button[type=submit]').click()
  await s.locator('[role=alert]').waitFor()
  check(/Couldn’t open/.test(await s.locator('[role=alert]').textContent()), 'an address without one says so')
  await s.locator('label.check', { hasText: 'Make one by itself' }).locator('input').check()
  await s.locator('.newspaper-days button').first().waitFor()
  await p.waitForTimeout(400)
  await s.scrollIntoViewIfNeeded()
  await p.screenshot({ path: path.join(SHOTS, '1-settings.png') })
  await p.setViewportSize({ width: 375, height: 740 })
  await p.waitForTimeout(300)
  check(await s.evaluate((el) => [...el.querySelectorAll('*')].every((x) => x.hidden || x.getBoundingClientRect().right <= innerWidth + 1)), 'nothing is cut off on a phone')
  await s.locator('.newspaper-feeds').scrollIntoViewIfNeeded()
  await p.screenshot({ path: path.join(SHOTS, '2-phone.png') })
  await p.setViewportSize({ width: 1200, height: 820 })

  // a page to read later: from the clipper's panel, and from Import
  const clip = await browser.newPage({ viewport: { width: 320, height: 420 } })
  clip.on('pageerror', (e) => errors.push(e.stack || e.message))
  await clip.addInitScript(([server, key]) => {
    globalThis.chrome = {
      storage: { local: { get: async () => ({ server, key }), set: async () => {} } },
      runtime: { getURL: (x) => x, openOptionsPage() {} },
      tabs: { query: async () => [{ id: 1, url: 'https://93.184.216.34/ferries', title: 'All about ferries' }] },
      scripting: { executeScript: async () => [{ result: { hasSelection: false } }] },
    }
  }, [`http://127.0.0.1:${PORT}`, TOKEN])
  await clip.goto(pathToFileURL(path.join(ROOT, 'extensions/clipper/popup.html')).href)
  await clip.getByText('Add to my newspaper').click()
  await clip.locator('#status.ok', { hasText: 'next “My Newspaper”' }).waitFor()
  await clip.screenshot({ path: path.join(SHOTS, '2b-clipper.png') })
  await clip.close()
  check(true, 'the clipper adds a page to the newspaper')
  const q = await p.context().newPage()
  q.setDefaultTimeout(8000)
  q.on('pageerror', (e) => errors.push(e.stack || e.message))
  await q.setViewportSize({ width: 375, height: 740 })
  await q.goto(`http://127.0.0.1:${PORT}/#clip=${encodeURIComponent('https://93.184.216.34/lamps')}`)
  const add = q.locator('.web-import-dialog button', { hasText: 'Add to my newspaper' })
  await add.waitFor()
  await q.waitForTimeout(400)
  await q.screenshot({ path: path.join(SHOTS, '2c-import.png') })
  await add.click()
  await q.locator('.web-import-dialog [role=status]', { hasText: 'Added to your newspaper' }).waitFor()
  await q.close()
  check(true, 'so does Import, without making a note')
  const picker2 = s.locator('select[aria-label="Newspaper"]')
  await picker2.selectOption({ index: 1 })
  await s.getByText('Remove newspaper').waitFor()
  await picker2.selectOption('first')
  await s.getByText('Remove newspaper').waitFor({ state: 'hidden' })
  const waiting = s.locator('ul[aria-label="Saved pages"] li')
  check((await waiting.allTextContents()).join().includes('All about ferries') && (await waiting.count()) === 2, 'both wait in Settings')
  await waiting.first().scrollIntoViewIfNeeded()
  await p.screenshot({ path: path.join(SHOTS, '2d-saved.png') })
  await waiting.first().locator('button').click()
  await waiting.nth(1).waitFor({ state: 'detached' })
  await waiting.first().locator('button').click()
  await waiting.first().waitFor({ state: 'detached' })
  check(true, 'and can be taken out')

  await s.locator('button', { hasText: 'Make one now' }).click()
  await p.locator('.toast button', { hasText: 'Read' }).click({ timeout: 20000 })
  check(true, 'a newspaper is made')
  if (await p.locator('[aria-label="Close settings"]:visible').count()) await p.locator('[aria-label="Close settings"]').click()
  await p.waitForTimeout(800)
  await p.screenshot({ path: path.join(SHOTS, '3-note.png') })
  const open = p.locator('button:visible', { hasText: /^\s*(Read|Start reading|Open)/ }).first()
  if (!(await p.locator('foliate-view').count())) await open.click()
  await p.locator('foliate-view').waitFor({ state: 'attached' })
  const words = () => p.evaluate(() => document.querySelector('foliate-view')?.lastLocation?.range?.toString() ?? '')
  for (let i = 0; i < 40 && !(await words()); i++) await p.waitForTimeout(200)
  check(/Lighthouse gets a new lamp/.test(await words()), 'the front page lists the articles')
  await p.screenshot({ path: path.join(SHOTS, '4-front.png') })
  for (let i = 0; i < 4 && !/By noon it was quiet/.test(await words()); i++) {
    await p.keyboard.press('ArrowRight')
    await p.waitForTimeout(600)
  }
  check(/By noon it was quiet/.test(await words()), 'then come the whole articles')
  await p.screenshot({ path: path.join(SHOTS, '5-article.png') })

  // on an e-reader
  await p.evaluate(() => window.dispatchEvent(new CustomEvent('nodaro:settings', { detail: 'data' })))
  const ko = p.locator('section', { has: p.locator('h3', { hasText: /^KOReader$/ }) })
  await ko.locator('button', { hasText: 'Turn on' }).click()
  await ko.locator('text=Shown only now').waitFor()
  const password = await ko.locator('input').nth(1).inputValue()
  const get = (u) => fetch(u, { headers: { Authorization: `Basic ${Buffer.from(`nodaro:${password}`).toString('base64')}` } })
  const catalog = `http://127.0.0.1:${PORT}/koreader/opds`
  check((await get(catalog)).status === 404, 'books can’t be downloaded until you say so')
  await ko.locator('label.check input').click()
  await ko.locator('.full-address code', { hasText: `${catalog}/papers` }).waitFor()
  await ko.scrollIntoViewIfNeeded()
  await p.screenshot({ path: path.join(SHOTS, '6-koreader.png') })
  const href = /rel="http:\/\/opds-spec.org\/acquisition" href="([^"]+)"/.exec(await (await get(`${catalog}/papers`)).text())?.[1]
  const file = Buffer.from(await (await get(new URL(href, catalog))).arrayBuffer())
  check(file.subarray(30, 58).toString() === 'mimetypeapplication/epub+zip', 'the e-reader downloads the newspaper')
  if (process.env.KEEP_EPUB) fs.writeFileSync(process.env.KEEP_EPUB, file)
  check(!errors.length, `no page errors ${errors.join(' | ')}`)
  console.log('screenshots in', SHOTS)
} catch (e) {
  failed = e
  console.error(e, errors)
  for (const [i, c] of (browser?.contexts() ?? []).entries()) for (const pg of c.pages()) await pg.screenshot({ path: path.join(SHOTS, `failed-${i}.png`) }).catch(() => {})
} finally {
  await browser?.close()
  server.kill('SIGKILL')
  site.close()
  fs.rmSync(DATA, { recursive: true, force: true })
}
process.exit(failed ? 1 : 0)
