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
const ink = (p, sel = '.canvas-painted canvas:not(.canvas-live-done)') =>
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
  // the toolbar, put away and brought back
  const bar = () => p.locator('.canvas-editor .ink-toolbar').count()
  await p.click('[aria-label="Hide the toolbar"]')
  check((await bar()) === 0, 'the toolbar can be put away')
  await p.screenshot({ path: `${SHOTS}/canvas-2b-no-toolbar.png` })
  await p.evaluate(() => window.dispatchEvent(new CustomEvent('nodaro:pencil', { detail: { kind: 'squeeze', x: 500, y: 300 } })))
  check((await p.locator('.pencil-palette .ink-shade').count()) === 0, 'the pen has no shading to set')
  await p.click('.pencil-palette [aria-label="Pencil"]')
  await p.waitForSelector('.pencil-palette .ink-shade')
  await p.screenshot({ path: `${SHOTS}/canvas-2c-pencil-palette.png` })
  await p.click('.pencil-palette [aria-label="Lasso select"]')
  await p.mouse.click(1000, 700)
  check((await p.locator('.pencil-palette').count()) === 0 && (await bar()) === 0, 'the Pencil’s side button still brings its tools')
  await p.mouse.move(200, 200)
  await p.mouse.down()
  for (const [x, y] of [[900, 200], [900, 600], [200, 600], [202, 210]]) await p.mouse.move(x, y, { steps: 5 })
  await p.mouse.up()
  await p.waitForSelector('.canvas-editor .sel-label')
  check((await p.locator('[aria-label="Hide the toolbar"]').count()) === 0, 'it is there while something is selected')
  await p.click('[aria-label="Cut selection"]')
  await until(async () => (await bar()) === 0 && (await ink(p))[1] === 0, 'and gone again after')
  await p.click('.canvas-editor [aria-label="Paste"]')
  await until(async () => (await ink(p))[1] > 200, 'what was cut can be pasted without it')
  await p.keyboard.press('Escape')
  await p.click('[aria-label="Close canvas"]')
  await p.click('.canvas-picture')
  await p.waitForSelector('.canvas-editor')
  check((await bar()) === 0, 'it stays away when the canvas is opened again')
  await p.click('[aria-label="Show the toolbar"]')
  check((await bar()) === 1, 'and the round button brings it back')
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
  const f = await open({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 }, { fingerDrawing: true, shapeSnap: true })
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
  // the finger left over from a pinch goes on moving the canvas
  const corner = () => f.locator('.canvas-paper').evaluate((e) => e.getBoundingClientRect().x)
  const count = (await ink(f))[1]
  // (sent as events: the browser's tools can't lift one finger of two)
  const finger = (type, id, x, y) =>
    f.evaluate(([type, id, x, y]) => {
      document.querySelector('.canvas-stage').dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: id, pointerType: 'touch', clientX: x, clientY: y }))
    }, [type, id, x, y])
  await finger('pointerdown', 80, 150, 400)
  await finger('pointerdown', 81, 240, 400)
  for (let i = 1; i < 8; i++) {
    await finger('pointermove', 80, 150 - i * 8, 400)
    await finger('pointermove', 81, 240 + i * 8, 400)
  }
  await finger('pointerup', 81, 296, 400)
  await f.waitForTimeout(100)
  const left = await corner()
  for (let i = 1; i < 6; i++) await finger('pointermove', 80, 94 + i * 10, 400)
  await until(async () => Math.abs((await corner()) - left - 50) < 8, 'the finger left over moves the canvas')
  await finger('pointerup', 80, 144, 400)
  await f.tap('.canvas-zoom')
  await f.waitForTimeout(200)
  check(Math.abs((await ink(f))[1] - count) < count * 0.05, 'and erases nothing')

  const hide = await f.locator('[aria-label="Hide the toolbar"]').boundingBox()
  check(hide.x > 0 && hide.x + hide.width <= 390, 'the button that puts the toolbar away is in sight on a phone')

  // the Pencil: what the system reports, sent as events
  await f.tap('.canvas-editor [aria-label="Pen"]')
  const pen = (type, x, y, o = {}) =>
    f.evaluate(([type, x, y, o]) => {
      const stage = document.querySelector('.canvas-stage')
      stage.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 90, pointerType: 'pen', clientX: x, clientY: y, pressure: type === 'pointerup' ? 0 : 0.3, button: 0, ...o }))
    }, [type, x, y, o])
  const frame = () => f.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
  const live = async () => (await ink(f))[2]
  await pen('pointerdown', 100, 470, { pressure: 0 })
  await pen('pointermove', 101, 470, { pressure: 0.05 })
  await frame()
  const start = await live()
  check(start > 0 && start < 60, `a stroke starts without a blob (${start} pixels)`)
  for (let i = 2; i < 60; i++) await pen('pointermove', 100 + i * 2, 470)
  const beforePen = (await ink(f))[1]
  await pen('pointerup', 218, 470)
  await until(async () => (await live()) === 0 && (await ink(f))[1] > beforePen + 100, 'the Pencil draws')
  const drew = (await ink(f))[1]
  await pen('pointerdown', 219, 471, { pressure: 0 })
  await pen('pointerup', 219, 471)
  await frame()
  check((await ink(f))[1] === drew, 'and leaves no dot when it bounces as it lifts')
  await f.waitForTimeout(200)
  await pen('pointerdown', 260, 480)
  await pen('pointerup', 260, 480)
  await until(async () => (await ink(f))[1] > drew, 'a dot that is meant is drawn')
  // a lift that was never reported
  await pen('pointerdown', 100, 500)
  for (let i = 1; i < 20; i++) await pen('pointermove', 100 + i * 4, 500)
  await pen('pointerdown', 100, 520, { pointerId: 91 })
  for (let i = 1; i < 20; i++) await pen('pointermove', 100 + i * 4, 520, { pointerId: 91 })
  await pen('pointerup', 176, 520, { pointerId: 91 })
  await f.waitForTimeout(400)
  const was2 = (await ink(f))[1]
  await touch('touchStart', [200, 420])
  for (let i = 1; i < 8; i++) await touch('touchMove', [200 + i * 10, 420])
  await touch('touchEnd')
  await until(async () => (await ink(f))[1] > was2 + 50, 'after a lift that went missing, a finger still draws')
  // touches that were never said to end
  await f.evaluate(() => {
    const stage = document.querySelector('.canvas-stage')
    stage.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerId: 70, pointerType: 'touch', clientX: 150, clientY: 420 }))
  })
  await touch('touchStart', [220, 420])
  await touch('touchEnd')
  await f.waitForTimeout(80)
  const was3 = (await ink(f))[1]
  await touch('touchStart', [200, 420])
  for (let i = 1; i < 8; i++) await touch('touchMove', [200 - i * 10, 440])
  await touch('touchEnd')
  await until(async () => (await ink(f))[1] > was3 + 50, 'nor does a touch that never ended get in the way')
  await touch('touchStart', [150, 400], [240, 400])
  for (let i = 1; i < 8; i++) await touch('touchMove', [150 - i * 10, 400], [240 + i * 10, 400])
  await touch('touchEnd')
  await until(async () => parseInt(await f.locator('.canvas-zoom').innerText()) > 180, 'and two fingers still zoom')
  await f.tap('.canvas-zoom')
  // a long stroke is painted in pieces: it looks the same once it's done
  await f.waitForTimeout(400)
  const none = (await ink(f))[1]
  await f.evaluate(() => {
    const stage = document.querySelector('.canvas-stage')
    const send = (type, x, y) => stage.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 92, pointerType: 'pen', clientX: x, clientY: y, pressure: 0.3 }))
    send('pointerdown', 60, 540)
    for (let i = 1; i < 1500; i++) send('pointermove', 60 + (i % 500 < 250 ? i % 250 : 250 - (i % 250)), 540 + i / 60)
  })
  await frame()
  const pieces = await f.evaluate(() => {
    const [a, b] = [...document.querySelectorAll('.canvas-live canvas')]
    const c = document.createElement('canvas')
    c.width = b.width
    c.height = b.height
    const g = c.getContext('2d')
    if (a.width) g.drawImage(a, 0, 0)
    g.drawImage(b, 0, 0)
    const d = g.getImageData(0, 0, c.width, c.height).data
    let n = 0
    for (let i = 3; i < d.length; i += 4) if (d[i] > 60) n++
    return { n, split: a.width > 0 }
  })
  await pen('pointerup', 60, 565, { pointerId: 92 })
  await frame()
  const whole = (await ink(f))[1] - none
  check(pieces.split && Math.abs(whole - pieces.n) < whole * 0.03, `a long stroke looks the same while it's drawn (${pieces.n} and ${whole} pixels)`)
  // (chosen in the settings) held still at its end, a long wobbly circle becomes a clean one, and nothing of the wobbly one stays
  await f.waitForTimeout(300)
  const beforeRound = (await ink(f))[1]
  await f.evaluate(() => {
    const stage = document.querySelector('.canvas-stage')
    const send = (type, a) => stage.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 93, pointerType: 'pen', clientX: 195 + (90 + Math.sin(a * 9) * 2) * Math.cos(a), clientY: 430 + (90 + Math.sin(a * 9) * 2) * Math.sin(a), pressure: 0.3 }))
    send('pointerdown', 0)
    for (let i = 1; i <= 900; i++) send('pointermove', (i / 900) * Math.PI * 2)
  })
  await frame()
  check(await f.evaluate(() => document.querySelector('.canvas-live-done').width > 0), 'a long circle is painted in pieces')
  await until(async () => (await f.evaluate(() => document.querySelector('.canvas-live-done').width)) === 0 && (await live()) > 200, 'held still, it becomes a clean one')
  const round = await live()
  await pen('pointerup', 285, 430, { pointerId: 93 })
  await frame()
  check((await ink(f))[1] > beforeRound + round * 0.5, 'which stays')
  // held at an angle, a pencil shades; it looks the same once it's done, also when it's long
  await f.waitForTimeout(300)
  await f.tap('.canvas-editor [aria-label="Pencil"]')
  const shown = (sel) => f.evaluate((sel) => {
    const c = document.createElement('canvas')
    const all = [...document.querySelectorAll(sel)].filter((x) => x.width)
    c.width = all[0].width
    c.height = all[0].height
    const g = c.getContext('2d')
    // (a live stroke's canvases have its opacity; the layer's own, on the finished ink, doesn't count here)
    if (all[0].closest('.canvas-live')) g.globalAlpha = Number(getComputedStyle(all[0].parentElement).opacity)
    for (const x of all) g.drawImage(x, 0, 0)
    const d = g.getImageData(0, 0, c.width, c.height).data
    let [n, sum] = [0, 0]
    for (let i = 3; i < d.length; i += 4) if (d[i]) (n++, (sum += d[i]))
    return { n, sum }
  }, sel)
  const LIVE = '.canvas-live canvas'
  const DONE = '.canvas-painted > div > canvas'
  const shade = async (id, y, n, how) => {
    const before = (await ink(f))[1]
    await f.evaluate(([id, y, n, how]) => {
      const stage = document.querySelector('.canvas-stage')
      const send = (type, i) => stage.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: id, pointerType: 'pen', clientX: 60 + (i * 250) / n, clientY: y, pressure: 0.3, ...how }))
      send('pointerdown', 0)
      for (let i = 1; i < n; i++) send('pointermove', i)
    }, [id, y, n, how])
    await frame()
    const live = await shown(LIVE)
    await pen('pointerup', 310, y, { pointerId: id })
    await frame()
    await f.waitForTimeout(300)
    return { live, added: (await ink(f))[1] - before }
  }
  const upright = await shade(94, 245, 100, { tiltX: 20 })
  const leaning = await shade(95, 265, 100, { tiltX: 65 })
  check(leaning.live.n > upright.live.n * 3, `a leaning pencil draws wider (${leaning.live.n} and ${upright.live.n} pixels)`)
  check(leaning.live.sum / leaning.live.n < (upright.live.sum / upright.live.n) * 0.7, 'and lighter')
  const undo = () => f.evaluate(() => document.querySelector('.canvas-editor [aria-label^="Undo"]').click())
  const blank = await shown(DONE)
  const long = await shade(96, 300, 1000, { tiltX: 65 })
  const finished = await shown(DONE)
  check(Math.abs(finished.sum - blank.sum - long.live.sum) < long.live.sum * 0.12, `a long shaded stroke looks the same while it's drawn (${long.live.sum} and ${finished.sum - blank.sum})`)
  await f.screenshot({ path: `${SHOTS}/canvas-5-shading.png` })
  await undo()
  // as dark as you choose
  const dark = []
  for (const [i, level] of ['0', '50', '100'].entries()) {
    await f.fill('.canvas-editor [aria-label="Shading darkness"]', level)
    const { live } = await shade(110 + i, 300 + i * 30, 100, { tiltX: 78 })
    dark.push(Math.round(live.sum / live.n))
  }
  check(dark[1] > dark[0] * 1.3 && dark[2] > dark[1] * 1.15, `the slider makes shading darker (${dark.join(', ')})`)
  await f.screenshot({ path: `${SHOTS}/canvas-5b-shading-levels.png` })
  for (let i = 0; i < 3; i++) await undo()
  await f.fill('.canvas-editor [aria-label="Shading darkness"]', '50')
  // a highlighter's flat tip turns with the pen
  await f.tap('.canvas-editor [aria-label="Highlighter"]')
  const flat = await shade(97, 300, 100, { twist: 1 })
  await undo()
  const thin = await shade(98, 300, 100, { twist: 90 })
  await undo()
  check(flat.live.n > thin.live.n * 2, `rolling the pen turns a flat tip (${flat.live.n} and ${thin.live.n} pixels)`)
  await f.tap('[aria-label="Layers"]')
  await f.waitForTimeout(200)
  await f.screenshot({ path: `${SHOTS}/canvas-6-phone-layers.png` })
  await f.tap('[aria-label="Close canvas"]')
  check((await f.locator('.canvas-editor').count()) === 0, 'and it closes')

  // a drawing in a note shades too, and a long scribble doesn't slow it down
  const q = await open({ viewport: { width: 1000, height: 820 } })
  await q.locator('button[aria-label="New note"]').first().click()
  await q.locator('.ProseMirror').first().click()
  await q.keyboard.type('Shade')
  await q.keyboard.press('Enter')
  await q.keyboard.press('Control+k')
  await q.keyboard.type('add drawing')
  await q.locator('.cp-label', { hasText: /^Add drawing$/ }).first().click()
  await q.waitForSelector('.ink-input')
  await q.locator('.ink-toolbar [aria-label="Pencil"]').first().click()
  await q.waitForTimeout(300)
  const scribble = await q.evaluate(async () => {
    const el = document.querySelector('.ink-input')
    // (a pointer that's made up can't be captured)
    el.setPointerCapture = el.releasePointerCapture = () => {}
    const box = el.getBoundingClientRect()
    const sum = () => [...el.parentElement.querySelectorAll('canvas')].reduce((n, c) => {
      const d = c.width ? c.getContext('2d').getImageData(0, 0, c.width, c.height).data : []
      for (let i = 3; i < d.length; i += 4) n += d[i]
      return n
    }, 0)
    const send = (type, i) => el.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 5, pointerType: 'pen', clientX: box.x + 80 + i * 0.15 + 25 * Math.sin(i / 14), clientY: box.y + 100 - 45 * Math.sin(i / 14), pressure: 0.35, tiltX: i < 30 ? 10 : 65 }))
    send('pointerdown', 0)
    const took = []
    for (let i = 1; i < 2000; i++) {
      const t = performance.now()
      send('pointermove', i)
      took.push(performance.now() - t)
    }
    const live = sum()
    send('pointerup', 2000)
    await new Promise((r) => setTimeout(r, 200))
    const typical = (part) => part.sort((a, b) => a - b)[Math.floor(part.length / 2)]
    return { live, done: sum(), early: typical(took.slice(400, 600)), late: typical(took.slice(1800)) }
  })
  await q.screenshot({ path: `${SHOTS}/canvas-7-note-shading.png` })
  check(scribble.live > 0 && Math.abs(scribble.live - scribble.done) < scribble.done * 0.1, `shading in a note looks the same once it's done (${scribble.live} and ${scribble.done})`)
  check(scribble.late < scribble.early * 3 + 2, `and stays quick (${scribble.early.toFixed(1)} ms a move, later ${scribble.late.toFixed(1)})`)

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
