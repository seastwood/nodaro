import { chromium } from 'playwright'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * Code blocks with a language: a formula, a diagram and coloured code, in the note, on a phone, offline, on a shared
 * page, in a print and in Present.
 *
 *   npm run build && npm run e2e:code-blocks [screenshot-dir]
 */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SHOTS = process.argv[2] ?? fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-shots-'))
fs.mkdirSync(SHOTS, { recursive: true })
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-e2e-code-'))
const TOKEN = 'e2e-token-0123456789abcdef'
const PORT = 8982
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
  await line('Codes')
  // --- typed as in Markdown
  await p.keyboard.type('```math ')
  await p.keyboard.type('\\frac{a}{b} + \\sum_{i=1}^n x_i')
  await p.locator('.code-picture.under .katex').waitFor()
  check((await p.locator('pre.code-drawn').count()) === 0, 'a formula is typed with the picture under it')
  await p.screenshot({ path: path.join(SHOTS, 'typing.png') })
  // (out of the block: a third empty line)
  await p.keyboard.press('ArrowDown')
  await p.locator('pre.code-drawn .katex').waitFor()
  check(true, 'going on below it, only the formula shows')
  // --- from the commands
  await p.keyboard.press('Control+k')
  await p.keyboard.type('add diagram')
  await p.locator('.cp-list button').filter({ hasText: 'Add diagram' }).first().click()
  await p.locator('.code-picture.under img').waitFor()
  await p.locator('.code-picture.under img').click()
  await p.locator('pre.code-drawn img').waitFor()
  const size = await p.locator('pre.code-drawn img').evaluate((i) => [i.naturalWidth, i.getBoundingClientRect().width, i.complete])
  check(size[0] > 50 && Math.abs(size[0] - size[1]) < 3 && size[2], `a diagram from the commands, at its own size ${size}`)
  await p.locator('.note-content > p').last().click()
  await p.keyboard.type('```')
  await p.keyboard.press('Enter')
  await p.keyboard.type("const greeting = 'hello' // said\nlet n = 12")
  const pre = p.locator('.note-content pre').last()
  await pre.locator('select').selectOption('javascript')
  await pre.locator('.tok-keyword').first().waitFor()
  check((await pre.locator('.tok-string').textContent()) === "'hello'", 'code in colours, once its language is chosen')
  await p.keyboard.type('0')
  check(/120/.test(await pre.innerText()), 'the cursor is still in it')
  await p.screenshot({ path: path.join(SHOTS, 'light.png') })
  // --- keys: the arrows go through it, and it's found
  await p.locator('.note-content > p').first().click()
  await p.keyboard.press('ArrowDown')
  await p.locator('pre.code-drawn').nth(1).waitFor({ state: 'detached' })
  check((await p.locator('.code-picture.under .katex').count()) === 1, 'arrow down goes into the formula’s text')
  await p.keyboard.press('ArrowUp')
  await p.locator('.code-picture.under').waitFor({ state: 'detached' })
  await p.keyboard.press('Control+f')
  await p.keyboard.type('Ready?')
  await p.keyboard.press('Enter')
  await p.locator('.code-picture.under img').waitFor()
  check(true, 'found in a diagram: its text shows')
  await p.keyboard.press('Escape')
  await p.evaluate(() => (document.documentElement.dataset.theme = 'dark'))
  await p.waitForTimeout(700)
  await p.screenshot({ path: path.join(SHOTS, 'dark.png') })

  // --- what's printed
  const printed = await p.evaluate(async () => {
    let html = ''
    const set = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, 'srcdoc')
    Object.defineProperty(HTMLIFrameElement.prototype, 'srcdoc', { configurable: true, set(v) { html = v; set.set.call(this, '<p></p>') }, get: set.get })
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true }))
    await new Promise((r) => setTimeout(r, 300))
    const input = document.querySelector('.cp-list')?.parentElement.querySelector('input')
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'print or save')
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await new Promise((r) => setTimeout(r, 300))
    ;[...document.querySelectorAll('.cp-list button')].find((b) => /Print or save/.test(b.textContent)).click()
    for (let i = 0; i < 40 && !html; i++) await new Promise((r) => setTimeout(r, 100))
    Object.defineProperty(HTMLIFrameElement.prototype, 'srcdoc', set)
    return html
  })
  check(/<mfrac>/.test(printed) && /class="diagram"><img src="data:image\/svg/.test(printed) && /tok-keyword/.test(printed), 'the print has the formula, the diagram and the colours')
  const paper = await (await browser.newContext({ viewport: { width: 800, height: 900 } })).newPage()
  await paper.setContent(printed)
  await paper.screenshot({ path: path.join(SHOTS, 'print.png') })

  // --- a shared page
  const noteId = await p.locator('.note-content').first().getAttribute('data-note-id')
  await p.waitForTimeout(2500)
  const shared = (await (await fetch(`http://127.0.0.1:${PORT}/api/notes/${noteId}/share`, { method: 'POST', headers: { Authorization: `Bearer ${TOKEN}` } })).json()).url
  const s = await (await browser.newContext({ viewport: { width: 800, height: 900 } })).newPage()
  await s.goto(shared.replace(/^https?:\/\/[^/]+/, `http://127.0.0.1:${PORT}`))
  check((await s.locator('.formula mfrac').count()) === 1, 'the shared page has the formula')
  check(await s.locator('figure.diagram img').evaluate((i) => i.complete && i.naturalWidth > 50), 'and the diagram')
  await s.screenshot({ path: path.join(SHOTS, 'shared.png') })

  // --- a phone: a tap on the picture, and offline
  const phone = await open({ viewport: { width: 390, height: 800 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 })
  await phone.locator('text=All Notes').first().click()
  await phone.locator('.note-row', { hasText: 'Codes' }).first().click()
  await phone.locator('pre.code-drawn img').waitFor()
  await phone.screenshot({ path: path.join(SHOTS, 'phone.png') })
  await phone.locator('pre.code-drawn .katex').first().tap()
  await phone.locator('.code-picture.under .katex').waitFor()
  await phone.locator('.code-picture.under .katex').first().tap()
  await phone.locator('.code-picture.under').waitFor({ state: 'detached' })
  check(true, 'on a phone a tap shows the text, and another hides it')
  const wide = await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth)
  check(wide, 'nothing is wider than the phone')
  await phone.evaluate(() => navigator.serviceWorker.ready.then(() => 0))
  await phone.waitForFunction(async () => (await Promise.all((await caches.keys()).map(async (k) => (await (await caches.open(k)).keys()).length))).some((n) => n > 50), null, { timeout: 20000 })
  await phone.context().setOffline(true)
  await phone.reload()
  await phone.locator('pre.code-drawn img').or(phone.locator('text=All Notes')).first().waitFor()
  if (!(await phone.locator('pre.code-drawn').count())) {
    await phone.locator('text=All Notes').first().click()
    await phone.locator('.note-row', { hasText: 'Codes' }).first().click()
  }
  await phone.locator('pre.code-drawn img').waitFor()
  await phone.locator('pre.code-drawn .katex').waitFor()
  await phone.locator('.tok-keyword').first().waitFor()
  check(true, 'started without a connection: the formula, the diagram and the colours are there')
  // --- presented as slides (the print’s hidden page has the keyboard: back to the note)
  await p.locator('.note-content > p').first().click()
  await p.keyboard.press('Control+k')
  await p.keyboard.type('present this note')
  await p.locator('.cp-list button').filter({ hasText: 'Present this note' }).first().click()
  await p.locator('.present').waitFor()
  await p.keyboard.press('ArrowRight')
  await p.locator('.present .formula .katex').waitFor()
  check((await p.locator('.present figure.diagram img').count()) === 1, 'presented: the formula and the diagram')
  await p.waitForTimeout(500)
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
