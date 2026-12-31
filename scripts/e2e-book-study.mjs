import { chromium } from 'playwright'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { epub } from './e2e-book-file.mjs'

/**
 * Studying a book, end to end, with an AI and a voice made up here: asking about the book, a chapter
 * and the selected words, a source that opens the book at its place, flash cards from a chapter, and
 * reading aloud (outlined, turning the page and going on to the next chapter).
 *
 *   npm run build && npm run e2e:book-study [screenshot-dir]
 */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SHOTS = process.argv[2] ?? fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-shots-'))
fs.mkdirSync(SHOTS, { recursive: true })
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-e2e-study-'))
const TOKEN = 'e2e-token-0123456789abcdef'
// both parts, or one of them (so that they can run side by side)
const PART = process.env.PART ?? ''
const PORT = PART === 'phone' ? 8883 : 8881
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
  const n = [...prompt.matchAll(/=== \[(\d+)\][^\n]*===\n([^=]*)/g)].find((m) => /lighthouse keeper waved/.test(m[2]))?.[1]
  const content = /flash cards/.test(prompt) ? '[{"front":"Who waved?","back":"The lighthouse keeper"},{"front":"What went out?","back":"The tide"}]' : n ? `A lighthouse keeper waved [${n}].` : 'The boats settled into the mud [1].'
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
    // a voice that says nothing, until told that a sentence is over
    window.said = []
    let now = null
    window.sayOn = () => {
      const u = now
      now = null
      u?.onend?.()
    }
    const voices = ['Here', 'There'].map((name) => ({ name, voiceURI: name, lang: 'en-US', localService: true, default: false }))
    Object.defineProperty(window, 'speechSynthesis', { value: { getVoices: () => voices, speak: (u) => ((now = u), window.said.push(u.text), u.onstart?.()), cancel: () => (now = null), speaking: false, pending: false, addEventListener() {}, removeEventListener() {} } })
    window.SpeechSynthesisUtterance = class { constructor(text) { this.text = text } }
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
  await input.setInputFiles({ name: 'harbour.epub', mimeType: '', buffer: epub })
  await p.waitForSelector('.book-bottom', { state: 'attached', timeout: 8000 })
  await p.waitForTimeout(700)
  const bars = async () => {
    if (!(await p.locator('.book-reader.bars').count())) await p.locator('.book-page').click()
    await p.waitForTimeout(250)
  }

  if (PART !== 'phone') {
  // --- ask
  await bars()
  await p.click('[aria-label="Ask, flash cards and read aloud"]')
  await shot('1-menu')
  await p.click('text=Ask about this book')
  await p.waitForSelector('.ask-chat-input textarea')
  check(/Ask about this book/.test(await p.locator('.ask-chat-title').innerText()), 'a chat about the book opens beside it')
  await shot('2-chat')
  await p.fill('.ask-chat-input textarea', 'Who waved from the lighthouse?')
  await p.keyboard.press('Enter')
  await p.waitForSelector('.ask-chat .ask-sources button', { timeout: 10000 })
  check(/lighthouse keeper waved/.test(await p.locator('.ask-answer').last().innerText()), 'it’s answered from the book')
  check(/The Quiet Harbour › Chapter 3/.test(await p.locator('.ask-sources').last().innerText()), 'its source names the chapter')
  await shot('3-answer')
  check((await at()) < 0.2, '(the book is still at its start)')
  await p.locator('.ask-answer .cite').last().click()
  await until(async () => Math.abs((await at()) - 0.7) < 0.12, 'and opens the book there')
  await until(() => p.evaluate(() => { const c = document.querySelector('foliate-view').renderer.getContents()[0]; return [...c.overlayer.element.querySelectorAll('[stroke]')].length > 0 }), 'outlined')
  await shot('4-source')

  // --- a chapter, from Contents
  await bars()
  await p.click('.book-top [aria-label="Contents"]')
  await shot('5-contents')
  await p.click('[aria-label="Ask about “Chapter 2”"]')
  check(/Chapter 2/.test(await p.locator('.ask-edit-part').innerText()), 'a chat can keep to one chapter')
  await p.fill('.ask-chat-input textarea', 'Summarise this chapter')
  await p.keyboard.press('Enter')
  await until(() => prompts.some((x) => /Summarise this chapter/.test(x)), 'which is asked')
  const last = prompts.findLast((x) => /Summarise this chapter/.test(x))
  check(/\n2\.0 The harbour/.test(last) && !/\n[134]\.\d+ The harbour/.test(last), 'with only its own text')
  await until(async () => (await p.locator('.ask-chat-q').count()) === 2, 'in the same chat')

  // --- the selected words
  await p.evaluate(() => {
    const d = document.querySelector('foliate-view').renderer.getContents()[0].doc
    const f = d.defaultView.frameElement.getBoundingClientRect()
    const box = document.querySelector('.book-page').getBoundingClientRect()
    const words = [...d.querySelectorAll('p')].find((x) => { const c = x.getClientRects()[0]; return f.left + c.left >= box.left && f.left + c.left < box.right && f.top + c.top > box.top + 60 }).firstChild
    const r = d.createRange()
    r.setStart(words, 0)
    r.setEnd(words, 60)
    d.getSelection().removeAllRanges()
    d.getSelection().addRange(r)
  })
  await p.waitForSelector('.book-act')
  await shot('6-selected')
  const n = prompts.length
  await p.click('.book-act >> text=Ask')
  await until(async () => /^Explain this passage: “.{20,}”$/s.test(await p.locator('.ask-chat-input textarea').inputValue()), 'Ask on selected words puts the question in the box')
  check(prompts.length === n, 'without sending it')
  await p.click('.ask-chat [aria-label="Close the chat"]')
  await p.waitForTimeout(500)

  // --- flash cards
  await bars()
  await p.click('.book-top [aria-label="Contents"]')
  await p.click('[aria-label="Flash cards from “Chapter 3”"]')
  await until(async () => /2 flash cards from “Chapter 3” added/.test(await p.locator('body').innerText()), 'flash cards are made from a chapter', 12000)
  check(/lighthouse keeper waved/.test(prompts.at(-1)) && !/\n2\.0 The/.test(prompts.at(-1)), 'from its text')
  await p.click('text=Show')
  await until(async () => /Chapter 3 – The Quiet Harbour/.test(await p.locator('.note-content').innerText().catch(() => '')) || (await p.locator('.note-content input').evaluateAll((l) => l.some((i) => i.value === 'Chapter 3 – The Quiet Harbour'))), 'in a deck in the book’s note')
  await shot('7-deck')

  // --- read aloud
  await p.locator('.file-actions button', { hasText: /Continue reading|Read/ }).first().click()
  await p.waitForSelector('.book-bottom', { state: 'attached' })
  await p.waitForTimeout(700)
  await bars()
  await p.click('.book-top [aria-label="Contents"]')
  await p.locator('.book-toc').nth(1).click()
  await p.waitForTimeout(500)
  await bars()
  await p.click('[aria-label="Ask, flash cards and read aloud"]')
  await p.click('text=Read aloud from this page')
  const said = () => p.evaluate(() => window.said)
  const on = (times) => p.evaluate(async (times) => {
    for (let i = 0; i < times; i++) {
      window.sayOn()
      await new Promise((r) => setTimeout(r, 30))
    }
  }, times)
  await until(async () => (await said())[0] === 'Chapter 2', 'reading aloud starts at the top of the page')
  await on(1)
  check(/^2\.0 The harbour lights/.test((await said())[1]), 'a sentence at a time')
  await p.waitForTimeout(400)
  await shot('8-aloud')
  const outlined = () => p.evaluate(() => {
    const c = document.querySelector('foliate-view').renderer.getContents()[0]
    const f = c.doc.defaultView.frameElement.getBoundingClientRect()
    const box = document.querySelector('.book-page').getBoundingClientRect()
    const q = c.overlayer.element.querySelector('[stroke] rect')?.getBoundingClientRect()
    return Boolean(q) && q.left >= box.left - 2 && q.left < box.right && q.top < box.bottom
  })
  check(await outlined(), 'outlined on the page')
  const from = await at()
  await on(45)
  await until(async () => (await at()) > from, 'the page turns along')
  await until(outlined, 'and what’s said is on it')
  await p.click('[aria-label="Pause"]')
  const paused = (await said()).length
  await on(2)
  check((await said()).length === paused, 'it pauses')
  await p.keyboard.press('ArrowRight')
  await p.waitForTimeout(800)
  await p.click('[aria-label="Go on reading aloud"]')
  await until(async () => (await said()).length === paused + 1, 'and goes on, from the page turned to')
  await until(outlined, 'which it stays on')
  await p.selectOption('.book-aloud [aria-label="Speed"]', '1.5')
  await until(async () => (await said()).length === paused + 2, 'another speed starts the sentence again')
  await on(80)
  await until(async () => (await said()).includes('Chapter 3'), 'it goes on into the next chapter')
  await until(outlined, 'outlined there too')
  await shot('9-aloud-next')
  await p.click('[aria-label="Stop reading aloud"]')
  check((await p.locator('.book-aloud').count()) === 0, 'Stop puts its buttons away')

  }
  if (PART !== 'computer') {
  // --- a phone
  const phone = await open({ viewport: { width: 360, height: 740 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1' })
  await phone.locator('text=All Notes').first().click()
  await phone.getByText('The Quiet Harbour', { exact: true }).first().click()
  await phone.locator('.file-actions button', { hasText: /Continue reading|Read/ }).first().click({ timeout: 8000 })
  await phone.waitForSelector('.book-bottom', { state: 'attached', timeout: 8000 })
  await phone.waitForTimeout(900)
  const snap = (name) => phone.screenshot({ path: path.join(SHOTS, `${name}.png`) })
  await snap('10-phone')
  await phone.evaluate(() => {
    const d = document.querySelector('foliate-view').renderer.getContents()[0].doc
    const f = d.defaultView.frameElement.getBoundingClientRect()
    const box = document.querySelector('.book-page').getBoundingClientRect()
    const words = [...d.querySelectorAll('p')].find((x) => { const c = x.getClientRects()[0]; return f.left + c.left >= box.left && f.left + c.left < box.right && f.top + c.top > box.top + 60 }).firstChild
    const r = d.createRange()
    r.setStart(words, 0)
    r.setEnd(words, 60)
    d.getSelection().removeAllRanges()
    d.getSelection().addRange(r)
  })
  await phone.waitForSelector('.book-act')
  await snap('11-phone-selected')
  const box = await phone.locator('.book-act').boundingBox()
  check(box.x >= 0 && box.x + box.width <= 360, 'the box for selected words fits a phone')
  check(await phone.evaluate(() => [...document.querySelectorAll('.book-act button')].every((b) => b.getBoundingClientRect().right <= document.querySelector('.book-act').getBoundingClientRect().right)), 'with all its buttons')
  check(await phone.locator('.book-does span').first().evaluate((x) => x.scrollWidth <= x.clientWidth), 'and their words whole')
  await phone.click('.book-act [aria-label="Read aloud from here"]')
  await phone.waitForSelector('.book-aloud')
  await phone.waitForTimeout(500)
  await snap('12-phone-aloud')
  check(await phone.evaluate(() => { const b = document.querySelector('.book-aloud'); return b.scrollWidth <= b.clientWidth }), 'and so do the reading buttons')
  check(await phone.evaluate(() => /silent mode/.test(document.querySelector('.toast')?.textContent) && document.querySelector('.toast').getBoundingClientRect().bottom <= document.querySelector('.book-aloud').getBoundingClientRect().top), 'Safari on an iPhone says where to look when nothing is heard, above those buttons')
  await phone.locator('.book-page').tap()
  await phone.waitForSelector('.book-reader.bars')
  await phone.waitForTimeout(400)
  check(await phone.evaluate(() => document.querySelector('.toast').getBoundingClientRect().bottom <= document.querySelector('.book-aloud').getBoundingClientRect().top), 'also with the bars showing')
  await phone.click('[aria-label="Stop reading aloud"]')
  if (!(await phone.locator('.book-reader.bars').count())) await phone.locator('.book-page').tap()
  await phone.waitForTimeout(400)
  if (await phone.locator('.book-act').count()) await phone.click('.book-act [aria-label="Close"]')
  await phone.click('[aria-label="Ask, flash cards and read aloud"]')
  await snap('13-phone-menu')
  await phone.click('text=Ask about this book')
  await phone.fill('.ask-chat-input textarea', 'Who waved from the lighthouse?')
  await phone.keyboard.press('Enter')
  await phone.waitForSelector('.ask-chat .ask-answer .cite', { timeout: 10000 })
  await snap('14-phone-chat')
  await phone.locator('.ask-answer .cite').last().click()
  await until(async () => (await phone.locator('.ask-chat-pill').count()) === 1 && (await phone.locator('.book-reader').isVisible()), 'on a phone a source opens the book, with a way back to the chat')
  await phone.waitForTimeout(600)
  await snap('15-phone-source')
  const [chat, back] = await Promise.all(['.ask-chat-pill', '.book-pill'].map((x) => phone.locator(x).first().boundingBox()))
  check(chat.y + chat.height <= back.y, `which doesn’t cover the way back in the book (${chat.y + chat.height}, ${back.y})`)
  }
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
