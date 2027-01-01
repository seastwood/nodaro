import { chromium } from 'playwright'
import { spawn } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { epub } from './e2e-book-file.mjs'

/**
 * Reading progress with KOReader, end to end: the real server, the reader in a browser, and a
 * stand-in for KOReader that asks what its Progress sync asks. Covers turning it on in Settings, both ways.
 *
 *   npm run build && npm run e2e:koreader [screenshot-dir]
 */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SHOTS = process.argv[2] ?? fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-shots-'))
fs.mkdirSync(SHOTS, { recursive: true })
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-e2e-koreader-'))
const TOKEN = 'e2e-token-0123456789abcdef'
const PORT = 8961
if (await fetch(`http://127.0.0.1:${PORT}/`).then(() => true, () => false)) throw new Error(`port ${PORT} is in use`)
const md5 = (b) => crypto.createHash('md5').update(b).digest('hex')
const BOOK = md5(Buffer.concat([0, ...Array.from({ length: 11 }, (_, i) => 1024 * 4 ** i)].map((o) => epub.subarray(o, o + 1024))))

const server = spawn('node', [path.join(ROOT, 'apps/server/dist/index.js')], {
  env: { ...process.env, NODARO_TOKEN: TOKEN, NODARO_DATA_DIR: DATA, NODARO_PORT: String(PORT), NODARO_HTTPS_PORT: String(PORT + 1), NODARO_SHARE_PORT: '0', NODARO_WEB_DIR: path.join(ROOT, 'apps/web/dist'), NODARO_BACKUP_INTERVAL_HOURS: '0' },
  stdio: 'ignore',
})
const errors = []
const check = (ok, what) => {
  if (!ok) throw new Error(`check failed: ${what}`)
  console.log(`✓ ${what}`)
}
const until = async (fn, what) => {
  for (let i = 0; i < 60; i++) {
    if (await fn()) return console.log(`✓ ${what}`)
    await new Promise((r) => setTimeout(r, 200))
  }
  throw new Error(`check failed: ${what}`)
}
let password = ''
const ko = async (method, url, body) => (await fetch(`http://127.0.0.1:${PORT}/koreader${url}`, { method, headers: { 'x-auth-user': 'nodaro', 'x-auth-key': md5(password) }, body: body && JSON.stringify(body) })).json()
const push = (progress, percentage, document = BOOK) => ko('PUT', '/syncs/progress', { document, progress, percentage, device: 'KindlePaperWhite5', device_id: 'K1' })
let failed = null
let browser
try {
  for (let i = 0; i < 50 && !(await fetch(`http://127.0.0.1:${PORT}/`).then(() => true, () => false)); i++) await new Promise((r) => setTimeout(r, 200))
  browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {})
  const ctx = await browser.newContext({ viewport: { width: 1200, height: 820 } })
  const p = await ctx.newPage()
  p.setDefaultTimeout(6000)
  p.on('pageerror', (e) => errors.push(e.stack || e.message))
  await p.addInitScript(([port, token]) => {
    localStorage.setItem('nodaro.tourSeen', '1')
    localStorage.setItem('nodaro.workspaceShown', JSON.stringify({ v: false }))
    localStorage.setItem('nodaro.settings', JSON.stringify({ serverUrl: `http://127.0.0.1:${port}`, token }))
  }, [PORT, TOKEN])
  await p.goto(`http://127.0.0.1:${PORT}/`)
  await p.waitForSelector('.sync-online', { timeout: 15000 })
  const command = async (words) => {
    await p.keyboard.press('Control+k')
    await p.keyboard.type(words)
    await p.waitForTimeout(300)
    await p.keyboard.press('Enter')
  }
  /** the words at the top of the page shown */
  const top = () => p.evaluate(() => {
    const v = document.querySelector('foliate-view')
    return v?.lastLocation?.range?.toString().replace(/\s+/g, ' ').trim().slice(0, 60) ?? ''
  })

  await command('import')
  await p.waitForSelector('.web-import-dialog')
  await p.locator('.web-import-dialog input[type=file]').first().setInputFiles({ name: 'harbour.epub', mimeType: '', buffer: epub })
  await p.locator('.book-bottom').waitFor({ state: 'attached', timeout: 15000 })
  await until(async () => (await top()).length > 0, 'the book is open')

  const settings = async () => {
    await p.evaluate(() => window.dispatchEvent(new CustomEvent('nodaro:settings', { detail: 'data' })))
    const s = p.locator('section', { has: p.locator('h3', { hasText: /^KOReader$/ }) })
    await s.scrollIntoViewIfNeeded()
    return s
  }
  let s = await settings()
  await s.locator('button', { hasText: 'Turn on' }).click()
  await s.locator('text=Shown only now').waitFor()
  const address = s.getByRole('group', { name: 'Custom sync server' }).locator('code')
  check((await address.textContent()) === `http://127.0.0.1:${PORT}/koreader`, 'Settings gives the address')
  password = await s.locator('input').nth(1).inputValue()
  check((await ko('GET', '/users/auth')).authorized === 'OK', 'KOReader logs in with the password shown')
  await s.scrollIntoViewIfNeeded()
  await p.screenshot({ path: path.join(SHOTS, '1-on.png') })
  await p.setViewportSize({ width: 375, height: 740 })
  await s.getByLabel('Also download my books and newspapers there').click() // (ticked once the server says so)
  await s.getByRole('group', { name: 'Only newspapers' }).waitFor()
  const cut = await s.locator('.full-address code').evaluateAll((all) => all.filter((e) => e.scrollWidth > e.clientWidth + 1 || e.getBoundingClientRect().right > innerWidth).length)
  check((await s.locator('.full-address').count()) === 3 && cut === 0, 'on a phone the three addresses are shown whole')
  await s.getByRole('group', { name: 'Only newspapers' }).scrollIntoViewIfNeeded()
  await p.screenshot({ path: path.join(SHOTS, '2-phone.png') })
  await p.setViewportSize({ width: 1200, height: 820 })
  await p.locator('[aria-label="Close"]:visible, [aria-label="Close settings"]:visible').first().click()

  // read on the Kindle, while the book is open here
  await push('/body/DocFragment[3]/body/p[13]/text().4', 0.62)
  await until(async () => /3\.12 /.test(await p.evaluate(() => document.querySelector('foliate-view')?.lastLocation?.range?.toString() ?? '')), 'the open book goes to the page the Kindle is at')
  await p.screenshot({ path: path.join(SHOTS, '3-reader.png') })

  // read on here, then asked by the Kindle
  await p.waitForTimeout(600)
  for (let i = 0; i < 2; i++) {
    await p.keyboard.press('ArrowRight')
    await p.waitForTimeout(500)
  }
  const now = await top()
  await until(async () => (await ko('GET', `/syncs/progress/${BOOK}`)).device_id === 'nodaro', 'the Kindle hears that you read on here')
  const got = await ko('GET', `/syncs/progress/${BOOK}`)
  console.log('  here:', now, '| Kindle gets:', got.progress, got.percentage, got.device)
  const n = /DocFragment\[(\d)\]\/body\/p\[(\d+)\]\.0$/.exec(got.progress)
  check(n && now.startsWith(`${n[1]}.${n[2] - 1} `), 'at the paragraph at the top of the page')

  // only how far it is (another edition): offered, as a page was just turned
  await push('/body/DocFragment[9]/body/p.0', 0.1)
  await p.locator('.book-pill', { hasText: 'You were at 10% on your Kindle' }).waitFor()
  await p.locator('.book-pill button', { hasText: 'Go there' }).click()
  await until(async () => /1\.\d+ /.test(await p.evaluate(() => document.querySelector('foliate-view')?.lastLocation?.range?.toString() ?? '')), 'a place that’s only a percentage can be gone to')

  await push('/body/DocFragment[2]/body/p[3]/text().0', 0.3, 'another0copy')
  s = await settings()
  await s.locator('select').first().waitFor()
  await s.locator('select').first().selectOption({ label: 'The Quiet Harbour · Ada Writer' })
  await until(async () => (await s.locator('select').first().inputValue()) !== '', 'another copy is matched by choosing the book')
  await s.scrollIntoViewIfNeeded()
  await s.locator('select').last().scrollIntoViewIfNeeded()
  await p.screenshot({ path: path.join(SHOTS, '4-books.png') })
  await p.locator('[aria-label="Close"]:visible, [aria-label="Close settings"]:visible').first().click()

  // a copy the Kindle only asked about
  check((await ko('GET', '/syncs/progress/onlyasked')).percentage === undefined, 'an unknown copy gets nothing')
  s = await settings()
  const row = s.locator('label', { hasText: 'didn’t know which book it is' })
  await row.locator('select').selectOption({ label: 'The Quiet Harbour · Ada Writer' })
  await s.locator('text=Now pull again in KOReader').waitFor()
  await until(async () => (await ko('GET', '/syncs/progress/onlyasked')).percentage > 0, 'Settings lists it with the reason, and once matched it gets a place')
  await p.screenshot({ path: path.join(SHOTS, '5-asked.png') })
  check(!errors.length, `no page errors ${errors.join(' | ')}`)
  console.log('screenshots in', SHOTS)
} catch (e) {
  failed = e
  console.error(e, errors)
  for (const [i, c] of (browser?.contexts() ?? []).entries()) for (const pg of c.pages()) await pg.screenshot({ path: path.join(SHOTS, `failed-${i}.png`) }).catch(() => {})
} finally {
  await browser?.close()
  server.kill('SIGKILL')
  fs.rmSync(DATA, { recursive: true, force: true })
}
process.exit(failed ? 1 : 0)
