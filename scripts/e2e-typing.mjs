import { chromium, webkit } from 'playwright'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { ready } from './e2e-server.mjs'

/**
 * Typing in a long checklist on a phone: the to-dos off the screen are left out of the layout while the cursor is in
 * the note (styles/editor.css), and nothing moves or changes size when that starts and stops.
 *
 *   npm run build && npm run e2e:typing     (BROWSER=webkit: Safari's engine)
 */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-e2e-typing-'))
const TOKEN = 'e2e-token-0123456789abcdef'
const PORT = Number(process.env.PORT ?? 8963)
const executablePath = process.env.BROWSER === 'webkit' ? process.env.WEBKIT_PATH : process.env.CHROMIUM_PATH
const browser = await (process.env.BROWSER === 'webkit' ? webkit : chromium).launch(executablePath ? { executablePath } : {})
const server = spawn('node', [path.join(ROOT, 'apps/server/dist/index.js')], {
  env: { ...process.env, NODARO_TOKEN: TOKEN, NODARO_DATA_DIR: DATA, NODARO_PORT: String(PORT), NODARO_HTTPS_PORT: String(PORT + 1), NODARO_SHARE_PORT: '0', NODARO_WEB_DIR: path.join(ROOT, 'apps/web/dist'), NODARO_BACKUP_INTERVAL_HOURS: '0' },
  stdio: 'ignore',
})
const errors = []
let bad = 0
const check = (ok, what, got) => {
  if (!ok) bad++
  console.log(`${ok ? '✓' : '✗'} ${what}${ok ? '' : ` ${JSON.stringify(got)}`}`)
}
try {
  await ready(server, PORT)
  const page = await (await browser.newContext({ viewport: { width: 402, height: 874 }, hasTouch: true, isMobile: true })).newPage()
  page.setDefaultTimeout(8000)
  // (WebKit reports a request cut off by the reload this way)
  page.on('pageerror', (e) => !e.message.includes('access control checks') && errors.push(e.stack || e.message))
  await page.addInitScript(([port, token]) => {
    localStorage.setItem('nodaro.tourSeen', '1')
    localStorage.setItem('nodaro.workspaceShown', JSON.stringify({ v: false }))
    localStorage.setItem('nodaro.settings', JSON.stringify({ serverUrl: `http://127.0.0.1:${port}`, token }))
  }, [PORT, TOKEN])
  await page.goto(`http://127.0.0.1:${PORT}/`)
  await page.waitForSelector('.sync-online', { state: 'attached' })
  await page.locator('.side-place', { hasText: 'All Notes' }).click()
  await page.waitForTimeout(400)
  await page.locator('button[aria-label="New note"]:visible').first().click()
  await page.waitForSelector('.note-content')
  await page.waitForTimeout(500)
  await page.evaluate(() => {
    const { editor } = document.querySelector('.ProseMirror')
    const p = (text) => ({ type: 'paragraph', content: [{ type: 'text', text }] })
    const words = 'a line long enough to wrap on a phone, as the lines under a to-do often do '
    const items = Array.from({ length: 60 }, (_, i) => ({
      type: 'taskItem',
      attrs: { checked: i % 3 === 0, ...(i % 2 ? { aiStatus: 'done', aiId: `id${i}` } : {}) },
      content: [p(`To-do ${i}`), { type: 'bulletList', content: Array.from({ length: 1 + (i % 4) }, () => ({ type: 'listItem', content: [p(words)] })) }],
    }))
    editor.commands.setContent({ type: 'doc', content: [{ type: 'taskList', content: items }, p('end')] })
    document.activeElement?.blur()
  })
  // (opened again, as when you come back to it: every to-do has been drawn once)
  await page.waitForTimeout(1500)
  await page.reload()
  await page.waitForSelector('.note-content li')
  await page.waitForTimeout(2000)

  const snap = () =>
    page.evaluate(() => {
      const box = document.querySelector('.note-main .editor-scroll')
      const items = [...document.querySelectorAll(".note-content > ul[data-type='taskList'] > li")]
      const first = items.findIndex((li) => li.getBoundingClientRect().bottom > 120)
      return { height: box.scrollHeight, at: Math.round(box.scrollTop), first, top: Math.round(items[first].getBoundingClientRect().top), left: getComputedStyle(items[0]).contentVisibility }
    })
  const same = (a, b) => a.height === b.height && a.at === b.at && a.first === b.first && Math.abs(a.top - b.top) <= 1
  for (const where of [0, 0.5, 1, 0.3]) {
    await page.evaluate((to) => {
      document.activeElement?.blur()
      const box = document.querySelector('.note-main .editor-scroll')
      box.scrollTop = to * box.scrollHeight
    }, where)
    await page.waitForTimeout(500)
    // (the cursor where a tap would put it: on the screen. Left at the note's start, focusing scrolls there)
    await page.evaluate(() => {
      const { editor } = document.querySelector('.ProseMirror')
      const lines = [...editor.view.dom.querySelectorAll('li p')]
      const line = lines.find((p) => p.getBoundingClientRect().top > 130) ?? lines.at(-1)
      if (line) editor.commands.setTextSelection(editor.view.posAtDOM(line, 0))
    })
    await page.waitForTimeout(200)
    const before = await snap()
    await page.evaluate(() => document.querySelector('.note-content').focus({ preventScroll: true }))
    await page.waitForTimeout(500)
    const typing = await snap()
    check(before.left === 'visible' && typing.left === 'auto', `at ${where}: left out only with the cursor in the note`, [before.left, typing.left])
    check(same(before, typing), `at ${where}: nothing moves when the cursor goes in`, [before, typing])
  }
  // in a to-do's box for AI (drawn inside the note): the same
  await page.evaluate(() => {
    document.activeElement?.blur()
    const box = document.querySelector('.note-main .editor-scroll')
    box.scrollTop = 0.5 * box.scrollHeight
  })
  await page.waitForTimeout(500)
  const idle = await snap()
  const inBox = await page.evaluate(() => {
    const field = [...document.querySelectorAll('.note-content .ai-chat textarea')].find((t) => t.getBoundingClientRect().top > 150)
    field?.focus({ preventScroll: true })
    return Boolean(field) && document.activeElement === field
  })
  await page.waitForTimeout(500)
  const asking = await snap()
  check(inBox && asking.left === 'auto' && same(idle, asking), 'in the box for AI: left out too, and nothing moves', [inBox, idle, asking])
  await page.evaluate(() => document.querySelector('.note-content').focus({ preventScroll: true }))
  await page.waitForTimeout(500)

  // scrolling up with the cursor in the note: each step goes exactly as far as asked
  for (let i = 0; i < 5; i++) {
    const before = await snap()
    await page.evaluate(() => document.querySelector('.note-main .editor-scroll').scrollBy(0, -700))
    await page.waitForTimeout(300)
    const after = await snap()
    check(before.at - after.at === 700 && after.height === before.height, `scrolling up ${i + 1}: no jump`, [before, after])
  }
  check(!errors.length, 'no errors', errors)
} catch (e) {
  bad++
  console.log('✗', e.message)
} finally {
  await browser.close()
  server.kill()
  fs.rmSync(DATA, { recursive: true, force: true })
}
process.exit(bad ? 1 : 0)
