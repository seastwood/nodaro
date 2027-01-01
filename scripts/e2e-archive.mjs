import { chromium, webkit } from 'playwright'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * The archive: a note and a folder put in it, out of the lists and search, found there, and taken out again.
 * The real server and a browser.
 *
 *   npm run build && npm run e2e:archive     (BROWSER=webkit: Safari's engine; SHOTS=folder: pictures)
 */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-e2e-archive-'))
const TOKEN = 'e2e-token-0123456789abcdef'
const PORT = Number(process.env.PORT ?? 8861)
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
let p
const shot = (name) => process.env.SHOTS && p.screenshot({ path: path.join(process.env.SHOTS, `${name}.png`) })
const row = (text) => p.locator('.note-list .note-row', { hasText: text })
const side = (text) => p.locator('.sidebar .folder-row', { hasText: text })
const menu = async (on, item) => {
  await on.hover()
  await on.locator('.row-more, .row-menu').click()
  await p.locator('.popover, [role="menu"]').getByText(item, { exact: true }).click()
}
const gone = (l) => l.first().waitFor({ state: 'detached' })

async function note(title, text) {
  await p.locator('button[aria-label="New note"]').first().click()
  await p.waitForSelector('.note-content')
  await p.waitForTimeout(300)
  await p.evaluate(([title, text]) => {
    const { editor } = document.querySelector('.ProseMirror')
    editor.commands.setContent(`<h1>${title}</h1><p>${text}</p>`)
  }, [title, text])
  await row(title).waitFor()
}

try {
  for (let i = 0; i < 60; i++) {
    if (await fetch(`http://127.0.0.1:${PORT}/api/health`).then((r) => r.ok, () => false)) break
    await new Promise((r) => setTimeout(r, 250))
  }
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } })
  p = await ctx.newPage()
  p.setDefaultTimeout(8000)
  p.on('pageerror', (e) => errors.push(e.message))
  await p.addInitScript(([port, token]) => {
    localStorage.setItem('nodaro.tourSeen', '1')
    localStorage.setItem('nodaro.workspaceShown', JSON.stringify({ v: false }))
    localStorage.setItem('nodaro.settings', JSON.stringify({ serverUrl: `http://127.0.0.1:${port}`, token }))
  }, [PORT, TOKEN])
  await p.goto(`http://127.0.0.1:${PORT}/`)
  await p.waitForSelector('.sync-online')

  // a folder with a note in it, and two notes in no folder
  await p.locator('button[aria-label="New folder"]').click()
  await p.keyboard.type('Old job')
  await p.keyboard.press('Enter')
  await side('Old job').click()
  await note('Handover', 'pineapple contract')
  await p.getByText('All Notes').first().click()
  await note('Boat trip', 'pineapple list')
  await note('Groceries', 'pineapple juice')
  check((await side('Archive').count()) === 0, 'no Archive row while nothing is in it')

  await menu(row('Boat trip'), 'Archive')
  await gone(row('Boat trip'))
  await side('Archive').waitFor()
  check(true, 'an archived note leaves the list, and Archive shows')
  await menu(side('Old job'), 'Archive folder')
  await gone(side('Old job'))
  await gone(row('Handover'))
  check(true, 'an archived folder goes, with its notes')

  // search: counted, shown when asked
  await p.waitForTimeout(1500)
  await p.locator('.search textarea').fill('pineapple')
  const more = p.locator('.archive-more')
  await more.waitFor()
  check((await p.locator('.search-results .note-row', { hasText: 'Boat trip' }).count()) === 0 && /2 matches/.test(await more.innerText()), 'search only says what it found in the archive')
  await shot('search')
  await more.click()
  await p.locator('.search-results .note-row', { hasText: 'Handover' }).waitFor()
  check(true, '…and shows it when tapped')
  // (out of the search box: its suggestions go, and the folders move up)
  await p.locator('.search textarea').press('Escape')
  await p.waitForTimeout(300)

  // looking through it
  await side('Archive').click()
  await row('Old job').waitFor()
  check((await row('Boat trip').count()) === 1 && (await row('Handover').count()) === 0, 'the archive lists the folder and the note')
  await shot('archive')
  await p.locator('.archive-find input').fill('contract')
  await row('Handover').waitFor()
  check((await row('Boat trip').count()) === 0, 'finding by words in a note, in an archived folder too')
  await p.locator('.archive-find input').fill('')
  await row('Old job').click()
  await row('Handover').waitFor()
  await row('Handover').click()
  await p.locator('.crumb-bar', { hasText: 'Archive' }).waitFor()
  check(true, 'a note in an archived folder opens, and says where it is')
  await shot('folder')

  // one note out of an archived folder: you choose where
  await menu(row('Handover'), 'Take out of the archive…')
  await p.locator('.move-list .move-row', { hasText: 'No folder' }).click()
  await gone(row('Handover'))
  await p.locator('.list-up', { hasText: 'Archive' }).click()
  await menu(row('Boat trip'), 'Take out of the archive')
  await gone(row('Boat trip'))
  await menu(row('Old job'), 'Take out of the archive')
  await side('Old job').waitFor()
  await p.getByText('All Notes').first().click()
  await row('Boat trip').waitFor()
  await row('Handover').waitFor()
  check(true, 'all of it is back')
  await p.reload()
  await p.waitForSelector('.sync-online')
  await row('Boat trip').waitFor()
  check((await side('Old job').count()) === 1, '…after a reload too')
  check(!errors.length, `no errors in the page${errors.length ? `: ${errors.join('; ')}` : ''}`)
} catch (e) {
  await p?.screenshot({ path: path.join(os.tmpdir(), 'nodaro-e2e-archive-failed.png') }).catch(() => {})
  throw e
} finally {
  await browser.close()
  server.kill()
  fs.rmSync(DATA, { recursive: true, force: true })
}
