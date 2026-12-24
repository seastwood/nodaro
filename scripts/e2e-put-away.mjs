import { chromium, webkit } from 'playwright'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * Putting finished AI to-dos away keeps your place in the note: the real server and a browser, with a
 * note of to-dos of which some are several screens long.
 *
 *   npm run build && npm run e2e:put-away     (BROWSER=webkit: Safari's engine)
 */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-e2e-put-away-'))
const TOKEN = 'e2e-token-0123456789abcdef'
const PORT = Number(process.env.PORT ?? 8841)
// (first: a browser that can't start leaves no server running)
const browser = await (process.env.BROWSER === 'webkit' ? webkit : chromium).launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {})
const server = spawn('node', [path.join(ROOT, 'apps/server/dist/index.js')], {
  env: { ...process.env, NODARO_TOKEN: TOKEN, NODARO_DATA_DIR: DATA, NODARO_PORT: String(PORT), NODARO_HTTPS_PORT: String(PORT + 1), NODARO_SHARE_PORT: '0', NODARO_WEB_DIR: path.join(ROOT, 'apps/web/dist'), NODARO_BACKUP_INTERVAL_HOURS: '0' },
  stdio: 'inherit',
})
const check = (ok, what) => {
  if (!ok) throw new Error(`check failed: ${what}`)
  console.log(`✓ ${what}`)
}
const errors = []

async function open(options) {
  const ctx = await browser.newContext(options)
  const p = await ctx.newPage()
  p.setDefaultTimeout(8000)
  p.on('pageerror', (e) => errors.push(e.message))
  await p.addInitScript(([port, token]) => {
    localStorage.setItem('nodaro.tourSeen', '1')
    localStorage.setItem('nodaro.workspaceShown', JSON.stringify({ v: false }))
    localStorage.setItem('nodaro.settings', JSON.stringify({ serverUrl: `http://127.0.0.1:${port}`, token }))
  }, [PORT, TOKEN])
  await p.goto(`http://127.0.0.1:${PORT}/`)
  await p.waitForSelector('.sync-online')
  return p
}

/** A new note with 14 to-dos: `long` ones have 60 lines under them, all but `open` ones are finished. */
async function note(p, { long = [], open = [] }) {
  if (await p.getByText('All Notes').first().isVisible()) await p.getByText('All Notes').first().click()
  await p.locator('button[aria-label="New note"]').first().click()
  await p.waitForSelector('.note-content')
  await p.evaluate(([long, open]) => {
    const { editor } = document.querySelector('.ProseMirror')
    const para = (text) => ({ type: 'paragraph', content: [{ type: 'text', text }] })
    const item = (i) => ({
      type: 'taskItem',
      attrs: { checked: !open.includes(i), aiId: `t${i}`, aiStatus: open.includes(i) ? 'ready' : 'done', aiAt: Date.now() },
      content: [para(`Task ${i}`), ...Array.from({ length: long.includes(i) ? 60 : 2 }, (_, k) => (k % 3 ? para(`Task ${i} line ${k}`) : { type: 'paragraph' }))],
    })
    editor.commands.setContent({ type: 'doc', content: [{ type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: 'Prompts' }] }, { type: 'paragraph' }, { type: 'taskList', content: Array.from({ length: 14 }, (_, i) => item(i)) }] })
    editor.commands.blur()
  }, [long, open])
  await p.waitForTimeout(500)
}
/** Where a to-do is, from the top of the note's visible part; null: it's gone. */
const at = (p, i) =>
  p.evaluate((i) => {
    const li = [...document.querySelectorAll('.ProseMirror li')].find((l) => l.querySelector('p')?.textContent === `Task ${i}`)
    const box = document.querySelector('.editor-scroll').getBoundingClientRect()
    const r = li?.getBoundingClientRect()
    return r ? { top: r.top - box.top, bottom: r.bottom - box.top, view: box.height } : null
  }, i)
