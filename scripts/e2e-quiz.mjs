import { chromium } from 'playwright'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * A quiz in a note, end to end, with an AI made up here: written by hand, made by AI from selected text and from
 * a deck's cards; taken, marked (by itself, by AI, by you), and what was missed made into flash cards.
 *
 *   npm run build && npm run e2e:quiz [screenshot-dir]
 */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SHOTS = process.argv[2] ?? fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-shots-'))
fs.mkdirSync(SHOTS, { recursive: true })
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-e2e-quiz-'))
const TOKEN = 'e2e-token-0123456789abcdef'
const PORT = 8887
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
  const content = /Mark these/.test(prompt)
    ? '[{"n":1,"mark":"partly","note":"The sun pulls too."}]'
    : '[{"question":"How often does the tide go out?","choices":["Once a day","Twice a day","Weekly"],"answer":"Twice a day","why":"The note says so."},{"question":"Why are there tides?","answer":"The pull of the moon"}]'
  res.end(JSON.stringify({ choices: [{ message: { content } }] }))
})
await new Promise((r) => llm.listen(0, '127.0.0.1', r))
const server = spawn('node', [path.join(ROOT, 'apps/server/dist/index.js')], {
  env: { ...process.env, NODARO_TOKEN: TOKEN, NODARO_DATA_DIR: DATA, NODARO_PORT: String(PORT), NODARO_SHARE_PORT: String(PORT + 2), NODARO_HTTPS_PORT: String(PORT + 1), NODARO_WEB_DIR: path.join(ROOT, 'apps/web/dist'), NODARO_BACKUP_INTERVAL_HOURS: '0' },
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
  const p = await open({ viewport: { width: 1300, height: 900 } })
  await p.waitForSelector('.sync-online', { timeout: 8000 })
  const shot = (name) => p.screenshot({ path: path.join(SHOTS, `${name}.png`) })
  const button = (on, text) => on.locator('.quiz button', { hasText: text }).last()
  await p.click('.list-head button[aria-label="New note"]')
  await p.waitForTimeout(400)
  await p.click('.note-content')
  for (const l of ['Tides', 'The tide goes out twice a day because of the moon.']) (await p.keyboard.type(l), await p.keyboard.press('Enter'))

  // --- by AI, from selected text
  await p.evaluate(() => {
    const el = [...document.querySelectorAll('.note-content p')].find((x) => x.textContent.startsWith('The tide'))
    document.querySelector('.note-content').focus()
    getSelection().setBaseAndExtent(el.firstChild, 0, el.firstChild, el.firstChild.length)
  })
  await p.waitForTimeout(300)
  await p.keyboard.press('Control+k')
  await p.keyboard.type('quiz from the selected')
  await p.locator('.cp-list button').filter({ hasText: 'quiz from the selected text' }).first().click()
  await p.locator('.make-cards [role=radio]', { hasText: 'Quiz' }).click()
  await shot('1-from-text')
  await p.locator('.make-cards button', { hasText: 'Make a quiz' }).click()
  await p.locator('.quiz').waitFor({ timeout: 12000 })
  check(/2 questions/.test(await p.locator('.quiz .fc-count').innerText()), 'a quiz is made from the selected text')
  check(prompts.at(-1).includes('The tide goes out'), '(from that text)')

  // --- taken: one right, one in words that the AI marks
  await button(p, 'Take the quiz').click()
  await p.locator('.quiz-choices button', { hasText: 'Twice a day' }).click()
  await shot('2-take')
  await button(p, 'Next').click()
  check((await p.evaluate(() => document.activeElement?.className)) === 'quiz-q', 'the keys go on from the next question')
  await p.locator('.quiz-take textarea').fill('Gravity of the moon')
  await button(p, 'Finish').click()
  await until(async () => /75%/.test(await p.locator('.quiz-score').innerText()), 'choices are marked at once, words by AI', 12000)
  check(prompts.at(-1).includes('Gravity of the moon'), '(with what was written)')
  check(/The sun pulls too/.test(await p.locator('.quiz-review').innerText()), 'with why')
  await shot('3-results')
  await p.locator('.quiz-review button', { hasText: 'Right' }).click()
  await until(async () => /100%/.test(await p.locator('.quiz-score').innerText()), 'your own mark counts')
  await p.locator('.quiz-review button', { hasText: 'Wrong' }).click()
  await button(p, 'Flash cards of what I missed').click()
  await until(async () => (await p.locator('.fc-deck:not(.quiz) .fc-count').innerText().catch(() => '')).startsWith('1 card'), 'what was missed becomes a flash card')

  // --- by hand
  await button(p, 'Questions').click()
  await button(p, 'Quiz link and class results').click()
  await button(p, 'Create quiz link').click()
  const url = await p.getByLabel('Student link').inputValue()
  const student = await browser.newPage({ javaScriptEnabled: false, viewport: { width: 375, height: 740 } })
  await student.goto(url)
  check(!(await student.content()).match(/The pull of the moon|The note says so|Gravity of the moon|<script/i), 'student page omits keys, explanations and attempts')
  await student.locator('[name=name]').fill('=Student <A>')
  await student.getByLabel('Twice a day').check()
  await student.locator('textarea').fill('Gravity')
  await student.getByText('Send answers').click()
  await student.getByText('Answers received').waitFor()
  await button(p, 'Refresh results').click()
  const summary = p.locator('.quiz summary', { hasText: '=Student <A>' })
  await summary.click()
  check((await summary.innerText()).includes('1/2'), 'server grades choices')
  await p.locator('.quiz details select').last().selectOption('1')
  await until(async () => (await summary.innerText()).includes('2/2'), 'teacher reviews written answers')
  const download = p.waitForEvent('download')
  await button(p, 'Download CSV').click()
  check(fs.readFileSync(await (await download).path(), 'utf8').includes("'=Student <A>"), 'CSV protects formula cells')
  p.once('dialog', d => d.accept())
  await button(p, 'Stop and delete all results').click()
  await button(p, 'Create quiz link').waitFor()
  check((await student.goto(url)).status() === 404, 'revoked link is gone')
  await student.close()
  await button(p, 'Hide class results').click()
  await button(p, 'With choices').click()
  await p.keyboard.type('Where do boats settle?')
  await p.locator('[aria-label="Choice 1 of question 3"]').fill('In the mud')
  await p.locator('[aria-label="Choice 2 of question 3"]').fill('On the roof')
  await p.locator('[aria-label="Choice 1 of question 3 is right"]').check()
  await until(async () => /3 questions/.test(await p.locator('.quiz .fc-count').innerText()), 'a question is written')
  check((await p.locator('.quiz-edit li', { hasText: 'Not asked yet' }).count()) === 0, 'and ready')
  await shot('4-questions')

  // --- from a deck's cards
  await p.click('.list-head button[aria-label="New note"]')
  await p.waitForTimeout(400)
  await p.click('.note-content')
  await p.keyboard.type('Spanish')
  await p.keyboard.press('Enter')
  await p.keyboard.press('Control+k')
  await p.keyboard.type('add flash cards')
  await p.locator('.cp-list button').filter({ hasText: 'Add flash cards' }).first().click()
  await p.locator('.fc-tools button', { hasText: 'Import' }).click()
  await p.locator('[aria-label="Cards to import"]').fill('perro :: dog\ngato :: cat\nvaca :: cow\ncerdo :: pig')
  await p.locator('.fc-import button', { hasText: 'Add 4 cards' }).click()
  await p.locator('.fc-tools button', { hasText: 'Quiz' }).click()
  await p.locator('.quiz').waitFor()
  const before = prompts.length
  await button(p, 'Take the quiz').click()
  const right = { perro: 'dog', gato: 'cat', vaca: 'cow', cerdo: 'pig' }
  for (let i = 0; i < 4; i++) {
    const q = (await p.locator('.quiz-q').innerText()).trim()
    await p.locator('.quiz-choices button', { hasText: i ? right[q] : Object.values(right).find((x) => x !== right[q]) }).click()
    if (i === 1) {
      // another note and back: still where it was
      await p.locator('.notes .note-row', { hasText: 'Tides' }).first().click()
      await p.waitForTimeout(500)
      await p.locator('.notes .note-row', { hasText: 'Spanish' }).first().click()
      await p.locator('.quiz-take').waitFor()
      check(/Question 2 of 4/.test(await p.locator('.fc-progress').innerText()), 'a quiz begun waits while you look at another note')
    }
    await button(p, i < 3 ? 'Next' : 'Finish').click()
  }
  check(/75%/.test(await p.locator('.quiz-score').innerText()) && prompts.length === before, 'a quiz of a deck’s cards needs no AI')
  await button(p, 'Only what I missed (1)').click()
  check(/Question 1 of 1/.test(await p.locator('.fc-progress').innerText()), 'only the missed can be taken again')

  // --- on another device, a phone: the result is there, and it fits
  const phone = await open({ viewport: { width: 360, height: 740 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 })
  await phone.locator('text=All Notes').first().click()
  await phone.locator('.note-row', { hasText: 'Spanish' }).first().click()
  await phone.locator('.quiz').waitFor({ timeout: 8000 })
  await until(async () => /last 75%/.test(await phone.locator('.quiz .fc-count').innerText()), 'the result is on your other devices')
  await button(phone, 'Take the quiz').tap()
  await phone.locator('.quiz-choices button').nth(1).tap()
  check((await phone.locator('.quiz-choices .on').count()) === 1, 'a tap chooses, once')
  await phone.screenshot({ path: path.join(SHOTS, '5-phone.png') })
  await button(phone, 'Questions').tap()
  await phone.screenshot({ path: path.join(SHOTS, '6-phone-questions.png') })
  await button(phone, 'In your own words').tap()
  await phone.keyboard.type('Typed on a phone?')
  await button(phone, 'Results').tap()
  await until(async () => /5 questions/.test(await phone.locator('.quiz .fc-count').innerText()), 'what you typed is saved when you tap a button')
  await button(phone, 'Questions').tap()
  check(await phone.evaluate(() => [...document.querySelectorAll('.quiz, .quiz *')].every((e) => e.getBoundingClientRect().right <= 361)), 'it fits a phone')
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
