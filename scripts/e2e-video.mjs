import { chromium } from 'playwright'
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * A video from notes read in order, end to end: switching it on, the agent, making scenes with their
 * price shown, "changed since it was made", versions, leaving one out, joining, and a phone. A
 * stand-in answers for Google: nothing is paid for. Needs ffmpeg.
 *
 *   npm run build && npm run e2e:video [screenshot-dir]
 */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SHOTS = process.argv[2] ?? fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-shots-'))
fs.mkdirSync(SHOTS, { recursive: true })
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-e2e-video-'))
const TOKEN = 'e2e-token-0123456789abcdef'
const PORT = 8893
const BASE = `http://127.0.0.1:${PORT}`
if (await fetch(`${BASE}/`).then(() => true, () => false)) throw new Error(`port ${PORT} is in use`)

// Google, as far as Nodaro can tell: a clip a moment after it's asked for
const clipFile = path.join(DATA, 'clip.mp4')
const ff = spawnSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=size=640x360:rate=24:duration=1', '-f', 'lavfi', '-i', 'sine=duration=1', '-pix_fmt', 'yuv420p', clipFile])
if (ff.status !== 0) throw new Error('this needs ffmpeg')
const clip = fs.readFileSync(clipFile).toString('base64')
const asked = []
const google = http.createServer((req, res) => {
  let body = ''
  req.on('data', (c) => (body += c))
  req.on('end', () => {
    res.setHeader('Content-Type', 'application/json')
    if (req.method === 'POST' && req.url.endsWith('/interactions')) {
      asked.push(JSON.parse(body))
      return res.end(JSON.stringify({ id: `v1_${asked.length}`, status: 'in_progress' }))
    }
    res.end(JSON.stringify(req.method === 'GET' ? { id: 'v1', status: 'completed', steps: [{ type: 'model_output', content: [{ type: 'video', data: clip }] }] } : {}))
  })
})
await new Promise((r) => google.listen(0, '127.0.0.1', r))

