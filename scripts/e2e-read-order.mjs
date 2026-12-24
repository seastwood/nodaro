import { chromium } from 'playwright'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * Notes read in order, end to end: the switch, numbers, moving notes, the one page they're read on,
 * changing one note from there, the row under a note, both exports, and a phone.
 *
 *   npm run build && npm run e2e:order [screenshot-dir]
 */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SHOTS = process.argv[2] ?? fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-shots-'))
fs.mkdirSync(SHOTS, { recursive: true })
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-e2e-order-'))
const TOKEN = 'e2e-token-0123456789abcdef'
const PORT = 8881
if (await fetch(`http://127.0.0.1:${PORT}/`).then(() => true, () => false)) throw new Error(`port ${PORT} is in use`)
// (first: if it can't start, no server is left running)
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {})
const server = spawn('node', [path.join(ROOT, 'apps/server/dist/index.js')], {
  env: { ...process.env, NODARO_TOKEN: TOKEN, NODARO_DATA_DIR: DATA, NODARO_PORT: String(PORT), NODARO_HTTPS_PORT: String(PORT + 1), NODARO_WEB_DIR: path.join(ROOT, 'apps/web/dist'), NODARO_BACKUP_INTERVAL_HOURS: '0' },
  stdio: 'ignore',
})
for (let i = 0; i < 50 && !(await fetch(`http://127.0.0.1:${PORT}/`).then(() => true, () => false)); i++) await new Promise((r) => setTimeout(r, 200))
const errors = []
const until = async (fn, what, ms = 6000) => {
  const t = Date.now()
  let last
  while (Date.now() - t < ms) {
    if ((last = await fn()) === true) return console.log(`✓ ${what}`)
    await new Promise((r) => setTimeout(r, 100))
  }
  throw new Error(`check failed: ${what} (${JSON.stringify(last)})`)
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b) || a
let failed = null
try {
  const start = async (viewport, extra = {}) => {
    const ctx = await browser.newContext({ viewport, acceptDownloads: true, ...extra })
    const p = await ctx.newPage()
    p.setDefaultTimeout(6000)
    p.on('pageerror', (e) => errors.push(e.stack || e.message))
    await p.addInitScript(([port, token]) => {
      localStorage.setItem('nodaro.tourSeen', '1')
      localStorage.setItem('nodaro.workspaceShown', JSON.stringify({ v: false }))
      localStorage.setItem('nodaro.settings', JSON.stringify({ serverUrl: `http://127.0.0.1:${port}`, token }))
    }, [PORT, TOKEN])
    await p.goto(`http://127.0.0.1:${PORT}/`)
    await p.waitForSelector('.sync-online', { state: 'attached', timeout: 8000 })
    return p
  }
  const p = await start({ width: 1300, height: 820 })
  const shot = (name, page = p) => page.screenshot({ path: path.join(SHOTS, `${name}.png`) })
  p.on('dialog', (d) => d.accept('My song'))
  await p.keyboard.press('Control+k')
  await p.keyboard.type('new folder')
  await p.waitForTimeout(250)
  await p.keyboard.press('Enter')
  await p.waitForSelector('.list-title:has-text("My song")')
  const add = async (title, text) => {
    await p.click('.list-head button[aria-label="New note"]')
    await p.waitForTimeout(400)
    await p.click('.note-content')
    await p.keyboard.type(title)
    await p.keyboard.press('Enter')
    await p.keyboard.type(text)
    await p.waitForSelector(`.note-row .note-title:has-text("${title}")`)
  }
  const rows = () => p.$$eval('.note-list .note-row .note-title', (els) => els.map((e) => e.textContent.trim().replace(/\s+/g, ' ')))
  await add('Verse', 'First words of the verse')
  await add('Chorus', 'Everyone sings this')
  await until(async () => same(await rows(), ['Chorus', 'Verse']), 'new notes go on top of an ordinary folder')
  const more = async (label) => {
    await p.click('.list-head button[aria-label="More"]')
    await p.click(`.menu.floating button:has-text("${label}")`)
  }
  await more('Read in order')
  await until(async () => same(await rows(), ['1 Chorus', '2 Verse']), 'the switch numbers them, in the order they were in')
  await add('Bridge', 'A quiet part')
  await until(async () => same(await rows(), ['1 Chorus', '2 Verse', '3 Bridge']), 'a new note goes to the end')
  const act = async (title, label) => {
    const row = p.locator('.note-row', { hasText: title }).first()
    await row.hover()
    await row.locator('.row-more').click()
    await p.click(`.menu.floating button:has-text("${label}")`)
  }
  await act('Verse', 'Move up')
  await until(async () => same(await rows(), ['1 Verse', '2 Chorus', '3 Bridge']), 'Move up')
  await p.locator('.note-row', { hasText: 'Bridge' }).dragTo(p.locator('.note-row', { hasText: 'Chorus' }))
  await until(async () => same(await rows(), ['1 Verse', '2 Bridge', '3 Chorus']), 'dragging one onto another puts it in front')
  await act('Verse', 'New note after this')
  await p.waitForTimeout(400)
  await p.click('.note-content')
  await p.keyboard.type('Verse two')
  await until(async () => same(await rows(), ['1 Verse', '2 Verse two', '3 Bridge', '4 Chorus']), 'a note put in between')
  await until(async () => same(await p.$$eval('.order-nav button', (b) => b.map((x) => x.textContent.trim())), ['Verse', '2 of 4', 'Bridge']), 'the row under the note')
  await shot('list')
  await p.click('.order-nav-next')
  await until(async () => (await p.textContent('.note-content')).startsWith('Bridge'), 'on to the next note')

  await p.click('.order-read')
  const titles = () => p.$$eval('.rt-page section h3', (h) => h.map((x) => x.textContent.trim()))
  await until(async () => same(await titles(), ['Verse', 'Verse two', 'Bridge', 'Chorus']), 'one page, in order')
  await until(async () => (await p.textContent('.rt-page')).includes('Everyone sings this'), 'with their text')
  await p.click('.read-through button[aria-label="Contents"]')
  await shot('page')
  const download = async (label) => {
    await p.click('.read-through button[aria-label="Export as one document"]')
    const [d] = await Promise.all([p.waitForEvent('download'), p.click(`.menu.floating button:has-text("${label}")`)])
    return fs.readFileSync(await d.path(), 'utf8')
  }
  const md = await download('Markdown')
  await until(async () => same(md.trim(), '# My song\n\n## Verse\n\nFirst words of the verse\n\n## Verse two\n\n## Bridge\n\nA quiet part\n\n## Chorus\n\nEveryone sings this'), 'one Markdown document')
  await p.click('.read-through button[aria-label="Export as one document"]')
  await p.click('.menu.floating button:has-text("Print")')
  await until(async () => same(await p.evaluate(() => [...document.querySelectorAll('iframe')].flatMap((f) => [...(f.contentDocument?.querySelectorAll('.whole, .title') ?? [])].map((x) => x.textContent))), ['My song', 'Verse', 'Verse two', 'Bridge', 'Chorus']), 'one document to print')
  await p.click('.read-through button[aria-label="Edit “Bridge”"]')
  await until(async () => (await p.locator('.read-through').count()) === 0 && (await p.textContent('.note-content')).startsWith('Bridge'), 'the pencil opens that note')

  // a part, with a note in it, through the list's own menu; and a phone
  const phone = await start({ width: 390, height: 780 }, { hasTouch: true, isMobile: true })
  await phone.waitForTimeout(1500)
  await phone.keyboard.press('Control+k')
  await phone.keyboard.type('read as one page my song')
  await phone.waitForTimeout(300)
  await phone.keyboard.press('Enter')
  await until(async () => (await phone.textContent('.rt-page').catch(() => '')).includes('Everyone sings this'), 'a phone reads it too')
  await until(async () => (await phone.evaluate(() => document.querySelector('.rt-page').scrollWidth <= innerWidth)) === true, 'and it fits')
  await shot('phone', phone)
  await more('Read in order')
  await until(async () => (await p.locator('.order-number').count()) === 0, 'switched off: no numbers')
  await until(async () => (await phone.locator('.read-through').count()) === 1, 'a page being read stays open')
  if (errors.length) throw new Error(`page errors:\n${errors.join('\n')}`)
  console.log(`\nAll good. Screenshots: ${SHOTS}`)
} catch (e) {
  failed = e
  console.error(e)
  for (const c of browser.contexts()) for (const [i, pg] of c.pages().entries()) await pg.screenshot({ path: path.join(SHOTS, `failed-${i}.png`) }).catch(() => {})
  console.error('Screenshots:', SHOTS, errors)
} finally {
  await browser.close()
  server.kill()
  fs.rmSync(DATA, { recursive: true, force: true })
}
process.exit(failed ? 1 : 0)
