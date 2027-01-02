import { chromium } from 'playwright'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * A note as slides, end to end: cut at its headings or dividers, gone through with keys, a clicker, clicks and
 * swipes, with the red dot, the pen and the dark screen; slides ended and laid out by hand, with the speaker's
 * notes in a window of their own; and a folder read in order.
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

  // --- slides of your own making: where one ends, a layout, notes for the speaker
  await p.locator('.note-content p', { hasText: 'The moon pulls.' }).click()
  await p.keyboard.press('End')
  await p.keyboard.press('Enter')
  const slash = async (words, label) => {
    await p.keyboard.type(`/${words}`)
    await p.locator('.slash-menu button', { hasText: label }).first().click()
  }
  await slash('end', 'End the slide here')
  check((await p.locator('.note-content hr').count()) === 3, 'ending a slide keeps the others as they were')
  await p.keyboard.type('- Sun')
  await p.keyboard.press('Enter')
  await p.keyboard.type('Moon')
  await p.keyboard.press('Enter')
  await p.keyboard.press('Enter')
  await slash('speaker', 'speaker notes')
  await p.keyboard.type('Ask who has seen a spring tide')
  await p.locator('.note-content li', { hasText: 'Sun' }).click()
  await p.keyboard.press('End')
  await p.keyboard.press('Control+k')
  await p.keyboard.type('slide layout')
  await p.locator('.cp-list button').filter({ hasText: 'Slide layout' }).first().click()
  await p.locator('.box-slide select').selectOption('columns')
  await until(async () => /Two columns/.test(await p.locator('.box-slide .box-name').innerText()), 'a layout is chosen in the note')
  await shot('6-note')
  // (the message about the lines goes first: it lies where the buttons come)
  await until(async () => (await p.locator('.toast').count()) === 0, 'the message about the lines goes away', 12000)
  await p.click('.editor-toolbar [aria-label="More"]')
  await p.getByRole('button', { name: 'Export', exact: true }).click()
  const download = p.waitForEvent('download')
  await p.getByRole('button', { name: 'Export PowerPoint' }).click()
  const file = await download
  const { default: JSZip } = await import('jszip')
  const saved = path.join(SHOTS, 'Tides.pptx')
  await file.saveAs(saved)
  const bytes = fs.readFileSync(saved)
  const deck = await JSZip.loadAsync(bytes)
  check(file.suggestedFilename() === 'Tides.pptx' && deck.file(/^ppt\/slides\/slide\d+\.xml$/).length === 4, 'PowerPoint has the same four slides')
  const third = await deck.file('ppt/slides/slide3.xml').async('string')
  const notes = await deck.file('ppt/notesSlides/notesSlide3.xml').async('string')
  check(/Sun/.test(third) && !/spring tide/.test(third) && /spring tide/.test(notes), 'PowerPoint keeps the speaker notes off the slide')
  await p.click('.editor-toolbar [aria-label="More"]')
  await p.locator('.menu button', { hasText: /^\s*Present\s*$/ }).click()
  await p.locator('.present-page').waitFor()
  check((await at()) === '1/4', 'one slide more')
  const [mine] = await Promise.all([p.waitForEvent('popup'), p.click('.present-bar [aria-label="Speaker notes"]')])
  mine.on('pageerror', (e) => errors.push(e.stack || e.message))
  await mine.locator('.speaker').waitFor()
  check(await p.locator('.present').isVisible(), 'the speaker’s window opens, and the slides stay')
  await mine.keyboard.press('ArrowRight')
  await mine.locator('button', { hasText: 'Next' }).click()
  check((await at()) === '3/4' && (await p.locator('.present-page.layout-columns li').count()) === 2, 'it goes through the slides, by key and button')
  check(/spring tide/.test(await mine.locator('.speaker-notes-text').innerText()) && !/spring tide|SLIDE/.test(await p.locator('.present-slide').innerText()), 'the notes are in it, and not on the slide')
  await mine.keyboard.press(' ')
  check((await at()) === '4/4', 'space goes on after a button was clicked')
  await mine.keyboard.press('ArrowLeft')
  await mine.keyboard.press('l')
  const small = await mine.locator('.speaker-screen').first().boundingBox()
  await mine.mouse.move(small.x + small.width / 4, small.y + small.height / 2)
  await until(() => p.evaluate(() => { const r = document.querySelector('.present-dot')?.getBoundingClientRect(); return Boolean(r) && Math.abs((r.x + 9) / innerWidth - 0.25) < 0.02 && Math.abs((r.y + 9) / innerHeight - 0.5) < 0.02 }), 'pointing at its small slide points on the screen')
  await mine.keyboard.press('d')
  await mine.mouse.down()
  await mine.mouse.move(small.x + small.width / 2, small.y + small.height / 3, { steps: 4 })
  await mine.mouse.up()
  check((await p.locator('.present-ink polyline').count()) === 1 && (await at()) === '3/4', 'and drawing on it draws there')
  const lines = (pg) => pg.evaluate(() => { const e = document.querySelector('.present-page'); return [getComputedStyle(e).fontSize, e.offsetWidth].join() })
  check((await lines(p)) === (await lines(mine)), 'its small slide is laid out as the real one')
  await shot('7-columns')
  await p.keyboard.press('d')
  await p.evaluate(() => window.addEventListener('pointerdown', () => window.dispatchEvent(new Event('focus')), { capture: true, once: true }))
  await p.mouse.click(900, 300)
  check((await at()) === '3/4', 'a click to come back to the slides doesn’t go on')
  await mine.screenshot({ path: path.join(SHOTS, '8-speaker.png') })
  await mine.setViewportSize({ width: 560, height: 800 })
  await mine.screenshot({ path: path.join(SHOTS, '9-speaker-narrow.png') })
  await mine.close()
  await p.waitForTimeout(300)
  check(await p.locator('.present').isVisible(), 'closing it leaves the slides')
  // A second signed-in device, with motion events supplied by the test.
  await p.mouse.move(450, 410)
  await p.click('.present-bar [aria-label="Phone remote"]')
  await p.getByText('Allow phone', { exact: true }).click()
  await p.getByText(/On your phone, present/).waitFor()
  const remote = await open({ viewport: { width: 390, height: 800 }, hasTouch: true, isMobile: true })
  await remote.locator('text=All Notes').first().click()
  await remote.locator('.note-row', { hasText: 'Tides' }).first().click()
  await remote.locator('.editor-toolbar [aria-label="More"]').tap()
  await remote.locator('.menu button', { hasText: /^\s*Present\s*$/ }).tap()
  await remote.locator('.present-bar [aria-label="Phone remote"]').tap()
  await remote.getByText('Join', { exact: true }).tap()
  await remote.locator('.phone-speaker').waitFor()
  await remote.locator('.speaker-buttons button', { hasText: 'Next' }).tap()
  await until(async () => (await at()) === '4/4', 'phone advances')
  await remote.getByLabel('Previous slide').tap()
  await until(async () => (await at()) === '3/4', 'phone goes back')
  await remote.locator('.speaker-notes-text', { hasText: 'spring tide' }).waitFor()
  const permission = result => remote.evaluate(result => {
    Object.defineProperty(DeviceOrientationEvent, 'requestPermission', { configurable: true, value: async () => result })
  }, result)
  await permission('denied')
  await remote.getByText('Tilt', { exact: true }).tap()
  await remote.getByText(/Tilt needs HTTPS/).waitFor()
  await permission('granted')
  await remote.getByText('Tilt', { exact: true }).tap()
  await remote.locator('[aria-label="Pointer"][aria-pressed=true]').waitFor()
  const tilt = (gamma) => remote.evaluate(gamma => window.dispatchEvent(new DeviceOrientationEvent('deviceorientation', { beta: 40, gamma })), gamma)
  const dotAt = x => p.evaluate(x => {
    const r = document.querySelector('.present-dot')?.getBoundingClientRect()
    return r && Math.abs((r.x + 9) / innerWidth - x) < 0.02
  }, x)
  await tilt(0)
  await until(() => dotAt(0.5), 'tilt starts centred')
  await remote.waitForTimeout(60)
  await tilt(10)
  await until(() => dotAt(0.7), 'tilt moves the dot')
  await remote.getByText('Re-centre').tap()
  await tilt(10)
  await until(() => dotAt(0.5), 're-centre resets the angle')
  await remote.getByLabel('Draw', { exact: true }).tap()
  await remote.locator('[aria-label="Draw"][aria-pressed=true]').waitFor()
  const beforeInk = await p.locator('.present-ink polyline').count()
  const area = await remote.locator('.speaker-screen').first().boundingBox()
  await remote.mouse.move(area.x + 20, area.y + 20)
  await remote.mouse.down()
  await remote.mouse.move(area.x + 100, area.y + 80, { steps: 5 })
  await remote.mouse.up()
  await until(async () => await p.locator('.present-ink polyline').count() > beforeInk, 'phone draws on the screen')
  await remote.getByText('Leave', { exact: true }).tap()
  await p.getByText(/On your phone, present/).waitFor()
  await p.getByText('Disconnect', { exact: true }).click()
  await remote.close()
  const [again] = await Promise.all([p.waitForEvent('popup'), p.keyboard.press('s')])
  await again.locator('.speaker').waitFor()
  await again.locator('button', { hasText: 'Stop' }).click()
  await until(async () => again.isClosed() && (await p.locator('.present').count()) === 0, 'Stop ends both')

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
  check((await at(phone)) === '2/4', 'a tap goes on')
  const cdp = await phone.context().newCDPSession(phone)
  const touch = (type, x) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y: 300 }] })
  const swipe = async (from, to) => {
    await touch('touchStart', from)
    for (let i = 1; i <= 5; i++) await touch('touchMove', from + ((to - from) * i) / 5)
    await touch('touchEnd')
  }
  await swipe(300, 100)
  check((await at(phone)) === '3/4', 'a swipe too')
  await swipe(100, 300)
  check((await at(phone)) === '2/4', 'the other way, back')
  await phone.screenshot({ path: path.join(SHOTS, '4-phone.png') })
  check(await phone.evaluate(() => { const r = document.querySelector('.present-bar').getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth }), 'its buttons fit a phone')
  await phone.waitForTimeout(3600)
  const stop = await phone.locator('.present-bar [aria-label="Stop presenting"]').boundingBox()
  await phone.touchscreen.tap(stop.x + 10, stop.y + 10)
  check((await at(phone)) === '3/4', 'a button out of sight isn’t pressed')
  await phone.locator('.present-bar [aria-label="Stop presenting"]').tap()
  await until(async () => (await phone.locator('.present').count()) === 0, 'and ✕ stops it')
  const headers = { Authorization: `Bearer ${TOKEN}` }
  const api = `http://127.0.0.1:${PORT}/api`
  const imported = await fetch(`${api}/import`, {
    method: 'POST', headers: { ...headers, 'X-File-Name': 'Tides.pptx', 'Content-Type': 'application/octet-stream' }, body: bytes,
  })
  const { noteIds } = await imported.json()
  check(imported.ok && noteIds?.length === 1, 'the exported PowerPoint imports as one note')
  const md = await (await fetch(`${api}/notes/${noteIds[0]}/markdown`, { headers })).text()
  check(md.split(/^---$/m).length === 4 && md.includes('[!NOTES]') && md.includes('spring tide'), 'the imported note keeps the slide breaks and speaker notes')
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
