import { chromium } from 'playwright'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * Coloured boxes: typed, from the “/” menu, their kind changed, on a phone, on a shared page and in Present.
 *
 *   npm run build && npm run e2e:boxes [screenshot-dir]
 */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SHOTS = process.argv[2] ?? fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-shots-'))
fs.mkdirSync(SHOTS, { recursive: true })
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-e2e-boxes-'))
const TOKEN = 'e2e-token-0123456789abcdef'
const PORT = 8986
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
  const line = async (t) => (await p.keyboard.type(t, { delay: 3 }), p.keyboard.press('Enter'))
  await line('Boxes')
  const box = (kind) => p.locator(`.note-content .note-box.box-${kind}`)
  // --- typed as in Markdown
  await p.keyboard.type('> [!warning] Hot oil')
  await box('warning').waitFor()
  check((await p.locator('.box-head.open .box-mark').evaluate((m) => m.getBoundingClientRect().width)) > 20, 'typed: its first line shows while you’re in it')
  await p.keyboard.press('Enter')
  await p.keyboard.type('Keep a lid near')
  check((await p.locator('.box-mark').evaluate((m) => m.getBoundingClientRect().width)) < 1, 'and is hidden once you go on')
  await p.keyboard.press('Enter')
  await p.keyboard.press('Enter')
  check((await box('warning').locator('p').count()) === 2, 'Enter on an empty line leaves the box')
  // --- from the “/” menu
  for (const kind of ['note', 'tip', 'important']) {
    await p.keyboard.type(`/${kind}`)
    await p.locator('.slash-menu button', { hasText: new RegExp(`${kind} box`, 'i') }).first().waitFor()
    await p.keyboard.press('Enter')
    await p.keyboard.type(`A ${kind}`)
    check(/^A /.test(await box(kind).locator('p').nth(1).innerText()), `“/” adds a ${kind} box, the cursor in it`)
    await p.keyboard.press('Enter')
    await p.keyboard.press('Enter')
  }
  await p.keyboard.type('After')
  await p.keyboard.press('Enter')
  await p.keyboard.type('[ ] buy a lid')
  await p.screenshot({ path: path.join(SHOTS, 'light.png') })
  // --- its kind, from its name
  await box('note').locator('select').selectOption('tip')
  check((await box('tip').count()) === 2 && (await box('note').count()) === 0, 'its name changes the kind')
  await box('tip').first().locator('select').selectOption('note')
  await p.evaluate(() => (document.documentElement.dataset.theme = 'dark'))
  await p.waitForTimeout(300)
  await p.screenshot({ path: path.join(SHOTS, 'dark.png') })

  // --- a shared page
  const noteId = await p.locator('.note-content').first().getAttribute('data-note-id')
  await p.waitForTimeout(2500)
  const shared = (await (await fetch(`http://127.0.0.1:${PORT}/api/notes/${noteId}/share`, { method: 'POST', headers: { Authorization: `Bearer ${TOKEN}` } })).json()).url
  const s = await (await browser.newContext({ viewport: { width: 800, height: 900 } })).newPage()
  await s.goto(shared.replace(/^https?:\/\/[^/]+/, `http://127.0.0.1:${PORT}`))
  check((await s.locator('.note-box').count()) === 4 && (await s.locator('.box-title').first().textContent()) === 'Warning: Hot oil', 'the shared page has the boxes')
  check((await s.locator('ul.tasks span.box').evaluate((t) => getComputedStyle(t).borderLeftWidth)) === '0px', 'and a to-do’s tick isn’t one')
  await s.screenshot({ path: path.join(SHOTS, 'shared.png') })

  // --- a phone
  const phone = await open({ viewport: { width: 390, height: 800 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 })
  await phone.locator('text=All Notes').first().click()
  await phone.locator('.note-row', { hasText: 'Boxes' }).first().click()
  await phone.locator('.note-box').nth(3).waitFor()
  await phone.locator('.note-box p', { hasText: 'Keep a lid' }).tap()
  await phone.keyboard.type('!')
  const size = await phone.locator('.box-name select').first().evaluate((x) => x.getBoundingClientRect().height)
  check(size >= 30 && (await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth)), `on a phone: the name is big enough to tap (${size})`)
  await phone.screenshot({ path: path.join(SHOTS, 'phone.png') })

  // --- presented as slides
  await p.locator('.note-content > p').first().click()
  await p.keyboard.press('Control+k')
  await p.keyboard.type('present this note')
  await p.locator('.cp-list button').filter({ hasText: 'Present this note' }).first().click()
  await p.locator('.present').waitFor()
  for (let i = 0; i < 3 && !(await p.locator('.present .box-warning').isVisible().catch(() => false)); i++) (await p.keyboard.press('ArrowRight'), await p.waitForTimeout(300))
  check((await p.locator('.present .box-warning .box-title').first().textContent()) === 'Warning: Hot oil', 'presented: the boxes')
  await p.screenshot({ path: path.join(SHOTS, 'present.png') })
  await p.keyboard.press('Escape')
  check(!errors.length, `no errors on the page ${errors.join()}`)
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
