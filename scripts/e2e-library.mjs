import { chromium } from 'playwright'
import { createCanvas } from '@napi-rs/canvas'
import { execFileSync, spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * The file library, end to end: the real server on a folder of made-up as-builts (a PDF with a scanned
 * 24 × 36 inch sheet among them), searched and opened in a browser.
 * Needs poppler-utils and tesseract-ocr on this machine.
 *
 *   npm run build && npm run e2e:library [screenshot-dir]
 */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SHOTS = process.argv[2] ?? fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-shots-'))
fs.mkdirSync(SHOTS, { recursive: true })
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-e2e-library-'))
const TOKEN = 'e2e-token-0123456789abcdef'
const PORT = 8941
if (await fetch(`http://127.0.0.1:${PORT}/`).then(() => true, () => false)) throw new Error(`port ${PORT} is in use`)
for (const tool of ['pdftotext', 'tesseract'])
  try {
    execFileSync(tool, ['-v'], { stdio: 'ignore' })
  } catch {
    throw new Error(`${tool} isn't installed: sudo apt install poppler-utils tesseract-ocr`)
  }

/** A sheet as a scanner gives it: a picture, 200 dots to the inch, with small lettering. */
function sheet(title, notes) {
  const c = createCanvas(7200, 4800)
  const g = c.getContext('2d')
  g.fillStyle = '#f4f2ec'
  g.fillRect(0, 0, 7200, 4800)
  g.strokeStyle = g.fillStyle = '#222'
  g.lineWidth = 6
  g.strokeRect(100, 100, 7000, 4600)
  for (let i = 0; i < 12; i++) (g.beginPath(), g.moveTo(300, 600 + i * 260), g.lineTo(5000, 500 + i * 280), g.stroke())
  g.font = '90px sans-serif'
  g.fillText(title, 5200, 4300)
  // (an eighth of an inch, as drawings have it)
  g.font = '34px sans-serif'
  notes.forEach((t, i) => g.fillText(t, 5300, 700 + i * 90))
  return { jpeg: c.toBuffer('image/jpeg', 70), w: 7200, h: 4800 }
}
/** A PDF: each page text, or a scanned sheet. */
function pdf(pages) {
  const parts = []
  const at = []
  let size = 0
  const put = (b) => (parts.push(Buffer.from(b)), (size += Buffer.byteLength(b)))
  const obj = (n, head, data) => {
    at[n] = size
    put(`${n} 0 obj\n${head}\n`)
    if (data) (put('stream\n'), put(data), put('\nendstream\n'))
    put('endobj\n')
  }
  put('%PDF-1.4\n')
  const n = (i) => 4 + i * 3
  obj(1, '<< /Type /Catalog /Pages 2 0 R >>')
  obj(2, `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${n(i)} 0 R`).join(' ')}] >>`)
  obj(3, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>')
  pages.forEach((p, i) => {
    const scan = typeof p !== 'string'
    const draw = scan ? 'q 2592 0 0 1728 0 0 cm /I Do Q' : `BT /F 14 Tf 72 700 Td (${p}) Tj ET`
    obj(n(i), `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${scan ? '2592 1728' : '612 792'}] /Contents ${n(i) + 1} 0 R /Resources << /Font << /F 3 0 R >> ${scan ? `/XObject << /I ${n(i) + 2} 0 R >>` : ''} >> >>`)
    obj(n(i) + 1, `<< /Length ${draw.length} >>`, draw)
    if (scan) obj(n(i) + 2, `<< /Type /XObject /Subtype /Image /Width ${p.w} /Height ${p.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.jpeg.length} >>`, p.jpeg)
    else obj(n(i) + 2, '<< >>')
  })
  const xref = size
  put(`xref\n0 ${at.length}\n0000000000 65535 f \n${at.slice(1).map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer << /Size ${at.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`)
  return Buffer.concat(parts)
}
const LIBRARY = path.join(DATA, 'asbuilts')
const put = (rel, data) => (fs.mkdirSync(path.dirname(path.join(LIBRARY, rel)), { recursive: true }), fs.writeFileSync(path.join(LIBRARY, rel), data))
put('Water Mains/1998/ElmSt_Oak-to-Main.pdf', pdf(['Elm Street water main replacement. Cover sheet and general notes for the contractor.', sheet('ELM STREET WATER MAIN', ['12 INCH DUCTILE IRON PIPE', 'GATE VALVE AT STA 14+25', 'HYDRANT ASSEMBLY, SEE DETAIL'])]))
put('Storm Sewer/2004/SS-1042.pdf', pdf(['Storm sewer as-built. Manhole rim elevation 812.40, invert 804.15, reinforced concrete pipe.']))
put('City Hall/2011 remodel/electrical.dwg', 'AC1027')
for (let i = 1; i <= 60; i++) put(`Street Projects/${1990 + (i % 20)}/Project ${i}.txt`, `Paving project number ${i}, asphalt overlay and curb repair.`)

const server = spawn('node', [path.join(ROOT, 'apps/server/dist/index.js')], {
  env: { ...process.env, NODARO_TOKEN: TOKEN, NODARO_DATA_DIR: path.join(DATA, 'data'), NODARO_PORT: String(PORT), NODARO_HTTPS_PORT: String(PORT + 1), NODARO_SHARE_PORT: '0', NODARO_WEB_DIR: path.join(ROOT, 'apps/web/dist'), NODARO_BACKUP_INTERVAL_HOURS: '0', NODARO_FILE_LIBRARY: LIBRARY },
  stdio: 'ignore',
})
const errors = []
const check = (ok, what) => {
  if (!ok) throw new Error(`check failed: ${what}`)
  console.log(`✓ ${what}`)
}
let browser
let p
try {
  for (let i = 0; i < 50 && !(await fetch(`http://127.0.0.1:${PORT}/`).then(() => true, () => false)); i++) await new Promise((r) => setTimeout(r, 200))
  const started = Date.now()
  const view = () => fetch(`http://127.0.0.1:${PORT}/api/library`, { headers: { Authorization: `Bearer ${TOKEN}` } }).then((r) => r.json())
  while (!((await view()).read >= 62) && Date.now() - started < 90_000) await new Promise((r) => setTimeout(r, 300))
  check((await view()).read === 62, `every file is read, the scanned sheet too (${Math.round((Date.now() - started) / 1000)} s)`)

  browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {})
  p = await (await browser.newContext({ viewport: { width: 1200, height: 820 } })).newPage()
  p.setDefaultTimeout(10_000)
  p.on('pageerror', (e) => errors.push(e.stack || e.message))
  await p.addInitScript(([port, token]) => {
    localStorage.setItem('nodaro.tourSeen', '1')
    localStorage.setItem('nodaro.workspaceShown', JSON.stringify({ v: false }))
    localStorage.setItem('nodaro.settings', JSON.stringify({ serverUrl: `http://127.0.0.1:${port}`, token }))
  }, [PORT, TOKEN])
  await p.goto(`http://127.0.0.1:${PORT}/`)
  await p.waitForSelector('.sync-online', { timeout: 15000 })
  const shot = (name) => p.screenshot({ path: path.join(SHOTS, `${name}.png`) })
  const row = (name) => p.locator('.library-file', { hasText: name })
  const openPage = async () => {
    await p.keyboard.press('Control+k')
    await p.keyboard.type('asbuilts')
    await p.waitForTimeout(300)
    await p.keyboard.press('Enter')
    await p.waitForSelector('.library-page')
  }
  await openPage()
  await row('electrical.dwg').waitFor()
  check((await p.locator('.library-file').count()) === 50, 'it opens from ⌘K with the first files')
  await p.getByRole('button', { name: 'Show more' }).click()
  await p.waitForFunction(() => document.querySelectorAll('.library-file').length === 63)
  check(true, 'and shows the rest')

  const box = p.locator('.library-page input')
  await box.fill('ductile iron')
  await p.locator('.library-file mark', { hasText: /ductile/i }).waitFor()
  check((await p.locator('.library-file').count()) === 1 && /page 2/.test(await row('ElmSt').innerText()), 'words on a scanned sheet are found, with their page')
  await shot('1-found')
  await row('ElmSt').click()
  await p.waitForSelector('.file-viewer .pdf-page canvas')
  await p.locator('.file-viewer-where', { hasText: '2 of 2' }).waitFor()
  check(true, 'the PDF opens at that page')
  await p.waitForTimeout(800)
  await shot('2-sheet')
  await p.keyboard.press('Escape')
  await p.waitForSelector('.file-viewer', { state: 'detached' })
  check(await p.locator('.library-page').isVisible(), 'closing it leads back to the search')

  await box.fill('')
  await p.getByLabel('Kind of work').selectOption({ label: 'Storm sewer (1)' })
  await row('SS-1042').waitFor()
  await p.waitForFunction(() => document.querySelectorAll('.library-file').length === 1)
  check(true, 'it can be narrowed down to a kind of work')
  await p.getByLabel('Year').selectOption('2011')
  await p.getByText('No file has all of that').waitFor()
  await p.getByRole('button', { name: 'Search all files' }).click()
  await row('electrical.dwg').waitFor()
  check(true, 'and back to all files')

  await p.setViewportSize({ width: 375, height: 740 })
  await p.waitForTimeout(300)
  await shot('3-phone')
  check(await p.evaluate(() => { const d = document.querySelector('.library-page'); return d.scrollWidth <= innerWidth && [...d.querySelectorAll('select, button, input')].every((b) => b.getBoundingClientRect().right <= innerWidth) }), 'it fits a phone')
  await p.setViewportSize({ width: 1200, height: 820 })
  await p.keyboard.press('Escape')
  await p.waitForSelector('.library-page', { state: 'detached' })
  check(!errors.length, `no errors in the page${errors.length ? `: ${errors.join('; ')}` : ''}`)
} catch (e) {
  await p?.screenshot({ path: path.join(SHOTS, 'failed.png') }).catch(() => {})
  throw e
} finally {
  await browser?.close()
  server.kill()
  fs.rmSync(DATA, { recursive: true, force: true })
}
