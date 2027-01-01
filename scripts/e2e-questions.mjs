import { chromium, webkit } from 'playwright'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * Answering an AI's questions in a real browser: choices to tap under a to-do and in a plan, and in the dialog, also on a phone.
 *
 *   npm run build && npm run e2e:questions [-- screenshot-dir]     (BROWSER=webkit: Safari's engine)
 */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SHOTS = process.argv[2] ?? fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-shots-'))
fs.mkdirSync(SHOTS, { recursive: true })
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-e2e-questions-'))
const TOKEN = 'e2e-token-0123456789abcdef'
const PORT = Number(process.env.PORT ?? 8897)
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
let p, phone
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
  const fill = (page) =>
    page.evaluate(() => {
      const { editor } = document.querySelector('.ProseMirror')
      const para = (text) => ({ type: 'paragraph', content: [{ type: 'text', text }] })
      const head = (level, text) => ({ type: 'heading', attrs: { level }, content: [{ type: 'text', text }] })
      const li = (...content) => ({ type: 'listItem', content })
      const ul = (...content) => ({ type: 'bulletList', content })
      const item = (aiId, text, lines) => ({ type: 'taskItem', attrs: { aiId, aiBy: 'Claude', aiAt: Date.now(), aiStatus: 'question' }, content: [para(text), ...lines.map(para)] })
      editor.commands.setContent({
        type: 'doc',
        content: [
          head(1, 'Plan · Thu 31 Dec 2026, 02:02'),
          {
            type: 'taskList',
            content: [
              item('onequest01', 'Pick a colour', ['❓ Claude: Which colour should the button have? It is next to the red one.', '○ Blue, like the other buttons (suggested)', '○ Green']),
              item('manyquest1', 'Set up backups', ['❓ Claude: I need three things:', '1. How often?', '○ Every night (suggested)', '○ Every week', '2. Where to?', '○ This computer', '○ Another one', '3. What should it be called?']),
            ],
          },
          head(2, 'Questions for you'),
          ul(li(para('Should she get a space of her own, or be a guest in yours?'), ul(li(para('Her own space (suggested)')), li(para('A guest')))), li(para('Caps: how much may it use? Suggestion: 50%, changeable.'))),
        ],
      })
    })
  const noteText = (page = p) => page.evaluate(() => document.querySelector('.ProseMirror').editor.state.doc.textBetween(0, document.querySelector('.ProseMirror').editor.state.doc.content.size, '|', ' / '))
  const status = (id, page = p) => page.evaluate((id) => { let s; document.querySelector('.ProseMirror').editor.state.doc.descendants((n) => void (n.attrs.aiId === id && (s = n.attrs.aiStatus))); return s }, id)
  await p.click('.list-head button[aria-label="New note"]')
  await p.waitForSelector('.note-content')
  await p.waitForTimeout(400)
  await fill(p)
  await until(async () => (await p.locator('.ai-ask').count()) === 6, 'each question has its answers')
  await until(async () => (await p.locator('.ai-ask-line:visible').count()) === 0, 'drawn as buttons only')
  await until(async () => (await p.evaluate(() => JSON.stringify([...document.querySelectorAll('.ai-chat-send')].map((b) => b.disabled)))) === '[true,true]', 'nothing to send yet')
  await shot('asked')
  const card = (text, page = p) => page.locator('li.ai-card', { hasText: text })
  await card('Pick a colour').locator('.ai-ask-choice', { hasText: 'Green' }).click()
  await card('Pick a colour').locator('textarea').fill('but dark')
  await shot('picked')
  await card('Pick a colour').locator('.ai-chat-send').click()
  await until(async () => (await noteText()).includes('💬 Answer: Green – but dark'), 'tapped and written, sent together')
  await until(async () => (await status('onequest01')) === 'ready', 'and it is Ready for AI again')

  // in the dialog from its menu
  await card('Set up backups').locator('.ai-status.question').first().click()
  await p.click('.menu.floating button:has-text("Answer the question")')
  await p.locator('.ai-answer .ai-ask-choice', { hasText: 'Every night' }).click()
  await p.locator('.ai-answer .ai-ask-write input').nth(2).fill('Vault')
  await shot('dialog')
  await p.locator('.ai-answer button.primary').click()
  await until(async () => (await noteText()).includes('1. Every night / 2. (not answered) / 3. Vault'), 'several answers from the dialog')

  // in a plan
  await p.locator('.ai-ask-choice', { hasText: 'Her own space' }).click()
  await p.locator('.ai-ask-send').first().click()
  await until(async () => (await noteText()).includes('💬 Answer: Her own space'), 'a question in a plan')
  await until(async () => (await p.locator('.ai-ask').count()) === 1, 'answered: its buttons go')
  await p.keyboard.press('Escape')
  await p.locator('.ai-ask-write input').fill('30%')
  await p.keyboard.press('Enter')
  await until(async () => (await noteText()).includes('💬 Answer: 30%'), 'or in your own words')
  await shot('answered')

  // on a phone
  phone = await start({ viewport: { width: 390, height: 800 }, hasTouch: true, isMobile: true })
  await phone.locator('.side-place', { hasText: 'All Notes' }).tap()
  await phone.locator('button[aria-label="New note"]:visible').first().tap()
  await phone.waitForSelector('.note-content')
  await phone.waitForTimeout(600)
  await fill(phone)
  await phone.evaluate(() => document.activeElement?.blur())
  await card('Pick a colour', phone).locator('.ai-ask-choice', { hasText: 'Blue' }).tap()
  await until(async () => (await card('Pick a colour', phone).locator('.ai-ask-choice[aria-pressed="true"]').count()) === 1, 'a finger taps it once')
  await until(async () => (await phone.evaluate(() => document.activeElement?.closest('.ProseMirror') === null)), 'without the keyboard coming up')
  await until(async () => (await phone.evaluate(() => [...document.querySelectorAll('.ai-ask-choice')].every((b) => b.getBoundingClientRect().right <= innerWidth))), 'and nothing is cut off')
  await phone.waitForTimeout(300)
  await shot('phone', phone)
  if (errors.length) throw new Error(errors.join('\n'))
} catch (e) {
  failed = e
  await p?.screenshot({ path: path.join(SHOTS, 'failed.png') }).catch(() => {})
  await phone?.screenshot({ path: path.join(SHOTS, 'failed-phone.png') }).catch(() => {})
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
