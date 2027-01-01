import { chromium } from 'playwright'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * The file a note was made from, end to end: a PDF, a web page and a CSV imported, their originals kept under
 * the title and shown in the app. The web page runs nothing and loads nothing.
 *
 *   npm run build && npm run e2e:original-file [screenshot-dir]
 */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SHOTS = process.argv[2] ?? fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-shots-'))
fs.mkdirSync(SHOTS, { recursive: true })
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-e2e-original-'))
const TOKEN = 'e2e-token-0123456789abcdef'
const PORT = 8893
if (await fetch(`http://127.0.0.1:${PORT}/`).then(() => true, () => false)) throw new Error(`port ${PORT} is in use`)

/** a small PDF: a line of text on each page, the second page turned on its side */
function pdf(lines) {
  const objs = ['<</Type/Catalog/Pages 2 0 R>>', `<</Type/Pages/Count ${lines.length}/Kids[${lines.map((_, i) => `${4 + i * 2} 0 R`).join(' ')}]>>`, '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>']
  for (const [i, l] of lines.entries()) {
    const s = `BT /F1 24 Tf 72 700 Td (${l}) Tj ET`
    objs.push(`<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]${i === 1 ? '/Rotate 90' : ''}/Resources<</Font<</F1 3 0 R>>>>/Contents ${5 + i * 2} 0 R>>`, `<</Length ${s.length}>>stream\n${s}\nendstream`)
  }
  let out = '%PDF-1.4\n'
  const at = objs.map((o, i) => {
    const from = out.length
    out += `${i + 1} 0 obj\n${o}\nendobj\n`
    return from
  })
  const xref = out.length
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${at.map((n) => `${String(n).padStart(10, '0')} 00000 n \n`).join('')}trailer<</Size ${objs.length + 1}/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF`
  return Buffer.from(out, 'latin1')
}

const server = spawn('node', [path.join(ROOT, 'apps/server/dist/index.js')], {
  env: { ...process.env, NODARO_TOKEN: TOKEN, NODARO_DATA_DIR: DATA, NODARO_PORT: String(PORT), NODARO_SHARE_PORT: '0', NODARO_HTTPS_PORT: String(PORT + 1), NODARO_WEB_DIR: path.join(ROOT, 'apps/web/dist'), NODARO_BACKUP_INTERVAL_HOURS: '0' },
  stdio: 'ignore',
})
let browser
/** what a web page asks for from outside (the browser also names requests it blocked, so they're counted where they'd arrive) */
const outside = []
const site = http.createServer((req, res) => (outside.push(req.url), res.end('')))
await new Promise((r) => site.listen(0, '127.0.0.1', r))
const check = (ok, what) => {
  if (!ok) throw new Error(`check failed: ${what}`)
  console.log(`✓ ${what}`)
}
try {
  for (let i = 0; i < 50 && !(await fetch(`http://127.0.0.1:${PORT}/`).then(() => true, () => false)); i++) await new Promise((r) => setTimeout(r, 200))
  browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {})
  const errors = []
  const p = await (await browser.newContext({ viewport: { width: 1200, height: 800 } })).newPage()
  p.setDefaultTimeout(8000)
  p.on('pageerror', (e) => errors.push(e.stack || e.message))
  await p.addInitScript(([port, token]) => {
    if (top !== window) return // (the closed-off frame)
    localStorage.setItem('nodaro.tourSeen', '1')
    localStorage.setItem('nodaro.workspaceShown', JSON.stringify({ v: false }))
    localStorage.setItem('nodaro.settings', JSON.stringify({ serverUrl: `http://127.0.0.1:${port}`, token }))
  }, [PORT, TOKEN])
  await p.goto(`http://127.0.0.1:${PORT}/`)
  await p.waitForSelector('.sync-online')

  const bring = async (name, body) => {
    const res = await fetch(`http://127.0.0.1:${PORT}/api/import`, { method: 'POST', headers: { Authorization: `Bearer ${TOKEN}`, 'X-File-Name': encodeURIComponent(name) }, body })
    const { noteIds } = await res.json()
    await p.goto(`http://127.0.0.1:${PORT}/#/note/${noteIds[0]}`)
    await p.locator(`.note-row, [data-row]`).filter({ hasText: name.replace(/\.\w+$/, '') }).first().click()
    await p.locator('.file-card.original', { hasText: name }).waitFor()
  }
  const view = p.locator('.file-viewer')
  const openIt = async () => {
    await p.locator('.file-card.original button', { hasText: 'Open' }).click()
    await view.waitFor()
  }

  await bring('Manual.pdf', pdf(['Grease the bearing', 'Second page here', 'Third page here']))
  check(/Original file/.test(await p.locator('.file-card.original').innerText()), 'the PDF is kept under the note’s title, marked as the original')
  await p.screenshot({ path: path.join(SHOTS, 'original-note.png') })
  await openIt()
  await view.locator('.pdf-text span', { hasText: 'Grease the bearing' }).waitFor()
  check((await view.locator('.pdf-page').count()) === 3, 'it opens in the app, with every page')
  const drawn = () => view.locator('.pdf-page canvas').first().evaluate((c) => c.getContext('2d').getImageData(0, 0, c.width, c.height).data.some((v, i) => i % 4 !== 3 && v < 100))
  for (let i = 0; i < 40 && !(await drawn()); i++) await p.waitForTimeout(100)
  check(await drawn(), 'the page is drawn')
  await p.screenshot({ path: path.join(SHOTS, 'original-pdf.png') })
  const before = (await view.locator('.pdf-page').first().boundingBox()).width
  await view.getByLabel('Zoom in').click()
  await p.waitForTimeout(300)
  check((await view.locator('.pdf-page').first().boundingBox()).width > before * 1.2, 'it zooms')
  const turned = view.locator('.pdf-text span', { hasText: 'Second page' })
  await turned.waitFor({ state: 'attached' })
  const [words, sheet] = [await turned.boundingBox(), await view.locator('.pdf-page').nth(1).boundingBox()]
  check(words.height > words.width * 3 && words.x > sheet.x + sheet.width * 0.8 && words.x < sheet.x + sheet.width, 'on a turned page, the words to select are turned too')
  await view.locator('.file-viewer-body').evaluate((el) => (el.scrollTop = el.scrollHeight))
  await view.locator('.file-viewer-where', { hasText: '3 of 3' }).waitFor()
  check(true, 'it says which page you’re on')
  await view.locator('.pdf-text span', { hasText: 'Third page' }).selectText()
  await view.locator('button', { hasText: 'Flash cards' }).click()
  await p.locator('.dialog', { hasText: 'Third page here' }).or(p.locator('.dialog textarea')).first().waitFor()
  check((await view.count()) === 0, 'text selected in it goes to flash cards')
  await p.keyboard.press('Escape')

  // a passage quoted into the note, with a link back to its page
  const pick = async () => {
    await openIt()
    await view.locator('.pdf-text span', { hasText: 'Grease the bearing' }).waitFor()
    await view.locator('.file-viewer-body').evaluate((el) => (el.scrollTop = el.scrollHeight))
    await view.locator('.pdf-text span', { hasText: 'Third page' }).selectText()
    await view.locator('.file-viewer-picked').waitFor()
  }
  await pick()
  await p.screenshot({ path: path.join(SHOTS, 'original-quote.png') })
  await p.setViewportSize({ width: 390, height: 800 })
  const fits = await view.locator('.file-viewer-picked').evaluate((el) => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().left >= 0)
  check(fits, 'what to do with selected words fits on a phone')
  await p.screenshot({ path: path.join(SHOTS, 'original-quote-phone.png') })
  await p.setViewportSize({ width: 1200, height: 800 })
  await p.waitForTimeout(500) // (the pages are drawn again)
  await view.locator('.pdf-text span', { hasText: 'Third page' }).selectText()
  await view.locator('button', { hasText: 'Quote in note' }).click()
  await p.locator('.toast', { hasText: 'Added at the end' }).waitFor()
  check((await view.count()) === 1, 'quoting leaves the PDF open, to go on reading')
  await view.getByLabel('Close').click()
  const quoted = p.locator('.ProseMirror blockquote', { hasText: 'Third page here' })
  await quoted.waitFor()
  check(/Manual, page 3/.test(await quoted.innerText()), 'the quote is in the note, with its page')
  await quoted.locator('.note-link button').click()
  await view.locator('.file-viewer-where', { hasText: '3 of 3' }).waitFor()
  check(true, 'its link opens the PDF at that page')
  await view.getByLabel('Close').click()
  await view.waitFor({ state: 'detached' })

  await bring('Website.html', `<h1>Website</h1><p>Hello there</p><a href="#end">To the end</a> <a href="http://127.0.0.1:${site.address().port}/live">Elsewhere</a><div style="height:3000px"></div><p id="end">The end</p><script>parent.document.title = "ran"; document.body.textContent = "ran"</script><img src="http://127.0.0.1:${site.address().port}/a.png" onerror="parent.document.title='ran'">`)
  outside.length = 0
  await openIt()
  await view.locator('iframe').contentFrame().locator('p', { hasText: 'Hello there' }).waitFor()
  await p.waitForTimeout(500)
  check((await p.title()) !== 'ran' && !outside.length, 'a web page runs nothing and loads nothing from outside')
  const inside = view.locator('iframe').contentFrame()
  await inside.getByText('Elsewhere').click()
  await p.waitForTimeout(300)
  check(!outside.length && (await inside.getByText('Hello there').count()) === 1, 'a link in it doesn’t bring a website into the app')
  await inside.getByText('To the end').click()
  await p.waitForTimeout(300)
  const end = await inside.getByText('The end', { exact: true }).boundingBox()
  check(end && end.y > 0 && end.y < 800, 'a link to a place in it goes there')
  check((await view.locator('iframe').getAttribute('sandbox')) === '', 'and is closed off from the app')
  // (clicked into, the closed-off page keeps the keys)
  await view.getByLabel('Close').click()
  await view.waitFor({ state: 'detached' })

  await bring('Costs.csv', 'What,Cost\nGas,45\n')
  await openIt()
  await view.locator('pre', { hasText: 'Gas,45' }).waitFor()
  await p.setViewportSize({ width: 390, height: 800 })
  await p.waitForTimeout(300)
  const bar = await view.locator('.file-viewer-bar').evaluate((el) => el.scrollWidth <= el.clientWidth)
  check(bar, 'text shows as text, and the buttons fit on a phone')
  await p.screenshot({ path: path.join(SHOTS, 'original-phone.png') })
  await p.keyboard.press('Escape')
  await view.waitFor({ state: 'detached' })
  check(true, 'Esc closes it')
  check(!errors.length, `no errors on the page ${errors.join('\n')}`)
  console.log(`\nAll good. Screenshots: ${SHOTS}`)
} finally {
  await browser?.close()
  site.close()
  server.kill('SIGKILL')
  fs.rmSync(DATA, { recursive: true, force: true })
}
