import { chromium, webkit } from 'playwright'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * What an AI left for you, saved for later in a real browser: from its card and from Tasks › AI, with a reason, and brought back.
 *
 *   npm run build && npm run e2e:later [-- screenshot-dir]     (BROWSER=webkit: Safari's engine)
 */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SHOTS = process.argv[2] ?? fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-shots-'))
fs.mkdirSync(SHOTS, { recursive: true })
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-e2e-later-'))
const TOKEN = 'e2e-token-0123456789abcdef'
const PORT = Number(process.env.PORT ?? 8895)
if (await fetch(`http://127.0.0.1:${PORT}/`).then(() => true, () => false)) throw new Error(`port ${PORT} is in use`)
const browser = await (process.env.BROWSER === 'webkit' ? webkit : chromium).launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {})
const server = spawn('node', [path.join(ROOT, 'apps/server/dist/index.js')], {
  env: { ...process.env, NODARO_TOKEN: TOKEN, NODARO_DATA_DIR: DATA, NODARO_PORT: String(PORT), NODARO_HTTPS_PORT: String(PORT + 1), NODARO_SHARE_PORT: '0', NODARO_WEB_DIR: path.join(ROOT, 'apps/web/dist'), NODARO_BACKUP_INTERVAL_HOURS: '0' },
  stdio: 'ignore',
})
const errors = []
const until = async (fn, what, ms = 6000) => {
  const t = Date.now()
  let last
  while (Date.now() - t < ms) {
    if ((last = await fn()) === true) return console.log(`✓ ${what}`)
    await new Promise((r) => setTimeout(r, 100))
  }
  throw new Error(`check failed: ${what} (${JSON.stringify(last)})`)
}
let failed = null
let p
try {
  for (let i = 0; i < 50 && !(await fetch(`http://127.0.0.1:${PORT}/`).then(() => true, () => false)); i++) await new Promise((r) => setTimeout(r, 200))
  const start = async (options) => {
    const page = await (await browser.newContext(options)).newPage()
    page.setDefaultTimeout(6000)
    page.on('pageerror', (e) => errors.push(e.stack || e.message))
    await page.addInitScript(([port, token]) => {
      localStorage.setItem('nodaro.tourSeen', '1')
      localStorage.setItem('nodaro.workspaceShown', JSON.stringify({ v: false }))
      localStorage.setItem('nodaro.settings', JSON.stringify({ serverUrl: `http://127.0.0.1:${port}`, token }))
    }, [PORT, TOKEN])
    await page.goto(`http://127.0.0.1:${PORT}/`)
    await page.waitForSelector('.sync-online', { state: 'attached', timeout: 8000 })
    return page
  }
  p = await start({ viewport: { width: 1300, height: 760 } })
  const shot = (name, page = p) => page.screenshot({ path: path.join(SHOTS, `${name}.png`) })
  const queue = async () => {
    const r = await fetch(`http://127.0.0.1:${PORT}/api/ai-queue`, { headers: { Authorization: `Bearer ${TOKEN}` } })
    return Object.fromEntries((await r.json()).items.map((t) => [t.aiId, [t.state, t.later, t.laterWhy]]))
  }
  const is = async (id, ...want) => ((got) => JSON.stringify(got) === JSON.stringify(want) || got)((await queue())[id])
  await p.click('.list-head button[aria-label="New note"]')
  await p.waitForSelector('.note-content')
  await p.waitForTimeout(400)
  await p.evaluate(() => {
    const { editor } = document.querySelector('.ProseMirror')
    const para = (text) => ({ type: 'paragraph', content: [{ type: 'text', text }] })
    const item = (aiId, text, attrs, lines) => ({ type: 'taskItem', attrs: { checked: attrs.aiStatus === 'done', aiId, aiBy: 'Claude', aiAt: Date.now(), ...attrs }, content: [para(text), ...lines.map(para)] })
    const items = [
      item('pictures01', 'Make pictures from a note with an image model. '.repeat(7).trim(), { aiStatus: 'done', aiNeeds: 'Get a Google key' }, ['✅ Claude: Built it.', '👉 For you: Get a Google key with billing on']),
      item('update0001', 'Fix the search', { aiStatus: 'done', aiNeeds: 'Run the update' }, ['✅ Claude: Fixed.', '👉 For you: Run the update']),
      item('question01', 'Pick a name', { aiStatus: 'question' }, ['❓ Claude: Which one?']),
      item('waiting001', 'Print the name', { aiStatus: 'ready', aiAfter: 'question01' }, []),
    ]
    editor.commands.setContent({ type: 'doc', content: [{ type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: 'Prompts' }] }, { type: 'taskList', content: items }] })
  })
  await until(() => is('pictures01', 'needs', false, null), 'the server has the to-dos')

  // from its card
  await p.click('.ai-foot-act:has-text("Save for later")')
  await p.fill('.save-later input', 'needs a paid Gemini account')
  await shot('dialog')
  await p.keyboard.press('Enter')
  await until(() => is('pictures01', 'needs', true, 'needs a paid Gemini account'), 'saved for later from its card, with the reason')
  await until(async () => (await p.locator('.ai-status.later').first().textContent()) === 'For later: needs a paid Gemini account', 'its card says so')
  await shot('card')
  await p.locator('.ai-status.later').first().click()
  await p.waitForSelector('.menu.floating button:has-text("Bring back")')
  await shot('menu')
  await p.keyboard.press('Escape')

  // the message goes to the list, unfolded; so does its menu
  const listed = (page = p) => async () => {
    const at = page.locator('.later-toggle[aria-expanded="true"]')
    return (await at.count()) === 1 && (await at.isVisible()) && (await page.locator('ul[aria-label="Saved for later"]').textContent()).includes('Make pictures')
  }
  await p.click('.toast button:has-text("Show")')
  await until(listed(), 'Show on the message opens the list in Tasks › AI')
  await shot('shown')
  await p.click('.later-toggle')
  await p.locator('.side-place', { hasText: 'All Notes' }).click()
  await p.waitForTimeout(400)
  await p.locator('.ai-status.later').first().click()
  await p.click('.menu.floating button:has-text("Show all saved for later")')
  await until(listed(), 'and so does its menu')
  await p.click('.later-toggle')

  // from Tasks › AI: a question that holds another to-do up
  await p.locator('.ai-status.question').first().click()
  await p.click('.menu.floating button:has-text("Save for later")')
  await p.click('.save-later button.primary')
  await until(() => is('question01', 'question', true, null), 'a question, without a reason')
  await p.locator('.side-place', { hasText: 'Tasks' }).click()
  await p.locator('[role="tab"]', { hasText: 'AI' }).click()
  await until(async () => (await p.locator('.later-toggle').textContent().catch(() => '')) === 'Saved for later · 21 holds up others', 'Tasks › AI has them folded')
  await until(async () => (await p.locator('.tab-badge').textContent()) === '1', 'only the other one counts as waiting on you')
  await shot('tasks-folded')
  await p.click('.ai-queue-bar .later-jump')
  await until(listed(), 'the link at the top unfolds it')
  await shot('tasks')
  await p.locator('.wjob', { hasText: 'Make pictures' }).locator('button:has-text("Bring back")').click()
  await until(() => is('pictures01', 'needs', false, null), 'brought back')
  await until(async () => (await p.locator('.tab-badge').textContent()) === '2', 'and counted again')
  await p.locator('.wjob', { hasText: 'Fix the search' }).locator('[aria-label="Save for later"]').click()
  await p.fill('.save-later input', 'at home')
  await p.keyboard.press('Enter')
  await until(() => is('update0001', 'needs', true, 'at home'), 'saved from the list')

  // on a phone
  const phone = await start({ viewport: { width: 390, height: 800 }, hasTouch: true, isMobile: true })
  await phone.locator('.phone-nav button', { hasText: 'Tasks' }).tap()
  await phone.locator('[role="tab"]', { hasText: 'AI' }).tap()
  await phone.locator('.ai-queue-bar .later-jump').tap()
  await until(async () => (await phone.locator('.later-toggle').getAttribute('aria-expanded')) === 'true', 'and on a phone')
  await until(async () => (await phone.evaluate(() => document.querySelector('.app').scrollLeft)) === 0, 'without moving the app sideways')
  await phone.waitForTimeout(400)
  await shot('phone', phone)
  if (errors.length) throw new Error(errors.join('\n'))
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
