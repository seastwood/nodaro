import { chromium } from 'playwright'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * Dragging a note from the side panel into a note's text, in a real browser: a link where it's dropped.
 *
 *   npm run build && npm run e2e:note-drag [-- screenshot-dir]
 */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SHOTS = process.argv[2] ?? fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-shots-'))
fs.mkdirSync(SHOTS, { recursive: true })
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-e2e-drag-'))
const TOKEN = 'e2e-token-0123456789abcdef'
const PORT = Number(process.env.PORT ?? 8967)
const BASE = `http://127.0.0.1:${PORT}`
if (await fetch(BASE).then(() => true, () => false)) throw new Error(`port ${PORT} is in use`)
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {})
const server = spawn('node', [path.join(ROOT, 'apps/server/dist/index.js')], {
  env: { ...process.env, NODARO_TOKEN: TOKEN, NODARO_DATA_DIR: DATA, NODARO_PORT: String(PORT), NODARO_HTTPS_PORT: String(PORT + 1), NODARO_SHARE_PORT: '0', NODARO_WEB_DIR: path.join(ROOT, 'apps/web/dist'), NODARO_BACKUP_INTERVAL_HOURS: '0' },
  stdio: 'ignore',
})
const errors = []
const check = (ok, what, got) => {
  if (!ok) throw new Error(`check failed: ${what} (${JSON.stringify(got)})`)
  console.log(`✓ ${what}`)
}
let failed = null
let p
try {
  for (let i = 0; i < 50 && !(await fetch(BASE).then(() => true, () => false)); i++) await new Promise((r) => setTimeout(r, 200))
  const context = await browser.newContext({ viewport: { width: 1300, height: 800 }, permissions: ['clipboard-read', 'clipboard-write'] })
  p = await context.newPage()
  p.setDefaultTimeout(6000)
  p.on('pageerror', (e) => errors.push(e.stack || e.message))
  await p.addInitScript(([url, token]) => {
    localStorage.setItem('nodaro.tourSeen', '1')
    localStorage.setItem('nodaro.workspaceShown', JSON.stringify({ v: false }))
    localStorage.setItem('nodaro.settings', JSON.stringify({ serverUrl: url, token }))
  }, [BASE, TOKEN])
  await p.goto(BASE)
  await p.waitForSelector('.sync-online', { state: 'attached', timeout: 8000 })
  const newNote = async (title) => {
    await p.click('.list-head button[aria-label="New note"]')
    await p.waitForSelector('.note-content')
    await p.waitForTimeout(500)
    await p.evaluate((t) => document.querySelector('.ProseMirror').editor.commands.setContent({ type: 'doc', content: [{ type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: t }] }, { type: 'paragraph' }] }), title)
    await p.waitForTimeout(700)
    return p.getAttribute('.note-content', 'data-note-id')
  }
  await newNote('Paint list')
  const other = await newNote('Shed plan')
  await newNote('Weekend')
  const text = () => p.evaluate(() => {
    const out = []
    document.querySelector('.ProseMirror').editor.state.doc.forEach((b) => {
      let line = ''
      b.forEach((c) => (line += c.isText ? c.text : `[${c.attrs.title}]`))
      out.push(line)
    })
    return out
  })
  const reset = async () => {
    await p.evaluate(() => document.querySelector('.ProseMirror').editor.commands.setContent({ type: 'doc', content: [{ type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: 'Weekend' }] }, { type: 'paragraph', content: [{ type: 'text', text: 'start here end' }] }] }))
    await p.waitForTimeout(300)
  }
  // just after "start ", in the paragraph
  const spot = () => p.evaluate(() => {
    const v = document.querySelector('.ProseMirror').editor.view
    let at = 0
    v.state.doc.forEach((b, o) => { if (b.textContent.startsWith('start')) at = o + 1 + 'start '.length })
    const c = v.coordsAtPos(at)
    const r = v.dom.getBoundingClientRect()
    return { x: c.left - r.left + 1, y: (c.top + c.bottom) / 2 - r.top }
  })
  const dragTo = async (from) => {
    await p.locator(from).first().dragTo(p.locator('.note-content'), { targetPosition: await spot() })
    await p.waitForTimeout(400)
  }

  await reset()
  await dragTo('.note-list .note-row:has-text("Shed plan")')
  let got = await text()
  check(got[1] === 'start [Shed plan] here end', 'a note from the list drops as a link where it was let go', got)
  await p.screenshot({ path: path.join(SHOTS, 'dropped.png') })

  // onto a link that's already there
  await p.locator('.note-list .note-row:has-text("Paint list")').dragTo(p.locator('.note-content .note-link'))
  await p.waitForTimeout(400)
  got = await text()
  check(got[1].includes('[Paint list]') && got[1].includes('[Shed plan]'), 'dropping onto a link puts the new one beside it', got)

  // the note itself is not linked to itself
  await reset()
  await dragTo('.note-list .note-row:has-text("Weekend")')
  got = await text()
  check(got[1] === 'start here end', 'a note dropped into itself changes nothing', got)

  await p.click('.note-list .note-row:has-text("Paint list")')
  await p.waitForTimeout(500)
  await p.click('.note-list .note-row:has-text("Weekend")')
  await p.waitForTimeout(500)
  await reset()
  await dragTo('.recent-strip-note:has-text("Paint list")')
  got = await text()
  check(got[1] === 'start [Paint list] here end', 'a recently opened note drops as a link', got)

  await p.fill('.search textarea', 'Shed')
  await p.waitForSelector('.sidebar-results .note-row:has-text("Shed plan")')
  await reset()
  await dragTo('.sidebar-results .note-row:has-text("Shed plan")')
  got = await text()
  check(got[1] === 'start [Shed plan] here end', 'a search result drops as a link', got)
  check(!errors.length, 'no errors on the page', errors)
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
