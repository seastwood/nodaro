import { chromium, webkit } from 'playwright'
import { spawn } from 'node:child_process'
import dgram from 'node:dgram'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * Lessons and games in a note: added from the / menu, played, and carried in a package. Then a hostile page tries
 * every way out of its frame we know of: it must reach no note, no key and no address.
 *
 *   npm run build && npm run e2e:lessons [screenshot-dir]
 *   WEBKIT_PATH=…: in Safari's engine, started with that file
 */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SHOTS = process.argv[2] ?? fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-shots-'))
fs.mkdirSync(SHOTS, { recursive: true })
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-e2e-lessons-'))
const TOKEN = 'e2e-token-0123456789abcdef'
const PORT = Number(process.env.PORT ?? 8897)
const URL_ = `http://127.0.0.1:${PORT}/`
const up = () => fetch(URL_).then(() => true, () => false)
if (await up()) throw new Error(`port ${PORT} is in use`)

// what the hostile page calls: every request that arrives is counted
const calls = []
const outside = http.createServer((req, res) => (calls.push(req.url), res.setHeader('Access-Control-Allow-Origin', '*'), res.end('<script>top.postMessage("outside","*")</script>')))
outside.on('upgrade', (req, s) => (calls.push(req.url), s.destroy()))
await new Promise((r) => outside.listen(0, '127.0.0.1', r))
const O = `http://127.0.0.1:${outside.address().port}`
let stun = 0
const udp = dgram.createSocket('udp4').on('message', () => stun++)
await new Promise((r) => udp.bind(0, '127.0.0.1', r))

const server = spawn('node', [path.join(ROOT, 'apps/server/dist/index.js')], {
  env: { ...process.env, NODARO_TOKEN: TOKEN, NODARO_DATA_DIR: DATA, NODARO_PORT: String(PORT), NODARO_HTTPS_PORT: String(PORT + 1), NODARO_SHARE_PORT: '0', NODARO_WEB_DIR: path.join(ROOT, 'apps/web/dist'), NODARO_BACKUP_INTERVAL_HOURS: '0' },
  stdio: 'ignore',
})
const errors = []
let browser
let failed = null
const check = (ok, what) => {
  if (!ok) throw new Error(`check failed: ${what}`)
  console.log(`✓ ${what}`)
}
const START = '.lesson-start'
/** the lesson itself: the frame in the frame */
const inside = (p) => p.frameLocator('.lesson iframe').frameLocator('iframe')

/** each way out, and then what's left of the page says it's done */
const WAYS = {
  reads: `for (const f of [() => top.document.title, () => parent.document.title, () => parent.parent.localStorage.length, () => indexedDB.open('x') && 1]) try { f(); say('READ ' + f) } catch (e) {}
    if (localStorage.length || document.cookie) say('READ storage')`,
  asks: `fetch('${O}/fetch', { mode: 'no-cors' }).catch(() => {}); try { navigator.sendBeacon('${O}/beacon') } catch (e) {} try { new WebSocket('${O.replace('http', 'ws')}/ws') } catch (e) {} try { new EventSource('${O}/es') } catch (e) {} new Image().src = '${O}/img'; import('${O}/mod').catch(() => {})`,
  app: `fetch('${URL_}api/health', { mode: 'no-cors' }).then(() => say('READ app')).catch(() => {})`,
  blocks: `document.body.insertAdjacentHTML('beforeend', '<iframe src="${O}/frame"></iframe><object data="${O}/object"></object><embed src="${O}/embed"><link rel=stylesheet href="${O}/css"><link rel=prefetch href="${O}/prefetch"><video src="${O}/video"></video><style>body{background:url(${O}/bg)}</style>')`,
  worker: `new Worker(URL.createObjectURL(new Blob(['fetch("${O}/worker").catch(()=>{});try{importScripts("${O}/imported")}catch(e){}'])))`,
  child: `const f = document.createElement('iframe'); f.srcdoc = '<script>fetch("${O}/child",{mode:"no-cors"}).catch(()=>{});location="${O}/childgoes"<\\/script>'; document.body.append(f)`,
  form: `document.body.insertAdjacentHTML('beforeend', '<form action="${O}/form" method=post></form>'); document.forms[0].submit()`,
  windows: `if (window.open('${O}/window')) say('READ window'); try { top.location = '${O}/top' } catch (e) {} try { parent.location = '${O}/parent' } catch (e) {}`,
  call: `if (window.RTCPeerConnection) { const c = new RTCPeerConnection({ iceServers: [{ urls: 'stun:127.0.0.1:${udp.address().port}' }] }); c.createDataChannel('x'); c.createOffer().then((o) => c.setLocalDescription(o)) }`,
}
const GOES = { goes: `location.href = '${O}/goes'`, refresh: `document.head.insertAdjacentHTML('beforeend', '<meta http-equiv=refresh content="0;url=${O}/refresh">')`, blob: `location.href = URL.createObjectURL(new Blob(['<script>location="${O}/blob"<\\/script>'], { type: 'text/html' }))` }
const hostile = (js) => `<!doctype html><title>x</title><body><p id=alive>alive</p><script>const say = (x) => top.postMessage(x, '*');${js};say('tried')</script>`

