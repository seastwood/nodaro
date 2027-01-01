import { chromium } from 'playwright'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * A note as slides, end to end: cut at its headings or dividers, gone through with keys, a clicker, clicks and
 * swipes, with the red dot, the pen and the dark screen; and a folder read in order.
 *
 *   npm run build && npm run e2e:present [screenshot-dir]
 */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SHOTS = process.argv[2] ?? fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-shots-'))
fs.mkdirSync(SHOTS, { recursive: true })
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-e2e-present-'))
const TOKEN = 'e2e-token-0123456789abcdef'
const PORT = 8889
if (await fetch(`http://127.0.0.1:${PORT}/`).then(() => true, () => false)) throw new Error(`port ${PORT} is in use`)

const prompts = []
const llm = http.createServer(async (req, res) => {
  let body = ''
  for await (const c of req) body += c
  res.writeHead(200, { 'Content-Type': 'application/json' })
  if (req.url.endsWith('/models')) return res.end(JSON.stringify({ data: [{ id: 'gen' }] }))
  const asked = JSON.parse(body)
  const prompt = asked.messages.map((m) => (typeof m.content === 'string' ? m.content : m.content.map((c) => c.text ?? '').join(''))).join('\n')
  prompts.push(prompt)
  const content = 'ok'
  res.end(JSON.stringify({ choices: [{ message: { content } }] }))
})
await new Promise((r) => llm.listen(0, '127.0.0.1', r))
const server = spawn('node', [path.join(ROOT, 'apps/server/dist/index.js')], {
  env: { ...process.env, NODARO_TOKEN: TOKEN, NODARO_DATA_DIR: DATA, NODARO_PORT: String(PORT), NODARO_HTTPS_PORT: String(PORT + 1), NODARO_WEB_DIR: path.join(ROOT, 'apps/web/dist'), NODARO_BACKUP_INTERVAL_HOURS: '0' },
  stdio: 'ignore',
})
for (let i = 0; i < 50 && !(await fetch(`http://127.0.0.1:${PORT}/`).then(() => true, () => false)); i++) await new Promise((r) => setTimeout(r, 200))
const added = await fetch(`http://127.0.0.1:${PORT}/api/ai/agents`, { method: 'POST', headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Gen', kind: 'openai', baseUrl: `http://127.0.0.1:${llm.address().port}/v1`, model: 'gen', vision: false }) })
if (!added.ok) throw new Error(`no AI: ${await added.text()}`)

const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}).catch((e) => {
  server.kill('SIGKILL')
  throw e
})
const errors = []
const check = (ok, what) => {
  if (!ok) throw new Error(`check failed: ${what}`)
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
let failed = null
try {
  const p = await open({ viewport: { width: 1280, height: 800 } })
  await p.waitForSelector('.sync-online', { timeout: 8000 })
  const shot = (name) => p.screenshot({ path: path.join(SHOTS, `${name}.png`) })
  await p.click('.list-head button[aria-label="New note"]')
  await p.waitForTimeout(400)
  await p.click('.note-content')
  await p.keyboard.type('Tides')
  await p.keyboard.press('Enter')
  await p.keyboard.type('A short talk')
  await p.keyboard.press('Enter')
  for (const [h, t] of [['Why', 'The moon pulls.'], ['When', 'Twice a day. '.repeat(60)]]) {
    await p.keyboard.type(`## ${h}`)
    await p.keyboard.press('Enter')
    await p.keyboard.type(t)
    await p.keyboard.press('Enter')
  }
  const at = async (on = p) => (await on.locator('.present-bar span').innerText()).replace(/\s/g, '')
  const text = () => p.locator('.present-page').innerText()
  await p.click('.editor-toolbar [aria-label="More"]')
  await shot('0-menu')
  await p.locator('.menu button', { hasText: /^\s*Present\s*$/ }).click()
  await p.locator('.present-page').waitFor()
  check((await at()) === '1/3' && /Tides\s+A short talk/.test(await text()), 'the title is the first slide, then one at each heading')
  check(await p.evaluate(() => Boolean(document.fullscreenElement)), 'over the whole screen')
  await shot('1-title')
  await p.keyboard.press('PageDown')
  check(/Why\s+The moon pulls/.test(await text()), 'a clicker goes on')
  await p.keyboard.press('ArrowRight')
  check((await at()) === '3/3', 'so do the arrows')
  check(await p.evaluate(() => { const s = document.querySelector('.present-slide'); return s.scrollHeight <= s.clientHeight + 1 }), 'a full slide is made to fit')
  await shot('2-full')
  await p.keyboard.press('ArrowRight')
  check((await at()) === '3/3', 'the last one stays')
  await p.keyboard.press('PageUp')
  check((await at()) === '2/3', 'and back')
  await p.mouse.click(900, 300)
  check((await at()) === '3/3', 'a click goes on')
  await p.mouse.click(60, 300)
  check((await at()) === '2/3', 'on the left, back')
  await p.click('.present-bar [aria-label="Pointer"]')
  await p.keyboard.press(' ')
  check((await at()) === '3/3', 'space goes on after a button was clicked')
  await p.keyboard.press('PageUp')
  await p.mouse.move(500, 300)
  check(await p.evaluate(() => { const r = document.querySelector('.present-dot')?.getBoundingClientRect(); return r && Math.abs(r.x + r.width / 2 - 500) < 2 && Math.abs(r.y + r.height / 2 - 300) < 2 }), 'the red dot follows the mouse')
  await p.keyboard.press('d')
  await p.mouse.down()
  await p.mouse.move(600, 340, { steps: 5 })
  await p.mouse.up()
  check((await p.locator('.present-ink polyline').count()) === 1 && (await at()) === '2/3', 'the pen draws')
  await shot('3-pen')
  await p.keyboard.press('ArrowRight')
  check((await p.locator('.present-ink').count()) === 0, 'on its own slide')
  await p.keyboard.press('ArrowLeft')
  await p.keyboard.press('e')
  check((await p.locator('.present-ink').count()) === 0, 'and is wiped')
  await p.keyboard.press('b')
  check(await p.locator('.present-dark').isVisible(), 'the screen goes dark')
  await p.keyboard.press('b')
  await p.keyboard.press('Escape')
  await until(async () => (await p.locator('.present').count()) === 0, 'Esc stops it')
  check((await p.locator('.note-content').innerText()).includes('The moon pulls.'), 'the note is as it was')

  // --- a folder read in order: its notes one after the other
  const folder = p.locator('.folder-row', { hasText: 'Nodaro Setup' })
  const menu = async () => (await folder.hover(), await folder.locator('[aria-label="Folder actions"]').click())
  await menu()
  await p.locator('.menu button', { hasText: 'Read in order' }).click()
  await menu()
  await p.locator('.menu button', { hasText: /^\s*Present\s*$/ }).click()
  await p.locator('.present-page').waitFor()
  await until(async () => Number((await at()).split('/')[1]) > 40, 'a folder read in order is presented whole', 20000)
  await p.keyboard.press('End')
  await shot('5-folder')
  await p.keyboard.press('Escape')
  await until(async () => (await p.locator('.present').count()) === 0, 'and stopped')

  // --- a phone: swipes and taps
  const phone = await open({ viewport: { width: 390, height: 800 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 })
  await phone.locator('text=All Notes').first().click()
  await phone.locator('.note-row', { hasText: 'Tides' }).first().click()
  await phone.locator('.editor-toolbar [aria-label="More"]').tap()
  await phone.locator('.menu button', { hasText: /^\s*Present\s*$/ }).tap()
  await phone.locator('.present-page').waitFor()
  await phone.touchscreen.tap(300, 300)
  check((await at(phone)) === '2/3', 'a tap goes on')
  const cdp = await phone.context().newCDPSession(phone)
  const touch = (type, x) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y: 300 }] })
  const swipe = async (from, to) => {
    await touch('touchStart', from)
    for (let i = 1; i <= 5; i++) await touch('touchMove', from + ((to - from) * i) / 5)
    await touch('touchEnd')
  }
  await swipe(300, 100)
  check((await at(phone)) === '3/3', 'a swipe too')
  await swipe(100, 300)
  check((await at(phone)) === '2/3', 'the other way, back')
  await phone.screenshot({ path: path.join(SHOTS, '4-phone.png') })
  check(await phone.evaluate(() => { const r = document.querySelector('.present-bar').getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth }), 'its buttons fit a phone')
  await phone.waitForTimeout(3600)
  const stop = await phone.locator('.present-bar [aria-label="Stop presenting"]').boundingBox()
  await phone.touchscreen.tap(stop.x + 10, stop.y + 10)
  check((await at(phone)) === '3/3', 'a button out of sight isn’t pressed')
  await phone.locator('.present-bar [aria-label="Stop presenting"]').tap()
  await until(async () => (await phone.locator('.present').count()) === 0, 'and ✕ stops it')
  check(!errors.length, `no page errors ${errors.join(' | ')}`)
  console.log('screenshots in', SHOTS)
} catch (e) {
  failed = e
  console.error(e, errors)
  for (const [i, c] of browser.contexts().entries()) for (const pg of c.pages()) await pg.screenshot({ path: path.join(SHOTS, `failed-${i}.png`) }).catch(() => {})
} finally {
  await browser.close()
  llm.close()
  server.kill('SIGKILL')
  fs.rmSync(DATA, { recursive: true, force: true })
}
process.exit(failed ? 1 : 0)
