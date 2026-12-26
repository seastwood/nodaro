import { chromium } from 'playwright'
import { execFileSync, spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * A sprite: choosing its size, pencil, eraser, fill, picking a colour, selecting and moving, layers, frames,
 * saving at exact size, enlarged, as a GIF and a sprite sheet (checked pixel by pixel), and on a phone.
 *
 *   npm run build && npm run e2e:sprite [screenshot-dir]
 */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SHOTS = process.argv[2] ?? fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-shots-'))
fs.mkdirSync(SHOTS, { recursive: true })
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-e2e-sprite-'))
const TOKEN = 'e2e-token-0123456789abcdef'
const PORT = 8867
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
/** a picture's pixels, as `x,y: rrggbbaa` of the ones that are there */
const pixels = (p, file) =>
  p.evaluate(async (src) => {
    const i = new Image()
    i.src = src
    await i.decode()
    const c = document.createElement('canvas')
    c.width = i.width
    c.height = i.height
    const g = c.getContext('2d')
    g.drawImage(i, 0, 0)
    const d = g.getImageData(0, 0, c.width, c.height).data
    const at = {}
    for (let n = 0; n < d.length; n += 4) if (d[n + 3]) at[`${(n / 4) % c.width},${Math.floor(n / 4 / c.width)}`] = [...d.slice(n, n + 4)].map((v) => v.toString(16).padStart(2, '0')).join('')
    return { w: c.width, h: c.height, at }
  }, `data:image/png;base64,${fs.readFileSync(file).toString('base64')}`)

try {
  browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {})
  const p = await open({ viewport: { width: 1280, height: 820 }, acceptDownloads: true })
  await p.locator('button[aria-label="New note"]').first().click()
  await p.locator('.ProseMirror').first().click()
  await p.keyboard.type('Hero\nA sprite')
  await p.keyboard.press('Control+k')
  await p.keyboard.type('add sprite')
  await p.locator('.cp-label', { hasText: /^Add sprite$/ }).click()
  await p.waitForSelector('.grid-sizes')
  await p.screenshot({ path: `${SHOTS}/sprite-1-size.png` })
  await p.click('.grid-sizes [aria-label="16 × 16"]')
  await p.waitForSelector('.pixel-toolbar')
  await p.click('[aria-label="Hide the toolbar"]')
  check((await p.locator('.pixel-toolbar').count()) === 0, 'the toolbar can be put away')
  await p.evaluate(() => window.dispatchEvent(new CustomEvent('nodaro:pencil', { detail: { kind: 'squeeze' } })))
  await p.waitForSelector('.color-picker')
  await p.click('.pixel-squeezed [aria-label="Fill"]')
  check((await p.locator('.pixel-squeezed').count()) === 0, 'the Pencil’s squeeze then has the tools too')
  await p.evaluate(() => window.dispatchEvent(new CustomEvent('nodaro:pencil', { detail: { kind: 'squeeze' } })))
  await p.click('.pixel-squeezed [aria-label="Pencil"]')
  await p.evaluate(() => window.dispatchEvent(new CustomEvent('nodaro:pencil', { detail: { kind: 'squeeze' } })))
  await p.waitForSelector('.pixel-squeezed')
  await p.screenshot({ path: `${SHOTS}/sprite-1b-no-toolbar.png` })
  await p.keyboard.press('Escape')
  await p.click('[aria-label="Show the toolbar"]')
  await p.waitForSelector('.pixel-toolbar')
  /** the middle of a pixel, on screen */
  let n = 16
  const spot = async (c, r) => {
    const b = await p.locator('.canvas-paper').boundingBox()
    return [b.x + ((c + 0.5) * b.width) / n, b.y + ((r + 0.5) * b.width) / n]
  }
  const drag = async (...to) => {
    await p.mouse.move(...(await spot(...to[0])))
    await p.mouse.down()
    for (const t of to.slice(1)) await p.mouse.move(...(await spot(...t)))
    await p.mouse.up()
  }
  const save = async (label) => {
    await p.click('[aria-label="Save as a picture"]')
    const [file] = await Promise.all([p.waitForEvent('download'), p.locator('.canvas-menu button', { hasText: label }).first().click()])
    const to = `${SHOTS}/${Date.now()}-${file.suggestedFilename()}`
    await file.saveAs(to)
    return to
  }
  const now = async () => (await pixels(p, await save('exact size'))).at
  const same = async (want, what) => {
    const got = await now()
    const ok = JSON.stringify(Object.entries(got).sort()) === JSON.stringify(Object.entries(want).sort())
    check(ok, ok ? what : `${what} ${JSON.stringify(got).slice(0, 300)}`)
  }
  const RED = 'ff004dff'
  const BLUE = '29adffff'
  const box = (x0, y0, x1, y1, color) => Object.fromEntries(Array.from({ length: (x1 - x0 + 1) * (y1 - y0 + 1) }, (_, i) => [`${x0 + (i % (x1 - x0 + 1))},${y0 + Math.floor(i / (x1 - x0 + 1))}`, color]))

  await p.click('.pixel-toolbar [aria-label="Colour #ff004d"]')
  await drag([2, 2], [6, 2], [6, 6], [2, 6], [2, 2])
  const ring = { ...box(2, 2, 6, 2, RED), ...box(2, 6, 6, 6, RED), ...box(2, 2, 2, 6, RED), ...box(6, 2, 6, 6, RED) }
  await same(ring, 'the pencil draws whole pixels')
  await p.keyboard.press('g')
  await p.click('.pixel-toolbar [aria-label="Colour #29adff"]')
  await p.mouse.click(...(await spot(4, 4)))
  const full = { ...ring, ...box(3, 3, 5, 5, BLUE) }
  await same(full, 'fill stops at the lines')
  await p.keyboard.press('e')
  await p.mouse.click(...(await spot(2, 2)))
  const { '2,2': _gone, ...nicked } = full
  await same(nicked, 'the eraser takes a pixel')
  await p.keyboard.press('Control+z')
  await same(full, 'and undo brings it back')
  await p.keyboard.press('i')
  await p.mouse.click(...(await spot(2, 2)))
  await until(() => p.evaluate(() => JSON.parse(localStorage.getItem('nodaro.pixels')).color === '#ff004d' && JSON.parse(localStorage.getItem('nodaro.pixels')).tool === 'pencil'), 'a colour can be picked from it')
  await p.screenshot({ path: `${SHOTS}/sprite-2-drawn.png` })
  // selecting
  await p.keyboard.press('m')
  await drag([1, 1], [8, 8])
  await until(async () => /25 px/.test(await p.locator('.sel-label').innerText()), 'a part can be selected')
  await drag([4, 4], [9, 5])
  const shifted = Object.fromEntries(Object.entries(full).map(([k, v]) => [k.split(',').map((x, i) => Number(x) + (i ? 1 : 5)).join(), v]))
  await same(shifted, 'and dragged, by whole pixels')
  await p.keyboard.press('ArrowLeft')
  await p.keyboard.press('ArrowRight')
  await p.screenshot({ path: `${SHOTS}/sprite-3-selected.png` })
  await p.keyboard.press('Control+c')
  await p.click('.canvas-layers-head button')
  await p.keyboard.press('Control+v')
  await p.keyboard.press('Delete')
  await same(shifted, 'pasted on another layer, and deleted there')
  // enlarged
  const big = await pixels(p, await save('128 × 128'))
  const cells = new Set(Object.keys(big.at).map((k) => k.split(',').map((x) => Math.floor(x / 8)).join()))
  check(big.w === 128 && Object.keys(big.at).length === 25 * 64 && cells.size === 25 && Object.entries(big.at).every(([k, v]) => shifted[k.split(',').map((x) => Math.floor(x / 8)).join()] === v), 'enlarged, with sharp edges')
  const svg = fs.readFileSync(await save('SVG'), 'utf8')
  check(svg.includes('viewBox="0 0 16 16"') && svg.includes('crispEdges'), 'and as an SVG')
  // another size, that doesn't divide evenly
  await p.click('[aria-label="Size and background"]')
  await p.click('.grid-sizes [aria-label="24 × 24"]')
  n = 24
  const moved = Object.fromEntries(Object.entries(shifted).map(([k, v]) => [k.split(',').map((x) => Number(x) + 4).join(), v]))
  await same(moved, 'a bigger grid keeps the pixels')
  await p.keyboard.press('Control+z')
  await same(shifted, 'and undo the size')
  await p.keyboard.press('Control+Shift+z')
  // frames
  await p.click('[aria-label="Animation"]')
  await p.click('[aria-label="Copy frame"]')
  await p.keyboard.press('b')
  await p.mouse.click(...(await spot(0, 0)))
  await until(async () => (await p.locator('.canvas-thumb').count()) === 2, 'it can have frames')
  await p.screenshot({ path: `${SHOTS}/sprite-4-frames.png` })
  const make = async (kind) => {
    await p.click('[aria-label="Save as a picture"]')
    await p.click('.canvas-menu >> text=Video, GIF or sprite sheet')
    await p.click(`.canvas-kinds >> text="${kind}"`)
    const [file] = await Promise.all([p.waitForEvent('download', { timeout: 20000 }), p.click('text=Save to device')])
    const to = `${SHOTS}/${file.suggestedFilename()}`
    await file.saveAs(to)
    return to
  }
  const sheet = await pixels(p, await make('Sprite sheet'))
  check(sheet.w * sheet.h === 24 * 48 && Object.keys(sheet.at).length === 51 && Object.values(sheet.at).every((c) => c === RED || c === BLUE), `a sprite sheet at exact size (${sheet.w} × ${sheet.h})`)
  const gif = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=width,height', '-of', 'json', await make('GIF')], { encoding: 'utf8' })).streams[0]
  check(gif.width === 384 && gif.height === 384, 'a GIF, enlarged whole times')
  const mp4 = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=width,height', '-of', 'json', await make('Video')], { encoding: 'utf8' })).streams[0]
  check(mp4.width === 624 && mp4.height === 624, 'a video too')
  // in the note
  await p.keyboard.press('Escape')
  await p.locator('.canvas-picture').scrollIntoViewIfNeeded()
  const shown = await p.locator('.canvas-picture').boundingBox()
  check(shown.width <= 320 && Math.abs(shown.width - shown.height) < 2, 'the note shows it small')
  await p.waitForTimeout(500)
  await p.screenshot({ path: `${SHOTS}/sprite-5-note.png` })
  await p.waitForTimeout(1200)

  // a phone
  const f = await open({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 }, { fingerDrawing: true })
  await f.getByText('All Notes').first().click()
  await f.getByText('Hero').first().click()
  await f.locator('.canvas-picture').tap()
  await f.waitForSelector('.pixel-toolbar')
  await f.tap('.pixel-toolbar [aria-label="Colours"]')
  await f.waitForSelector('.color-picker')
  await f.waitForTimeout(400)
  await f.screenshot({ path: `${SHOTS}/sprite-6-phone.png` })
  const menu = await f.locator('.color-picker').boundingBox()
  check(menu.x >= 0 && menu.x + menu.width <= 390, 'the colours fit on a phone')
  await f.fill('[aria-label="Colour code"]', '#0f0')
  await f.press('[aria-label="Colour code"]', 'Enter')
  await until(() => f.evaluate(() => JSON.parse(localStorage.getItem('nodaro.pixels')).color === '#00ff00'), 'a colour can be typed')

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