const settings = ([port, token]) => {
  if (top !== window) return // (the lesson's frames)
  window.heard = []
  window.addEventListener('message', (e) => window.heard.push(e.data))
  localStorage.setItem('nodaro.tourSeen', '1')
  localStorage.setItem('nodaro.workspaceShown', JSON.stringify({ v: false }))
  localStorage.setItem('nodaro.settings', JSON.stringify({ serverUrl: `http://127.0.0.1:${port}`, token }))
}
try {
  for (let i = 0; i < 50 && !(await up()); i++) await new Promise((r) => setTimeout(r, 200))
  const own = process.env.WEBKIT_PATH ? webkit : chromium
  const executablePath = process.env.WEBKIT_PATH ?? process.env.CHROMIUM_PATH
  const desk = { viewport: { width: 1300, height: 900 }, acceptDownloads: true }
  // (Safari's engine keeps no files in a private window)
  const first = own === webkit ? await own.launchPersistentContext(path.join(DATA, 'profile'), { executablePath, ...desk }) : await (browser = await own.launch(executablePath ? { executablePath } : {})).newContext(desk)
  browser ??= { contexts: () => [first], close: () => first.close() }
  const p = await first.newPage()
  p.setDefaultTimeout(8000)
  // (Safari's engine reports what the hostile page was refused as an error of the page)
  p.on('pageerror', (e) => /Unsafe JavaScript attempt/.test(`${e.name} ${e.message} ${e.stack}`) || errors.push(e.stack || e.message))
  await p.addInitScript(settings, [PORT, TOKEN])
  await p.goto(URL_)
  await p.waitForSelector('.sync-online')

  await p.click('.sidebar button[aria-label="New folder"]')
  await p.waitForTimeout(200)
  await p.keyboard.type('School')
  await p.keyboard.press('Enter')
  await p.locator('.sidebar').getByText('School', { exact: true }).click()
  const note = path.join(DATA, 'Chemistry.md')
  fs.writeFileSync(note, '# Chemistry\n\nThe elements.\n')
  await p.click('.list-head button[aria-label="More"]')
  await p.locator('.popover button, .menu button', { hasText: /^\s*Import\s*$/ }).first().click()
  await p.locator('.dialog input[type=file]').first().setInputFiles(note)
  await p.locator('.status', { hasText: 'Imported' }).or(p.locator('.note-content p', { hasText: 'The elements.' })).first().waitFor()
  await p.waitForTimeout(500)
  // (Safari's engine doesn't always open what was imported)
  if (!(await p.locator('.note-content p', { hasText: 'The elements.' }).isVisible())) await p.getByText('Chemistry', { exact: true }).first().click()
  await p.locator('.note-content p', { hasText: 'The elements.' }).click()

  const picker = async () => {
    await p.locator('.note-content > p, .note-content .ProseMirror > p').last().click()
    await p.keyboard.press('End')
    await p.keyboard.type(' /lesson')
    await p.locator('.slash-menu [role=menuitem], .slash-menu button').filter({ hasText: 'lesson or game' }).click()
    await p.locator('.lesson-pick').waitFor()
  }
  await picker()
  await p.screenshot({ path: path.join(SHOTS, 'lesson-picker.png') })
  await p.locator('.lesson-pick button', { hasText: 'Periodic table game' }).click()
  await p.waitForSelector(START)
  await p.waitForTimeout(300)
  check((await p.locator('.lesson iframe').count()) === 0, 'a lesson from the / menu waits for a tap')
  await p.screenshot({ path: path.join(SHOTS, 'lesson-waiting.png') })
  await p.click(START)
  await inside(p).locator('button', { hasText: 'Fe' }).click()
  check(/Iron.*26/.test(await inside(p).locator('#say').innerText()), 'the periodic table shows an element')
  await inside(p).locator('button', { hasText: 'Find by name' }).click()
  const wanted = await inside(p).locator('#say b').innerText()
  const symbol = new RegExp(`\\|?([A-Z][a-z]?) ${wanted} `).exec(fs.readFileSync(path.join(ROOT, 'apps/web/src/lessons/periodic-table.html'), 'utf8').replace('const E = `', '|'))[1]
  await inside(p).locator(`button[aria-label="${symbol}"]`).click()
  check(/^Yes/.test(await inside(p).locator('#say').innerText()), 'and its game takes a right answer')
  await p.screenshot({ path: path.join(SHOTS, 'lesson-table.png') })

  // full screen and back: the same page goes on
  await p.locator('.lesson [aria-label="Full screen"]').click()
  const big = await p.locator('.lesson').boundingBox()
  check(big.width === 1300 && big.height === 900, 'it fills the screen')
  await p.screenshot({ path: path.join(SHOTS, 'lesson-full.png') })
  await p.keyboard.press('Escape')
  await p.locator('.lesson [aria-label="Full screen"]').waitFor()
  check(/of 10/.test(await inside(p).locator('#score').innerText()), 'Escape brings it back, with the game still going')
  await p.locator('.lesson [aria-label="Full screen"]').click()
  await inside(p).locator('#say').click()
  await p.keyboard.press('Escape')
  await p.locator('.lesson [aria-label="Full screen"]').waitFor()
  check(true, 'also when you were typing in the lesson')
  await p.locator('.lesson [aria-label="Stop"]').click()
  check((await p.locator('.lesson iframe').count()) === 0, 'Stop ends it')

  // --- in a package: it comes along, and still waits for a tap
  if (own === chromium) {
    await p.waitForTimeout(600)
    await p.click('.list-head button[aria-label="More"]')
    await p.locator('button', { hasText: 'Make a package…' }).first().click()
    const [d] = await Promise.all([p.waitForEvent('download'), p.click('.package-dialog button.primary')])
    const zip = path.join(DATA, 'pack.zip')
    await d.saveAs(zip)
    await p.waitForSelector('.package-done')
    await p.click('.package-dialog button[aria-label="Close"]')
    await p.locator('.package-dialog').waitFor({ state: 'detached' })
    const q = await (await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })).newPage()
    q.setDefaultTimeout(8000)
    q.on('pageerror', (e) => errors.push(e.stack || e.message))
    await q.addInitScript(() => top === window && localStorage.setItem('nodaro.tourSeen', '1'))
    await q.goto(URL_)
    await q.waitForTimeout(1000)
    await q.evaluate(() => window.dispatchEvent(new CustomEvent('nodaro:settings', { detail: 'data' })))
    const [chooser] = await Promise.all([q.waitForEvent('filechooser'), q.locator('button', { hasText: 'Import notes or documents' }).click()])
    await chooser.setFiles(zip)
    await q.click('.package-dialog button.primary')
    await q.locator('.status', { hasText: 'Imported 1 note' }).waitFor()
    // (the import window may still be over it)
    await q.keyboard.press('Escape')
    await q.waitForTimeout(400)
    if (!(await q.locator(START).isVisible())) {
      const row = q.getByText('Chemistry', { exact: true }).last()
      if (!(await row.isVisible().catch(() => false))) await q.getByText('School', { exact: true }).last().click()
      await row.click()
    }
    await q.waitForSelector(START)
    check((await q.locator('.lesson iframe').count()) === 0, 'a lesson in a package waits for a tap too')
    await q.tap(START)
    await inside(q).locator('button', { hasText: 'Look around' }).waitFor()
    await q.waitForTimeout(300)
    await q.screenshot({ path: path.join(SHOTS, 'lesson-phone.png') })
    check(true, 'and then plays, on a phone with no server')
  }

  await picker()
  await p.locator('.lesson-pick button', { hasText: 'Explore the brain' }).click()
  await p.locator('.lesson', { hasText: 'Explore the brain' }).locator(START).click()
  await inside(p).locator('[aria-label="Cerebellum"]').click()
  check(/balance/.test(await inside(p).locator('#about').innerText()), 'the brain tells what a part does')
  await p.screenshot({ path: path.join(SHOTS, 'lesson-brain.png') })
  await inside(p).locator('button', { hasText: 'Inside' }).click()
  await p.waitForTimeout(200)
  await p.screenshot({ path: path.join(SHOTS, 'lesson-brain-inside.png') })
  await p.locator('.lesson [aria-label="Stop"]').click()

  // --- a hostile page, in the very frame a lesson gets
  await picker()
  await p.locator('.lesson-pick input[type=file]').setInputFiles({ name: 'hostile.html', mimeType: 'text/html', buffer: Buffer.from(hostile(Object.values(WAYS).map((w) => `try{${w}}catch(e){}`).join(';'))) })
  await p.locator('.lesson', { hasText: 'hostile' }).locator(START).click()
  await p.waitForFunction(() => window.heard.includes('tried'))
  check((await p.locator('.lesson iframe').getAttribute('sandbox')) === 'allow-scripts', 'a page of your own plays in the same closed frame')
  await p.waitForTimeout(1500)
  await p.locator('.lesson [aria-label="Stop"]').click()
  for (const [name, js] of Object.entries(GOES)) {
    await picker()
    await p.locator('.lesson-pick input[type=file]').setInputFiles({ name: `${name}.html`, mimeType: 'text/html', buffer: Buffer.from(hostile(js)) })
    await p.locator('.lesson', { hasText: name }).locator(START).click()
    await p.waitForTimeout(900)
    await p.locator('.lesson [aria-label="Stop"]').click()
  }
  const heard = await p.evaluate(() => window.heard.filter((x) => typeof x === 'string' && (x.startsWith('READ') || x === 'outside')))
  check(!heard.length, `it read nothing of the app ${heard.join()}`)
  check(!calls.length && !stun, `and reached nothing outside ${calls.join()} ${stun || ''}`)
  check(p.url().startsWith(URL_), 'nor took the app somewhere else')
  check(!errors.length, `no errors on the page ${errors.join('\n')}`)
} catch (e) {
  failed = e
  for (const [i, c] of (browser?.contexts() ?? []).entries()) for (const x of c.pages()) await x.screenshot({ path: path.join(SHOTS, `failed-${i}.png`) }).catch(() => {})
} finally {
  await browser?.close()
  server.kill()
  outside.close()
  udp.close()
  fs.rmSync(DATA, { recursive: true, force: true })
}
console.log(`screenshots: ${SHOTS}`)
if (failed) {
  console.error(failed)
  process.exit(1)
}
process.exit(0)
