import { chromium } from 'playwright'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * Moving a tracker with a finger: folded (held) and open (by its grip); and that a mouse and a drawing's grip still work.
 *
 *   npm run build && npm run e2e:tracker-move [screenshot-dir]
 */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SHOTS = process.argv[2] ?? fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-shots-'))
fs.mkdirSync(SHOTS, { recursive: true })
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-e2e-tkmove-'))
const TOKEN = 'e2e-token-0123456789abcdef'
const PORT = 8985
if (await fetch(`http://127.0.0.1:${PORT}/`).then(() => true, () => false)) throw new Error(`port ${PORT} is in use`)
const server = spawn('node', [path.join(ROOT, 'apps/server/dist/index.js')], {
  env: { ...process.env, NODARO_TOKEN: TOKEN, NODARO_DATA_DIR: DATA, NODARO_PORT: String(PORT), NODARO_HTTPS_PORT: String(PORT + 1), NODARO_SHARE_PORT: '0', NODARO_WEB_DIR: path.join(ROOT, 'apps/web/dist'), NODARO_BACKUP_INTERVAL_HOURS: '0' },
  stdio: 'ignore',
})
let browser
let failed = null
const errors = []
const check = (ok, what) => {
  if (!ok) throw new Error(`check failed: ${what}`)
  console.log(`✓ ${what}`)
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
try {
  for (let i = 0; i < 50 && !(await fetch(`http://127.0.0.1:${PORT}/`).then(() => true, () => false)); i++) await new Promise((r) => setTimeout(r, 200))
  browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {})
  const p = await open({ viewport: { width: 1300, height: 900 } })
  await p.waitForSelector('.sync-online', { timeout: 8000 })
  await p.click('.list-head button[aria-label="New note"]')
  await p.waitForTimeout(400)
  await p.click('.note-content')
  const command = async (q, text) => {
    await q.keyboard.press('Control+k')
    await q.keyboard.type(text)
    await q.locator('.cp-list button').filter({ hasText: new RegExp(text, 'i') }).first().click()
  }
  await p.keyboard.type('Gym')
  await p.keyboard.press('Enter')
  await command(p, 'Add tracker')
  await p.locator('.tk-choose input').first().waitFor()
  await p.waitForTimeout(150)
  await p.keyboard.type('Pull-ups')
  await p.keyboard.press('Enter')
  await p.locator('.tk-tools button', { hasText: 'Set' }).waitFor()
  await p.locator('.tk-open [aria-label="Fold"]').click()
  await p.locator('.note-content > p').last().click()
  for (let i = 1; i <= 30; i++) {
    await p.keyboard.type(`line ${i}`)
    await p.keyboard.press('Enter')
  }
  await p.waitForTimeout(800)

  /** the block just before the tracker, and how many trackers there are */
  const order = (q) =>
    q.evaluate(() => {
      const all = [...document.querySelectorAll('.note-content .ProseMirror > *, .ProseMirror.note-content > *')]
      const at = all.findIndex((b) => b.querySelector('.tk-block'))
      return `${document.querySelectorAll('.tk-block').length} after ${all[at - 1]?.textContent ?? 'nothing'}`
    })
  const is = async (q, want, what) => {
    let now
    for (let i = 0; i < 30 && (now = await order(q)) !== want; i++) await q.waitForTimeout(100)
    check(now === want, `${what} (${now})`)
  }
  const middle = async (l) => {
    const b = await l.boundingBox()
    return { x: b.x + b.width / 2, y: b.y + b.height / 2, b }
  }

  const phone = await open({ viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 })
  await phone.locator('text=All Notes').first().click()
  await phone.locator('.note-row', { hasText: 'Gym' }).first().click()
  await phone.locator('.tk-closed').waitFor()
  await phone.waitForTimeout(600)
  const cdp = await phone.context().newCDPSession(phone)
  const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: x === undefined ? [] : [{ x, y }] })
  const slide = async (a, b) => {
    for (let i = 1; i <= 8; i++) {
      await touch('touchMove', a.x + ((b.x - a.x) * i) / 8, a.y + ((b.y - a.y) * i) / 8)
      await phone.waitForTimeout(16)
    }
  }
  const line = (n) => phone.locator('.note-content p', { hasText: new RegExp(`^line ${n}$`) })
  const under = async (n) => {
    const { x, b } = await middle(line(n))
    return { x, y: b.y + b.height - 2 }
  }
  await is(phone, '1 after Gym', 'the tracker is under the title')

  // folded: hold, then drag
  const closed = phone.locator('.tk-closed')
  let a = await middle(closed)
  await touch('touchStart', a.x, a.y)
  await phone.waitForTimeout(400)
  check((await phone.locator('.tk-block[data-carried]').count()) === 1, 'held, a folded tracker is lifted')
  await slide(a, await under(3))
  await phone.waitForTimeout(100)
  check(await phone.locator('.drop-indicator').isVisible(), 'a line shows where it lands')
  await phone.screenshot({ path: path.join(SHOTS, '1-held.png') })
  await touch('touchEnd')
  await is(phone, '1 after line 3', 'and it lands there')
  check((await phone.locator('.tk-open, .drop-indicator, [data-carried]').count()) === 0, 'still folded, nothing left behind')
  await is(p, '1 after line 3', 'the other device has it there too')

  // a tap on its very edge opens a line there (lineBetween), and doesn't leave it lifted
  a = await middle(closed)
  await touch('touchStart', a.x, a.b.y + a.b.height - 1)
  await touch('touchEnd')
  await phone.waitForTimeout(500)
  check((await phone.locator('.tk-open, [data-carried]').count()) === 0, 'a tap on its edge leaves it alone')
  await is(phone, '1 after line 3', 'where it was')

  // a quick finger only scrolls; a slow tap opens
  a = await middle(closed)
  await touch('touchStart', a.x, a.y)
  await slide(a, { x: a.x, y: a.y - 90 })
  await touch('touchEnd')
  await is(phone, '1 after line 3', 'a quick finger moves nothing')
  await phone.waitForTimeout(700)
  a = await middle(closed)
  await touch('touchStart', a.x, a.y)
  await phone.waitForTimeout(400)
  await touch('touchEnd')
  await phone.locator('.tk-open').waitFor()
  console.log('✓ a slow tap opens it')

  // open: by its grip, at once, also sideways from near the screen's edge
  const grip = phone.locator('.block-grip')
  await grip.scrollIntoViewIfNeeded()
  a = await middle(grip)
  await touch('touchStart', a.x, a.y)
  await slide(a, { x: 300, y: a.y + 5 })
  await slide({ x: 300, y: a.y + 5 }, { x: 300, y: 760 })
  await phone.waitForTimeout(250)
  await phone.screenshot({ path: path.join(SHOTS, '2-grip.png') })
  await touch('touchEnd')
  const far = await order(phone)
  check(Number(/^1 after line (\d+)$/.exec(far)?.[1]) > 8, `the grip drags an open one, and the page scrolls at the bottom (${far})`)
  check(await phone.locator('.tk-open').isVisible(), 'it stays open, and no other screen slid in')
  a = await middle(grip)
  await touch('touchStart', a.x, a.y)
  await slide(a, { x: a.x, y: a.y - 120 })
  await touch('touchCancel')
  await is(phone, far, 'a drag the phone breaks off changes nothing')
  check((await phone.locator('.drop-indicator, [data-carried]').count()) === 0, 'and leaves nothing behind')

  // a mouse drags it as before
  await p.locator('.tk-block').scrollIntoViewIfNeeded()
  const before = Number(/line (\d+)/.exec(await order(p))[1])
  const drop = await middle(p.locator('.note-content p', { hasText: new RegExp(`^line ${before - 3}$`) }))
  await p.locator('.tk-closed').click()
  const from = await middle(p.locator('.block-grip'))
  await p.mouse.move(from.x, from.y)
  await p.mouse.down()
  await p.mouse.move(from.x + 10, from.y - 10, { steps: 3 })
  await p.mouse.move(drop.b.x + 5, drop.b.y + 2, { steps: 8 })
  await p.mouse.up()
  await p.waitForTimeout(500)
  const after = await order(p)
  check(after !== far && after.startsWith('1 after'), `a mouse still drags it (${after})`)

  // into a table's cell, and out again
  await p.locator('.note-content p', { hasText: new RegExp(`^line ${before - 1}$`) }).click()
  await p.keyboard.press('End')
  await command(p, 'table')
  const cell = phone.locator('.note-content th, .note-content td').nth(1)
  await cell.waitFor()
  await grip.evaluate((el) => el.scrollIntoView({ block: 'center' }))
  await phone.waitForTimeout(500)
  const carry = async (l, to) => {
    const at = await middle(l)
    await touch('touchStart', at.x, at.y)
    await phone.waitForTimeout(400)
    await slide(at, to)
    await phone.waitForTimeout(100)
    await touch('touchEnd')
    await phone.waitForTimeout(400)
  }
  await carry(grip, await middle(cell))
  check((await cell.locator('.tk-block').count()) === 1 && (await phone.locator('.tk-block').count()) === 1, 'a finger puts it in a table cell')
  // (a narrow cell has no room for the grip: folded, it's held)
  await phone.locator('.tk-open [aria-label="Fold"]').tap()
  await phone.waitForTimeout(900)
  await carry(closed, await under(before - 5))
  check((await phone.locator('td .tk-block, th .tk-block').count()) === 0 && (await phone.locator('.tk-block').count()) === 1, 'and takes it out again')

  // in a to-do: let go over that to-do, it stays in it
  await p.locator('.note-content p', { hasText: /^line 2$/ }).click()
  await p.keyboard.press('End')
  await p.keyboard.press('Enter')
  await p.keyboard.type('[ ] press')
  const pos = await p.evaluate(() => {
    const ed = document.querySelector('.ProseMirror').editor
    const json = { type: 'tracker', attrs: {} }
    ed.state.doc.descendants((n) => void (n.type.name === 'tracker' && (json.attrs = n.attrs)))
    return ed.commands.insertContentAt(ed.state.selection.$from.after(), json)
  })
  const nested = phone.locator('li .tk-closed, li .tk-open')
  await nested.waitFor()
  check(pos, 'a second one, in a to-do')
  await phone.waitForTimeout(400)
  await nested.evaluate((el) => el.scrollIntoView({ block: 'center' }))
  await phone.waitForTimeout(500)
  const inTodo = phone.locator('li .tk-closed')
  const n = await middle(inTodo)
  await carry(inTodo, { x: n.x, y: n.y + 26 })
  check((await inTodo.count()) === 1, 'let go over its own to-do, it stays there')

  // a drawing's grip uses the same code
  await p.locator('.note-content p', { hasText: /^line 1$/ }).click()
  await p.keyboard.press('End')
  await command(p, 'Add drawing')
  await p.locator('.drag-grip').waitFor()
  await p.waitForTimeout(400)
  const g = await middle(p.locator('.drag-grip'))
  const t = await middle(p.locator('.note-content > *').first())
  await p.mouse.move(g.x, g.y)
  await p.mouse.down()
  await p.mouse.move(t.x, t.y + 40, { steps: 5 })
  await p.mouse.move(t.x, t.b.y + 1, { steps: 5 })
  await p.waitForTimeout(150)
  await p.screenshot({ path: path.join(SHOTS, '3-drawing.png') })
  await p.mouse.up()
  await p.waitForTimeout(300)
  check(await p.evaluate(() => Boolean(document.querySelector('.ProseMirror').firstElementChild.querySelector('.drawing-block'))), 'a drawing is moved by its grip')
} catch (e) {
  failed = e
} finally {
  await browser?.close()
  server.kill('SIGKILL')
  fs.rmSync(DATA, { recursive: true, force: true })
}
if (failed) {
  console.error(failed.message, errors.join('\n'))
  process.exit(1)
}
console.log(`All good. Screenshots: ${SHOTS}`)
