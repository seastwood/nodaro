import { chromium, webkit } from 'playwright'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * Pictures into AI to-dos on a phone, in a real browser: at the cursor, in a card only tapped, in the message box
 * being written in, from the ⋯ menu, dropped on the box – and never above the title or in another to-do.
 *
 *   npm run build && npm run e2e:todo-pictures [-- screenshot-dir]     (BROWSER=webkit: Safari's engine)
 */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const temp = (what) => fs.mkdtempSync(path.join(os.tmpdir(), `nodaro-${what}-`))
const SHOTS = process.argv[2] ?? temp('shots')
fs.mkdirSync(SHOTS, { recursive: true })
const TOKEN = 'e2e-token-0123456789abcdef'
const PORT = Number(process.env.PORT ?? 8931)
if (await fetch(`http://127.0.0.1:${PORT}/`).then(() => true, () => false)) throw new Error(`port ${PORT} is in use`)
const executablePath = process.env.BROWSER_PATH || undefined
// (a profile of its own: a private WebKit window can't keep files)
const context = await (process.env.BROWSER === 'webkit' ? webkit : chromium).launchPersistentContext(temp('profile'), { executablePath, viewport: { width: 402, height: 874 }, hasTouch: true, isMobile: true })
const server = spawn('node', [path.join(ROOT, 'apps/server/dist/index.js')], {
  env: { ...process.env, NODARO_TOKEN: TOKEN, NODARO_DATA_DIR: temp('e2e-pictures'), NODARO_PORT: String(PORT), NODARO_HTTPS_PORT: String(PORT + 1), NODARO_SHARE_PORT: '0', NODARO_WEB_DIR: path.join(ROOT, 'apps/web/dist'), NODARO_BACKUP_INTERVAL_HOURS: '0' },
  stdio: 'ignore',
})
const errors = []
let failed = null
const page = await context.newPage()
try {
  for (let i = 0; i < 50 && !(await fetch(`http://127.0.0.1:${PORT}/`).then(() => true, () => false)); i++) await new Promise((r) => setTimeout(r, 200))
  page.setDefaultTimeout(6000)
  page.on('pageerror', (e) => errors.push(e.stack || e.message))
  await page.addInitScript(([port, token]) => {
    localStorage.setItem('nodaro.tourSeen', '1')
    localStorage.setItem('nodaro.workspaceShown', JSON.stringify({ v: false }))
    localStorage.setItem('nodaro.settings', JSON.stringify({ serverUrl: `http://127.0.0.1:${port}`, token }))
  }, [PORT, TOKEN])
  await page.goto(`http://127.0.0.1:${PORT}/`)
  await page.waitForSelector('.sync-online', { state: 'attached', timeout: 8000 })
  await page.locator('.folder-row', { hasText: 'All Notes' }).click()
  await page.waitForTimeout(400)
  await page.locator('button[aria-label="New note"]:visible').first().click()
  await page.waitForSelector('.note-content')
  await page.waitForTimeout(400)

  const png = await page.evaluate(() => {
    const c = document.createElement('canvas')
    c.width = c.height = 60
    c.getContext('2d').fillRect(0, 0, 60, 60)
    return c.toDataURL('image/png').split(',')[1]
  })
  const picture = { name: 'shot.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') }
  /** the note afresh, opened again: no cursor in it yet */
  const fresh = async () => {
    await page.evaluate(() => {
      const { editor } = document.querySelector('.ProseMirror')
      const para = (text) => ({ type: 'paragraph', content: [{ type: 'text', text }] })
      const item = (aiId, aiStatus, text, more = [], attrs = {}) => ({ type: 'taskItem', attrs: { checked: aiStatus === 'done', aiId, aiStatus, aiBy: 'Claude', aiAt: Date.now(), ...attrs }, content: [para(text), ...more] })
      editor.commands.setContent({
        type: 'doc',
        content: [
          { type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: 'Prompts' }] },
          { type: 'taskList', content: [item('one', 'ready', 'First'), item('two', 'ready', 'Second', [para('💬 You: and this')]), item('three', 'working', 'Third', [para('🔧 Claude: going')]), item('four', 'ready', 'Fold me '.repeat(50), [], { folded: true })] },
        ],
      })
    })
    await page.waitForTimeout(500)
    await page.reload()
    await page.waitForSelector('li.ai-card')
    await page.waitForTimeout(500)
  }
  /** where the pictures are: "one:1" is in the to-do "one", after its first block; "note:3" is outside the to-dos */
  const where = () =>
    page.evaluate(() => {
      const out = []
      document.querySelector('.ProseMirror').editor.state.doc.descendants((n, _p, parent, i) => {
        if (n.type.name === 'image') out.push(`${parent.attrs.aiId ?? 'note'}:${i}`)
      })
      return out.join(' ')
    })
  const waiting = () => page.evaluate(() => [...document.querySelectorAll('.ai-chat')].filter((b) => b.querySelector('.ai-chat-pics img')).map((b) => b.dataset.aiId).join(' '))
  const check = async (what, get, want) => {
    let got
    for (let i = 0; i < 40; i++) {
      if ((got = await get()) === want) return console.log(`✓ ${what}`)
      await page.waitForTimeout(100)
    }
    throw new Error(`check failed: ${what} (wanted “${want}”, got “${got}”)`)
  }
  const pick = () => page.locator('input[type=file][accept="image/*,video/*"]:not(.ai-chat input)').first().setInputFiles(picture)
  const card = (id) => page.locator('li.ai-card').filter({ has: page.locator(`.ai-chat[data-ai-id="${id}"]`) })
  const gap = async (id) => {
    // the card's header, not its text: no cursor (what opens there is closed again)
    const r = await card(id).locator('.ai-head').first().boundingBox()
    await page.touchscreen.tap(r.x + r.width - 45, r.y + r.height / 2)
    await page.waitForTimeout(300)
    await page.keyboard.press('Escape')
    await page.waitForTimeout(300)
  }

  await fresh()
  await pick()
  await check('no cursor in the note yet: at its end, not above the title', where, 'note:2')

  await fresh()
  await page.evaluate(() => document.querySelector('li.ai-card input[type="checkbox"]').click())
  await page.waitForTimeout(500)
  await pick()
  await check('a checkbox ticked first: the same', where, 'note:2')

  await fresh()
  await card('two').locator('p').first().tap()
  await page.waitForTimeout(300)
  await pick()
  await check('the cursor in a to-do: there', where, 'two:1')

  await fresh()
  await gap('two')
  await pick()
  await check('a card only tapped: in it, before the messages', where, 'two:1')
  await page.screenshot({ path: path.join(SHOTS, 'tapped.png') })

  await fresh()
  await gap('four')
  await pick()
  await check('a folded one', where, 'four:1')
  await check('opens, so the picture shows', () => page.locator('.item-folded').count(), 0)

  await fresh()
  await card('one').locator('p').first().tap()
  await card('three').locator('textarea').tap()
  await page.waitForTimeout(300)
  await pick()
  await check('writing in a message box: in that box', waiting, 'three')
  await check('and not in another to-do', where, '')
  await page.screenshot({ path: path.join(SHOTS, 'box.png') })

  await fresh()
  await card('one').locator('textarea').tap()
  await page.evaluate(() => {
    const { editor } = document.querySelector('.ProseMirror')
    editor.state.doc.descendants((n, pos) => void (n.attrs.aiId === 'one' && editor.view.dispatch(editor.state.tr.setNodeAttribute(pos, 'aiStatus', null))))
    document.activeElement?.blur()
  })
  await page.waitForTimeout(300)
  await pick()
  await check('the message box gone meanwhile: in the to-do itself', where, 'one:1')

  const fromMenu = async (id) => {
    // (closed a moment ago, the menu doesn't open again yet)
    await page.waitForTimeout(600)
    await card(id).locator('.ai-head button').last().tap()
    // (a click: Playwright's tap makes none in WebKit on Linux, on any item of the menu)
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.locator('.menu.floating button:has-text("Add photo or video")').click()])
    await chooser.setFiles(picture)
  }
  await fresh()
  await fromMenu('one')
  await check('from its ⋯ menu', where, 'one:1')
  await fromMenu('three')
  await check('one an AI is working on: in its message box, where the AI is shown it', waiting, 'three')

  await fresh()
  await page.evaluate((b64) => {
    const d = new DataTransfer()
    d.items.add(new File([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], 'a.png', { type: 'image/png' }))
    const e = new Event('drop', { bubbles: true, cancelable: true })
    Object.defineProperty(e, 'dataTransfer', { value: d })
    document.querySelector('.ai-chat[data-ai-id="two"] textarea').dispatchEvent(e)
  }, png)
  await check('dropped on a message box', waiting, 'two')
  await check('and only there', where, '')
  if (errors.length) throw new Error(errors.join('\n'))
} catch (e) {
  failed = e
  await page.screenshot({ path: path.join(SHOTS, 'failed.png') }).catch(() => {})
} finally {
  await context.close()
  server.kill()
}
console.log(`screenshots: ${SHOTS}`)
if (failed) {
  console.error(failed)
  process.exit(1)
}