const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}).catch((e) => {
  google.close()
  throw e
})
const server = spawn('node', [path.join(ROOT, 'apps/server/dist/index.js')], {
  env: { ...process.env, NODARO_TOKEN: TOKEN, NODARO_DATA_DIR: DATA, NODARO_PORT: String(PORT), NODARO_HTTPS_PORT: String(PORT + 1), NODARO_WEB_DIR: path.join(ROOT, 'apps/web/dist'), NODARO_BACKUP_INTERVAL_HOURS: '0' },
  stdio: 'ignore',
})
const errors = []
const until = async (fn, what, ms = 12000) => {
  const t = Date.now()
  let last
  while (Date.now() - t < ms) {
    if ((last = await fn()) === true) return console.log(`✓ ${what}`)
    await new Promise((r) => setTimeout(r, 100))
  }
  throw new Error(`check failed: ${what} (${JSON.stringify(last)})`)
}
let failed = null
let page = null
try {
  for (let i = 0; i < 50 && !(await fetch(`${BASE}/`).then(() => true, () => false)); i++) await new Promise((r) => setTimeout(r, 200))
  const start = async (viewport, extra = {}) => {
    const ctx = await browser.newContext({ viewport, acceptDownloads: true, ...extra })
    const p = await ctx.newPage()
    p.setDefaultTimeout(8000)
    p.on('pageerror', (e) => errors.push(e.stack || e.message))
    await p.addInitScript(([base, token]) => {
      localStorage.setItem('nodaro.tourSeen', '1')
      localStorage.setItem('nodaro.workspaceShown', JSON.stringify({ v: false }))
      localStorage.setItem('nodaro.settings', JSON.stringify({ serverUrl: base, token }))
    }, [BASE, TOKEN])
    await p.goto(`${BASE}/`)
    await p.waitForSelector('.sync-online', { state: 'attached', timeout: 8000 })
    return p
  }
  const p = (page = await start({ width: 1200, height: 860 }))
  const shot = (name, of = p) => of.screenshot({ path: path.join(SHOTS, `${name}.png`) })
  p.on('dialog', (d) => d.accept('My film'))
  const command = async (text) => {
    await p.keyboard.press('Control+k')
    await p.keyboard.type(text)
    await p.waitForTimeout(250)
    await p.keyboard.press('Enter')
  }
  await command('new folder')
  await p.waitForSelector('.list-title:has-text("My film")')
  const add = async (title, text) => {
    await p.click('.list-head button[aria-label="New note"]')
    await p.waitForTimeout(400)
    await p.click('.note-content')
    await p.keyboard.type(title)
    await p.keyboard.press('Enter')
    await p.keyboard.type(text)
    await p.waitForSelector(`.note-row .note-title:has-text("${title}")`)
  }
  const more = async (label) => {
    await p.click('.list-head button[aria-label="More"]')
    await p.click(`.menu.floating button:has-text("${label}")`)
  }
  await p.click('.list-head button[aria-label="More"]')
  await until(async () => (await p.locator('.menu.floating button:has-text("Make a video")').count()) === 0, 'an ordinary folder doesn’t mention videos')
  await p.keyboard.press('Escape')
  await more('Read in order')
  await add('The harbour', 'Boats at dawn, gulls overhead')
  await add('The storm', 'Waves break over the wall')
  await add('Ideas', 'Things to think about')
  await more('Make a video')
  const scene = (title) => p.locator('.vs-scene', { hasText: title })
  await p.waitForSelector('.video-scenes')
  await until(async () => (await p.locator('.vs-scene').count()) === 3, 'each note is a scene')
  await until(() => p.locator('.vs-hint:has-text("No AI makes videos yet")').isVisible(), 'without an agent it says so')
  await until(() => scene('The harbour').getByRole('button', { name: 'Make' }).isDisabled(), '…and nothing can be made')
  await shot('1-no-agent')

  const r = await fetch(`${BASE}/api/ai/agents`, { method: 'POST', headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ kind: 'gemini', model: 'gemini-omni-1.2-flash', apiKey: 'key', baseUrl: `http://127.0.0.1:${google.address().port}/v1` }) })
  if (!r.ok) throw new Error(`agent: ${r.status}`)
  await p.evaluate(() => window.dispatchEvent(new Event('focus')))
  await until(() => scene('The harbour').getByRole('button', { name: 'Make · about 70¢' }).isVisible(), 'the price is on the button')
  await scene('The harbour').getByLabel('Length').selectOption('5')
  await until(() => scene('The harbour').getByRole('button', { name: 'Make · about 35¢' }).isVisible(), '…and follows the length')
  await scene('The harbour').getByRole('button', { name: 'What’s sent' }).click()
  await until(() => scene('The harbour').getByRole('button', { name: 'Copy prompt' }).isVisible(), 'what would be sent can be read and copied')
  await scene('The harbour').getByRole('button', { name: 'What’s sent' }).click()
  await scene('Ideas').getByRole('button', { name: 'Leave it out' }).click()
  await until(() => scene('Ideas').getByRole('button', { name: /Put it in the video/ }).isVisible(), 'a note can be left out')
  await scene('The harbour').getByRole('button', { name: /^Make/ }).click()
  await until(() => scene('The harbour').getByRole('status').isVisible(), 'it says it’s being made')
  await until(() => scene('The harbour').locator('video').isVisible(), 'the clip is shown', 20000)
  await until(() => asked.length === 1 && asked[0].response_format.duration === '5s' && asked[0].input.at(-1).text.includes('Boats at dawn'), 'one scene was asked for, with its note’s text')
  await scene('The storm').getByRole('button', { name: /^Make/ }).click()
  await until(() => scene('The storm').locator('video').isVisible(), 'another scene is made', 20000)
  await shot('2-made')

  await scene('The harbour').getByRole('button', { name: /^Edit/ }).click()
  await p.waitForSelector('.file-block video')
  console.log('✓ the clip is in the note')
  await p.click('.note-content p:has-text("Boats at dawn")')
  await p.keyboard.press('End')
  await p.keyboard.type(' and fog')
  await p.waitForTimeout(500)
  await command('Scenes and video')
  await until(() => scene('The harbour').getByText('Changed since it was made').isVisible(), 'a changed note is marked')
  await until(async () => !(await scene('The storm').getByText('Changed since it was made').isVisible()), '…and only that one')
  await scene('The harbour').getByRole('button', { name: /^Redo/ }).click()
  await until(async () => (await scene('The harbour').getByLabel('Version in the video').locator('option').count()) === 2, 'a redo keeps the earlier version', 20000)
  await until(async () => !(await scene('The harbour').getByText('Changed since it was made').isVisible()), '…and it matches the note again')
  await p.getByRole('button', { name: /^Join the scenes/ }).click()
  await until(() => p.getByText('The video, 0:02').isVisible(), 'the two scenes are joined', 30000)
  await p.getByRole('button', { name: 'Watch it' }).click()
  await until(() => p.locator('.vs-foot video').isVisible(), 'the video plays here')
  await shot('3-joined')
  const [file] = await Promise.all([p.waitForEvent('download'), p.getByRole('button', { name: 'Save', exact: true }).click()])
  await until(() => file.suggestedFilename() === 'My film.mp4', 'it’s saved under the folder’s name')
  await scene('The harbour').getByLabel('Version in the video').selectOption({ index: 0 })
  await until(() => p.getByText('made before the last changes').isVisible(), 'another version chosen: the video is behind')
  await until(() => asked.length === 3, 'nothing was asked for twice')

  const phone = (page = await start({ width: 390, height: 844 }, { hasTouch: true, isMobile: true }))
  await phone.waitForTimeout(500)
  await phone.evaluate(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true })))
  await phone.waitForTimeout(400)
  await phone.keyboard.type('Scenes and video')
  await phone.waitForTimeout(400)
  await phone.keyboard.press('Enter')
  await phone.waitForSelector('.vs-scene video')
  await until(() => phone.evaluate(() => document.querySelector('.vs-body').scrollWidth <= document.querySelector('.vs-body').clientWidth), 'it fits a phone')
  await shot('4-phone', phone)
  if (errors.length) throw new Error(`page errors:\n${errors.join('\n')}`)
} catch (e) {
  failed = e
  await page?.screenshot({ path: path.join(SHOTS, 'failed.png') }).catch(() => {})
} finally {
  await browser.close()
  server.kill()
  google.closeAllConnections()
  google.close()
  fs.rmSync(DATA, { recursive: true, force: true })
}
if (failed) {
  console.error(failed, `\nscreenshots: ${SHOTS}`)
  process.exit(1)
}
console.log(`all good – screenshots: ${SHOTS}`)
