import { chromium } from 'playwright'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { ready } from './e2e-server.mjs'

/**
 * "Review changes" on a finished AI to-do in a real browser: from its ✅ line and its menu, a comment on a line, and approving.
 * (The code itself needs the Workspace's terminal, so the server's answers about it are made up here; reviewChanges.test.ts tests those.)
 *
 *   npm run build && npm run e2e:review [-- screenshot-dir]
 */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SHOTS = process.argv[2] ?? fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-shots-'))
fs.mkdirSync(SHOTS, { recursive: true })
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-e2e-review-'))
const TOKEN = 'e2e-token-0123456789abcdef'
const PORT = Number(process.env.PORT ?? 8897)
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {})
const server = spawn('node', [path.join(ROOT, 'apps/server/dist/index.js')], {
  env: { ...process.env, NODARO_TOKEN: TOKEN, NODARO_DATA_DIR: DATA, NODARO_PORT: String(PORT), NODARO_HTTPS_PORT: String(PORT + 1), NODARO_SHARE_PORT: '0', NODARO_WEB_DIR: path.join(ROOT, 'apps/web/dist'), NODARO_BACKUP_INTERVAL_HOURS: '0' },
  stdio: 'ignore',
})
const errors = []
const check = (ok, what) => {
  if (!ok) throw new Error(`check failed: ${what}`)
  console.log(`✓ ${what}`)
}
const HASH = 'abcdef1234567890abcdef1234567890abcdef12'
const DIFF = `diff --git a/src/prices.ts b/src/prices.ts
--- a/src/prices.ts
+++ b/src/prices.ts
@@ -10,5 +10,6 @@ export function total(items: Item[]) {
   let sum = 0
-  for (const i of items) sum += i.price
+  // discounts come off before tax, so that a long line like this one has to wrap on a phone instead of scrolling sideways
+  for (const i of items) sum += i.price * (1 - i.discount)
   return sum
 }
 
diff --git a/src/new.ts b/src/new.ts
new file mode 100644
--- /dev/null
+++ b/src/new.ts
@@ -0,0 +1,2 @@
+export const TAX = 0.2
+export const ROUND = 2
`
let failed = null
try {
  await ready(server, PORT)
  const start = async (options) => {
    const page = await (await browser.newContext(options)).newPage()
    page.setDefaultTimeout(6000)
    page.on('pageerror', (e) => errors.push(e.stack || e.message))
    await page.addInitScript(([port, token]) => {
      localStorage.setItem('nodaro.tourSeen', '1')
      localStorage.setItem('nodaro.workspaceShown', JSON.stringify({ v: false }))
      localStorage.setItem('nodaro.settings', JSON.stringify({ serverUrl: `http://127.0.0.1:${port}`, token }))
    }, [PORT, TOKEN])
    let pushed = false
    page.sent = []
    await page.route('**/api/terminal/unlock', (r) => r.fulfill({ json: { token: 'x', until: Date.now() + 3_600_000, remembered: false } }))
    await page.route('**/api/ai/review**', (r) => {
      const url = r.request().url()
      if (r.request().method() === 'POST') page.sent.push([url, r.request().postDataJSON()])
      if (url.includes('/comments')) return r.fulfill({ json: { sent: 'ready' } })
      if (url.includes('/approve')) return (pushed = true), r.fulfill({ json: { said: 'Pushed to main.' } })
      const commit = { repo: null, hash: HASH, branch: 'main', pushed, pr: false, url: 'https://github.com/o/r/commit/abcdef1', subject: 'Take discounts off the total', body: '', at: Date.now(), diff: DIFF, cut: false }
      r.fulfill({ json: { text: 'Discounts should count', status: 'done', project: { id: 'p', name: 'Shop' }, commits: [commit], pushes: pushed ? [] : [{ repo: null, branch: 'main', hashes: [HASH], along: [{ hash: '9'.repeat(40), subject: 'Show prices in euros' }] }] } })
    })
    await page.goto(`http://127.0.0.1:${PORT}/`)
    await page.waitForSelector('.sync-online', { state: 'attached', timeout: 8000 })
    return page
  }
  const fits = (page) => page.evaluate(() => [...document.querySelectorAll('.review, .review-body')].every((e) => e.scrollWidth <= e.clientWidth + 1))
  const p = await start({ viewport: { width: 1300, height: 800 } })
  await p.click('.list-head button[aria-label="New note"]')
  await p.waitForSelector('.note-content')
  await p.waitForTimeout(400)
  await p.evaluate(() => {
    const { editor } = document.querySelector('.ProseMirror')
    const para = (text) => ({ type: 'paragraph', content: [{ type: 'text', text }] })
    const item = (aiId, text, attrs, lines) => ({ type: 'taskItem', attrs: { checked: true, aiId, aiBy: 'Claude', aiAt: Date.now(), aiStatus: 'done', ...attrs }, content: [para(text), ...lines.map(para)] })
    const ask = 'Review its changes, then push them: tap “Review changes” on this to-do.'
    editor.commands.setContent({ type: 'doc', content: [{ type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: 'Shop' }] }, { type: 'taskList', content: [item('review0001', 'Discounts should count', { aiNeeds: ask }, ['✅ Claude: Discounts come off the total. · committed abcdef1 on main (not pushed)', `👉 For you: ${ask}`]), item('plain00001', 'Explain the tax', {}, ['✅ Claude: It works like so.'])] }] })
  })
  check((await p.locator('.ai-review').count()) === 1, 'only the to-do with a commit has Review changes')
  await p.screenshot({ path: path.join(SHOTS, 'note.png') })
  await p.click('.ai-review')
  await p.fill('.review input[type=password]', 'secret')
  await p.screenshot({ path: path.join(SHOTS, 'locked.png') })
  await p.click('.review button:has-text("Open")')
  await p.click('.review-line:has-text("i.discount")')
  await p.keyboard.type('Never below zero')
  await p.screenshot({ path: path.join(SHOTS, 'review.png') })
  check(await fits(p), 'nothing sticks out sideways')
  await p.keyboard.press('Escape')
  check((await p.locator('.review').count()) === 0, 'Escape closes it')
  await p.locator('.ai-status').first().click()
  await p.click('.menu.floating button:has-text("Review changes")')
  check((await p.locator('.review-comment textarea').inputValue()) === 'Never below zero', 'opened from the menu, the comment is still there')
  await p.click('.review-push button')
  await p.waitForSelector('.review-push', { state: 'detached' })
  check(p.sent[0][1].hashes.length === 2, 'approving names all the commits that go')
  await p.click('.review-send button')
  await p.waitForSelector('.review', { state: 'detached' })
  check(p.sent[1][1].comments[0].line === 12 && p.sent[1][1].comments[0].path === 'src/prices.ts', 'the comment is sent with its file and line')

  const phone = await start({ viewport: { width: 390, height: 800 }, hasTouch: true, isMobile: true, colorScheme: 'dark' })
  await phone.locator('text=All Notes').first().click()
  await phone.locator('.note-row', { hasText: 'Shop' }).first().click()
  await phone.locator('.ai-review').tap()
  await phone.fill('.review input[type=password]', 'secret')
  await phone.tap('.review button:has-text("Open")')
  await phone.locator('.review-line', { hasText: 'i.discount' }).tap()
  await phone.keyboard.type('Never below zero')
  await phone.screenshot({ path: path.join(SHOTS, 'phone.png') })
  check(await fits(phone), 'it fits a phone')
  if (errors.length) throw new Error(errors.join('\n'))
} catch (e) {
  failed = e
}
await browser.close()
server.kill()
fs.rmSync(DATA, { recursive: true, force: true })
if (failed) {
  console.error(failed)
  process.exit(1)
}
console.log(`All good. Screenshots: ${SHOTS}`)
