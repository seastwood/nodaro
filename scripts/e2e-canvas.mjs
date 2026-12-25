import { chromium } from 'playwright'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * A drawing full screen, as a canvas: layers, zoom, undo, saving as PNG and SVG, and how the note
 * shows it; on a computer, and on a phone with fingers.
 *
 *   npm run build && npm run e2e:canvas [screenshot-dir]
 */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SHOTS = process.argv[2] ?? fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-shots-'))
fs.mkdirSync(SHOTS, { recursive: true })
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-e2e-canvas-'))
const TOKEN = 'e2e-token-0123456789abcdef'
const PORT = 8851
const server = spawn('node', [path.join(ROOT, 'apps/server/dist/index.js')], {
  env: { ...process.env, NODARO_TOKEN: TOKEN, NODARO_DATA_DIR: DATA, NODARO_PORT: String(PORT), NODARO_HTTPS_PORT: String(PORT + 1), NODARO_SHARE_PORT: '0', NODARO_WEB_DIR: path.join(ROOT, 'apps/web/dist'), NODARO_BACKUP_INTERVAL_HOURS: '0' },
  stdio: 'inherit',
})
const errors = []
const check = (ok, what) => {
  if (!ok) throw new Error(`check failed: ${what}`)
  console.log(`✓ ${what}`)
}
const until = async (test, what) => {
  for (let i = 0; i < 40; i++) {
    if (await test().catch(() => false)) return check(true, what)
    await new Promise((r) => setTimeout(r, 100))
  }
  check(false, what)
}
for (let i = 0; i < 50 && !(await fetch(`http://127.0.0.1:${PORT}/`).then((r) => r.ok, () => false)); i++) await new Promise((r) => setTimeout(r, 100))
let browser
const open = async (options, more = {}) => {
  const p = await (await browser.newContext(options)).newPage()
  p.setDefaultTimeout(6000)
  p.on('pageerror', (e) => errors.push(e.stack || e.message))
  await p.addInitScript(([port, token, more]) => {
    localStorage.setItem('nodaro.tourSeen', '1')
    localStorage.setItem('nodaro.workspaceShown', JSON.stringify({ v: false }))
    localStorage.setItem('nodaro.settings', JSON.stringify({ serverUrl: `http://127.0.0.1:${port}`, token, ...more }))
  }, [PORT, TOKEN, more])
  await p.goto(`http://127.0.0.1:${PORT}/`)
  await p.waitForSelector('.sync-online', { timeout: 10000 }).catch(() => {})
  return p
}
/** ink (pixels) in each of the canvas's pictures: under, in use, live, over; or in the note's */
const ink = (p, sel = '.canvas-painted canvas') =>
  p.evaluate((sel) => [...document.querySelectorAll(sel)].map((c) => {
    if (!c.width) return 0
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data
    let n = 0
    for (let i = 3; i < d.length; i += 4) if (d[i] > 60) n++
    return n
  }), sel)