/** Scroll so the to-do's top (or bottom) is this far down. */
async function scroll(p, i, edge, y) {
  const now = await at(p, i)
  await p.evaluate((by) => (document.querySelector('.editor-scroll').scrollTop += by), now[edge] - y)
  await p.waitForTimeout(150)
}
/** Follows a to-do's place, frame by frame. */
const follow = (p, i) =>
  p.evaluate((i) => {
    const box = document.querySelector('.editor-scroll')
    const seen = (window.seen = [])
    const { port1, port2 } = new MessageChannel()
    port1.onmessage = () => {
      const li = [...document.querySelectorAll('.ProseMirror li')].find((l) => l.querySelector('p')?.textContent === `Task ${i}`)
      if (li) seen.push(Math.round(li.getBoundingClientRect().top - box.getBoundingClientRect().top))
    }
    // (as it was drawn: after everything else the frame does)
    const go = () => {
      port2.postMessage(0)
      window.following = requestAnimationFrame(go)
    }
    cancelAnimationFrame(window.following)
    go()
  }, i)
const followed = (p) => p.evaluate(() => (cancelAnimationFrame(window.following), window.seen))
const putAway = async (p, i) => {
  await p.evaluate((i) => {
    const dom = document.querySelector('.ProseMirror')
    dom.dispatchEvent(new CustomEvent('ai-quick', { detail: { aiId: `t${i}`, act: 'away' } }))
  }, i)
  await p.waitForFunction((i) => ![...document.querySelectorAll('.ProseMirror li p')].some((l) => l.textContent === `Task ${i}`), i)
  await p.waitForTimeout(900)
}
const near = (a, b, by = 3) => Math.abs(a - b) <= by

