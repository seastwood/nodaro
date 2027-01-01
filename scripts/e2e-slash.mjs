import { chromium } from 'playwright'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-e2e-slash-'))
const TOKEN = 'e2e-token-0123456789abcdef'
const PORT = 8979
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
  const p = await open({ hasTouch: true, viewport: { width: 1300, height: 900 } })
  await p.waitForSelector('.sync-online', { timeout: 8000 })
  await p.click('.list-head button[aria-label="New note"]')
  await p.waitForTimeout(400)
  await p.click('.note-content')
  const type = s => p.keyboard.type(s, { delay: 20 })
  const press = key => p.keyboard.press(key)
  const menu = p.locator('.slash-menu')
  const note = p.locator('.note-content')
  await type('Greetings')
  const row = p.locator('li', { has: p.locator('.note-title', { hasText: 'Greetings' }) }).first()
  const more = async label => {
    await row.hover()
    await row.locator('.row-more').click()
    await p.getByText(label, { exact: true }).last().click()
  }
  await more('Save as template')
  await p.locator('.folder-name', { hasText: 'Templates' }).click()
  await more('Piece of text (/)')
  await p.getByText('All Notes', { exact: true }).first().click()
  await p.click('.list-head button[aria-label="New note"]')
  await p.waitForTimeout(400)
  await note.click()
  await type('a/')
  check(!await menu.count(), 'slash inside a word stays literal')
  await type(' /')
  await menu.waitFor()
  await press('Escape')
  check(!await menu.count() && await note.textContent() === 'a/ /', 'Escape keeps the slash')
  await type(' /gree')
  await menu.getByText('Greetings').tap()
  await note.getByText('a/ / Greetings').waitFor()
  check(true, 'tap inserts template text inline')
  await press('Enter')
  await type('/heading')
  await press('Enter')
  await type('Trip')
  await note.locator('h2', { hasText: 'Trip' }).waitFor()
  check(true, 'Enter applies heading')
  await press('Enter')
  await type('/table')
  await menu.waitFor()
  await press('ArrowLeft')
  check(!await menu.count(), 'moving away closes menu')
  await press('End')
  await type(' /table')
  await press('Enter')
  await note.locator('table').first().waitFor()
  check(!errors.length, 'table inserted without errors')
  await p.locator('button[aria-label="Settings"]:visible').first().click()
  await p.getByLabel('Show a menu when I type / in a note').uncheck()
  await press('Escape')
  await note.locator('h2').click()
  await press('End')
  await type(' /')
  check(!await menu.count() && (await note.innerText()).includes('Trip /'), 'switch disables the menu')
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
