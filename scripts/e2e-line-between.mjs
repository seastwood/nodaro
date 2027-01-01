import { chromium } from 'playwright'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * A line above, below or between trackers: by a tap or click in the space there, and from the menus.
 *
 *   npm run build && npm run e2e:line-between [screenshot-dir]
 */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SHOTS = process.argv[2] ?? fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-shots-'))
fs.mkdirSync(SHOTS, { recursive: true })
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-e2e-line-'))
const TOKEN = 'e2e-token-0123456789abcdef'
const PORT = 8971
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
/** the note's blocks: a tracker's name in [], or a line's text */
const blocks = (p) =>
  p.evaluate(() =>
    [...document.querySelector('.note-content').children]
      .filter((el) => !el.matches('.ProseMirror-gapcursor, .ProseMirror-widget'))
      .map((el) => {
        const t = el.querySelector('.tk-card')
        return t ? `[${(t.querySelector('.tk-name')?.textContent || t.querySelector('.tk-head input')?.value || (t.querySelector('.tk-choose') ? 'new' : '')).trim()}]` : el.textContent
      }),
  )
const is = async (p, want, what) => {
  const t = Date.now()
  let now
  do {
    now = JSON.stringify(await blocks(p))
    if (now === JSON.stringify(want)) return console.log(`✓ ${what}`)
    await p.waitForTimeout(80)
  } while (Date.now() - t < 5000)
  throw new Error(`check failed: ${what}: ${now}`)
}
/** the middle of the space above (or `dy` from it) the tracker called `name` */
const above = async (p, name, dy = 0) => {
  const r = await p.locator('.tk-card', { hasText: name }).first().boundingBox()
  return [r.x + r.width / 2, r.y - 4 + dy]
}
try {
  for (let i = 0; i < 50 && !(await fetch(`http://127.0.0.1:${PORT}/`).then(() => true, () => false)); i++) await new Promise((r) => setTimeout(r, 200))
  browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {})
  const p = await open({ viewport: { width: 1300, height: 900 } })
  await p.waitForSelector('.sync-online', { timeout: 8000 })
  await p.click('.list-head button[aria-label="New note"]')
  await p.waitForTimeout(400)
  await p.click('.note-content')
  await p.keyboard.type('Gym')
  await p.keyboard.press('Enter')
  const command = async (q, label) => {
    await p.keyboard.press('Control+k')
    await p.keyboard.type(q)
    await p.locator('.cp-list button').filter({ hasText: label }).first().click()
  }
  await command('add tracker', 'Add tracker')
  await p.locator('.tk-choose input').first().waitFor()
  await p.waitForTimeout(150)
  await p.keyboard.type('Bench')
  await p.keyboard.press('Enter')
  await is(p, ['Gym', '[Bench]', ''], 'a tracker')

  // --- the tracker's menu
  await p.locator('.tk-open [aria-label="Tracker menu"]').click()
  await p.screenshot({ path: path.join(SHOTS, '1-menu.png') })
  await p.locator('.tk-menu button', { hasText: 'Tracker below' }).click()
  await p.locator('.tk-choose input').first().waitFor()
  await p.waitForTimeout(150)
  await p.keyboard.type('Squat')
  await p.keyboard.press('Enter')
  await is(p, ['Gym', '[Bench]', '[Squat]', ''], 'another tracker straight below it')
  for (let i = 0; i < 2; i++) await p.locator('.tk-open [aria-label="Fold"]').first().click()
  await p.locator('.tk-closed').nth(1).waitFor()

  // --- a click between them
  await p.mouse.click(...(await above(p, 'Squat')))
  await p.keyboard.type('between')
  await is(p, ['Gym', '[Bench]', 'between', '[Squat]', ''], 'a click between two trackers puts the cursor there')
  await command('line below', 'Add a line below')
  await p.keyboard.type('more')
  await is(p, ['Gym', '[Bench]', 'between', 'more', '[Squat]', ''], '⌘K › Add a line below')
  await p.locator('.tk-closed', { hasText: 'Bench' }).click()
  await p.locator('.tk-open [aria-label="Tracker menu"]').click()
  await p.locator('.tk-menu button', { hasText: 'Line above' }).click()
  await p.keyboard.type('first')
  await is(p, ['Gym', 'first', '[Bench]', 'between', 'more', '[Squat]', ''], 'Line above in its menu')
  await p.locator('.tk-open [aria-label="Fold"]').click()
  // the two lines between them out again, for the phone
  for (let i = 0; i < 2; i++) {
    await p.locator('.note-content > p', { hasText: i ? 'between' : 'more' }).click()
    await p.keyboard.press('End')
    for (let n = i ? 8 : 5; n > 0; n--) await p.keyboard.press('Backspace')
  }
  await is(p, ['Gym', 'first', '[Bench]', '[Squat]', ''], '(taken out again)')
  await p.waitForTimeout(800)

  // --- a phone
  const phone = await open({ viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 })
  await phone.locator('text=All Notes').first().click()
  await phone.locator('.note-row', { hasText: 'Gym' }).first().click()
  await phone.locator('.tk-closed').nth(1).waitFor()
  await phone.waitForTimeout(500)
  // a finger a little off: on the edge of the tracker below
  await phone.touchscreen.tap(...(await above(phone, 'Squat', 7)))
  await is(phone, ['Gym', 'first', '[Bench]', '', '[Squat]', ''], 'a tap between two trackers opens a line')
  check((await phone.locator('.tk-open').count()) === 0, 'and no tracker')
  await phone.keyboard.type('tapped')
  await is(phone, ['Gym', 'first', '[Bench]', 'tapped', '[Squat]', ''], 'with the cursor in it')
  await phone.screenshot({ path: path.join(SHOTS, '2-phone.png') })
  const r = await phone.locator('.tk-closed', { hasText: 'Squat' }).boundingBox()
  await phone.touchscreen.tap(r.x + r.width / 2, r.y + r.height / 2)
  await phone.locator('.tk-open').waitFor()
  await is(phone, ['Gym', 'first', '[Bench]', 'tapped', '[Squat]', ''], 'a tap on a tracker still opens it')
  await phone.locator('.tk-open [aria-label="Tracker menu"]').tap()
  await phone.screenshot({ path: path.join(SHOTS, '3-phone-menu.png') })
  await phone.locator('.tk-menu button', { hasText: 'Line below' }).tap()
  await phone.waitForTimeout(500)
  await phone.keyboard.type('under')
  await is(phone, ['Gym', 'first', '[Bench]', 'tapped', '[Squat]', 'under'], 'Line below in its menu, on a phone')
  await phone.locator('.tk-open [aria-label="Tracker menu"]').tap()
  await phone.locator('.tk-menu button', { hasText: 'Tracker above' }).tap()
  await phone.locator('.tk-choose input').first().waitFor()
  await phone.waitForTimeout(500)
  check(await phone.evaluate(() => Boolean(document.activeElement?.closest('.tk-choose'))), 'Tracker above: you can type its name right away')
  await phone.keyboard.type('Row')
  await phone.keyboard.press('Enter')
  await is(phone, ['Gym', 'first', '[Bench]', 'tapped', '[Row]', '', '[Squat]', 'under'], 'and it’s there, with a line to go on writing (Enter)')

  // --- in a table cell
  await p.click('.list-head button[aria-label="New note"]')
  await p.waitForTimeout(400)
  await p.click('.note-content')
  await p.keyboard.type('Table')
  await p.keyboard.press('Enter')
  await command('insert table', 'Insert table')
  await p.locator('.note-content th').first().click()
  await command('add tracker', 'Add tracker')
  await p.locator('.tk-choose input').first().waitFor()
  await p.waitForTimeout(150)
  await p.keyboard.type('Cell')
  await p.keyboard.press('Enter')
  const cell = p.locator('.note-content th').first()
  const kids = () => cell.evaluate((el) => [...el.children].map((c) => (c.querySelector('.tk-card') ? '[]' : c.textContent)).join('|'))
  const was = await kids()
  const box = await cell.boundingBox()
  const first = await cell.locator('.tk-card').boundingBox()
  await p.mouse.click(box.x + box.width / 2, (box.y + first.y) / 2)
  await p.keyboard.type('over')
  await p.waitForTimeout(200)
  check(!was.startsWith('over') && (await kids()).startsWith('over|[]'), `a click above a tracker in a table cell (${was} → ${await kids()})`)
  check(!errors.length, `no errors on the page ${errors.join('\n')}`)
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
