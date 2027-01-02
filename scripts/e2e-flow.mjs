import { chromium, webkit } from 'playwright'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * A project's flow in a real browser: drawing and removing links, what to do first, and finishing it.
 *
 *   npm run build && npm run e2e:flow [-- screenshot-dir]     (BROWSER=webkit: Safari's engine)
 */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SHOTS = process.argv[2] ?? fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-shots-'))
fs.mkdirSync(SHOTS, { recursive: true })
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-e2e-flow-'))
const TOKEN = 'e2e-token-0123456789abcdef'
const PORT = Number(process.env.PORT ?? 8931)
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
    editor.commands.setContent({ type: 'doc', content: [{ type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: 'Season' }] }, { type: 'taskList', content: ['Design the arm', 'Build the arm', 'Drive practice', 'Order parts', 'Test it', 'Test it'].map(item) }] })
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
  await p.click('.view-switch button:has-text("Flow")')
  await until(async () => (await p.locator('.flow-loose').count()) === 6, 'to-dos without links are in the list')

  const saved = async () => {
    const r = await fetch(`http://127.0.0.1:${PORT}/api/board?links=1`, { headers: { Authorization: `Bearer ${TOKEN}` } })
    return Object.fromEntries((await r.json()).cards.map((c) => [c.text, c]))
  }
  const box = (text, page = p) => page.locator('[data-flow]', { hasText: text }).first()
  const draw = async (from, to) => {
    const [a, b] = [await box(from).locator('.flow-dot').boundingBox(), await box(to).boundingBox()]
    await p.mouse.move(a.x + a.width / 2, a.y + a.height / 2)
    await p.mouse.down()
    await p.mouse.move(a.x + 30, a.y + 30, { steps: 3 })
    await p.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 4 })
    await shot('drawing')
    await p.mouse.up()
  }
  const after = async (text) => ((await saved())[text]?.after ?? []).map((a) => a.text).join()
  const lines = () => p.locator('.flow-lines g[class]').count()
  await draw('Design the arm', 'Build the arm')
  await until(async () => (await after('Build the arm')) === 'Design the arm' && (await lines()) === 1, 'a line drawn from one to another')
  await draw('Build the arm', 'Drive practice')
  await until(async () => (await after('Drive practice')) === 'Build the arm' && (await lines()) === 2, 'also from the chart to the list')
  await until(async () => { const [a, b, c] = [await box('Design').boundingBox(), await box('Build').boundingBox(), await box('Drive').boundingBox()]; return a.x < b.x && b.x < c.x }, 'left to right')
  await draw('Drive practice', 'Design the arm')
  await until(async () => /wait for each other/.test(await p.locator('.toast').innerText().catch(() => '')), 'no loops')
  await until(async () => !(await after('Design the arm')), 'and it isn’t saved')
  await until(async () => (await p.locator('.tl-side section[aria-label="Do these first"] li').allInnerTexts()).join().replace(/\s+/g, ' ') === 'Design the arm For you holds up 2', 'what to do first')

  await box('Order parts').locator('button').click()
  await p.click('button:has-text("Add a to-do it comes after")')
  await p.fill('.tl-find', 'design')
  await p.click('.tl-found button')
  await until(async () => (await after('Order parts')) === 'Design the arm' && (await p.locator('.tl-details li').count()) === 1, 'linked in the details, which stay open')
  await until(async () => (await p.locator('.flow-node.dim').count()) === 2, 'the ones before and after it are lit up')
  await shot('flow')
  await p.keyboard.press('Escape')

  // two with the same words: the one that was linked stays open
  const same = p.locator('.flow-loose', { hasText: 'Test it' })
  await same.first().locator('button').click()
  await p.click('button:has-text("Add a to-do it comes after")')
  await p.fill('.tl-find', 'drive')
  await p.click('.tl-found button')
  await until(async () => (await p.locator('.tl-details .tl-link').innerText().catch(() => '')) === 'Drive practice', 'the right one of two with the same words stays open')
  await p.click('.tl-details .tl-link')
  await until(() => p.evaluate(() => Boolean(document.activeElement?.closest('.flow-node')?.textContent.includes('Drive practice'))), 'a link in the details takes the keyboard along')
  await p.keyboard.press('Escape')
  await p.locator('.flow-node', { hasText: 'Test it' }).locator('button').click()
  await p.click('.tl-details li button[aria-label^="Not after"]')
  await until(async () => (await lines()) === 3, 'and unlinked again')
  await p.keyboard.press('Escape')

  // a line removed by tapping it, and put back
  const line = p.locator('.flow-lines .hit').first()
  const mid = await line.evaluate((el) => { const q = el.getPointAtLength(el.getTotalLength() / 2).matrixTransform(el.getScreenCTM()); return [q.x, q.y] })
  await p.mouse.click(...mid)
  await p.click('.flow-cut')
  await until(async () => (await lines()) === 2, 'a line removed')
  await p.click('.toast button:has-text("Undo")')
  await until(async () => (await lines()) === 3, 'and put back')

  await p.click('.tl-tools button[aria-label="Zoom out"]')
  await p.click('.tl-tools button:has-text("Fit")')
  await until(() => p.locator('.flow-chart').evaluate((el) => el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1), 'fits the window')

  await box('Design the arm').locator('button').click()
  await p.click('.flow-finish')
  await until(async () => (await saved())['Design the arm'].column === 'done' && (await p.locator('.flow-node').count()) === 2, 'marked done: it leaves the flow')
  await until(async () => (await p.locator('section[aria-label="Do these first"] li').innerText()).startsWith('Build the arm'), 'and the next one is up')
  await p.click('.tl-tools button:has-text("Finished")')
  await until(async () => (await p.locator('.flow-node.done').count()) === 1, 'finished ones on request')
  await shot('finished')
  await p.keyboard.press('Escape')
  await until(async () => (await p.locator('.board').count()) === 0, 'Escape closes it')

  // what came from a to-do: a button on it opens the tree
  const season = (await saved())['Build the arm'].noteId
  await p.evaluate((source) => {
    const { editor } = document.querySelector('.ProseMirror')
    const item = (text, attrs) => ({ type: 'taskItem', attrs: { checked: false, ...attrs }, content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] })
    editor.commands.insertContentAt(editor.state.doc.content.size, { type: 'taskList', content: [item('Plan the trip', { aiId: 'treeroot01', aiStatus: 'done', checked: true }), item('Book the bus', { aiId: 'treekid001', aiFrom: `${source}:treeroot01`, aiStatus: 'ready' }), item('Pack tools', { aiId: 'treekid002', aiFrom: `${source}:treekid001` }), item('Split from the plan', { aiId: 'treekid003', aiFrom: source })] })
  }, season)
  await p.waitForTimeout(2500)
  await p.reload()
  await p.waitForSelector('.ai-related')
  await until(async () => (await p.locator('.ai-related').allInnerTexts()).map((t) => t.trim()).join('|') === '1 to-do made from this note|2 to-dos made from this|1 to-do made from this|One of 3 related to-dos|See what it was made from', 'a button on each related to-do')
  await shot('related-buttons')
  await p.click('.note-related')
  await until(async () => (await p.locator('.flow-node').allInnerTexts()).join('|').replace(/\s+/g, ' ') === 'Season Note|Split from the plan Waiting for your go-ahead', 'the button over a plan shows what was made from it')
  await shot('related-plan')
  await p.keyboard.press('Escape')
  await p.locator('.ProseMirror .ai-related').first().click()
  await until(async () => (await p.locator('.flow-node').count()) === 3 && (await p.locator('.flow-lines .made').count()) === 2, 'it opens only what’s related, the finished one too')
  await until(async () => (await p.locator('.flow-node.here').innerText()).includes('Plan the trip'), 'and marks the one it was opened from')
  await shot('related-tree')
  await box('Book the bus').locator('button').click()
  await until(async () => /Made from\s+Plan the trip[^]*Made from it\s+Pack tools/i.test(await p.locator('.tl-details').innerText()), 'its details say what it came from and what came from it')
  await shot('related-details')
  await p.keyboard.press('Escape')
  await p.keyboard.press('Escape')

  const phone = await start({ viewport: { width: 390, height: 780 }, hasTouch: true })
  await command(phone, 'flow: robot')
  await phone.waitForSelector('.flow-node')
  await until(async () => (await box('Build', phone).boundingBox()).y < (await box('Drive', phone).boundingBox()).y, 'top to bottom on a phone')
  await shot('phone', phone)
  await box('Build', phone).locator('button').tap()
  await phone.waitForSelector('.tl-details')
  await until(() => phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'fits a phone')
  await shot('phone-details', phone)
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
