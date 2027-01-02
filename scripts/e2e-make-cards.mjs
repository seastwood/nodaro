import { chromium } from 'playwright'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { epub } from './e2e-book-file.mjs'

/**
 * Flash cards from selected text, end to end, with an AI made up here: a note's text (written, with words
 * left out, and by AI), a file's text and a book's; and from each card back to where it was made from.
 *
 *   npm run build && npm run e2e:make-cards [screenshot-dir]
 */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SHOTS = process.argv[2] ?? fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-shots-'))
fs.mkdirSync(SHOTS, { recursive: true })
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-e2e-make-cards-'))
const TOKEN = 'e2e-token-0123456789abcdef'
const PORT = 8885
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
  // (wide enough for the Flash cards button to be in the toolbar itself)
  const p = await open({ viewport: { width: 1600, height: 820 } })
  await p.waitForSelector('.sync-online', { timeout: 8000 })
  const shot = (name) => p.screenshot({ path: path.join(SHOTS, `${name}.png`) })
  const maker = p.locator('.make-cards')
  const lines = ['Tides', 'The tide goes out twice a day because of the moon.', 'Boats settle into the mud.']
  await p.click('.list-head button[aria-label="New note"]')
  await p.waitForTimeout(400)
  await p.click('.note-content')
  for (const l of lines) (await p.keyboard.type(l), await p.keyboard.press('Enter'))
  const select = (text) =>
    p.evaluate((text) => {
      const el = [...document.querySelectorAll('.note-content p')].find((x) => x.textContent.startsWith(text))
      document.querySelector('.note-content').focus()
      getSelection().setBaseAndExtent(el.firstChild, 0, el.firstChild, el.firstChild.length)
    }, text)

  // --- a note's text
  await select('The tide')
  await p.waitForTimeout(300)
  await p.click('.editor-toolbar [aria-label="Flash cards"]')
  await maker.waitFor()
  check((await maker.locator('[aria-label="Back"]').inputValue()) === lines[1], 'the selected text is on the back')
  await maker.locator('[aria-label="Front"]').fill('Why are there tides?')
  await shot('1-write')
  await maker.locator('text=Add card').click()
  await until(() => maker.locator('text=1 card added').count(), 'a card is written')
  await maker.locator('text=Hide words').click()
  await maker.locator('.make-cards-words button', { hasText: 'moon.' }).click()
  await shot('2-blank')
  await maker.locator('text=Add card').click()
  await until(() => maker.locator('text=2 cards added').count(), 'and one with a word left out')
  check(await maker.evaluate((d) => d.contains(document.activeElement)), 'with the keys still in the window')
  await maker.locator('text=With AI').click()
  await shot('3-ai')
  await maker.locator('text=Make cards').click()
  await until(async () => /2 flash cards added to “Tides”/.test(await p.locator('body').innerText()), 'and some by AI', 12000)
  check(prompts.at(-1).includes(lines[1]) && !prompts.at(-1).includes(lines[2]), 'from the selected text only')
  await until(async () => /4 cards/.test(await p.locator('.fc-count').innerText()), 'all in one deck in the note')
  check((await p.locator('.fc-deck[data-deck]').count()) === 1, '(one)')
  await p.locator('.fc-tools button', { hasText: 'Study' }).click()
  await p.click('.fc-show')
  await shot('4-study')
  await p.click('.study-src')
  await until(async () => (await p.locator('.find-bar input, .findbar input').first().inputValue().catch(() => '')).startsWith('The tide goes out'), 'a card goes back to its text')
  await shot('5-back')

  // --- a file's text
  await p.click('.list-head button[aria-label="New note"]')
  await p.waitForTimeout(400)
  await p.click('.note-content')
  await p.keyboard.type('Files')
  await p.keyboard.press('Enter')
  await p.locator('.editor-toolbar input[type=file]:not([accept])').setInputFiles({ name: 'lamps.txt', mimeType: 'text/plain', buffer: Buffer.from('Lamps are lit at dusk.\nThe keeper trims the wick.') })
  const fileButton = p.locator('.file-actions button', { hasText: 'Flash cards' })
  await fileButton.waitFor({ timeout: 15000 })
  // Keep the indexed text and switch only the file metadata, as for a transcribed video.
  const setFile = (name, mime) => p.locator('.note-content').evaluate((el, attrs) => {
    const { state, view } = el.editor
    const tr = state.tr
    state.doc.descendants((node, pos) => {
      if (node.type.name === 'file') tr.setNodeMarkup(pos, undefined, { ...node.attrs, ...attrs })
    })
    view.dispatch(tr)
  }, { name, mime })
  await setFile('lamps.mp4', 'video/mp4')
  await p.locator('.file-block').filter({ hasText: 'lamps.mp4' }).waitFor()
  check((await fileButton.count()) === 0, 'a video with searchable text has no Flash cards button')
  await setFile('lamps.txt', 'text/plain')
  await fileButton.click()
  await maker.locator('textarea').evaluate((t) => (t.focus(), t.setSelectionRange(0, 22)))
  await maker.locator('text=Use the selected text').click()
  check((await maker.locator('[aria-label="Back"]').inputValue()) === 'Lamps are lit at dusk.', 'part of a file’s text can be chosen')
  await maker.locator('[aria-label="Front"]').fill('When are lamps lit?')
  await maker.locator('text=Add card').click()
  await maker.locator('text=1 card added').waitFor()
  await p.keyboard.press('Escape')
  check((await maker.count()) === 0, 'Escape closes it')
  await p.locator('.fc-tools button', { hasText: 'Study' }).click()
  await p.click('.fc-show')
  check(/lamps\.txt/.test(await p.locator('.study-src').innerText()), 'the card names its file')

  // --- a book's
  await p.keyboard.press('Control+k')
  await p.keyboard.type('import or paste')
  await p.locator('.cp-list button').filter({ hasText: 'Import or paste' }).first().click()
  const input = p.locator('[role=dialog] input[type=file]:not([accept]), .dialog input[type=file]:not([accept])').first()
  await input.waitFor({ state: 'attached' })
  await input.setInputFiles({ name: 'harbour.epub', mimeType: '', buffer: epub })
  await p.waitForSelector('.book-bottom', { state: 'attached', timeout: 8000 })
  await p.waitForTimeout(900)
  const selectInBook = (pg) => pg.evaluate(() => {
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
  await selectInBook(p)
  await p.locator('.book-act button', { hasText: 'Cards' }).click()
  await maker.locator('[aria-label="Front"]').fill('What about the harbour?')
  await shot('6-book')
  await maker.locator('text=Add card').click()
  await maker.locator('text=1 card added').waitFor()
  await maker.locator('text=Done').click()
  check(await p.locator('.book-reader').isVisible(), 'the book stays open')
  // every note's cards in one session: from a card to the page (once the new one is counted)
  await p.waitForTimeout(2500)
  await p.keyboard.press('Control+k')
  await p.keyboard.type('study flash')
  await p.locator('.cp-list button').filter({ hasText: 'Study flash cards' }).first().click()
  for (;;) {
    await p.click('.study-all .fc-show')
    if (/harbour lights/.test(await p.locator('.study-all .fc-text').innerText())) break
    await p.click('.study-all .fc-good')
  }
  await shot('7-study-all')
  await p.locator('.study-all .study-src', { hasText: 'Where it’s from' }).click()
  await until(async () => (await p.locator('.study-all').count()) === 0 && (await p.locator('.book-reader').isVisible()), 'a card from a book opens the book')
  await until(() => p.evaluate(() => { const c = document.querySelector('foliate-view')?.renderer.getContents()[0]; return Boolean(c?.overlayer?.element.querySelector('[stroke]')) }), 'at its place, outlined')
  await shot('8-book-place')

  // --- editing a deck on a phone
  const mobile = { viewport: { width: 360, height: 740 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 }
  {
    const phone = await open(mobile)
    await phone.locator('text=All Notes').first().click()
    await phone.locator('.note-row', { hasText: 'Tides' }).first().tap()
    const deck = phone.locator('.fc-deck')
    const deckButton = (name) => deck.getByRole('button', { name, exact: true })
    const firstFront = deck.getByLabel('Card 1 front', { exact: true })
    await deckButton('Cards').tap()
    await firstFront.fill('Why does the water rise?')
    await deckButton('Study').tap()
    await deckButton('Stop').tap()
    await deckButton('Cards').tap()
    check(await firstFront.inputValue() === 'Why does the water rise?', 'a tap out of the card list saves the edited text')

    // Hold an older-server reply (where the app adds the cards) until two local changes are made.
    let finishJob
    const delayed = new Promise((resolve) => { finishJob = resolve })
    await phone.route('**/api/ai/flashcards', (route) => route.fulfill({ json: { jobId: 'delayed-cards' } }))
    await phone.route('**/api/jobs/delayed-cards/wait', async (route) => {
      await delayed
      await route.fulfill({ json: { job: { status: 'done', result: { cards: [{ front: 'What pulls the water?', back: 'The moon' }] } } } })
    })
    await deck.getByLabel('Deck name').fill('')
    await deckButton('Make with AI').tap()
    await deck.getByRole('radio', { name: 'Topic' }).tap()
    await deck.getByLabel('Topic', { exact: true }).fill('How tides work')
    const waiting = phone.waitForRequest('**/api/jobs/delayed-cards/wait')
    await deckButton('Make cards').tap()
    await waiting
    await deck.getByLabel('Deck name').fill('Tides on the coast')
    await deckButton('Cards').tap()
    await deck.getByLabel('New card front').fill('A card added while waiting')
    await firstFront.fill('An edit made while waiting')
    await deckButton('Add card').tap()
    await deckButton('Cards').tap()
    await deckButton('Cards').tap()
    check(await firstFront.inputValue() === 'An edit made while waiting', 'the first tap on Add card also saves the focused edit')
    finishJob()
    await until(async () => (await deck.getByLabel('Card 6 front', { exact: true }).inputValue()) === 'What pulls the water?', 'the delayed AI reply adds a card to the current deck')
    check(await firstFront.inputValue() === 'An edit made while waiting' &&
      await deck.getByLabel('Card 5 front', { exact: true }).inputValue() === 'A card added while waiting', 'AI cards keep edits and additions made while waiting')
    check(await deck.getByLabel('Deck name').inputValue() === 'Tides on the coast', 'AI cards keep the name set while waiting')
    await phone.context().close()
  }

  // --- making cards from a book on a phone
  const phone = await open(mobile)
  await phone.locator('text=All Notes').first().click()
  await phone.getByText('The Quiet Harbour', { exact: true }).first().click()
  await phone.locator('.file-actions button', { hasText: /Continue reading|Read/ }).first().click({ timeout: 8000 })
  await phone.waitForSelector('.book-bottom', { state: 'attached', timeout: 8000 })
  await phone.waitForTimeout(900)
  await selectInBook(phone)
  await phone.locator('.book-act button', { hasText: 'Cards' }).tap()
  await phone.locator('.make-cards').getByText('Hide words').tap()
  await phone.locator('.make-cards-words button').nth(2).tap()
  await phone.screenshot({ path: path.join(SHOTS, '9-phone.png') })
  check(await phone.evaluate(() => { const d = document.querySelector('.make-cards'); const r = d.getBoundingClientRect(); return r.left >= 0 && r.right <= 360 && d.scrollWidth <= d.clientWidth }), 'the window fits a phone')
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