try {
  await new Promise((r) => setTimeout(r, 1500))
  // (each in a browser window of its own, at the same time)
  const setups = [
    ['desktop', { viewport: { width: 1300, height: 800 } }],
    ['phone', { viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 }],
    ['reduced motion', { viewport: { width: 1300, height: 800 }, reducedMotion: 'reduce' }],
  ]
  const run = async ([name, options]) => {
    const p = await open(options)
    await note(p, { long: [4, 7, 10], open: [5, 8] })

    // from the end of a long one: the one after it doesn't move
    await scroll(p, 4, 'bottom', 300)
    let before = await at(p, 5)
    await follow(p, 5)
    await putAway(p, 4)
    let ys = await followed(p)
    let now = await at(p, 5)
    check(near(now.top, before.top), `${name}: end of a long one – the next stays put (${before.top.toFixed()} → ${now.top.toFixed()})`)
    check(Math.max(...ys) - Math.min(...ys) <= 4, `${name}: …all the way (${Math.min(...ys)}–${Math.max(...ys)})`)
    check(await p.evaluate(() => document.querySelector('.item-flash p')?.textContent) === 'Task 5', `${name}: …and glows`)
    check(await p.evaluate(() => !document.querySelector('.ProseMirror').contains(document.activeElement)), `${name}: …without the cursor going in the note`)

    // Undo keeps it there too
    const gap = await at(p, 3)
    await p.locator('.toast button', { hasText: 'Undo' }).first().click()
    await p.waitForTimeout(500)
    check(await at(p, 4), `${name}: Undo brings it back`)
    // (the first line in sight, above the gap, is what stays)
    now = await at(p, 3)
    check(near(now.top, gap.top), `${name}: …with what was in sight where it was (${gap.top.toFixed()} → ${now.top.toFixed()})`)

    // from the top of a long one: the next comes up to its place
    await scroll(p, 7, 'top', 250)
    before = await at(p, 7)
    await follow(p, 8)
    await putAway(p, 7)
    ys = await followed(p)
    now = await at(p, 8)
    check(near(now.top, before.top, 12), `${name}: top of a long one – the next takes its place (${before.top.toFixed()} → ${now.top.toFixed()})`)
    const settled = ys.findIndex((y) => near(y, now.top, 12))
    check(ys.slice(settled).every((y) => near(y, now.top, 12)), `${name}: …and stays there`)

    // filling the screen: the next ends up in sight
    await scroll(p, 10, 'top', -500)
    await putAway(p, 10)
    now = await at(p, 11)
    check(now.top > 0 && now.top < now.view * 0.7, `${name}: filling the screen – the next is in sight (${now.top.toFixed()} of ${now.view.toFixed()})`)

    // Collapse, from the end of a long to-do: still at that to-do, the next one after it where it was
    await scroll(p, 4, 'bottom', 400)
    before = await at(p, 4)
    await p.locator('.ProseMirror li', { hasText: 'Task 4 line 58' }).locator('.item-fold').first().click()
    await p.waitForTimeout(400)
    now = await at(p, 4)
    check(near(now.bottom, before.bottom) && now.top > 0, `${name}: Collapse keeps you at the to-do (its end ${before.bottom.toFixed()} → ${now.bottom.toFixed()})`)

    // all finished ones: an open one in sight stays
    await scroll(p, 8, 'top', 300)
    before = await at(p, 8)
    await p.locator('.editor button.tb[aria-label="More"]').first().click()
    const ai = p.locator('.menu button', { hasText: /Put away finished AI to-dos/ })
    if (!(await ai.isVisible().catch(() => false))) await p.locator('.menu button', { hasText: 'AI to-dos' }).first().click()
    await ai.click()
    await p.waitForTimeout(1500)
    now = await at(p, 8)
    const left = await p.locator('.ProseMirror li').count()
    check(left === 2, `${name}: all put away, 2 open ones left (${left})`)
    check(now.top > 0 && now.top <= before.top + 3, `${name}: …and the open one is in sight (${before.top.toFixed()} → ${now.top.toFixed()})`)

    // inside a long to-do, a finished one nested above the screen goes, and comes back: the lines you're reading stay
    await note(p, { open: [5] })
    await p.evaluate(() => {
      const { editor } = document.querySelector('.ProseMirror')
      const para = (text) => (text ? { type: 'paragraph', content: [{ type: 'text', text }] } : { type: 'paragraph' })
      const lines = (name) => Array.from({ length: 60 }, (_, k) => para(k % 2 ? `${name} ${k}` : ''))
      const ai = (id, aiStatus, content) => ({ type: 'taskItem', attrs: { aiId: id, aiStatus, checked: aiStatus === 'done', aiAt: Date.now() }, content })
      const list = (...content) => ({ type: 'taskList', content })
      editor.commands.setContent({ type: 'doc', content: [para('Nested'), list(ai('outer', 'ready', [para('outer'), list(ai('inner', 'done', [para('inner'), ...lines('in')])), ...lines('out')]))] })
      editor.commands.blur()
    })
    await p.waitForTimeout(400)
    const line = () => p.evaluate(() => [...document.querySelectorAll('.ProseMirror p')].find((l) => l.textContent === 'out 41').getBoundingClientRect().top)
    await p.evaluate((by) => (document.querySelector('.editor-scroll').scrollTop += by), (await line()) - 400)
    await p.waitForTimeout(150)
    const reading = await line()
    await p.locator('.editor button.tb[aria-label="More"]').first().click()
    if (!(await ai.isVisible().catch(() => false))) await p.locator('.menu button', { hasText: 'AI to-dos' }).first().click()
    await ai.click()
    await p.waitForFunction(() => ![...document.querySelectorAll('.ProseMirror p')].some((l) => l.textContent === 'inner'))
    await p.waitForTimeout(300)
    check(near(await line(), reading), `${name}: a nested one above goes – the line you read stays (${reading.toFixed()} → ${(await line()).toFixed()})`)
    await p.locator('.toast button', { hasText: 'Undo' }).last().click()
    await p.waitForFunction(() => [...document.querySelectorAll('.ProseMirror p')].some((l) => l.textContent === 'inner'))
    await p.waitForTimeout(300)
    check(near(await line(), reading), `${name}: …and Undo leaves it there (${(await line()).toFixed()})`)
    await p.context().close()
  }
  await Promise.all(setups.map(run))
  check(errors.length === 0, `no page errors ${errors.join('; ')}`)
} catch (e) {
  console.error(e)
  process.exitCode = 1
} finally {
  await browser.close()
  server.kill()
  fs.rmSync(DATA, { recursive: true, force: true })
}
