import { chromium, webkit } from 'playwright'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * A note whose copy on this device can't be read (never answers, or is damaged) still opens, with the
 * server's copy; without the server it says what's going on, with a way back – never a blank page.
 *
 *   npm run build && npm run e2e:note-opens [-- screenshot-dir]     (BROWSER=webkit: Safari's engine)
 */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const temp = (what) => fs.mkdtempSync(path.join(os.tmpdir(), `nodaro-${what}-`))
const SHOTS = process.argv[2] ?? temp('shots')
fs.mkdirSync(SHOTS, { recursive: true })
const TOKEN = 'e2e-token-0123456789abcdef'
const PORT = Number(process.env.PORT ?? 8951)
const URL_ = `http://127.0.0.1:${PORT}/`
const up = () => fetch(URL_).then(() => true, () => false)
if (await up()) throw new Error(`port ${PORT} is in use`)
const context = await (process.env.BROWSER === 'webkit' ? webkit : chromium).launchPersistentContext(temp('profile'), { executablePath: process.env.BROWSER_PATH || undefined, viewport: { width: 402, height: 874 }, hasTouch: true, isMobile: true })
const server = spawn('node', [path.join(ROOT, 'apps/server/dist/index.js')], {
  env: { ...process.env, NODARO_TOKEN: TOKEN, NODARO_DATA_DIR: temp('e2e-opens'), NODARO_PORT: String(PORT), NODARO_HTTPS_PORT: String(PORT + 1), NODARO_SHARE_PORT: '0', NODARO_WEB_DIR: path.join(ROOT, 'apps/web/dist'), NODARO_BACKUP_INTERVAL_HOURS: '0' },
  stdio: 'ignore',
})
const page = await context.newPage()
const ok = (what) => console.log(`✓ ${what}`)
let failed = null
try {
  for (let i = 0; i < 50 && !(await up()); i++) await new Promise((r) => setTimeout(r, 200))
  page.setDefaultTimeout(9000)
  await page.addInitScript(([port, token]) => {
    localStorage.setItem('nodaro.tourSeen', '1')
    localStorage.setItem('nodaro.workspaceShown', JSON.stringify({ v: false }))
    localStorage.setItem('nodaro.settings', JSON.stringify({ serverUrl: `http://127.0.0.1:${port}`, token }))
    // "stall": this device's copies of notes never answer
    const open = IDBFactory.prototype.open
    IDBFactory.prototype.open = function (name, ...more) {
      return localStorage.getItem('stall') && name.startsWith('nodaro:note:') ? {} : open.call(this, name, ...more)
    }
    if (localStorage.getItem('noServer')) window.WebSocket = class extends EventTarget { close() {} send() {} }
  }, [PORT, TOKEN])
  await page.goto(URL_)
  await page.waitForSelector('.sync-online', { state: 'attached' })
  await page.locator('.folder-row', { hasText: 'All Notes' }).click()
  await page.waitForTimeout(400)
  await page.locator('button[aria-label="New note"]:visible').first().click()
  await page.waitForSelector('.note-content')
  await page.evaluate(() => document.querySelector('.ProseMirror').editor.commands.setContent('<h1>Prompts</h1><p>first words</p>'))
  await page.waitForTimeout(1500)
  const shows = (text) => page.waitForFunction((t) => document.querySelector('.note-content')?.textContent.includes(t) && document.querySelector('.editor button[aria-label="Back"]'), text)

  await page.evaluate(() => localStorage.setItem('stall', '1'))
  await page.reload()
  await page.getByText('Opening this note…').waitFor()
  await page.screenshot({ path: path.join(SHOTS, 'opening.png') })
  await shows('first words')
  ok('this device’s copy never answers: the note opens from the server, with its toolbar')
  await page.evaluate(() => document.querySelector('.ProseMirror').editor.commands.insertContent('added later '))
  await page.waitForTimeout(1500)

  await page.evaluate(() => localStorage.removeItem('stall'))
  await page.reload()
  await shows('added later')
  const text = await page.locator('.note-content').textContent()
  if (text.split('first words').length !== 2) throw new Error(`the text is there twice: ${text}`)
  ok('what was written then is kept, and nothing is doubled')

  await page.waitForTimeout(1000)
  await page.evaluate(async () => {
    const name = (await indexedDB.databases()).map((d) => d.name).find((n) => n.startsWith('nodaro:note:'))
    const db = await new Promise((r) => (indexedDB.open(name).onsuccess = (e) => r(e.target.result)))
    await new Promise((r) => {
      const t = db.transaction('updates', 'readwrite')
      t.objectStore('updates').clear()
      t.objectStore('updates').add(new Uint8Array([9, 200, 200, 1, 3]))
      t.oncomplete = r
    })
    db.close()
  })
  await page.reload()
  await shows('added later')
  ok('this device’s copy is damaged: the note opens from the server')

  await page.evaluate(() => (localStorage.setItem('stall', '1'), localStorage.setItem('noServer', '1')))
  await page.reload()
  await page.getByText('taking too long to open').waitFor({ timeout: 15000 })
  await page.screenshot({ path: path.join(SHOTS, 'stuck.png') })
  await page.locator('.note-opening button[aria-label="Back"]').click()
  await page.locator('button[aria-label="New note"]:visible').first().waitFor()
  ok('and without the server: a message, and Back goes to the list')

  await page.evaluate(() => localStorage.removeItem('stall'))
  await page.reload()
  await shows('added later')
  await page.locator('.editor button[aria-label="Back"]').click()
  await page.waitForTimeout(500)
  await page.locator('button[aria-label="New note"]:visible').first().click()
  await page.waitForFunction(() => document.querySelector('.note-content') && !document.querySelector('.note-content').textContent.includes('first words'))
  await page.waitForTimeout(400)
  await page.evaluate(() => document.querySelector('.ProseMirror').editor.commands.setContent('<h1>Only here</h1><p>not sent yet</p>'))
  await page.waitForTimeout(1500)
  await page.evaluate(() => (localStorage.setItem('stall', '1'), localStorage.removeItem('noServer')))
  await page.reload()
  await page.getByText('Opening this note…').waitFor()
  await page.waitForTimeout(5000)
  if (await page.locator('.note-content').count()) throw new Error('a note only on this device opened as an empty one')
  await page.evaluate(() => localStorage.removeItem('stall'))
  await page.reload()
  await shows('not sent yet')
  ok('a note the server doesn’t have yet isn’t shown as empty, and opens once this device’s copy can be read')
} catch (e) {
  failed = e
  await page.screenshot({ path: path.join(SHOTS, 'failed.png') }).catch(() => {})
} finally {
  await context.close()
  server.kill()
}
if (failed) {
  console.error(failed)
  process.exit(1)
}
console.log(`screenshots: ${SHOTS}`)
