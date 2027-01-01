import { chromium } from 'playwright'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * A folder made into a package, and the package imported on another Nodaro (with no server) and on the same one.
 *
 *   npm run build && npm run e2e:packages [screenshot-dir]
 */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SHOTS = process.argv[2] ?? fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-shots-'))
fs.mkdirSync(SHOTS, { recursive: true })
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-e2e-packages-'))
const TOKEN = 'e2e-token-0123456789abcdef'
const PORT = 8893
const URL_ = `http://127.0.0.1:${PORT}/`
const up = () => fetch(URL_).then(() => true, () => false)
if (await up()) throw new Error(`port ${PORT} is in use`)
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
const open = async (o, connected) => {
  const p = await (await browser.newContext({ acceptDownloads: true, ...o })).newPage()
  p.setDefaultTimeout(8000)
  p.on('pageerror', (e) => errors.push(e.stack || e.message))
  await p.addInitScript(([port, token, on]) => {
    localStorage.setItem('nodaro.tourSeen', '1')
    localStorage.setItem('nodaro.workspaceShown', JSON.stringify({ v: false }))
    if (on) localStorage.setItem('nodaro.settings', JSON.stringify({ serverUrl: `http://127.0.0.1:${port}`, token }))
  }, [PORT, TOKEN, connected])
  await p.goto(URL_)
  return p
}
const importZip = async (p, files) => {
  await p.click('.list-head button[aria-label="More"]')
  await p.locator('.popover button, .menu button', { hasText: /^\s*Import\s*$/ }).first().click()
  await p.locator('.dialog input[type=file]').first().setInputFiles(files)
}
try {
  for (let i = 0; i < 50 && !(await up()); i++) await new Promise((r) => setTimeout(r, 200))
  browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {})
  const p = await open({ viewport: { width: 1300, height: 900 } }, true)
  await p.waitForSelector('.sync-online')

  // a folder with a note, a to-do that's ticked and a tag
  const md = path.join(DATA, 'Cardiac.md')
  fs.mkdirSync(path.join(DATA, 'in'), { recursive: true })
  fs.writeFileSync(md, '# Cardiac\n\nThe heart has **four** chambers. #anatomy\n\n- [x] read it\n\n| a | b |\n|---|---|\n| 1 | 2 |\n')
  await p.click('.sidebar button[aria-label="New folder"]')
  await p.waitForTimeout(200)
  await p.keyboard.type('Nursing')
  await p.keyboard.press('Enter')
  await p.locator('.sidebar', { hasText: 'Nursing' }).getByText('Nursing', { exact: true }).click()
  await importZip(p, md)
  await p.waitForSelector('.note-content table')
  await p.waitForTimeout(900)

  await p.click('.list-head button[aria-label="More"]')
  await p.locator('button', { hasText: 'Make a package…' }).first().click()
  await p.fill('.package-dialog label:has-text("Made by") input', 'Pat')
  await p.fill('.package-dialog textarea', 'Start with the heart.')
  await p.screenshot({ path: path.join(SHOTS, 'package-make.png') })
  const [download] = await Promise.all([p.waitForEvent('download'), p.click('.package-dialog button.primary')])
  const zip = path.join(DATA, download.suggestedFilename())
  await download.saveAs(zip)
  check(/^Nursing \(Nodaro package\)\.zip$/.test(download.suggestedFilename()), 'a folder is made into a package')
  await p.waitForSelector('.package-done')
  await p.keyboard.press('Escape')

  // --- someone else, on a phone, with no server
  const q = await open({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }, false)
  await q.waitForTimeout(1200)
  await q.evaluate(() => window.dispatchEvent(new CustomEvent('nodaro:settings', { detail: 'data' })))
  const [chooser] = await Promise.all([q.waitForEvent('filechooser'), q.locator('button', { hasText: 'Import notes or documents' }).click()])
  await chooser.setFiles(zip)
  await q.waitForSelector('.package-dialog .package-title')
  await q.screenshot({ path: path.join(SHOTS, 'package-look.png') })
  const about = await q.textContent('.package-dialog')
  check(/by Pat/.test(about) && /Start with the heart/.test(about) && /1 note/.test(about), 'it says what’s in it before it’s imported')
  await q.click('.package-dialog button.primary')
  await q.locator('.status', { hasText: 'Imported 1 note' }).waitFor()
  check(/folder “Nursing”/.test(await q.locator('.status', { hasText: 'Imported' }).textContent()), 'imported with no server, on a phone')

  // --- the same Nodaro: a copy, and the first stays
  await importZip(p, zip)
  await p.waitForSelector('.package-dialog .package-title')
  await p.click('.package-dialog button:has-text("Cancel")')
  await p.locator('.dialog', { hasText: 'Nothing was imported' }).waitFor()
  check(true, 'Cancel imports nothing')
  await p.locator('.dialog input[type=file]').first().setInputFiles(zip)
  await p.click('.package-dialog button.primary')
  await p.waitForFunction(() => [...document.querySelectorAll('.sidebar *')].filter((e) => !e.children.length && e.textContent === 'Nursing').length >= 2)
  await p.waitForSelector('.note-content table')
  const text = await p.textContent('.note-content')
  check(/four chambers/.test(text) && (await p.locator('.note-content strong', { hasText: 'four' }).count()) === 1, 'the copy has the note, with its formatting and table')
  check((await p.locator('.note-content input[type=checkbox]:checked').count()) === 0, 'my ticks didn’t go along')
  check(!errors.length, `no errors on the page ${errors.join('\n')}`)
} catch (e) {
  failed = e
  for (const [i, c] of (browser?.contexts() ?? []).entries()) await c.pages()[0]?.screenshot({ path: path.join(SHOTS, `failed-${i}.png`) }).catch(() => {})
} finally {
  await browser?.close()
  server.kill('SIGKILL')
  fs.rmSync(DATA, { recursive: true, force: true })
}
if (failed) {
  console.error(failed, errors, SHOTS)
  process.exit(1)
}
console.log(`All good. Screenshots: ${SHOTS}`)
