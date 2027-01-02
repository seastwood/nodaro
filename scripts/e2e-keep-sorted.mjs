import { chromium, webkit } from 'playwright'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * A note that keeps its AI to-dos sorted: the real server and two browsers with the note open. The to-do you're in
 * stays until you leave it, what you type in it is kept, and nothing is there twice.
 *
 *   npm run build && npm run e2e:keep-sorted     (BROWSER=webkit: Safari's engine; SHOTS=folder: pictures)
 */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-e2e-keep-sorted-'))
const TOKEN = 'e2e-token-0123456789abcdef'
const PORT = Number(process.env.PORT ?? 8871)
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
const order = (p) => p.evaluate(() => [...document.querySelectorAll('.ProseMirror li')].map((l) => l.querySelector('p').textContent.replace(/\s+$/, '')))
const waitOrder = async (p, want, what) => {
  const t = Date.now()
  let now
  while (Date.now() - t < 20_000) {
    now = await order(p)
    if (now.join('|') === want.join('|')) return check(true, `${what} (${((Date.now() - t) / 1000).toFixed(1)} s)`)
    await p.waitForTimeout(150)
  }
  throw new Error(`check failed: ${what}: ${now.join(' | ')}`)
}
const shot = (p, name) => process.env.SHOTS && p.screenshot({ path: path.join(process.env.SHOTS, `${name}.png`) })
/** Set a to-do's state, as the pill's menu does. */
const set = (p, id, attrs) =>
  p.evaluate(([id, attrs]) => {
    const { editor } = document.querySelector('.ProseMirror')
    editor.state.doc.descendants((n, pos) => {
      if (n.attrs.aiId === id) editor.view.dispatch(editor.state.tr.setNodeMarkup(pos, undefined, { ...n.attrs, ...attrs }))
    })
  }, [id, attrs])

try {
  await new Promise((r) => setTimeout(r, 1500))
  const p = await open({ viewport: { width: 1300, height: 900 } })
  await p.locator('button[aria-label="New note"]').first().click()
  await p.waitForSelector('.note-content')
  await p.evaluate(() => {
    const { editor } = document.querySelector('.ProseMirror')
    const text = (t) => ({ type: 'paragraph', content: [{ type: 'text', text: t }] })
    const item = (t, aiStatus, more = {}) => ({ type: 'taskItem', attrs: { checked: aiStatus === 'done', ...(aiStatus ? { aiId: t.toLowerCase().replace(/\W/g, '').padEnd(6, 'x'), aiStatus, aiAt: 1000 } : {}), ...more }, content: [text(t), ...(aiStatus === 'done' ? [text('✅ Claude: Did it.')] : [])] })
    const items = [item('Finished', 'done'), item('Ready two', 'ready', { aiAt: 3000 }), item('My own'), item('Ready one', 'ready', { aiAt: 2000 }), item('Asks', 'question')]
    editor.commands.setContent({ type: 'doc', content: [{ type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: 'Prompts' }] }, { type: 'taskList', content: items }] })
    editor.commands.blur()
  })
  await p.waitForTimeout(2500)
  const phone = await open({ viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 })
  const id = await p.locator('.note-content').getAttribute('data-note-id')
  await phone.goto(`http://127.0.0.1:${PORT}/#note=${id}`)
  await phone.reload()
  await phone.waitForSelector('.ProseMirror li')

  const menu = async () => {
    await p.locator('button[aria-label="More"]').last().click()
    await p.locator('.menu button', { hasText: 'AI to-dos' }).first().click()
  }
  await menu()
  const row = p.locator('.menu button', { hasText: 'Keep AI to-dos sorted' })
  check((await row.getAttribute('aria-checked')) === 'false', 'off by default')
  await row.scrollIntoViewIfNeeded()
  check((await row.locator('svg').boundingBox()).width >= 15, 'its icon is shown whole beside the long text')
  await shot(p, 'menu')
  await row.click()
  const sorted = ['Asks', 'Ready one', 'My own', 'Ready two', 'Finished']
  await waitOrder(p, sorted, 'switched on: sorted, your own to-do in its place')
  await waitOrder(phone, sorted, '…on the phone too')
  await shot(p, 'sorted')
  await shot(phone, 'phone')
  await menu()
  check((await row.getAttribute('aria-checked')) === 'true', 'the menu says it’s on')
  await p.keyboard.press('Escape')

  // in a to-do: it stays, whatever its state, until you leave it
  await p.locator('.ProseMirror li p', { hasText: 'Ready one' }).first().click()
  await p.keyboard.press('End')
  await set(phone, 'readyone', { aiStatus: 'done', checked: true, aiAt: 5000 })
  await p.waitForTimeout(6000)
  await p.keyboard.type(' typed')
  await p.waitForTimeout(6000)
  await p.keyboard.type(' more')
  check((await order(p))[1] === 'Ready one typed more', 'the to-do you’re in stays, and keeps what you type')
  await p.evaluate(() => document.querySelector('.ProseMirror').blur())
  const after = ['Asks', 'Ready two', 'My own', 'Ready one typed more', 'Finished']
  await waitOrder(p, after, 'it moves once you leave it')
  await waitOrder(phone, after, '…on the phone too, with nothing twice')

  // off: it stays as it is
  await menu()
  await row.click()
  await set(p, 'asksxx', { aiStatus: 'done', checked: true, aiAt: 9000 })
  await p.waitForTimeout(7000)
  check((await order(p)).join('|') === after.join('|'), 'switched off: nothing moves')
  check(!errors.length, `no errors in the page${errors.length ? `: ${errors[0]}` : ''}`)
  console.log('\nAll good.')
} finally {
  await browser.close()
  server.kill()
  fs.rmSync(DATA, { recursive: true, force: true })
}
