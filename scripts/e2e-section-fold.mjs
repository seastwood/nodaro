import { chromium } from 'playwright'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * Folding a section by the arrow beside its heading: by click and by tap, and what opens it again.
 *
 *   npm run build && npm run e2e:section-fold [screenshot-dir]
 */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SHOTS = process.argv[2] ?? fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-shots-'))
fs.mkdirSync(SHOTS, { recursive: true })
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-e2e-fold-'))
const TOKEN = 'e2e-token-0123456789abcdef'
const PORT = 8976
if (await fetch(`http://127.0.0.1:${PORT}/`).then(() => true, () => false)) throw new Error(`port ${PORT} is in use`)
const server = spawn('node', [path.join(ROOT, 'apps/server/dist/index.js')], {
  env: { ...process.env, NODARO_TOKEN: TOKEN, NODARO_DATA_DIR: DATA, NODARO_PORT: String(PORT), NODARO_HTTPS_PORT: String(PORT + 1), NODARO_SHARE_PORT: '0', NODARO_WEB_DIR: path.join(ROOT, 'apps/web/dist'), NODARO_BACKUP_INTERVAL_HOURS: '0' },
  stdio: 'ignore',
})
let browser
let failed = null
const errors = []
const check = (ok, what) => {
  if (!ok) throw new Error(`check failed: ${what}`)
  console.log(`✓ ${what}`)
}
const open = async (o) => {
  const p = await (await browser.newContext(o)).newPage()
  p.setDefaultTimeout(6000)
  p.on('pageerror', (e) => errors.push(e.stack || e.message))
  await p.addInitScript(([port, token]) => {
    localStorage.setItem('nodaro.tourSeen', '1')
    localStorage.setItem('nodaro.workspaceShown', JSON.stringify({ v: false }))
    localStorage.setItem('nodaro.settings', JSON.stringify({ serverUrl: `http://127.0.0.1:${port}`, token }))
  }, [PORT, TOKEN])
  await p.goto(`http://127.0.0.1:${PORT}/`)
  return p
}
/** the lines you can see */
const seen = (p) => p.evaluate(() => [...document.querySelector('.note-content').children].filter((el) => el.getClientRects().length && el.textContent).map((el) => el.textContent))
const is = async (p, want, what) => {
  const t = Date.now()
  let now
  do {
    now = JSON.stringify(await seen(p))
    if (now === JSON.stringify(want)) return console.log(`✓ ${what}`)
    await p.waitForTimeout(80)
  } while (Date.now() - t < 5000)
  throw new Error(`check failed: ${what}: ${now}`)
}
try {
  for (let i = 0; i < 50 && !(await fetch(`http://127.0.0.1:${PORT}/`).then(() => true, () => false)); i++) await new Promise((r) => setTimeout(r, 200))
  browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {})
  const p = await open({ viewport: { width: 1300, height: 900 } })
  await p.waitForSelector('.sync-online', { timeout: 8000 })
  await p.click('.list-head button[aria-label="New note"]')
  await p.waitForTimeout(400)
  await p.click('.note-content')
  const all = ['Trip', 'intro', 'Tools', 'saw', 'Small', 'nail', 'Steps', 'cut']
  for (const [i, line] of ['# Trip', 'intro', '## Tools', 'saw', '### Small', 'nail', '## Steps', 'cut'].entries()) {
    if (i) await p.keyboard.press('Enter')
    await p.keyboard.type(line, { delay: 5 })
  }
  await is(p, all, 'a note with headings')
  const arrow = (on, name) => on.locator('.note-content > .sec-head', { hasText: name }).locator('.sec-fold')
  check((await p.locator('.sec-fold').count()) === 3, 'an arrow beside each heading, not the title')
  await p.screenshot({ path: path.join(SHOTS, 'open.png') })
  const folded = ['Trip', 'intro', 'Tools', 'Steps', 'cut']
  await arrow(p, 'Tools').click()
  await is(p, folded, 'folded, up to the next heading of its size')
  await p.screenshot({ path: path.join(SHOTS, 'folded.png') })

  // --- the keys
  await p.locator('.note-content h2', { hasText: 'Tools' }).click()
  await p.keyboard.press('End')
  await p.keyboard.type('!')
  await is(p, ['Trip', 'intro', 'Tools!', 'Steps', 'cut'], 'typing in its heading keeps it folded')
  await p.keyboard.press('Backspace')
  await p.keyboard.press('ArrowDown')
  await p.keyboard.type('>')
  await is(p, ['Trip', 'intro', 'Tools', '>Steps', 'cut'], 'arrow down goes past it')
  await p.keyboard.press('Backspace')
  await p.keyboard.press('ArrowUp')
  await p.keyboard.type('<')
  await is(p, ['Trip', 'intro', 'Tools<', 'Steps', 'cut'], 'arrow up too')
  await p.keyboard.press('Backspace')
  await p.keyboard.press('Enter')
  await p.keyboard.type('new')
  await is(p, ['Trip', 'intro', 'Tools', 'new', 'saw', 'Small', 'nail', 'Steps', 'cut'], 'Enter opens it, with the line under the heading')
  for (let i = 0; i < 4; i++) await p.keyboard.press('Backspace')
  await is(p, all, 'and that line taken out again')
  await arrow(p, 'Tools').click()
  await p.locator('.note-content h2', { hasText: 'Steps' }).click()
  await p.keyboard.press('Home')
  await p.keyboard.press('Backspace')
  await is(p, all, 'Backspace just below only opens it')

  // --- what leads into it
  await arrow(p, 'Tools').click()
  await is(p, folded, 'folded again')
  await p.keyboard.press('Control+f')
  await p.keyboard.type('nail')
  await is(p, all, 'find opens it')
  await arrow(p, 'Tools').click()
  await p.waitForTimeout(500)
  await is(p, folded, 'and it can be folded with the find bar open')
  await p.keyboard.press('Escape')
  await p.keyboard.press('Control+k')
  await p.keyboard.type('contents of this')
  await p.locator('.cp-list button').filter({ hasText: 'Contents of this note' }).first().click()
  await p.locator('[role="dialog"] button, .dialog button').filter({ hasText: 'Small' }).first().click()
  await is(p, all, 'Contents opens it')

  // --- kept on this device; another one shows everything
  await arrow(p, 'Tools').click()
  await is(p, folded, 'folded')
  await p.waitForTimeout(1200)
  await p.reload()
  await p.locator('.note-content h2').first().waitFor()
  await is(p, folded, 'still folded after a restart')
  const phone = await open({ viewport: { width: 390, height: 800 }, hasTouch: true, isMobile: true })
  await phone.locator('text=All Notes').first().click()
  await phone.locator('.note-row', { hasText: 'Trip' }).first().click()
  await phone.locator('.note-content h2').first().waitFor()
  await is(phone, all, 'another device shows everything')
  await phone.waitForTimeout(600)
  const box = await arrow(phone, 'Steps').boundingBox()
  check(box.x >= 0, `the arrow is on the screen (${Math.round(box.x)})`)
  await arrow(phone, 'Steps').tap()
  await is(phone, all.slice(0, 7), 'a tap folds the last one')
  check(await phone.evaluate(() => !document.activeElement?.closest('.note-content')), 'without the keyboard coming up')
  await phone.screenshot({ path: path.join(SHOTS, 'phone.png') })

  // --- a tracker dragged to just below a folded heading
  await p.locator('.note-content p', { hasText: 'intro' }).click()
  await p.keyboard.press('Control+k')
  await p.keyboard.type('add tracker')
  await p.locator('.cp-list button').filter({ hasText: 'Add tracker' }).first().click()
  await p.locator('.tk-choose input').first().waitFor()
  await p.waitForTimeout(150)
  await p.keyboard.type('Bench')
  await p.keyboard.press('Enter')
  const closed = phone.locator('.tk-closed')
  await closed.waitFor()
  await arrow(phone, 'Tools').tap()
  await phone.locator('.sec-hidden', { hasText: 'nail' }).waitFor({ state: 'attached' })
  await phone.waitForTimeout(300)
  const cdp = await phone.context().newCDPSession(phone)
  const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: x === undefined ? [] : [{ x, y }] })
  const a = await closed.boundingBox()
  const b = await phone.locator('.note-content h2', { hasText: 'Tools' }).boundingBox()
  const x = a.x + a.width / 2
  await touch('touchStart', x, a.y + a.height / 2)
  await phone.waitForTimeout(400)
  for (let i = 1; i <= 8; i++) {
    await touch('touchMove', x, a.y + a.height / 2 + ((b.y + b.height - 2 - a.y - a.height / 2) * i) / 8)
    await phone.waitForTimeout(16)
  }
  await phone.waitForTimeout(100)
  const line = await phone.locator('.drop-indicator').boundingBox()
  check(line && Math.abs(line.y - b.y - b.height) < 20, 'dragged below a folded heading: the line shows there')
  await touch('touchEnd')
  await phone.locator('.sec-hidden', { hasText: 'nail' }).waitFor({ state: 'detached' })
  const order = (await seen(phone)).map((t) => (t.includes('Bench') ? '[Bench]' : t))
  check(order.indexOf('[Bench]') === order.indexOf('nail') + 1, `and it opens, so the tracker isn’t lost from sight ${order}`)
  check(!errors.length, `no errors on the page ${errors.join()}`)
} catch (e) {
  failed = e
} finally {
  await browser?.close()
  server.kill('SIGKILL')
  fs.rmSync(DATA, { recursive: true, force: true })
}
if (failed) {
  console.error(failed.message, errors.join('\n'))
  process.exit(1)
}
console.log(`All good. Screenshots: ${SHOTS}`)
