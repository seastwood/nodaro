import { chromium } from 'playwright'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * End-to-end check of "Forgot password?": a locked folder gets a new password
 * with the server's access token, and not with a device's own key or a wrong
 * one, nor while the device is out of step with the server; an encrypted
 * folder isn't offered it.
 *
 *   npm run build && node scripts/e2e-forgot-password.mjs [screenshot-dir]
 */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SHOTS = process.argv[2] ?? fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-forgot-shots-'))
fs.mkdirSync(SHOTS, { recursive: true })
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-forgot-'))
const TOKEN = 'e2e-token-0123456789abcdef'
const PORT = 8847
const server = spawn('node', [path.join(ROOT, 'apps/server/dist/index.js')], {
  env: { ...process.env, NODARO_TOKEN: TOKEN, NODARO_DATA_DIR: DATA, NODARO_PORT: String(PORT), NODARO_WEB_DIR: path.join(ROOT, 'apps/web/dist'), NODARO_BACKUP_INTERVAL_HOURS: '0', NODARO_SHARE_PORT: '0' },
  stdio: ['ignore', 'ignore', 'inherit'],
})
const URL = `http://127.0.0.1:${PORT}/`
for (let i = 0; i < 60 && !(await fetch(URL).catch(() => null)); i++) await new Promise((r) => setTimeout(r, 250))
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {})
const errors = []

async function device(name) {
  const ctx = await browser.newContext({ viewport: { width: 1180, height: 820 } })
  const page = await ctx.newPage()
  page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`))
  await page.goto(URL)
  await page.evaluate(([u, t]) => {
    localStorage.setItem('nodaro.settings', JSON.stringify({ serverUrl: u, token: t }))
    localStorage.setItem('nodaro.workspaceShown', JSON.stringify({ v: false }))
    localStorage.setItem('nodaro.tourSeen', 'true')
  }, [URL.slice(0, -1), TOKEN])
  await page.reload()
  await page.waitForSelector('.app')
  await page.waitForSelector('.sync-online', { timeout: 15000 })
  return page
}

const row = (p, name) => p.locator('.folder-row', { has: p.locator('.folder-name', { hasText: new RegExp(`^${name}$`) }) })
async function folderMenu(p, name, item) {
  await row(p, name).hover()
  await row(p, name).locator('.row-menu').click()
  await p.click(`[role="menu"] >> text=${item}`)
}
async function newFolder(p, name) {
  await p.click('button[aria-label="New folder"]')
  await p.keyboard.type(name)
  await p.keyboard.press('Enter')
  await row(p, name).waitFor()
}
const dialog = (p) => p.locator('.password-dialog')
async function lock(p, name, password, encrypt = false) {
  await folderMenu(p, name, 'Lock with password…')
  const inputs = dialog(p).locator('input[autocomplete="new-password"]')
  await inputs.nth(0).fill(password)
  await inputs.nth(1).fill(password)
  if (encrypt) await dialog(p).locator('label.check', { hasText: 'Encrypt its notes too' }).locator('input').check()
  await dialog(p).locator('button[type="submit"]').click()
  await dialog(p).waitFor({ state: 'detached', timeout: 20000 })
  await folderMenu(p, name, 'Lock now')
}

let failed = false
const check = (ok, msg) => {
  console.log(`${ok ? '✓' : '✗'} ${msg}`)
  if (!ok) failed = true
}

try {
  const p = await device('A')
  const { token: deviceKey } = await (await fetch(`${URL}api/devices`, { method: 'POST', headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' }, body: '{"name":"Phone"}' })).json()

  await newFolder(p, 'Private')
  await lock(p, 'Private', 'the old one')
  await row(p, 'Private').click()
  await dialog(p).locator('text=Forgot password?').click()
  const token = dialog(p).locator('label', { hasText: 'Access token' }).locator('input')
  const fresh = dialog(p).locator('input[autocomplete="new-password"]')
  await fresh.nth(0).fill('the new one')
  await fresh.nth(1).fill('the new one')
  await p.screenshot({ path: path.join(SHOTS, 'reset.png') })
  for (const [what, value] of [['a wrong token', 'not-the-token-0123456789'], ['a device’s own key', deviceKey]]) {
    await token.fill(value)
    await dialog(p).locator('button[type="submit"]').click()
    await dialog(p).locator('.error-text', { hasText: 'not your server’s access token' }).waitFor()
    check(true, `${what} is turned down`)
  }
  await token.fill(TOKEN)
  await dialog(p).locator('button[type="submit"]').click()
  await dialog(p).waitFor({ state: 'detached', timeout: 20000 })
  check((await p.locator('.locked-screen').count()) === 0, 'the access token sets a new password and opens the folder')

  await folderMenu(p, 'Private', 'Lock now')
  await row(p, 'Private').click()
  const current = dialog(p).locator('input[autocomplete="current-password"]')
  await current.fill('the old one')
  await dialog(p).locator('button[type="submit"]').click()
  await dialog(p).locator('.error-text').waitFor()
  check(true, 'the old password no longer opens it')
  await current.fill('the new one')
  await dialog(p).locator('button[type="submit"]').click()
  await dialog(p).waitFor({ state: 'detached', timeout: 20000 })
  check(true, 'the new one does')

  await newFolder(p, 'Vault')
  await lock(p, 'Vault', 'secret words', true)
  await row(p, 'Vault').click()
  await dialog(p).waitFor()
  check((await dialog(p).locator('text=Forgot password?').count()) === 0, 'an encrypted folder has no “Forgot password?”')
  await dialog(p).locator('text=Cancel').click()

  // the server answers, but sync doesn't connect: the folder may have been encrypted elsewhere meanwhile
  await p.routeWebSocket(/\/sync/, (ws) => ws.close())
  await p.reload()
  await row(p, 'Private').click()
  await dialog(p).locator('text=Forgot password?').click()
  await token.fill(TOKEN)
  await fresh.nth(0).fill('a third one')
  await fresh.nth(1).fill('a third one')
  await dialog(p).locator('button[type="submit"]').click()
  await dialog(p).locator('.error-text', { hasText: 'isn’t up to date' }).waitFor()
  check(true, 'nothing is reset while the device is out of step with the server')
  check(errors.length === 0, `no page errors${errors.length ? `: ${errors.join('; ')}` : ''}`)
} catch (e) {
  console.error(e)
  failed = true
} finally {
  await browser.close()
  server.kill()
}
process.exit(failed ? 1 : 0)
