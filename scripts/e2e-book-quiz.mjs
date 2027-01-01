import { chromium } from 'playwright'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { linkedEpub } from './e2e-book-file.mjs'

/**
 * A quiz after each chapter, end to end, with an AI made up here: switched on for a book, offered when a chapter has been
 * read (not when it's skipped), made, taken over the page, left for later, and on a phone.
 *
 *   npm run build && npm run e2e:book-quiz [screenshot-dir]
 */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SHOTS = process.argv[2] ?? fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-shots-'))
fs.mkdirSync(SHOTS, { recursive: true })
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-e2e-quiz-'))
const TOKEN = 'e2e-token-0123456789abcdef'
const PORT = 8893
if (await fetch(`http://127.0.0.1:${PORT}/`).then(() => true, () => false)) throw new Error(`port ${PORT} is in use`)

const prompts = []
const llm = http.createServer(async (req, res) => {
  let body = ''
  for await (const c of req) body += c
  res.writeHead(200, { 'Content-Type': 'application/json' })
  if (req.url.endsWith('/models')) return res.end(JSON.stringify({ data: [{ id: 'gen' }] }))
  const asked = JSON.parse(body)
  const prompt = asked.messages.map((m) => (typeof m.content === 'string' ? m.content : m.content.map((c) => c.text ?? '').join(''))).join('\n')
  prompts.push(prompt)
  const content = JSON.stringify([1, 2, 3].map((n) => ({ question: `Question ${n}?`, choices: ['Right', 'Wrong', 'Neither', 'Both'], answer: 'Right', why: 'It says so.' })))
  await new Promise((r) => setTimeout(r, 500))
  res.end(JSON.stringify({ choices: [{ message: { content } }] }))
})
await new Promise((r) => llm.listen(0, '127.0.0.1', r))
const server = spawn('node', [path.join(ROOT, 'apps/server/dist/index.js')], {
  env: { ...process.env, NODARO_TOKEN: TOKEN, NODARO_DATA_DIR: DATA, NODARO_PORT: String(PORT), NODARO_HTTPS_PORT: String(PORT + 1), NODARO_WEB_DIR: path.join(ROOT, 'apps/web/dist'), NODARO_BACKUP_INTERVAL_HOURS: '0' },
  stdio: 'ignore',
})
for (let i = 0; i < 50 && !(await fetch(`http://127.0.0.1:${PORT}/`).then(() => true, () => false)); i++) await new Promise((r) => setTimeout(r, 200))
const added = await fetch(`http://127.0.0.1:${PORT}/api/ai/agents`, { method: 'POST', headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Gen', kind: 'openai', baseUrl: `http://127.0.0.1:${llm.address().port}/v1`, model: 'gen', vision: false }) })
if (!added.ok) throw new Error(`no AI: ${await added.text()}`)

const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}).catch((e) => {
  server.kill('SIGKILL')
  throw e
})
const errors = []
const check = (ok, what) => {
  if (!ok) throw new Error(`check failed: ${what}`)
  console.log(`✓ ${what}`)
}
const until = async (fn, what, ms = 8000) => {
  const t = Date.now()
  while (Date.now() - t < ms) {
    if (await fn()) return console.log(`✓ ${what}`)
    await new Promise((r) => setTimeout(r, 80))
  }
  throw new Error(`check failed: ${what}`)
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
let failed = null
try {
  const p = await open({ viewport: { width: 1400, height: 820 } })
  await p.waitForSelector('.sync-online', { timeout: 8000 })
  const shot = (name) => p.screenshot({ path: path.join(SHOTS, `${name}.png`) })
  const at = () => p.evaluate(() => document.querySelector('foliate-view')?.lastLocation?.fraction ?? -1)
  await p.keyboard.press('Control+k')
  await p.keyboard.type('import')
  await p.waitForTimeout(250)
  await p.keyboard.press('Enter')
  const input = p.locator('[role=dialog] input[type=file]:not([accept]), .dialog input[type=file]:not([accept])').first()
  await input.waitFor({ state: 'attached' })
  await input.setInputFiles({ name: 'harbour.epub', mimeType: '', buffer: linkedEpub })
  await p.waitForSelector('.book-bottom', { state: 'attached', timeout: 8000 })
  await p.waitForTimeout(700)
  const bars = async () => {
    if (!(await p.locator('.book-reader.bars').count())) await p.locator('.book-page').click()
    await p.waitForTimeout(250)
  }

  const sparkles = (pg) => pg.click('[aria-label="Ask, flash cards and read aloud"]')
  const card = (pg) => pg.locator('.book-quiz-card')
  /** turns pages until the next chapter is there (at reading speed, or leafing) */
  const readOn = async (pg, ms) => {
    const chapter = () => pg.evaluate(() => document.querySelector('foliate-view').lastLocation.tocItem?.label)
    const was = await chapter()
    for (let i = 0; i < 60 && (await chapter()) === was; i++) {
      await pg.keyboard.press('ArrowRight')
      await pg.waitForTimeout(ms)
    }
    await pg.waitForTimeout(300)
    return chapter()
  }
  const answer = async (pg, choices) => {
    for (const [i, c] of choices.entries()) {
      await pg.locator('.chapter-quiz .quiz-choices button', { hasText: c }).click()
      await pg.locator('.chapter-quiz .fc-answer button', { hasText: i < choices.length - 1 ? 'Next' : 'Finish' }).click()
    }
  }

  await readOn(p, 1500)
  await until(async () => /Want a short quiz/.test(await card(p).innerText().catch(() => '')), 'after the first chapter it asks whether you want this')
  await shot('0-hint')
  await p.click('.book-quiz-card [aria-label="No quizzes"]')
  await bars()
  await sparkles(p)
  await shot('1-menu')
  await p.locator('.book-study-switch').click()
  check(await p.locator('.book-study-switch input').isChecked(), 'it’s switched on in the sparkles menu')
  await sparkles(p)
  check((await readOn(p, 1500)) === 'Chapter 3', '(on to chapter 3)')
  await until(async () => /Quiz on “Chapter 2”\?/.test(await card(p).innerText().catch(() => '')), 'a card offers a quiz on the chapter that was read')
  check(prompts.length === 0, 'without asking the AI yet')
  await shot('2-card')
  await card(p).getByText('Start').click()
  check((await card(p).count()) === 0, 'it’s out of the way while the quiz is made')
  await until(async () => /Quiz on “Chapter 2” is ready/.test(await card(p).innerText().catch(() => '')), 'and comes back when it’s ready', 15000)
  check(/2\.0 The harbour/.test(prompts[0]) && !/[13]\.0 The harbour/.test(prompts[0]), 'made from that chapter only')
  await shot('3-ready')
  const place = await at()
  await card(p).getByText('Start').click()
  await p.waitForSelector('.chapter-quiz .quiz-q')
  await shot('4-question')
  await p.keyboard.press('ArrowRight')
  await answer(p, ['Right', 'Wrong', 'Right'])
  await until(async () => /67%/.test(await p.locator('.chapter-quiz .quiz-score').innerText()), 'it’s taken over the page and marked at once')
  await shot('5-result')
  await p.locator('.chapter-quiz').getByText('Back to the book').click()
  check((await at()) === place, 'the book is where it was')
  await bars()
  await p.click('.book-top [aria-label="Contents"]')
  check((await p.locator('[aria-label="Quiz on “Chapter 2”, last time 67%"]').count()) === 1, 'Contents has the result')
  await shot('6-contents')
  await p.locator('.book-toc').nth(0).click()
  await p.waitForTimeout(600)
  await readOn(p, 120)
  check((await card(p).count()) === 0, 'leafing through a chapter offers nothing')

  // --- the last chapter
  const toTheEnd = async (pg, ms) => {
    for (let i = 0; i < 30 && !(await card(pg).count()); i++) {
      await pg.keyboard.press('PageDown')
      await pg.waitForTimeout(ms)
    }
    return card(pg).innerText().catch(() => '')
  }
  await bars()
  await p.click('.book-top [aria-label="Contents"]')
  await p.locator('.book-toc').nth(3).click()
  await p.waitForTimeout(600)
  check(/Quiz on “Chapter 4”\?/.test(await toTheEnd(p, 1500)), 'the last chapter is offered on the last page')
  await p.click('[aria-label="No quiz on this chapter"]')
  check((await p.locator('.toast').getByText('Stop offering').count()) === 1, 'saying no offers to stop it')

  // --- a phone: later, and no thanks
  await until(async () => (await p.locator('.sync-online').count()) > 0, '(synced)')
  await p.waitForTimeout(1000)
  const phone = await open({ viewport: { width: 360, height: 740 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 })
  await phone.locator('text=All Notes').first().click()
  await phone.getByText('The Quiet Harbour', { exact: true }).first().click()
  await phone.locator('.file-actions button', { hasText: /Continue reading|Read/ }).first().click({ timeout: 8000 })
  await phone.waitForSelector('.book-bottom', { state: 'attached', timeout: 8000 })
  await phone.waitForTimeout(900)
  const snap = (name) => phone.screenshot({ path: path.join(SHOTS, `${name}.png`) })
  const phoneBars = async () => {
    if (!(await phone.locator('.book-reader.bars').count())) await phone.locator('.book-page').tap()
    await phone.waitForTimeout(300)
  }
  await phoneBars()
  await phone.click('.book-top [aria-label="Contents"]')
  await snap('7-phone-contents')
  check((await phone.locator('[aria-label="Quiz on “Chapter 2”, last time 67%"]').count()) === 1, 'the result is on the phone too')
  await phone.locator('.book-toc').nth(2).click()
  await phone.waitForTimeout(600)
  check((await readOn(phone, 750)) === 'Chapter 4', '(on to chapter 4)')
  await until(async () => /Quiz on “Chapter 3”\?/.test(await card(phone).innerText().catch(() => '')), 'it’s switched on there as well')
  await snap('8-phone-card')
  const box = await card(phone).boundingBox()
  check(box.x >= 0 && box.x + box.width <= 360, 'the card fits a phone')
  await card(phone).getByText('Later').tap()
  check((await card(phone).count()) === 0 && prompts.length === 1, 'Later puts it away, and asks no AI')
  await phoneBars()
  await sparkles(phone)
  await phone.waitForTimeout(200)
  await snap('9-phone-menu')
  await phone.getByText('For later: quiz on “Chapter 3”').tap()
  await until(async () => /“Chapter 3” is ready/.test(await card(phone).innerText().catch(() => '')), 'it’s in the menu, and can be made from there', 15000)
  await card(phone).getByText('Start').tap()
  await phone.waitForSelector('.chapter-quiz .quiz-q')
  await snap('10-phone-question')
  await answer(phone, ['Right', 'Right', 'Right'])
  await until(async () => /100%/.test(await phone.locator('.chapter-quiz .quiz-score').innerText()), 'and taken')
  await snap('11-phone-result')
  await phone.locator('.chapter-quiz').getByText('Back to the book').click()
  await phoneBars()
  await phone.click('.book-top [aria-label="Text and page"]')
  await phone.locator('[data-choice="scroll"]').click()
  await phone.click('.book-top [aria-label="Contents"]')
  await phone.locator('.book-toc').nth(3).click()
  await phone.waitForTimeout(600)
  check(/Quiz on “Chapter 4”\?/.test(await toTheEnd(phone, 700)), 'also when the text scrolls')
  await snap('12-phone-scroll')
  check(!errors.length, `no page errors ${errors.join(' | ')}`)
  console.log('screenshots in', SHOTS)
} catch (e) {
  failed = e
  console.error(e, errors)
  for (const [i, c] of browser.contexts().entries()) for (const pg of c.pages()) await pg.screenshot({ path: path.join(SHOTS, `failed-${i}.png`) }).catch(() => {})
} finally {
  await browser.close()
  llm.close()
  server.kill('SIGKILL')
  fs.rmSync(DATA, { recursive: true, force: true })
}
process.exit(failed ? 1 : 0)
