import { chromium } from 'playwright'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * A note about a day in a tracker: written, changed, on an earlier day, and on a phone.
 *
 *   npm run build && npm run e2e:tracker-note [screenshot-dir]
 */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SHOTS = process.argv[2] ?? fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-shots-'))
fs.mkdirSync(SHOTS, { recursive: true })
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-e2e-tknote-'))
const TOKEN = 'e2e-token-0123456789abcdef'
const PORT = 8975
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
  await p.keyboard.press('Control+k')
  await p.keyboard.type('add tracker')
  await p.locator('.cp-list button').filter({ hasText: 'Add tracker' }).first().click()
  await p.locator('.tk-choose input').first().waitFor()
  await p.waitForTimeout(150)
  await p.keyboard.type('Pull-ups')
  await p.keyboard.press('Enter')
  const tools = (q, name) => q.locator('.tk-tools button', { hasText: name })
  const box = (q) => q.locator('textarea[aria-label="Note for this day"]')
  await tools(p, 'Set').waitFor()

  await tools(p, 'Note').click()
  check(await box(p).evaluate((el) => el === document.activeElement), 'Note opens a box with the cursor in it')
  await p.keyboard.type('assisted')
  await tools(p, 'Set').click()
  await p.locator('.tk-goal', { hasText: 'assisted' }).waitFor()
  check((await p.locator('input.tk-cell').count()) > 0, 'adding a set saves the note and adds the set')
  check((await tools(p, 'Note').count()) === 0, 'one note a day')
  await p.locator('.tk-goal', { hasText: 'assisted' }).click()
  await p.keyboard.type(' XX')
  await p.keyboard.press('Escape')
  check((await p.locator('.tk-goal').textContent()) === 'assisted', 'Escape leaves it as it was')

  // an earlier day
  const earlier = await p.evaluate(() => {
    const d = new Date(Date.now() - 3 * 86400000)
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  })
  await p.locator('.tk-daypick input').fill(earlier)
  await tools(p, 'Note').click()
  await p.keyboard.type('sore shoulder')
  await p.locator('.tk-link', { hasText: 'Back to today' }).click()
  await p.locator('.tk-session .tk-day-note', { hasText: 'sore shoulder' }).waitFor()
  check((await p.locator('.tk-goal').textContent()) === 'assisted', 'each day has its own; the earlier one is in the history')
  await p.screenshot({ path: path.join(SHOTS, '1-open.png') })
  await p.locator('.tk-open [aria-label="Fold"]').click()
  check((await p.locator('.tk-closed').textContent()).includes('assisted'), 'the folded tracker shows it')
  await p.waitForTimeout(800)

  const phone = await open({ viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 })
  await phone.locator('text=All Notes').first().click()
  await phone.locator('.note-row', { hasText: 'Gym' }).first().click()
  // (open by itself: today has a set and isn't done)
  await phone.locator('.tk-open').waitFor()
  await phone.waitForTimeout(500)
  await phone.locator('.tk-session', { hasText: 'sore shoulder' }).tap()
  await phone.locator('.tk-goal', { hasText: 'sore shoulder' }).tap()
  check(await box(phone).evaluate((el) => el === document.activeElement), 'on a phone: a tap on a day, then on its note, changes it')
  await box(phone).fill('')
  await tools(phone, 'Set').tap()
  await tools(phone, 'Note').waitFor()
  check((await phone.locator('.tk-goal').count()) === 0, 'an emptied note is gone')
  await tools(phone, 'Note').tap()
  check(await box(phone).evaluate((el) => el === document.activeElement), 'and Note starts a new one')
  await phone.keyboard.type('with a band')
  await phone.screenshot({ path: path.join(SHOTS, '2-phone.png') })
  await tools(phone, 'Done').tap()
  await phone.locator('.tk-session .tk-day-note', { hasText: 'with a band' }).waitFor()
  console.log('✓ Done saves it')
  await phone.screenshot({ path: path.join(SHOTS, '3-phone.png') })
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
