import { chromium } from 'playwright'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * Addresses of your own notes in a real browser: from an old domain or IP they still open here,
 * pasted they become note links, and copied links start with the address chosen for them.
 *
 *   npm run build && npm run e2e:note-addresses [-- screenshot-dir]
 */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SHOTS = process.argv[2] ?? fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-shots-'))
fs.mkdirSync(SHOTS, { recursive: true })
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-e2e-addresses-'))
const TOKEN = 'e2e-token-0123456789abcdef'
const PORT = Number(process.env.PORT ?? 8961)
const BASE = `http://127.0.0.1:${PORT}`
if (await fetch(BASE).then(() => true, () => false)) throw new Error(`port ${PORT} is in use`)
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {})
const server = spawn('node', [path.join(ROOT, 'apps/server/dist/index.js')], {
  env: { ...process.env, NODARO_TOKEN: TOKEN, NODARO_DATA_DIR: DATA, NODARO_PORT: String(PORT), NODARO_HTTPS_PORT: String(PORT + 1), NODARO_SHARE_PORT: '0', NODARO_WEB_DIR: path.join(ROOT, 'apps/web/dist'), NODARO_BACKUP_INTERVAL_HOURS: '0' },
  stdio: 'ignore',
})
const errors = []
const check = (ok, what, got) => {
  if (!ok) throw new Error(`check failed: ${what} (${JSON.stringify(got)})`)
  console.log(`✓ ${what}`)
}
let failed = null
let p
try {
  for (let i = 0; i < 50 && !(await fetch(BASE).then(() => true, () => false)); i++) await new Promise((r) => setTimeout(r, 200))
  const context = await browser.newContext({ viewport: { width: 1300, height: 800 }, permissions: ['clipboard-read', 'clipboard-write'] })
  p = await context.newPage()
  p.setDefaultTimeout(6000)
  p.on('pageerror', (e) => errors.push(e.stack || e.message))
  await p.addInitScript(([url, token]) => {
    localStorage.setItem('nodaro.tourSeen', '1')
    localStorage.setItem('nodaro.workspaceShown', JSON.stringify({ v: false }))
    localStorage.setItem('nodaro.settings', JSON.stringify({ serverUrl: url, token }))
  }, [BASE, TOKEN])
  await p.goto(BASE)
  await p.waitForSelector('.sync-online', { state: 'attached', timeout: 8000 })
  const newNote = async (title) => {
    await p.click('.list-head button[aria-label="New note"]')
    await p.waitForSelector('.note-content')
    await p.waitForTimeout(500)
    await p.evaluate((t) => document.querySelector('.ProseMirror').editor.commands.setContent({ type: 'doc', content: [{ type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: t }] }, { type: 'paragraph' }] }), title)
    await p.waitForTimeout(700)
    return p.getAttribute('.note-content', 'data-note-id')
  }
  const openId = () => p.getAttribute('.note-content', 'data-note-id')
  const target = await newNote('Shed plan')
  const from = await newNote('Links')
  const old = `http://192.168.77.7:8787/#note=${target}`

  // saved in a note before the address changed
  await p.evaluate((href) => document.querySelector('.ProseMirror').editor.commands.insertContentAt(document.querySelector('.ProseMirror').editor.state.doc.content.size - 1, { type: 'text', text: 'the old link', marks: [{ type: 'link', attrs: { href } }] }), old)
  await p.click('.ProseMirror a[href]')
  await p.waitForSelector(`.note-content[data-note-id="${target}"]`)
  check(context.pages().length === 1, 'an address with an old IP opens the note here, not a new tab', context.pages().length)

  await p.click('.note-row:has-text("Links"), [data-row="note"]:has-text("Links")')
  await p.waitForSelector(`.note-content[data-note-id="${from}"]`)
  await p.evaluate((t) => navigator.clipboard.writeText(t), old)
  await p.waitForTimeout(700) // (its editor can be made twice as it opens)
  await p.click('.ProseMirror h1')
  await p.keyboard.press('Control+End')
  await p.keyboard.press('Enter')
  await p.keyboard.press('Control+v')
  await p.waitForSelector('.ProseMirror .note-link:has-text("Shed plan")')
  console.log('✓ pasted, it becomes a note link with the note’s title')
  await p.keyboard.press('Enter')
  await p.evaluate((t) => navigator.clipboard.writeText(`- [ ] see ${t}\n- [ ] milk`), old)
  await p.keyboard.press('Control+v')
  await p.waitForSelector('.ProseMirror ul[data-type="taskList"] .note-link:has-text("Shed plan")')
  console.log('✓ in a pasted checklist too')
  await p.screenshot({ path: path.join(SHOTS, 'pasted.png') })
  await p.locator('.ProseMirror .note-link button').first().click()
  await p.waitForSelector(`.note-content[data-note-id="${target}"]`)
  check((await openId()) === target, 'which opens it')

  // the address for links
  await p.keyboard.press('Control+,')
  if (!(await p.locator('.settings-pane').count())) await p.locator('button[aria-label="Settings"], button:has-text("Settings")').first().click()
  await p.waitForSelector('.settings-pane')
  await p.locator('[role="tab"]:has-text("Sync")').first().click()
  const box = p.getByLabel('Address for links')
  await box.fill('javascript://x')
  await p.locator('form', { has: box }).getByRole('button', { name: 'Save' }).click()
  await p.waitForSelector('.settings-pane .error-text')
  await box.fill('notes.example.com/')
  await p.locator('form', { has: box }).getByRole('button', { name: 'Save' }).click()
  await box.scrollIntoViewIfNeeded()
  check((await box.inputValue()) === 'https://notes.example.com', 'the address is tidied and kept', await box.inputValue())
  await p.screenshot({ path: path.join(SHOTS, 'settings.png') })
  await p.waitForTimeout(800)
  const { url } = await (await fetch(`${BASE}/api/calendar`, { headers: { Authorization: `Bearer ${TOKEN}` } })).json()
  check(url.startsWith('https://notes.example.com/calendar/'), 'the calendar feed uses it', url)
  if (errors.length) throw new Error(`page errors:\n${errors.join('\n')}`)
} catch (e) {
  failed = e
  await p?.screenshot({ path: path.join(SHOTS, 'failed.png') }).catch(() => {})
} finally {
  await browser.close()
  server.kill()
  fs.rmSync(DATA, { recursive: true, force: true })
}
console.log(`screenshots: ${SHOTS}`)
if (failed) {
  console.error(failed)
  process.exit(1)
}
