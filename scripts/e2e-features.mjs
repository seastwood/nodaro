import { chromium } from 'playwright'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { ready } from './e2e-server.mjs'

/**
 * End-to-end feature checks: the real server, a stand-in AI (an OpenAI-compatible server that
 * answers like a model would), and a browser. Covers:
 *   - Edit in a note's chat: just the selected part, with a quick change, and Revert
 *   - a suggested title and tags (after pasting into an empty note)
 *   - due dates with a time ("!tomorrow 3pm"), the Week view, dragging onto Tomorrow, snooze
 *   - Undo after deleting a folder
 *   - the sync button counting changes made while the server is away
 *
 *   npm run build && npm run e2e:features [screenshot-dir]
 */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SHOTS = process.argv[2] ?? fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-shots-'))
fs.mkdirSync(SHOTS, { recursive: true })
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-e2e-features-'))
const TOKEN = 'e2e-token-0123456789abcdef'
const PORT = 8821
const AI_PORT = 8829

// the stand-in AI: answers each kind of request the way a model would
const ai = http
  .createServer(async (req, res) => {
    const chunks = []
    for await (const c of req) chunks.push(c)
    res.writeHead(200, { 'Content-Type': 'application/json' })
    if (req.url.endsWith('/models')) return res.end(JSON.stringify({ data: [{ id: 'stand-in' }] }))
    const body = JSON.parse(Buffer.concat(chunks).toString() || '{}')
    const prompt = JSON.stringify(body.messages ?? '')
    const content = prompt.includes('Rewrite the part of a note below')
      ? '- [ ] milk\n- [ ] eggs\n\n===CHANGED===\nMade it a to-do list.'
      : prompt.includes('Suggest a title and tags')
        ? 'Title: Weekend Plans\nTags: personal, errands'
        : 'ok'
    if (body.stream) {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' })
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\ndata: [DONE]\n\n`)
      return res.end()
    }
    res.end(JSON.stringify({ choices: [{ message: { content } }] }))
  })
  .listen(AI_PORT)

const startServer = () =>
  spawn('node', [path.join(ROOT, 'apps/server/dist/index.js')], {
    env: { ...process.env, NODARO_TOKEN: TOKEN, NODARO_DATA_DIR: DATA, NODARO_PORT: String(PORT), NODARO_HTTPS_PORT: String(PORT + 1), NODARO_WEB_DIR: path.join(ROOT, 'apps/web/dist'), NODARO_BACKUP_INTERVAL_HOURS: '0' },
    stdio: 'inherit',
  })
let server = startServer()
// also when something fails before the checks' own try
process.on('exit', () => server.kill())
await ready(server, PORT)
const api = (method, url, body) =>
  fetch(`http://127.0.0.1:${PORT}${url}`, { method, headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) }).then((r) => r.json())
await api('POST', '/api/ai/agents', { name: 'Stand-in', kind: 'openai', baseUrl: `http://127.0.0.1:${AI_PORT}/v1`, model: 'stand-in', vision: false })

const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {})
const errors = []
const check = (ok, what) => {
  if (!ok) throw new Error(`check failed: ${what}`)
  console.log(`✓ ${what}`)
}
/** Opens a place in the side panel: by its own button, or in More when there's no room for one */
const goTo = async (p, name) => {
  const own = p.locator('.side-place', { hasText: name })
  const more = p.locator('.side-place', { hasText: 'More' })
  await own.or(more).first().waitFor()
  if (await own.count()) return own.click()
  await more.click()
  await p.locator('.menu.floating button', { hasText: name }).click()
}
const text = async (p) => (await p.locator('.ProseMirror').first().innerText()).replace(/\n+/g, ' | ')

try {
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 860 } })
  const p = await ctx.newPage()
  p.on('pageerror', (e) => errors.push(e.message))
  const configureDevice = (page) => page.addInitScript(([port, token]) => {
    localStorage.setItem('nodaro.tourSeen', '1')
    localStorage.setItem('nodaro.workspaceShown', JSON.stringify({ v: false })) // not docked over the notes being tested
    localStorage.setItem('nodaro.settings', JSON.stringify({ serverUrl: `http://127.0.0.1:${port}`, token }))
  }, [PORT, TOKEN])
  await configureDevice(p)
  await p.goto(`http://127.0.0.1:${PORT}/`)
  await p.waitForSelector('.sync-online', { timeout: 10000 })
  const newNote = async () => {
    await p.getByText('All Notes').first().click()
    await p.locator('button[aria-label="New note"]').first().click()
    await p.waitForSelector('.note-content')
    await p.locator('.ProseMirror').first().click()
  }

  // ---- Edit just the selected part, with a quick change; then Revert
  await newNote()
  await p.keyboard.type('Weekend\nGroceries\nmilk\neggs\nbread\nCall mom on Sunday.')
  await p.waitForTimeout(1200)
  await p.locator('.ProseMirror p', { hasText: 'milk' }).click()
  await p.keyboard.press('Home')
  await p.keyboard.press('Shift+ArrowDown')
  await p.keyboard.press('Shift+End')
  await p.waitForTimeout(400)
  await p.locator('button[aria-label="Chat about this note"]').click()
  await p.getByRole('radio', { name: 'Edit' }).click()
  check((await p.locator('.ask-edit-part').innerText()).includes('milk'), 'Edit shows the selected part')
  await p.locator('.ask-quick button', { hasText: 'To-do list' }).click()
  await p.locator('.ask-edit-done').first().waitFor({ timeout: 30000 })
  await p.waitForTimeout(1200)
  check((await p.locator('.ProseMirror ul[data-type="taskList"] li').count()) === 2, 'only the selected lines became to-dos')
  check((await text(p)).includes('bread | Call mom'), 'the rest of the note is as it was')
  await p.screenshot({ path: `${SHOTS}/f1-edit-part.png` })
  await p.getByRole('button', { name: 'Revert' }).click()
  await p.waitForTimeout(1200)
  check((await p.locator('.ProseMirror ul[data-type="taskList"] li').count()) === 0, 'Revert puts it back')
  await p.locator('button[aria-label="Close the chat"]').first().click()

  // ---- a title and tags, suggested after pasting into an empty note
  await newNote()
  await p.evaluate((t) => {
    const dt = new DataTransfer()
    dt.setData('text/plain', t)
    document.querySelector('.ProseMirror').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }))
  }, 'This weekend we need to get groceries: milk, eggs and bread. Then call mom on Sunday about the trip in December, and book the hotel for three nights near the station. Also remember to water the plants before leaving.')
  await p.locator('.suggest-bar button', { hasText: 'Use title' }).waitFor({ timeout: 20000 }).catch(async (e) => {
    await p.screenshot({ path: `${SHOTS}/f2-suggest-failed.png` })
    const jobs = await api('GET', '/api/jobs')
    console.log('jobs:', JSON.stringify((jobs.jobs ?? jobs).map?.((j) => [j.kind, j.status, j.error, j.noteId]) ?? jobs).slice(0, 800))
    throw e
  })
  await p.screenshot({ path: `${SHOTS}/f2-suggest.png` })
  await p.locator('.suggest-bar button', { hasText: 'Use title' }).click()
  await p.locator('.suggest-bar button', { hasText: 'Add tags' }).click()
  await p.waitForTimeout(800)
  check((await p.locator('.ProseMirror h1').innerText()) === 'Weekend Plans', 'the suggested title is used')
  check((await text(p)).includes('#personal #errands'), 'the suggested tags are added')

  // ---- due dates with a time, the week, dragging, snooze
  await newNote()
  await p.keyboard.type('Chores\n')
  await p.keyboard.type('[] Call the dentist !tomorrow 3pm \nOld thing !2020-01-10 \nPay rent !today ')
  await p.waitForTimeout(1500)
  check((await p.locator('.due-chip').first().innerText()).includes('3'), 'the time shows on the date')
  const tasks = await api('GET', '/api/tasks')
  check(tasks.tasks.some((t) => t.text.startsWith('Call the dentist') && t.time === '15:00'), 'the time is saved with the to-do')
  await goTo(p, 'Calendar')
  await p.waitForTimeout(800)
  await p.getByRole('tab', { name: 'List' }).click() // the Calendar opens on Month
  await p.waitForTimeout(300)
  const row = p.locator('.due-row', { hasText: 'Old thing' })
  const box = await row.boundingBox()
  await p.mouse.move(box.x + 60, box.y + 10)
  await p.mouse.down()
  await p.mouse.move(box.x + 80, box.y + 40, { steps: 5 })
  const drop = await p.locator('.due-drop-bar span', { hasText: 'Tomorrow' }).boundingBox()
  await p.mouse.move(drop.x + drop.width / 2, drop.y + drop.height / 2, { steps: 8 })
  await p.mouse.up()
  await p.waitForTimeout(1200)
  check((await p.locator('.due-group', { hasText: 'Tomorrow' }).innerText()).includes('Old thing'), 'dragged onto Tomorrow')
  await p.locator('.due-row', { hasText: 'Pay rent' }).locator('.due-snooze').click()
  await p.locator('.menu button', { hasText: 'Next week' }).click()
  await p.waitForTimeout(1200)
  check(!(await p.locator('.due-group', { hasText: 'Today' }).innerText().catch(() => '')).includes('Pay rent'), 'snoozed off today')
  // everything overdue in one step, with one Undo; a day's lengths added up
  await newNote()
  await p.keyboard.type('Late\n')
  await p.keyboard.type('[] Fix the gate 45 min !2020-01-11 \nSort photos 1h !2020-01-12 \nWater plants !2020-01-13 ')
  await p.waitForTimeout(1500)
  await goTo(p, 'Calendar')
  await p.getByRole('tab', { name: 'List' }).click()
  const late = p.locator('.due-group', { hasText: 'Overdue' })
  await late.locator('.due-move-all').click()
  await p.screenshot({ path: `${SHOTS}/f3-move-overdue.png` })
  await p.locator('.menu button', { hasText: 'Today' }).click()
  await p.waitForTimeout(1200)
  check((await late.count()) === 0, 'everything overdue moved to today in one step')
  check((await p.locator('.due-group', { hasText: 'Today' }).locator('.due-load').innerText()) === '1 h 45 min planned', 'the lengths of today’s to-dos are added up')
  await p.locator('.toast button', { hasText: 'Undo' }).click()
  await p.waitForTimeout(1200)
  check((await late.locator('.due-row').count()) === 3, 'one Undo puts them all back')
  await p.getByRole('tab', { name: 'Month' }).click()
  await p.waitForTimeout(400)
  await p.screenshot({ path: `${SHOTS}/f3-month-overdue.png` })
  await p.getByRole('tab', { name: 'List' }).click()
  await late.locator('.due-move-all').click()
  await p.locator('.menu button', { hasText: 'Today' }).click()
  await p.waitForTimeout(1200)
  await p.getByRole('tab', { name: 'Week' }).click()
  await p.waitForTimeout(500)
  check((await p.locator('.week-day').count()) === 7, 'the week shows seven days')
  // side by side, in the narrowest column that shows it so: a day's total stays in its own column
  await p.locator('.expand-col').first().click()
  await p.setViewportSize({ width: 1080, height: 860 })
  await p.locator('.due-week.roomy .due-load').first().waitFor()
  const spill = await p.locator('.week-day-head, .week-day > .due-load').evaluateAll((els) => els.filter((e) => e.scrollWidth > e.clientWidth + 1).length)
  await p.screenshot({ path: `${SHOTS}/f3-week-wide.png` })
  check(spill === 0, 'nothing in a day’s heading runs into the next day')
  await p.setViewportSize({ width: 1400, height: 860 })
  await p.locator('.expand-col').first().click()
  await p.screenshot({ path: `${SHOTS}/f3-week.png` })

  // ---- Undo after deleting a folder
  const folder = p.locator('.folder-row', { hasText: 'Nodaro Setup' })
  await folder.hover()
  await folder.locator('.row-menu').click()
  await p.locator('.menu button.danger').last().click()
  await p.waitForTimeout(500)
  check((await folder.count()) === 0, 'the folder is deleted')
  await p.locator('.toast button', { hasText: 'Undo' }).click()
  await p.waitForTimeout(500)
  check((await folder.count()) === 1, 'Undo brings the folder back')

  // ---- typing in a checklist, and moving through it, with no pause between keys: every key used to leave
  // React an update waiting, and it gave up after 50 ("Maximum update depth exceeded", #185)
  await newNote()
  const errorsBefore = errors.length
  await p.keyboard.type('[ ] ')
  for (let i = 0; i < 60; i++) {
    await p.keyboard.type('x')
    await p.keyboard.press('Enter')
  }
  await p.keyboard.type('Typed very fast '.repeat(20))
  for (let i = 0; i < 120; i++) await p.keyboard.press(i < 60 ? 'ArrowUp' : 'ArrowDown')
  await p.waitForTimeout(300)
  check(errors.length === errorsBefore, 'typing and moving very fast in a checklist gives no errors')

  // ---- Contents: a long note's headings, to go to one or copy a link to it
  await newNote()
  await p.keyboard.type('Long manual')
  await p.keyboard.press('Enter')
  await p.keyboard.type('Read assembly (v2.) before you start')
  for (const part of ['Safety', 'Tools', 'Assembly (v2.)', 'Care']) {
    await p.keyboard.press('Enter')
    await p.keyboard.type(`## ${part}`)
    for (let i = 0; i < 14; i++) {
      await p.keyboard.press('Enter')
      await p.keyboard.type(`line ${i}`)
    }
  }
  const topOf = (text) =>
    p.evaluate((t) => {
      const h = [...document.querySelectorAll('.note-content h2')].find((x) => x.textContent === t)
      return h ? h.getBoundingClientRect().top - h.closest('.editor-scroll').getBoundingClientRect().top : null
    }, text)
  await p.locator('.editor-toolbar button[aria-label="More"]').click()
  await p.locator('.menu button', { hasText: 'Contents…' }).click()
  const entry = (text) => p.locator('.note-contents-go', { hasText: text })
  await entry('Tools').waitFor()
  check((await p.locator('.note-contents-go[aria-current]').innerText()) !== 'Safety', 'Contents marks where you are, not the start')
  await p.screenshot({ path: `${SHOTS}/f3-contents.png` })
  await entry('Tools').click()
  await p.waitForTimeout(400)
  const top = await topOf('Tools')
  check(top !== null && top >= 30 && top < 120, `a heading in Contents scrolls to the top, clear of the path bar (${top})`)
  check((await p.locator('.note-contents').count()) === 0, 'Contents closes')
  await p.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  await p.keyboard.press('Control+k')
  await p.keyboard.type('contents of this')
  await p.waitForTimeout(300)
  await p.keyboard.press('Enter')
  await entry('Assembly').waitFor()
  check((await p.locator('.note-contents-go[aria-current]').innerText()) === 'Tools', 'Contents from the commands marks the part being read')
  await p.locator('.note-contents button[aria-label^="Copy link to “Assembly"]').click()
  await p.waitForTimeout(300)
  const copied = await p.evaluate(() => navigator.clipboard.readText())
  check(/#note=[a-z0-9]+&find=Assembly%20%28v2%2E%29$/.test(copied), `the link's web address holds the heading (${copied})`)
  await p.keyboard.press('Escape')
  await newNote()
  await p.keyboard.type('See ')
  await p.keyboard.press('Control+v')
  const manualLink = p.locator('.note-content .note-link', { hasText: 'Assembly (v2.)' }).locator('button')
  await manualLink.hover()
  await p.locator('.note-peek p', { hasText: 'line 0' }).waitFor()
  check(!(await p.locator('.note-peek p').innerText()).includes('Safety'), 'hover previews the linked section')
  await p.locator('.note-peek button', { hasText: 'Show here' }).click()
  const included = p.locator('.included-note')
  await included.getByText('line 13', { exact: true }).waitFor()
  check((await included.locator('h2').allTextContents()).join() === 'Assembly (v2.)', 'included text ends at the next heading')
  await p.mouse.move(0, 0)
  await manualLink.dispatchEvent('pointerdown', { pointerType: 'touch' })
  await p.locator('.note-peek button', { hasText: 'Show link only' }).waitFor()
  await manualLink.dispatchEvent('pointerup', { pointerType: 'touch' })
  await p.locator('.note-peek button', { hasText: 'Show link only' }).click()
  await included.waitFor({ state: 'detached' })
  check(true, 'holding a link lets you remove the included text without navigating')
  await manualLink.click()
  await p.waitForFunction(() => document.querySelector('.note-content h2 .find-match.current')?.textContent === 'Assembly (v2.)', null, { timeout: 8000 })
  check(true, 'pasted in another note, the link opens the note at that heading')
  await p.keyboard.press('Escape')

  // ---- folders and binders in the notes list can be reordered, nested and linked
  const addBinder = async (name) => {
    await folder.hover()
    await folder.locator('.row-menu').click()
    p.once('dialog', (dialog) => dialog.accept(name))
    await p.getByRole('button', { name: 'New binder', exact: true }).click()
    await folder.click()
  }
  await addBinder('Research binder')
  await addBinder('Reference binder')
  const subfolder = (name) => p.locator('.subfolder-row', { hasText: name })
  const research = subfolder('Research binder')
  const reference = subfolder('Reference binder')
  const referenceBox = await reference.boundingBox()
  await reference.dragTo(research, { targetPosition: { x: 20, y: 2 } })
  check((await p.locator('.subfolder-row .note-title').first().innerText()).includes('Reference binder'), 'drag a binder before another in the notes list')
  await research.dragTo(reference, { targetPosition: { x: 20, y: referenceBox.height / 2 } })
  await research.waitFor({ state: 'detached' })
  await reference.locator('.row-more').focus()
  await reference.locator('.row-more').click()
  await p.getByRole('button', { name: 'Copy link', exact: true }).click()
  await p.getByText('Link copied', { exact: true }).waitFor()
  const folderAddress = await p.evaluate(() => navigator.clipboard.readText())
  check(/#folder=[a-z0-9]+$/.test(folderAddress), 'folder copy link supplies a web address')
  await newNote()
  await p.keyboard.press('Control+v')
  const folderLink = p.locator('.note-content a', { hasText: 'Reference binder' })
  check(await folderLink.getAttribute('href') === folderAddress, 'folder link can be pasted into a note')
  await folderLink.click()
  await p.locator('.list-title').getByText('Reference binder', { exact: true }).waitFor()
  await research.dragTo(p.locator('.list-up'))
  await research.waitFor({ state: 'detached' })
  await p.locator('.list-up').click()
  await research.waitFor()
  check(true, 'clicking the pasted link opens the binder and dragging to its parent moves a binder up')
  const fresh = await browser.newPage({ viewport: { width: 1400, height: 860 } })
  try {
    await configureDevice(fresh)
    await fresh.goto(folderAddress)
    await fresh.locator('.list-title').getByText('Reference binder', { exact: true }).waitFor({ timeout: 15000 })
    check(true, 'the copied folder address opens on a device with an empty cache')
  } finally {
    await fresh.close()
  }

  await reference.click()
  await p.locator('.list-title').getByText('Reference binder', { exact: true }).waitFor()
  await p.locator('.sidebar button[aria-label="New folder"]').click()
  await p.locator('.sidebar .rename').fill('Source folder')
  await p.locator('.sidebar .rename').press('Enter')
  await p.locator('.folder-row', { hasText: 'Source folder' }).dragTo(p.locator('.list-title'))
  await subfolder('Source folder').waitFor()
  check(true, 'an empty binder accepts a folder dropped on its notes panel')

  // ---- the sync button counts changes made while the server is away
  server.kill()
  await p.waitForSelector('.sync-offline', { timeout: 10000 })
  await newNote()
  await p.keyboard.type('Written offline')
  await p.waitForTimeout(1500)
  check(Number(await p.locator('.sync-count').innerText()) > 0, 'changes waiting are counted')
  await p.locator('.sync-badge').click()
  await p.screenshot({ path: `${SHOTS}/f4-sync-offline.png` })
  server = startServer()
  await ready(server, PORT)
  await p.locator('.sync-panel button', { hasText: 'Sync now' }).click()
  await p.waitForSelector('.sync-online', { timeout: 15000 })
  await p.waitForFunction(() => !document.querySelector('.sync-count'), null, { timeout: 15000 })
  check(true, 'back online, nothing waiting')
} catch (e) {
  console.error('E2E FEATURES FAILED', e)
  process.exitCode = 1
} finally {
  const unexpected = errors.filter((e) => !/WebSocket connection|ERR_CONNECTION_REFUSED|Failed to fetch/.test(e))
  console.log('unexpected page errors:', unexpected.length ? unexpected : 'none')
  if (unexpected.length) process.exitCode = 1
  console.log('screenshots in', SHOTS)
  await browser.close()
  server.kill()
  ai.close()
}
