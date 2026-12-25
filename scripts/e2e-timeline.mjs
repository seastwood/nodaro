import { chromium, webkit } from 'playwright'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * A project's timeline in a real browser: switching it on, dates, dragging a bar, and what comes after what.
 *
 *   npm run build && npm run e2e:timeline [-- screenshot-dir]     (BROWSER=webkit: Safari's engine)
 */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SHOTS = process.argv[2] ?? fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-shots-'))
fs.mkdirSync(SHOTS, { recursive: true })
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-e2e-timeline-'))
const TOKEN = 'e2e-token-0123456789abcdef'
const PORT = Number(process.env.PORT ?? 8891)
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
const day = (n) => {
  const d = new Date()
  const t = new Date(d.getFullYear(), d.getMonth(), d.getDate() + n)
  return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`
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
  p.on('dialog', (d) => d.accept('Robot'))
  const command = async (page, text) => {
    await page.keyboard.press('Control+k')
    await page.keyboard.type(text)
    await page.waitForTimeout(250)
    await page.keyboard.press('Enter')
  }
  await command(p, 'new folder')
  await p.waitForSelector('.list-title:has-text("Robot")')
  await p.click('.list-head button[aria-label="New note"]')
  await p.waitForSelector('.note-content')
  await p.waitForTimeout(400)
  await p.evaluate(() => {
    const { editor } = document.querySelector('.ProseMirror')
    const item = (text) => ({ type: 'taskItem', attrs: { checked: false }, content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] })
    editor.commands.setContent({ type: 'doc', content: [{ type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: 'Season' }] }, { type: 'taskList', content: ['Design the arm', 'Build the arm', 'Drive practice', 'Order parts'].map(item) }] })
  })
  await p.waitForTimeout(800)

  const folder = p.locator('.sidebar :has(> .row-menu)', { hasText: 'Robot' }).first()
  const menu = async (label) => {
    await folder.hover()
    await folder.locator('.row-menu').click()
    await p.click(`.menu.floating button:has-text("${label}")`)
  }
  await menu('Use as a project')
  await p.waitForSelector('.board')
  await until(async () => (await p.locator('.view-switch button').allInnerTexts()).join().replace(/\s/g, '') === 'Board,Flow', 'a project without a timeline has its board and flow')
  await p.keyboard.press('Escape')
  await menu('Use a timeline')
  await p.waitForSelector('.timeline')
  await until(async () => (await p.locator('.tl-undated').count()) === 4, 'to-dos without dates are in the list')

  const saved = async () => {
    const r = await fetch(`http://127.0.0.1:${PORT}/api/board?links=1`, { headers: { Authorization: `Bearer ${TOKEN}` } })
    return Object.fromEntries((await r.json()).cards.map((c) => [c.text, c]))
  }
  const dates = async (text, from, to) => {
    if (!(await p.locator('.tl-details header p', { hasText: text }).count())) await p.locator('.tl-undated, button.tl-name', { hasText: text }).first().click()
    await p.locator('.tl-date', { hasText: 'Start' }).locator('input').fill(from)
    await p.locator('.tl-date', { hasText: 'Start' }).locator('input').blur()
    await p.locator('.tl-date', { hasText: 'Due' }).locator('input').fill(to)
    await p.locator('.tl-date', { hasText: 'Due' }).locator('input').blur()
    await until(async () => ((c) => (c.start === from && c.due === to) || [c.start, c.due])((await saved())[text]), `dates of “${text}”`)
  }
  await dates('Design the arm', day(-3), day(4))
  await dates('Build the arm', day(2), day(9))
  await dates('Drive practice', day(12), day(16))
  await p.click('button:has-text("Add a to-do it comes after")')
  await p.fill('.tl-find', 'build')
  await p.click('.tl-found button')
  await until(async () => (await p.locator('.tl-arrows g').count()) === 1 && (await p.locator('.tl-arrows g.late').count()) === 0, 'an arrow from the one it comes after')
  await until(async () => (await p.locator('.tl-details li').count()) === 1, 'its details stay open')
  await p.locator('button.tl-name', { hasText: 'Build the arm' }).click()
  await p.click('button:has-text("Add a to-do it comes after")')
  await p.fill('.tl-find', 'design')
  await p.click('.tl-found button')
  await until(async () => (await p.locator('.tl-arrows g.late').count()) === 1, 'red, as it starts before that one is finished')
  await shot('timeline')

  const bar = p.locator('.tl-row', { hasText: 'Build the arm' }).locator('.tl-bar')
  const drag = async (days, end) => {
    const b = await bar.boundingBox()
    const [x, y] = [end ? b.x + b.width - 3 : b.x + b.width / 2, b.y + b.height / 2]
    await p.mouse.move(x, y)
    await p.mouse.down()
    await p.mouse.move(x + 7, y)
    await p.mouse.move(x + days * 14, y, { steps: 4 })
    await p.mouse.up()
  }
  await drag(2)
  await until(async () => ((c) => (c.start === day(4) && c.due === day(11)) || [c.start, c.due])((await saved())['Build the arm']), 'dragging a bar moves both dates')
  await until(async () => (await p.locator('.tl-arrows g.late').count()) === 0, 'and the arrow isn’t red any more')
  await drag(1, true)
  await until(async () => ((c) => (c.start === day(4) && c.due === day(12)) || [c.start, c.due])((await saved())['Build the arm']), 'dragging its end moves the due date')
  await p.click('.view-switch button:has-text("Board")')
  await until(async () => (await p.locator('.board-columns .bcard').count()) === 4, 'over to the board')
  await p.click('.view-switch button:has-text("Timeline")')
  await p.locator('button.tl-name', { hasText: 'Build the arm' }).click()
  await p.click('.tl-details li button')
  await until(async () => (await p.locator('.tl-arrows g').count()) === 1, 'a link removed')
  for (const z of ['Days', 'Months']) {
    await p.click(`.tl-tools button:has-text("${z}")`)
    await until(async () => await bar.isVisible(), `zoomed to ${z.toLowerCase()}`)
    await shot(z.toLowerCase())
  }
  await p.keyboard.press('Escape')
  await p.keyboard.press('Escape')
  await until(async () => (await p.locator('.board').count()) === 0, 'Escape closes the details, then the timeline')
  await until(async () => (await p.locator('.ProseMirror .due-chip, .ProseMirror [data-due], .ProseMirror [class*="due"]').count()) >= 3, 'the due dates are in the note')
  // the open editor knows the start, so writing in the note doesn't lose it
  await p.locator('.ProseMirror li p', { hasText: 'Build the arm' }).click()
  await p.keyboard.type('now')
  await until(async () => ((c) => c?.start === day(4) || c || null)(Object.values(await saved()).find((c) => /build/i.test(c.text) && c.text !== 'Build the arm')), 'editing the to-do keeps its start')

  // ticked in the note, a repeating one takes its start along
  await p.evaluate(([start, date]) => {
    const { editor } = document.querySelector('.ProseMirror')
    editor.commands.insertContentAt(editor.state.doc.content.size, { type: 'taskList', content: [{ type: 'taskItem', attrs: { checked: false, start }, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Weekly check ' }, { type: 'dueDate', attrs: { id: 'weekly1', date, repeat: 'weekly' } }] }] }] })
  }, [day(-2), day(0)])
  await p.locator('.ProseMirror li', { hasText: 'Weekly check' }).last().locator('input[type=checkbox]').click()
  await until(async () => ((c) => (c?.start === day(5) && c.due === day(7)) || c || null)((await saved())['Weekly check']), 'ticking a repeating one in the note moves its start too')

  const phone = await start({ viewport: { width: 390, height: 780 }, hasTouch: true })
  await command(phone, 'timeline: robot')
  await phone.waitForSelector('.tl-bar')
  await phone.locator('button.tl-name', { hasText: 'Design' }).tap()
  await phone.waitForSelector('.tl-details')
  await until(() => phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'fits a phone')
  await shot('phone', phone)
  if (errors.length) throw new Error(`page errors:\n${errors.join('\n')}`)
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
