import { chromium } from 'playwright'
import { execFileSync, spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * A canvas with frames: adding, holding, reordering and undoing them, onion skin, a background, playing,
 * and saving as a video, a GIF and a sprite sheet; how the note shows it, and on a phone.
 *
 *   npm run build && npm run e2e:animation [screenshot-dir]
 */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SHOTS = process.argv[2] ?? fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-shots-'))
fs.mkdirSync(SHOTS, { recursive: true })
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-e2e-animation-'))
const TOKEN = 'e2e-token-0123456789abcdef'
const PORT = 8857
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

const line = async (p, x0, y0, x1, y1) => {
  await p.mouse.move(x0, y0)
  await p.mouse.down()
  await p.mouse.move((x0 + x1) / 2, (y0 + y1) / 2 + 10, { steps: 4 })
  await p.mouse.move(x1, y1, { steps: 4 })
  await p.mouse.up()
}
const probe = (file, ...args) => execFileSync('ffprobe', ['-v', 'error', '-count_frames', '-show_entries', 'stream=codec_name,width,height,nb_read_frames,duration', '-of', 'json', ...args, file], { encoding: 'utf8' })

try {
  browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {})
  const p = await open({ viewport: { width: 1280, height: 820 }, acceptDownloads: true })
  await p.locator('button[aria-label="New note"]').first().click()
  await p.locator('.ProseMirror').first().click()
  await p.keyboard.type('Bounce\nA ball')
  await p.keyboard.press('Control+k')
  await p.keyboard.type('add canvas')
  // (clicked, not Enter: the list can come up under the mouse, which then picks another line)
  await p.locator('.cp-label', { hasText: /^Add canvas$/ }).click()
  await p.waitForSelector('.canvas-editor')
  check((await p.locator('.canvas-frames').count()) === 0, 'a canvas starts without frames to look at')
  await p.click('[aria-label="Animation"]')
  await p.waitForSelector('.canvas-frames')
  await line(p, 300, 250, 500, 260)
  await until(async () => (await ink(p))[1] > 200, 'the first frame is drawn on')
  await p.click('[aria-label="Add frame"]')
  // (the onion skin is faint: see-through more than halfway, so not counted)
  await until(async () => (await ink(p))[1] === 0 && (await p.locator('.canvas-thumb').count()) === 2, 'a new frame is empty')
  const faint = () => p.evaluate(() => {
    const c = document.querySelector('.canvas-painted canvas')
    if (!c.width) return 0
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data
    let n = 0
    for (let i = 3; i < d.length; i += 4) if (d[i] > 20) n++
    return n
  })
  await until(async () => (await faint()) > 200, 'the frame before shows faintly')
  await p.click('[aria-label="Onion skin"]')
  await until(async () => (await faint()) === 0, 'or not')
  await p.click('[aria-label="Onion skin"]')
  await p.click('.swatch[aria-label="Colour #dc2626"]')
  await line(p, 500, 300, 800, 310)
  await p.click('[aria-label="Copy frame"]')
  await until(async () => (await ink(p))[1] > 200 && (await p.locator('.canvas-thumb').count()) === 3, 'a copied frame has the same drawing')
  await line(p, 500, 350, 800, 360)
  await p.waitForTimeout(400)
  await p.screenshot({ path: `${SHOTS}/animation-1-frames.png` })
  const label = () => p.locator('.canvas-thumb.on').getAttribute('aria-label')
  await p.click('[aria-label="Hold longer"]')
  await until(async () => (await label()) === 'Frame 3, held ×2', 'a frame can be held')
  const third = (await ink(p))[1]
  // dragged to the front, then back with undo
  const [a, c] = [await p.locator('.canvas-thumb').nth(0).boundingBox(), await p.locator('.canvas-thumb').nth(2).boundingBox()]
  await p.mouse.move(c.x + 20, c.y + 20)
  await p.mouse.down()
  await p.mouse.move(a.x + 40, a.y + 20, { steps: 5 })
  await p.mouse.move(a.x + 5, a.y + 20, { steps: 3 })
  await p.mouse.up()
  await until(async () => (await label()) === 'Frame 1, held ×2' && Math.abs((await ink(p))[1] - third) < 5, 'and dragged to another place')
  await p.keyboard.press('Control+z')
  await until(async () => (await label()) === 'Frame 3, held ×2', 'and back with undo')
  await p.locator('.canvas-thumb').nth(0).click()
  await until(async () => (await label()) === 'Frame 1', 'another frame can be picked')
  await p.keyboard.press('Control+z')
  await p.keyboard.press('Control+z')
  await until(async () => (await label()) === 'Frame 3', 'undo goes to the frame it changes')
  await p.keyboard.press('Control+Shift+z')
  await p.keyboard.press('Control+Shift+z')
  await until(async () => (await label()) === 'Frame 3, held ×2', 'and so does redo')
  // a background, drawn once
  await p.click('.canvas-layers-head button')
  await p.click('.swatch[aria-label="Colour #2563eb"]').catch(() => {})
  await line(p, 300, 480, 800, 480)
  await p.click('.canvas-still input')
  await p.locator('.canvas-thumb').nth(0).click()
  await until(async () => (await label()) === 'Frame 1' && (await ink(p))[1] > 200, 'a layer can be the same in every frame')
  // deleting the first one, and undo
  await p.click('[aria-label="Delete frame"]')
  await until(async () => (await p.locator('.canvas-thumb').count()) === 2 && (await ink(p))[0] > 200, 'the first frame can go')
  await p.keyboard.press('Control+z')
  await until(async () => (await p.locator('.canvas-thumb').count()) === 3, 'and come back')
  // playing
  await p.selectOption('[aria-label="Frames per second"]', '8')
  await p.click('.canvas-frames [aria-label="Play"]')
  const seen = new Set()
  for (let i = 0; i < 40; i++) {
    seen.add(await p.evaluate(() => [...document.querySelectorAll('.canvas-thumb')].findIndex((e) => e.hasAttribute('data-now'))))
    await p.waitForTimeout(40)
  }
  check([0, 1, 2].every((i) => seen.has(i)) && (await ink(p)).at(-1) > 200, 'it plays, frame after frame')
  await p.screenshot({ path: `${SHOTS}/animation-2-playing.png` })
  await p.mouse.click(600, 400)
  await until(async () => (await p.locator('.canvas-frames [aria-label="Play"]').count()) === 1 && (await ink(p)).at(-1) === 0, 'a tap stops it')
  await p.locator('.canvas-thumb').nth(1).click()
  await until(async () => (await label()) === 'Frame 2', 'and a frame can be picked after')
  // saving
  const make = async (kind, set) => {
    await p.click('[aria-label="Save as a picture"]')
    await p.click('.canvas-menu >> text=Video, GIF or sprite sheet')
    await p.click(`.canvas-kinds >> text="${kind}"`)
    await set?.()
    await p.waitForTimeout(100)
    await p.screenshot({ path: `${SHOTS}/animation-3-${kind.replace(' ', '-')}.png` })
    const [file] = await Promise.all([p.waitForEvent('download', { timeout: 20000 }), p.click('text=Save to device')])
    const to = `${SHOTS}/${file.suggestedFilename()}`
    await file.saveAs(to)
    return to
  }
  const mp4 = await make('Video', () => p.selectOption('.canvas-export label:has-text("Play it") select', '2'))
  const v = JSON.parse(probe(mp4)).streams[0]
  check(v.width === 1280 && Number(v.nb_read_frames) === 8 && Math.abs(Number(v.duration) - 1) < 0.02, `a video, held frames and all (${v.codec_name}, ${v.width} × ${v.height}, ${v.nb_read_frames} frames, ${v.duration} s)`)
  const gif = await make('GIF')
  const g = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'packet=duration_time:stream=width,height', '-of', 'json', gif], { encoding: 'utf8' }))
  check(g.streams[0].width === 480 && g.packets.length === 3 && Math.abs(g.packets.reduce((n, x) => n + Number(x.duration_time), 0) - 0.5) < 0.03, `a GIF (${g.packets.map((x) => x.duration_time).join(', ')} s)`)
  const png = fs.readFileSync(await make('Sprite sheet', () => p.selectOption('.canvas-export label:has-text("Frames") select', 'row')))
  check(png.readUInt32BE(16) === 384 && fs.existsSync(`${SHOTS}/Bounce sprite sheet.png`), `a sprite sheet (${png.readUInt32BE(16)} × ${png.readUInt32BE(20)})`)
  // into the note
  await p.click('[aria-label="Save as a picture"]')
  await p.click('.canvas-menu >> text=Video, GIF or sprite sheet')
  await p.keyboard.press('Escape')
  check((await p.locator('.canvas-export').count()) === 0 && (await p.locator('.canvas-editor').count()) === 1, 'Escape closes only the window')
  await p.click('[aria-label="Save as a picture"]')
  await p.click('.canvas-menu >> text=Video, GIF or sprite sheet')
  await p.click('.canvas-kinds >> text="GIF"')
  await p.click('text=Put in this note')
  await until(async () => (await p.locator('.canvas-export').count()) === 0, 'it goes in the note')
  await p.keyboard.press('Escape')
  await until(async () => (await p.locator('.ProseMirror img').count()) === 1, 'under the drawing')
  await p.locator('.canvas-play-here').scrollIntoViewIfNeeded()
  await until(async () => /3 frames/.test(await p.locator('.canvas-play-here').innerText()) && (await ink(p, '.canvas-picture canvas'))[0] > 200, 'the note shows its first frame')
  await p.click('.canvas-play-here')
  await until(async () => (await p.locator('.canvas-shown [aria-label="Pause"]').count()) === 1, 'and plays it')
  await p.screenshot({ path: `${SHOTS}/animation-4-note.png` })
  await p.click('.canvas-play-here')
  await p.waitForTimeout(1500)

  // a phone
  const f = await open({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 }, { fingerDrawing: true })
  await f.getByText('All Notes').first().click()
  await f.getByText('Bounce').first().click()
  await until(async () => (await f.locator('.canvas-play-here').innerText()).includes('3 frames'), 'another device gets it')
  await f.locator('.canvas-picture').tap()
  await f.waitForSelector('.canvas-frames')
  await f.waitForTimeout(600)
  const [strip, pens] = [await f.locator('.canvas-frames').boundingBox(), await f.locator('.canvas-editor .ink-toolbar').boundingBox()]
  check(strip.x >= 0 && strip.x + strip.width <= 390 && strip.y + strip.height <= pens.y, 'the frames fit over the pens on a phone')
  const bin = await f.locator('[aria-label="Delete frame"]').boundingBox()
  check(bin.x + bin.width <= strip.x + strip.width, 'with all their buttons in sight')
  await f.screenshot({ path: `${SHOTS}/animation-5-phone.png` })
  await f.tap('[aria-label="Copy frame"]')
  await until(async () => (await f.locator('.canvas-thumb').count()) === 4, 'and can be added to')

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