try {
  browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {})
  const p = await open({ viewport: { width: 1280, height: 820 }, acceptDownloads: true })
  await p.locator('button[aria-label="New note"]').first().click()
  await p.locator('.ProseMirror').first().click()
  await p.keyboard.type('Harbour\nA sketch')
  await p.keyboard.press('Control+k')
  await p.keyboard.type('add canvas')
  // (clicked, not Enter: the list can come up under the mouse, which then picks another line)
  await p.locator('.cp-label', { hasText: /^Add canvas$/ }).click()
  await p.waitForSelector('.canvas-editor')
  const line = async (x0, y0, x1, y1) => {
    await p.mouse.move(x0, y0)
    await p.mouse.down()
    await p.mouse.move((x0 + x1) / 2, (y0 + y1) / 2 + 10, { steps: 4 })
    await p.mouse.move(x1, y1, { steps: 4 })
    await p.mouse.up()
  }
  await line(300, 300, 700, 400)
  await until(async () => (await ink(p))[1] > 200, 'the mouse draws')
  await p.click('.canvas-layers-head button')
  await p.click('.swatch[aria-label="Colour #dc2626"]')
  await line(300, 450, 700, 350)
  await until(async () => { const [a, b, , d] = await ink(p); return a > 200 && b > 200 && d === 0 }, 'a new layer goes over the first')
  await p.locator('.canvas-opacity input').focus()
  for (let i = 0; i < 5; i++) await p.keyboard.press('PageDown')
  check((await p.locator('.canvas-opacity span').innerText()) === '50%', 'a layer can be see-through')
  await p.screenshot({ path: `${SHOTS}/canvas-1-layers.png` })
  await p.click('[aria-label="Hide Layer 1"]')
  await until(async () => (await ink(p))[0] === 0, 'a layer can be hidden')
  await p.click('[aria-label="Show Layer 1"]')
  await p.click('[aria-label="Move layer down"]')
  await until(async () => { const [a, , , d] = await ink(p); return a === 0 && d > 200 }, 'and moved under another')
  await p.click('[aria-label="Move layer up"]')
  await p.click('[aria-label="Lock Layer 2"]')
  const before = (await ink(p))[1]
  await line(400, 500, 600, 520)
  await p.waitForTimeout(200)
  check((await ink(p))[1] === before && (await p.getByText('Layer 2 is locked').count()) > 0, 'a locked layer stays as it is, and says so')
  await p.click('[aria-label="Unlock Layer 2"]')
  // the lasso
  await p.click('.canvas-editor [aria-label="Lasso select"]')
  await p.mouse.move(260, 280)
  await p.mouse.down()
  for (const [x, y] of [[740, 280], [740, 520], [260, 520], [262, 290]]) await p.mouse.move(x, y, { steps: 5 })
  await p.mouse.up()
  await p.waitForSelector('.sel-label')
  check((await p.locator('.sel-label').innerText()) === '1 selected', 'the lasso takes only what is on this layer')
  const box = () => p.locator('.canvas-marks rect').boundingBox()
  const was = await box()
  await line(was.x + 100, was.y + 40, was.x + 160, was.y + 90)
  await until(async () => Math.abs((await box()).x - was.x - 60) < 3, 'and it can be dragged')
  await p.keyboard.press('Escape')
  check((await p.locator('.canvas-editor').count()) === 1, 'Escape lets go of a selection first')
  await p.keyboard.press('Control+z')
  await p.click('.canvas-editor [aria-label="Pen"]')
  // zoom
  await p.mouse.move(500, 400)
  await p.keyboard.down('Control')
  await p.mouse.wheel(0, -120)
  await p.keyboard.up('Control')
  await until(async () => parseInt(await p.locator('.canvas-zoom').innerText()) > 200, 'Ctrl and the wheel zoom in')
  await p.waitForTimeout(200)
  await p.screenshot({ path: `${SHOTS}/canvas-2-zoomed.png` })
  await p.click('.canvas-zoom')
  await until(async () => (await p.locator('.canvas-zoom').innerText()) === '100%', 'and it fits again')
  // undo is the canvas's own, one step at a time
  await p.click('.canvas-editor [aria-label="Pen"]')
  await line(300, 480, 600, 500)
  await p.waitForTimeout(150)
  const three = (await ink(p))[1]
  await p.click('.canvas-editor [aria-label="Undo"]')
  await until(async () => { const n = (await ink(p))[1]; return n < three && n > 200 }, 'undo takes back one stroke')
  await p.click('.canvas-editor [aria-label="Size and background"]')
  await p.click('.canvas-menu [aria-label="Background #dbeafe"]')
  await p.click('.canvas-menu >> text=Square')
  const save = async (label) => {
    await p.click('[aria-label="Save as a picture"]')
    const [file] = await Promise.all([p.waitForEvent('download'), p.click(`.canvas-menu >> text=${label}`)])
    return { name: file.suggestedFilename(), data: fs.readFileSync(await file.path()) }
  }
  const png = await save('PNG picture')
  const [wide, tall] = [png.data.readUInt32BE(16), png.data.readUInt32BE(20)]
  check(png.name === 'Harbour.png' && wide === 3000 && tall === 3000, `it saves as a PNG (${png.name}, ${wide} × ${tall})`)
  const svg = await save('SVG')
  check(svg.name === 'Harbour.svg' && /opacity="0.5"/.test(svg.data) && /#dbeafe/.test(svg.data), 'and as an SVG with its layers')
  fs.writeFileSync(`${SHOTS}/canvas-saved.svg`, svg.data)
  await p.screenshot({ path: `${SHOTS}/canvas-3-background.png` })
  await p.keyboard.press('Escape')
  await until(async () => (await p.locator('.canvas-editor').count()) === 0 && (await ink(p, '.canvas-picture canvas'))[0] > 400, 'the note shows all the layers')
  check((await p.locator('.ProseMirror').first().innerText()).includes('A sketch'), 'and its text is as it was')
  await p.screenshot({ path: `${SHOTS}/canvas-4-note.png` })
  await p.waitForTimeout(1500)

  // a phone: one finger draws, two move and zoom
  const f = await open({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 }, { fingerDrawing: true })
  await f.getByText('All Notes').first().click()
  await f.getByText('Harbour').first().click()
  await until(async () => (await ink(f, '.canvas-picture canvas'))[0] > 400, 'another device gets it')
  await f.tap('.canvas-picture')
  await f.waitForSelector('.canvas-editor')
  await f.waitForTimeout(400)
  const cdp = await f.context().newCDPSession(f)
  const touch = (type, ...at) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: at.map(([x, y], id) => ({ x, y, id })) })
  const drawn = (await ink(f))[1]
  await touch('touchStart', [100, 420])
  for (let i = 1; i < 8; i++) await touch('touchMove', [100 + i * 20, 420 + i * 5])
  await touch('touchEnd')
  await until(async () => (await ink(f))[1] > drawn + 50, 'a finger draws')
  const after = (await ink(f))[1]
  await touch('touchStart', [150, 400])
  await touch('touchStart', [150, 400], [240, 400])
  for (let i = 1; i < 8; i++) await touch('touchMove', [150 - i * 10, 400], [240 + i * 10, 400])
  await touch('touchEnd')
  await until(async () => parseInt(await f.locator('.canvas-zoom').innerText()) > 180, 'two fingers zoom')
  await f.screenshot({ path: `${SHOTS}/canvas-5-phone.png` })
  await f.tap('.canvas-zoom')
  await f.waitForTimeout(300)
  check(Math.abs((await ink(f))[1] - after) < after * 0.03, 'and leave no mark')
  await f.tap('.canvas-editor [aria-label="Eraser"]')
  // (the first finger on the line it just drew)
  await touch('touchStart', [170, 438])
  await touch('touchStart', [170, 438], [260, 438])
  for (let i = 1; i < 8; i++) await touch('touchMove', [170 - i * 8, 438], [260 + i * 8, 438])
  await touch('touchEnd')
  await f.tap('.canvas-zoom')
  await f.waitForTimeout(300)
  check(Math.abs((await ink(f))[1] - after) < after * 0.03, 'nor erase, with the eraser chosen')
  await f.touchscreen.tap(170, 438)
  await until(async () => (await ink(f))[1] < after * 0.8, 'a tap with it does')
  await f.tap('[aria-label="Layers"]')
  await f.waitForTimeout(200)
  await f.screenshot({ path: `${SHOTS}/canvas-6-phone-layers.png` })
  await f.tap('[aria-label="Close canvas"]')
  check((await f.locator('.canvas-editor').count()) === 0, 'and it closes')

  check(!errors.length, `no errors on the page ${errors.join('\n')}`)
  console.log(`\nAll good. Screenshots: ${SHOTS}`)
} catch (e) {
  for (const c of browser?.contexts() ?? []) for (const pg of c.pages()) await pg.screenshot({ path: `${SHOTS}/failed-${c.pages().indexOf(pg)}.png` }).catch(() => {})
  console.error(e, errors)
  process.exitCode = 1
} finally {
  await browser?.close()
  server.kill()
  fs.rmSync(DATA, { recursive: true, force: true })
}
