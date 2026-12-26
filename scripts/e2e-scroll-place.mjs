import { chromium, webkit } from 'playwright'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * Leaving a note and going back into it (phone): it's exactly where it was – in the middle, at its end, left with the
 * keyboard up, with a picture above that loads late, and after the app restarts.
 *
 *   npm run build && npm run e2e:scroll-place     (BROWSER=webkit: Safari's engine)
 */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-e2e-place-'))
const TOKEN = 'e2e-token-0123456789abcdef'
const PORT = Number(process.env.PORT ?? 8961)
const KEYBOARD = 380
const URL_ = `http://127.0.0.1:${PORT}/`
const up = () => fetch(URL_).then(() => true, () => false)
if (await up()) throw new Error(`port ${PORT} is in use`)
const browser = await (process.env.BROWSER === 'webkit' ? webkit : chromium).launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {})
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
let failed = null
try {
  for (let i = 0; i < 50 && !(await up()); i++) await new Promise((r) => setTimeout(r, 200))
  const page = await (await browser.newContext({ viewport: { width: 402, height: 874 }, hasTouch: true, isMobile: true })).newPage()
  page.setDefaultTimeout(8000)
  page.on('pageerror', (e) => errors.push(e.stack || e.message))
  await page.addInitScript(([port, token]) => {
    localStorage.setItem('nodaro.tourSeen', '1')
    localStorage.setItem('nodaro.workspaceShown', JSON.stringify({ v: false }))
    localStorage.setItem('nodaro.settings', JSON.stringify({ serverUrl: `http://127.0.0.1:${port}`, token }))
    let covered = 0
    const real = Object.getOwnPropertyDescriptor(VisualViewport.prototype, 'height').get
    Object.defineProperty(window.visualViewport, 'height', { get: () => real.call(window.visualViewport) - covered })
    window.keyboardIs = (px) => ((covered = px), window.visualViewport.dispatchEvent(new Event('resize')))
  }, [PORT, TOKEN])
  await page.goto(URL_)
  await page.waitForSelector('.sync-online', { state: 'attached' })
  await page.locator('.folder-row', { hasText: 'All Notes' }).click()
  await page.waitForTimeout(400)
  await page.locator('button[aria-label="New note"]:visible').first().click()
  await page.waitForSelector('.note-content')
  await page.waitForTimeout(500)
  await page.evaluate(() => {
    const { editor } = document.querySelector('.ProseMirror')
    editor.commands.setContent({ type: 'doc', content: Array.from({ length: 80 }, (_, i) => ({ type: 'paragraph', content: [{ type: 'text', text: `Line ${i}` }] })) })
    document.activeElement?.blur()
  })
  await page.waitForTimeout(800)

  /** The first line you see, and where it is on the screen */
  const seen = () =>
    page.evaluate(() => {
      const box = document.querySelector('.note-main .editor-scroll')
      const from = box.getBoundingClientRect().top + 60
      const lines = [...box.querySelectorAll('.ProseMirror > p')]
      // (none, in the space under the last line: that one)
      const el = lines.find((p) => p.getBoundingClientRect().top >= from) ?? lines.at(-1)
      return { text: el?.textContent, top: Math.round(el?.getBoundingClientRect().top ?? 0) }
    })
  const same = (a, b) => a.text === b.text && Math.abs(a.top - b.top) <= 2
  const scrollTo = async (y) => {
    await page.evaluate((to) => (document.querySelector('.note-main .editor-scroll').scrollTop = to), y)
    await page.waitForTimeout(400)
  }
  const swipe = async (from, to) => {
    await page.evaluate(async ([from, to]) => {
      const target = document.elementFromPoint(Math.min(from, innerWidth - 1), 400)
      const send = (type, x) => {
        const t = { identifier: 1, target, clientX: x, clientY: 400 }
        const e = new Event(type, { bubbles: true, cancelable: true })
        Object.defineProperties(e, { touches: { value: type === 'touchend' ? [] : [t] }, changedTouches: { value: [t] } })
        target.dispatchEvent(e)
      }
      send('touchstart', from)
      for (let i = 1; i <= 10; i++) {
        send('touchmove', from + ((to - from) * i) / 10)
        await new Promise((r) => setTimeout(r, 16))
      }
      send('touchend', to)
    }, [from, to])
    await page.waitForTimeout(600)
  }
  const leave = async () => {
    await swipe(5, 380)
    await page.waitForSelector('.note-main', { state: 'detached' })
  }
  const back = () => swipe(396, 20)

  await scrollTo(1000)
  let was = await seen()
  await leave()
  await back()
  let now = await seen()
  check(same(was, now), 'left in the middle: back at the same line', { was, now })

  await scrollTo(1e6)
  was = await seen()
  await leave()
  await back()
  now = await seen()
  check(same(was, now), 'left at the end: back at the same line', { was, now })

  // the keyboard is up as you leave, and goes with the note
  const typing = async (y) => {
    await scrollTo(y)
    const at = await page.evaluate(() => {
      const r = [...document.querySelectorAll('.ProseMirror > p')].find((p) => p.getBoundingClientRect().top > 300).getBoundingClientRect()
      return { x: r.left + 20, y: r.top + r.height / 2 }
    })
    await page.touchscreen.tap(at.x, at.y)
    await page.waitForTimeout(60)
    await page.evaluate((h) => window.keyboardIs(h), KEYBOARD)
    await page.waitForTimeout(1500)
  }
  for (const [name, y, end] of [['in the middle', 1000, null], ['at the end', 1e6, 1e6]]) {
    await typing(y)
    if (end) await scrollTo(end)
    was = await seen()
    const open = await page.evaluate(() => document.documentElement.classList.contains('keyboard-open'))
    await leave()
    await page.evaluate(() => window.keyboardIs(0))
    await page.waitForTimeout(700)
    await back()
    now = await seen()
    check(open && same(was, now), `left ${name} with the keyboard up: back at the same line`, { open, was, now })
    const free = await page.evaluate(() => {
      const box = document.querySelector('.note-main .editor-scroll')
      box.scrollTop -= 600
      return new Promise((r) => setTimeout(() => r(box.style.paddingBottom), 1600))
    })
    check(free === '', '…and scrolled up, no extra room is left under the note', free)
  }

  // written in the line it's remembered by, an empty one like others further down, without scrolling
  await page.evaluate(() => {
    const { editor } = document.querySelector('.ProseMirror')
    const line = (i) => ({ type: 'paragraph', content: i % 10 === 5 ? [] : [{ type: 'text', text: `Line ${i}` }] })
    editor.commands.setContent({ type: 'doc', content: Array.from({ length: 80 }, (_, i) => line(i)) })
  })
  await page.waitForTimeout(300)
  await page.evaluate(() => {
    const box = document.querySelector('.note-main .editor-scroll')
    box.scrollTop += document.querySelectorAll('.ProseMirror > p')[35].getBoundingClientRect().top - box.getBoundingClientRect().top - 2
  })
  await page.waitForTimeout(400)
  await page.evaluate(() => {
    const { editor } = document.querySelector('.ProseMirror')
    editor.view.dispatch(editor.state.tr.insertText('Written', editor.view.posAtDOM(document.querySelectorAll('.ProseMirror > p')[35], 0)))
  })
  await page.waitForTimeout(400)
  was = await seen()
  await leave()
  await back()
  now = await seen()
  check(same(was, now), 'written in the top line: back at the same line', { was, now })

  // something above that gets its size late (a picture): still there
  await scrollTo(1200)
  was = await seen()
  await leave()
  await page.evaluate(() => {
    const look = new MutationObserver(() => {
      const first = document.querySelector('.note-main .editor-scroll .ProseMirror')
      if (!first) return
      look.disconnect()
      setTimeout(() => (first.style.paddingTop = '300px'), 900)
    })
    look.observe(document.body, { childList: true, subtree: true })
  })
  await back()
  await page.waitForTimeout(1200)
  now = await seen()
  const grown = await page.evaluate(() => document.querySelector('.note-main .ProseMirror').style.paddingTop)
  check(grown === '300px' && same(was, now), 'something above drawn late: still at the same line', { grown, was, now })

  // a scroll of your own is yours at once
  await leave()
  await back()
  await page.evaluate(() => {
    const box = document.querySelector('.note-main .editor-scroll')
    box.dispatchEvent(new Event('wheel', { bubbles: true }))
    box.scrollTop = 300
  })
  await page.waitForTimeout(500)
  check((await page.evaluate(() => document.querySelector('.note-main .editor-scroll').scrollTop)) === 300, 'scrolling right after isn’t undone')

  await scrollTo(900)
  was = await seen()
  await page.waitForTimeout(900)
  await page.reload()
  await page.waitForSelector('.note-main .ProseMirror')
  await page.waitForTimeout(1500)
  now = await seen()
  check(same(was, now), 'the app restarted: back at the same line', { was, now })
  if (errors.length) throw new Error(`page errors: ${errors.join('; ')}`)
  if (bad) throw new Error(`${bad} checks failed`)
} catch (e) {
  failed = e
} finally {
  await browser.close()
  server.kill()
  fs.rmSync(DATA, { recursive: true, force: true })
}
if (failed) {
  console.error(failed.message)
  process.exit(1)
}
