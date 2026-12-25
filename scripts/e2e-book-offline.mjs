import { chromium } from 'playwright'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { epub } from './e2e-book-file.mjs'

/**
 * Books without a connection, and books that don't open: a folder kept offline gets a book added on
 * another device by itself, and it opens with no server; a download that hangs, or a chapter
 * that fails as it loads, never leaves the reader at its spinner.
 *
 *   npm run build && npm run e2e:book-offline [screenshot-dir]
 */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SHOTS = process.argv[2] ?? fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-shots-'))
fs.mkdirSync(SHOTS, { recursive: true })
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-e2e-book-offline-'))
const TOKEN = 'e2e-token-0123456789abcdef'
const PORT = 8895
if (await fetch(`http://127.0.0.1:${PORT}/`).then(() => true, () => false)) throw new Error(`port ${PORT} is in use`)
const server = spawn('node', [path.join(ROOT, 'apps/server/dist/index.js')], {
  env: { ...process.env, NODARO_TOKEN: TOKEN, NODARO_DATA_DIR: DATA, NODARO_PORT: String(PORT), NODARO_HTTPS_PORT: String(PORT + 1), NODARO_WEB_DIR: path.join(ROOT, 'apps/web/dist'), NODARO_BACKUP_INTERVAL_HOURS: '0' },
  stdio: 'ignore',
})
let browser = null
let failed = null
const until = async (fn, what, ms = 10000) => {
  const t = Date.now()
  while (Date.now() - t < ms) {
    if (await fn()) return console.log(`✓ ${what}`)
    await new Promise((r) => setTimeout(r, 100))
  }
  throw new Error(`check failed: ${what}`)
}
try {
  for (let i = 0; i < 50 && !(await fetch(`http://127.0.0.1:${PORT}/`).then(() => true, () => false)); i++) await new Promise((r) => setTimeout(r, 200))
  browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {})
  const device = async (serviceWorkers = 'block') => {
    const p = await (await browser.newContext({ viewport: { width: 1300, height: 820 }, serviceWorkers })).newPage()
    p.setDefaultTimeout(10000)
    await p.addInitScript(([port, token]) => {
      localStorage.setItem('nodaro.tourSeen', '1')
      localStorage.setItem('nodaro.workspaceShown', JSON.stringify({ v: false }))
      localStorage.setItem('nodaro.settings', JSON.stringify({ serverUrl: `http://127.0.0.1:${port}`, token }))
    }, [PORT, TOKEN])
    await p.goto(`http://127.0.0.1:${PORT}/`)
    await p.waitForSelector('.sync-online')
    return p
  }
  const command = async (p, words) => {
    await p.keyboard.press('Control+k')
    await p.keyboard.type(words)
    await p.waitForTimeout(300)
    await p.keyboard.press('Enter')
  }
  const blobs = (p) => p.evaluate(() => new Promise((ok) => {
    const r = indexedDB.open('nodaro-meta')
    r.onsuccess = () => {
      const q = r.result.transaction('blobs').objectStore('blobs').getAllKeys()
      q.onsuccess = () => (r.result.close(), ok(q.result))
    }
  }))
  const readingBook = (p) => p.locator('.book-bottom').count()

  // the second device keeps a folder offline; the first then adds a book to it
  const a = await device()
  // (the app itself comes from its service worker then)
  const b = await device('allow')
  await b.evaluate(() => navigator.serviceWorker.ready.then(() => undefined))
  const folder = b.locator('.sidebar').getByText('Nodaro Setup', { exact: true }).first()
  await folder.waitFor()
  await folder.click()
  await command(b, 'keep this folder offline')
  await until(() => b.evaluate(() => JSON.parse(localStorage.getItem('nodaro.offlineFolders') ?? '[]').length === 1), 'a folder is kept offline')
  await b.waitForTimeout(1500)
  const before = (await blobs(b)).length
  await a.locator('.sidebar').getByText('Nodaro Setup', { exact: true }).first().click()
  await command(a, 'import')
  const input = a.locator('[role=dialog] input[type=file]:not([accept]), .dialog input[type=file]:not([accept])').first()
  await input.waitFor({ state: 'attached' })
  await input.setInputFiles({ name: 'harbour.epub', mimeType: '', buffer: epub })
  await until(() => readingBook(a), 'a book is imported on another device')
  await until(async () => (await blobs(b)).length > before, 'and downloads here by itself, without being opened', 30000)

  // no server at all
  await b.context().setOffline(true)
  await b.getByText('The Quiet Harbour', { exact: true }).first().click()
  await b.locator('.file-actions button', { hasText: /Continue reading|Read/ }).click()
  await until(() => readingBook(b), 'it opens with no connection')
  await b.screenshot({ path: path.join(SHOTS, '1-offline.png') })

  // a third device, where the download hangs
  const c = await device()
  let hang = true
  await c.route('**/api/attachments/*', (r) => (hang ? undefined : r.continue()))
  await c.clock.install()
  await c.locator('.sidebar').getByText('Nodaro Setup', { exact: true }).first().click()
  await c.getByText('The Quiet Harbour', { exact: true }).first().click()
  await c.locator('.file-actions button', { hasText: /Continue reading|Read/ }).click()
  await until(() => c.locator('.book-message .spin').count(), 'a download that hangs shows the spinner')
  await c.clock.runFor(45_000)
  await until(() => c.locator('.book-message[role=alert]').count(), 'but not for good')
  await c.screenshot({ path: path.join(SHOTS, '2-hung.png') })
  hang = false
  await c.click('.book-message button:has-text("Try again")')
  await c.clock.resume()
  await until(() => readingBook(c), 'and trying again opens the book')

  // the chapter fails as it's laid out, once (its place is found another way) and twice (the start of the book)
  const at = () => c.evaluate(() => document.querySelector('foliate-view')?.lastLocation?.fraction ?? -1)
  await c.evaluate(() => document.querySelector('foliate-view').goToFraction(0.6))
  await c.waitForTimeout(500)
  await c.keyboard.press('PageDown')
  await c.waitForTimeout(3500)
  const place = await at()
  for (const [times, right, what] of [[1, (f) => Math.abs(f - place) < 0.06, 'a chapter that fails once opens at the place all the same'], [2, (f) => f >= 0 && f < 0.1, 'one that keeps failing gives the start of the book']]) {
    await c.evaluate(() => document.querySelector('[aria-label="Back to the note"]').click())
    await until(async () => !(await c.locator('.book-reader').count()), 'the book closes')
    await c.evaluate((n) => {
      const real = Range.prototype.selectNodeContents
      Range.prototype.selectNodeContents = function (node) {
        // (only the chapter's own: it's in another document)
        if (n && node.ownerDocument !== document && node.localName === 'body') {
          n--
          throw new Error('made to fail')
        }
        return real.call(this, node)
      }
    }, times)
    await c.locator('.file-actions button', { hasText: /Continue reading|Read/ }).click()
    await until(async () => (await readingBook(c)) && right(await at()), what)
  }
  await c.screenshot({ path: path.join(SHOTS, '3-after-failing.png') })
  console.log('screenshots in', SHOTS)
} catch (e) {
  failed = e
  console.error(e)
  for (const [i, x] of (browser?.contexts() ?? []).entries()) for (const pg of x.pages()) await pg.screenshot({ path: path.join(SHOTS, `failed-${i}.png`) }).catch(() => {})
} finally {
  await browser?.close()
  server.kill('SIGKILL')
  fs.rmSync(DATA, { recursive: true, force: true })
}
process.exit(failed ? 1 : 0)
