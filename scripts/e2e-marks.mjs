import { chromium } from 'playwright'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { epub } from './e2e-book-file.mjs'

/**
 * Highlights & words, end to end, with an AI made up here: words saved from a note and a book with their
 * meanings, the page with every highlight, back to where each is from, a summary, studying, and a phone.
 *
 *   npm run build && npm run e2e:marks [screenshot-dir]
 */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SHOTS = process.argv[2] ?? fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-shots-'))
fs.mkdirSync(SHOTS, { recursive: true })
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-e2e-marks-'))
const TOKEN = 'e2e-token-0123456789abcdef'
const PORT = 8889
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
  if (/"word": "mud"/.test(prompt)) await new Promise((r) => setTimeout(r, 2500))
  const content = /Say what each word/.test(prompt) ? '[{"n":1,"meaning":"what the made-up AI says it means"}]' : /passages someone highlighted/.test(prompt) ? '## Sea\n- The moon moves it [1]\n- And more [2]' : 'Hm.'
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
  const p = await open({ viewport: { width: 1600, height: 820 } })
  await p.waitForSelector('.sync-online', { timeout: 8000 })
  const shot = (name) => p.screenshot({ path: path.join(SHOTS, `${name}.png`) })
  const page = p.locator('.marks-page')
  const command = async (pg, typed, label) => {
    await pg.keyboard.press('Control+k')
    await pg.keyboard.type(typed)
    await pg.locator('.cp-list button').filter({ hasText: label }).first().click()
  }
  const text = (l) => l.innerText().catch(() => '')
  await p.click('.list-head button[aria-label="New note"]')
  await p.waitForTimeout(400)
  await p.click('.note-content')
  for (const l of ['Tides', 'The moon pulls the sea. An ephemeral joy it is.', 'Boats settle into the mud.']) (await p.keyboard.type(l), await p.keyboard.press('Enter'))
  const select = (from, to, start) =>
    p.evaluate(([from, to, start]) => {
      const el = [...document.querySelectorAll('.note-content p')].find((x) => x.textContent.startsWith(start))
      document.querySelector('.note-content').focus()
      getSelection().setBaseAndExtent(el.firstChild, from, el.firstChild, to)
    }, [from, to, start])

  // --- a word from a note, with only the cursor in it
  await select(30, 30, 'The moon')
  await p.waitForTimeout(300)
  await p.click('.editor-toolbar [aria-label="Save word"]')
  await until(async () => /ephemeral: what the made-up AI says/.test(await text(p.locator('body'))), 'a word is saved, and says what it means')
  check(prompts.at(-1).includes('An ephemeral joy it is.') && !prompts.at(-1).includes('The moon'), 'as in its sentence')
  await p.click('.editor-toolbar [aria-label="Save word"]')
  await until(async () => /is in your words: what/.test(await text(p.locator('body'))), 'saved again, it only says so')
  // --- highlights in it
  await select(0, 23, 'The moon')
  await p.waitForTimeout(200)
  await p.click('.editor-toolbar [aria-label="Highlight"]')
  await p.waitForTimeout(600)

  // --- a meaning that comes in while the page is open
  await select(24, 24, 'Boats')
  await p.waitForTimeout(200)
  await p.click('.editor-toolbar [aria-label="Save word"]')
  await p.locator('button', { hasText: 'Your words' }).click()
  await until(async () => /No meaning yet/.test(await text(page.locator('.word-row', { hasText: 'mud' }))), 'a word just saved is on the page')
  await until(async () => /made-up AI/.test(await text(page.locator('.word-row', { hasText: 'mud' }))), 'and gets its meaning there')
  await page.locator('.shelf-filters button', { hasText: 'Highlights' }).click()
  await p.keyboard.press('Escape')
  await page.waitFor({ state: 'detached' })

  // --- a book's
  await command(p, 'import or paste', 'Import or paste')
  const input = p.locator('[role=dialog] input[type=file]:not([accept]), .dialog input[type=file]:not([accept])').first()
  await input.waitFor({ state: 'attached' })
  await input.setInputFiles({ name: 'harbour.epub', mimeType: '', buffer: epub })
  await p.waitForSelector('.book-bottom', { state: 'attached', timeout: 8000 })
  await p.waitForTimeout(900)
  const selectInBook = (pg, words) => pg.evaluate((words) => {
    const d = document.querySelector('foliate-view').renderer.getContents()[0].doc
    const f = d.defaultView.frameElement.getBoundingClientRect()
    const box = document.querySelector('.book-page').getBoundingClientRect()
    const t = [...d.querySelectorAll('p')].find((x) => { const c = x.getClientRects()[0]; return f.left + c.left >= box.left && f.left + c.left < box.right && f.top + c.top > box.top + 60 }).firstChild
    const at = [...t.data.matchAll(/\S+/g)]
    const last = at[Math.min(words, at.length) - 1]
    const r = d.createRange()
    r.setStart(t, at[0].index)
    r.setEnd(t, last.index + last[0].length)
    d.getSelection().removeAllRanges()
    d.getSelection().addRange(r)
    return r.toString()
  }, words)
  const passage = await selectInBook(p, 9)
  await p.locator('.book-act').waitFor()
  check((await p.locator('.book-act button', { hasText: 'Save word' }).count()) === 0, 'a passage isn’t a word')
  await p.click('.book-act [aria-label="Highlight in green"]')
  await p.waitForTimeout(400)
  const word = await selectInBook(p, 2)
  await p.locator('.book-act button', { hasText: 'Save word' }).waitFor()
  await shot('1-book')
  await p.locator('.book-act button', { hasText: 'Save word' }).click()
  await until(async () => (await text(p.locator('body'))).includes(`${word.replace(/\W+$/, '')}: what the made-up AI`), 'a word from a book')
  await p.waitForTimeout(1500)

  // --- the page
  await command(p, 'highlights & words', 'Highlights & words')
  await until(async () => (await page.locator('.mark-row').count()) === 2, 'both highlights are there')
  await shot('2-highlights')
  await page.locator('[aria-label="Only green"]').click()
  check((await page.locator('.mark-row').count()) === 1 && (await text(page.locator('.mark-row'))).includes(passage.slice(0, 20)), 'by colour')
  await page.locator('[aria-label="Only green"]').click()
  await page.locator('text=Shuffle').click()
  check((await page.locator('.mark-row').count()) === 2, 'shuffled')
  await page.locator('text=Shuffle').click()
  await page.locator('text=Sum up with AI').click()
  await page.locator('.marks-summary .cite').first().waitFor()
  check(/moon pulls the sea/.test(prompts.at(-1)) && prompts.at(-1).includes(passage.slice(0, 20)), 'summed up from both')
  await shot('3-summary')
  await page.locator('text=Save as a note').click()
  await p.locator('[role=dialog], .dialog').last().waitFor()
  await p.waitForTimeout(200)
  await shot('4-save')
  await p.keyboard.press('Escape')
  await p.waitForTimeout(200)
  if (await p.locator('.move-row').count()) await p.locator('.dialog [aria-label="Close"], .dialog-backdrop [aria-label="Close"]').last().click()
  check(await page.isVisible(), 'the page stays under it')
  await page.locator('.mark-open', { hasText: passage.slice(0, 20) }).click()
  await until(async () => (await page.count()) === 0 && (await p.locator('.book-reader').isVisible()), 'a highlight opens its book')
  await command(p, 'highlights & words', 'Highlights & words')
  await page.locator('.mark-open', { hasText: 'The moon pulls' }).click()
  await until(async () => (await p.locator('.find-bar input, .findbar input').first().inputValue().catch(() => '')).startsWith('The moon pulls'), 'and one in a note goes to its words')
  await command(p, 'highlights & words', 'Highlights & words')
  await page.locator('[aria-label="Flash cards from this highlight"]').first().click()
  await p.locator('.make-cards').waitFor()
  check((await p.locator('.make-cards [aria-label="Back"]').inputValue()).length > 10, 'flash cards can be made from one')
  await p.keyboard.press('Escape')

  // --- words
  await command(p, 'highlights & words', 'Highlights & words')
  await page.locator('.shelf-filters button', { hasText: 'Words' }).click()
  await until(async () => (await page.locator('.word-row').count()) === 3, 'the words are there')
  await shot('5-words')
  await page.locator('[aria-label="Write what “ephemeral” means"]').click()
  await page.locator('.word-row textarea').fill('lasting a day')
  await page.locator('.word-row textarea').press('Enter')
  await until(async () => /lasting a day/.test(await text(page)), 'a meaning can be written')
  await page.locator('text=Study').click()
  await p.locator('.study-all .fc-show').click()
  await until(async () => /lasting a day|made-up AI/.test(await text(p.locator('.study-all'))), 'and studied')
  await shot('6-study')
  await p.locator('.study-all [aria-label="Close"]').click()
  p.once('dialog', (d) => d.accept())
  await page.locator('[aria-label="Remove “ephemeral”"]').click()
  await until(async () => (await page.locator('.word-row').count()) === 2, 'and taken out')
  await p.keyboard.press('Escape')
  await until(async () => (await page.count()) === 0, 'Escape closes the page')
  await p.waitForTimeout(1000)

  // --- a phone
  const phone = await open({ viewport: { width: 360, height: 740 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 })
  await phone.waitForTimeout(3000)
  await phone.keyboard.press('Control+k')
  await phone.keyboard.type('highlights & words')
  await phone.locator('.cp-list button').filter({ hasText: 'Highlights & words' }).first().click()
  await phone.locator('.mark-row').first().waitFor()
  const fits = () => phone.evaluate(() => { const b = document.querySelector('.marks-page .shelf-body'); return b.scrollWidth <= b.clientWidth && document.querySelector('.marks-page').getBoundingClientRect().right <= 360 })
  check(await fits(), 'it fits a phone')
  await phone.screenshot({ path: path.join(SHOTS, '7-phone.png') })
  await phone.locator('.shelf-filters button', { hasText: 'Words' }).tap()
  await phone.locator('.word-row').first().waitFor()
  check(await fits(), 'its words too')
  await phone.screenshot({ path: path.join(SHOTS, '8-phone-words.png') })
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
