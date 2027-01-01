import { chromium } from 'playwright'
import { execFileSync, spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * Writing a book, end to end: the word count of a note and of a folder read in order, with goals;
 * then the folder as an EPUB (title, author, cover, contents, pictures, a drawing, links between
 * chapters), checked as a file and opened in the app's own reader.
 *
 *   npm run build && npm run e2e:writing [screenshot-dir]
 */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SHOTS = process.argv[2] ?? fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-shots-'))
fs.mkdirSync(SHOTS, { recursive: true })
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-e2e-writing-'))
const TOKEN = 'e2e-token-0123456789abcdef'
const PORT = 8897
if (await fetch(`http://127.0.0.1:${PORT}/`).then(() => true, () => false)) throw new Error(`port ${PORT} is in use`)
// (first: if it can't start, no server is left running)
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {})
const server = spawn('node', [path.join(ROOT, 'apps/server/dist/index.js')], {
  env: { ...process.env, NODARO_TOKEN: TOKEN, NODARO_DATA_DIR: DATA, NODARO_PORT: String(PORT), NODARO_HTTPS_PORT: String(PORT + 1), NODARO_WEB_DIR: path.join(ROOT, 'apps/web/dist'), NODARO_BACKUP_INTERVAL_HOURS: '0' },
  stdio: 'ignore',
})
for (let i = 0; i < 50 && !(await fetch(`http://127.0.0.1:${PORT}/`).then(() => true, () => false)); i++) await new Promise((r) => setTimeout(r, 200))
const errors = []
const until = async (fn, what, ms = 8000) => {
  const t = Date.now()
  let last
  while (Date.now() - t < ms) {
    if ((last = await fn()) === true) return console.log(`✓ ${what}`)
    await new Promise((r) => setTimeout(r, 100))
  }
  throw new Error(`check failed: ${what} (${JSON.stringify(last)})`)
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b) || a
let failed = null
try {
  const start = async (viewport, options = {}) => {
    const ctx = await browser.newContext({ viewport, acceptDownloads: true, ...options })
    const p = await ctx.newPage()
    p.setDefaultTimeout(8000)
    p.on('pageerror', (e) => errors.push(e.stack || e.message))
    await p.addInitScript(([port, token]) => {
      localStorage.setItem('nodaro.tourSeen', '1')
      localStorage.setItem('nodaro.workspaceShown', JSON.stringify({ v: false }))
      localStorage.setItem('nodaro.settings', JSON.stringify({ serverUrl: `http://127.0.0.1:${port}`, token }))
    }, [PORT, TOKEN])
    await p.goto(`http://127.0.0.1:${PORT}/`)
    await p.waitForSelector('.sync-online', { state: 'attached', timeout: 8000 })
    return p
  }
  const p = await start({ width: 1300, height: 820 })
  const shot = (name, page = p) => page.screenshot({ path: path.join(SHOTS, `${name}.png`) })
  const names = ['Salt & Light', 'Part one']
  p.on('dialog', (d) => d.accept(names.shift()))
  const command = async (text, page = p) => {
    await page.keyboard.press('Control+k')
    await page.keyboard.type(text)
    await page.waitForTimeout(300)
    await page.keyboard.press('Enter')
  }
  await command('new folder')
  await p.waitForSelector('.list-title:has-text("Salt & Light")')
  const more = async (label) => {
    await p.click('.list-head button[aria-label="More"]')
    await p.click(`.menu.floating button:has-text("${label}")`)
  }
  await more('Read in order')
  const add = async (title, text) => {
    await p.click('.list-head button[aria-label="New note"]')
    await p.waitForTimeout(400)
    await p.click('.note-content')
    await p.keyboard.type(title)
    await p.keyboard.press('Enter')
    await p.keyboard.type(text)
    await p.waitForSelector(`.note-row .note-title:has-text("${title}")`)
  }
  await add('The harbour', 'It’s a well-known <place> & quiet')
  if (await p.locator('.word-count').count()) throw new Error('a count before it was switched on')

  await more('Word count…')
  await p.fill('.word-goal input', '20')
  await shot('goal')
  await p.click('.word-goal button.primary')
  // title 2 + It’s a well-known <place> & quiet = 5
  const counts = (page = p) => page.$$eval('.word-count button', (b) => b.map((x) => x.textContent.trim().replace(/\s+/g, ' ')))
  await until(async () => same(await counts(), ['7 words', 'Salt & Light 7 of 20 words']), 'the note’s words and the book’s, with its goal')
  await add('The boat', 'One two three')
  await until(async () => same(await counts(), ['5 words', 'Salt & Light 12 of 20 words']), 'it counts as you type, for all of the book')

  // pictures: a JPEG painted here, a WebP, and a drawing
  const image = async (type, color, w, h) =>
    Buffer.from(
      await p.evaluate(async ([type, color, w, h]) => {
        const c = Object.assign(document.createElement('canvas'), { width: w, height: h })
        const g = c.getContext('2d')
        g.fillStyle = color
        g.fillRect(0, 0, w, h)
        return c.toDataURL(type).split(',')[1]
      }, [type, color, w, h]),
      'base64',
    )
  const files = p.locator('input[type=file][accept="image/*,video/*"]').first()
  await files.setInputFiles({ name: 'sea.jpg', mimeType: 'image/jpeg', buffer: await image('image/jpeg', '#2266aa', 3000, 2000) })
  await p.waitForSelector('.note-content img')
  await files.setInputFiles({ name: 'sky.webp', mimeType: 'image/webp', buffer: await image('image/webp', '#aa6622', 300, 400) })
  await until(async () => (await p.locator('.note-content img').count()) === 2, 'pictures in the note')
  await p.evaluate(() => {
    const e = document.querySelector('.ProseMirror').editor
    e.commands.insertContentAt(e.state.doc.content.size, { type: 'drawing', attrs: { drawingId: 'e2edrawing' } })
  })
  const canvas = p.locator('.note-content canvas').first()
  await canvas.waitFor()
  await canvas.scrollIntoViewIfNeeded()
  await p.waitForTimeout(400)
  const box = await canvas.boundingBox()
  await p.mouse.move(box.x + 60, box.y + 60)
  await p.mouse.down()
  await p.mouse.move(box.x + 200, box.y + 120, { steps: 8 })
  await p.mouse.up()
  // links: one to a chapter, one to a note outside the book
  await p.click('.order-read')
  const first = await p.locator('.rt-page section').first().getAttribute('data-section')
  await p.click('.read-through button[aria-label="Close"]')
  await p.evaluate((id) => {
    const e = document.querySelector('.ProseMirror').editor
    const link = (noteId, title) => ({ type: 'noteLink', attrs: { noteId, title } })
    e.commands.insertContentAt(e.state.doc.content.size, { type: 'paragraph', content: [{ type: 'text', text: 'Back to ' }, link(id, 'The harbour'), { type: 'text', text: ' or ' }, link('elsewhere', 'Outside')] })
    // (a formula and a diagram: code blocks with that language)
    const code = (language, text) => ({ type: 'codeBlock', attrs: { language }, content: [{ type: 'text', text }] })
    e.commands.insertContentAt(e.state.doc.content.size, [code('math', '\\frac{a}{b}'), code('mermaid', 'flowchart LR\n  A --> B')])
  }, first)
  await p.waitForTimeout(1200)
  await shot('note')

  await p.click('.order-read')
  await until(async () => (await p.locator('.rt-text figure').count()) === 4, 'the page has the pictures, the drawing and the diagram')
  await until(async () => /^\d+ of 20 words$/.test((await p.textContent('.rt-count')).trim()), 'and the count')
  await p.click('.read-through button[aria-label="Contents"]')
  await p.click('.read-through button[aria-label="Export as one document"]')
  await p.click('.menu.floating button:has-text("EPUB")')
  await p.waitForSelector('.book-export')
  await until(async () => (await p.locator('.book-covers [role=radio]').count()) === 4, 'covers to choose from: none, two pictures, a drawing')
  await p.fill('.book-export label:has-text("Author") input', 'Ada <Lovelace>')
  await p.click('.book-covers [role=radio] >> nth=1')
  await shot('export')
  const [d] = await Promise.all([p.waitForEvent('download'), p.click('.book-export button.primary')])
  await until(async () => same(d.suggestedFilename(), 'Salt & Light.epub'), 'its file name')
  const file = path.join(SHOTS, 'book.epub')
  await d.saveAs(file)
  const check = JSON.parse(
    execFileSync('python3', ['-I', '-c', `
import sys, json, zipfile, posixpath
import xml.etree.ElementTree as E
z = zipfile.ZipFile(sys.argv[1]); assert z.testzip() is None
names = z.namelist(); first = z.infolist()[0]
pages = [n for n in names if n.endswith(('.xhtml', '.opf', '.ncx', '.xml'))]
broken = []; text = ''
for n in pages:
    root = E.fromstring(z.read(n))
    if n.endswith('.xhtml'): text += ' '.join(root.itertext()) + '\\n'
    for e in root.iter():
        for a in ('src', 'href'):
            v = e.get(a)
            if v and not v.startswith('http') and posixpath.join(posixpath.dirname(n), v) not in names: broken.append([n, v])
kinds = {n: z.read(n)[:4].hex() for n in names if n.endswith(('.jpg', '.png'))}
print(json.dumps({'first': [first.filename, first.compress_type], 'broken': broken, 'kinds': kinds, 'text': text, 'chapter': z.read('EPUB/chapter-2.xhtml').decode()}))`, file], { encoding: 'utf8' }),
  )
  await until(async () => same(check.first, ['mimetype', 0]), 'the file starts as an EPUB does')
  await until(async () => same(check.broken, []), 'every page is valid, and what it points at is in the book')
  await until(async () => same(Object.entries(check.kinds).map(([n, k]) => `${n.replace('EPUB/', '')} ${k.slice(0, 4)}`).sort(), ['cover.jpg ffd8', 'picture-1.jpg ffd8', 'picture-2.jpg ffd8', 'picture-3.png 8950', 'picture-4.png 8950']), 'pictures every reader opens: JPEG and PNG')
  await until(async () => (check.text.includes('It’s a well-known <place> & quiet') && check.text.includes('Ada <Lovelace>')) || check.text, 'the text as it was typed')
  await until(async () => (/<math[\s\S]*<mfrac>/.test(check.chapter) && /class="diagram"><img[^>]*src="picture-4\.png"/.test(check.chapter)) || check.chapter, 'the formula, and the diagram as a picture')
  await until(async () => (/href="chapter-1\.xhtml"[^>]*>The harbour</.test(check.chapter) && check.chapter.includes('or Outside')) || check.chapter, 'a link goes to its chapter; one out of the book is text')

  await p.click('.read-through button[aria-label="Export as one document"]')
  await p.click('.menu.floating button:has-text("EPUB")')
  await until(async () => same([await p.inputValue('.book-export label:has-text("Author") input'), await p.getAttribute('.book-covers [role=radio] >> nth=1', 'aria-checked')], ['Ada <Lovelace>', 'true']), 'the author and cover are remembered')
  await p.locator('.book-export input[type=file]').setInputFiles({ name: 'own.png', mimeType: 'image/png', buffer: await image('image/png', '#228844', 600, 900) })
  await until(async () => (await p.getAttribute('.book-covers [aria-label="Your own picture"]', 'aria-checked')) === 'true', 'a cover of your own')
  await p.keyboard.press('Escape')
  await until(async () => (await p.locator('.book-export').count()) === 0 && (await p.locator('.read-through').count()) === 1, 'Escape closes only the window')
  await p.click('.read-through button[aria-label="Close"]')

  // in the app's own reader
  await command('import')
  const input = p.locator('[role=dialog] input[type=file]:not([accept]), .dialog input[type=file]:not([accept])').first()
  await input.waitFor({ state: 'attached', timeout: 5000 })
  await input.setInputFiles({ name: 'book.epub', mimeType: '', buffer: fs.readFileSync(file) })
  await p.waitForSelector('.book-bottom', { state: 'attached', timeout: 15000 })
  await until(async () => same(await p.locator('.book-title b').innerText(), 'Salt & Light'), 'the app’s reader opens it, with its title')
  await p.waitForTimeout(700)
  await shot('reader-cover')
  const box2 = await p.locator('.book-page').boundingBox()
  if (!(await p.locator('.book-reader.bars').count())) await p.mouse.click(box2.x + box2.width / 2, box2.y + 300)
  await p.click('[aria-label="Contents"]')
  await p.waitForSelector('.book-toc')
  await until(async () => same(await p.locator('.book-toc').allInnerTexts(), ['The harbour', 'The boat']), 'with its contents')
  await p.locator('.book-toc', { hasText: 'The boat' }).click()
  await until(() => p.evaluate(() => document.querySelector('foliate-view').renderer.getContents().some(({ doc }) => [...doc.images].length === 4 && [...doc.images].every((i) => i.naturalWidth > 0))), 'and the chapter’s pictures')
  await p.waitForTimeout(500)
  await shot('reader-chapter')

  // a cover of your own, exported here; another device keeps it chosen though it can't show it
  await p.click('[aria-label="Back to the note"]')
  await p.click('.order-read')
  const again = async (page) => {
    await page.click('.read-through button[aria-label="Export as one document"]')
    await page.click('.menu.floating button:has-text("EPUB")')
    await page.waitForSelector('.book-export')
  }
  await again(p)
  await p.locator('.book-export input[type=file]').setInputFiles({ name: 'own.png', mimeType: 'image/png', buffer: await image('image/png', '#228844', 600, 900) })
  await p.waitForSelector('.book-covers [aria-label="Your own picture"]')
  await Promise.all([p.waitForEvent('download'), p.click('.book-export button.primary')])
  await p.click('.read-through button[aria-label="Close"]')

  // a phone, a new device: counts come from the notes
  const phone = await start({ width: 390, height: 780 }, { hasTouch: true, isMobile: true })
  await phone.waitForTimeout(1500)
  await command('read as one page salt', phone)
  await until(async () => /^\d+ of 20 words$/.test(((await phone.textContent('.rt-count').catch(() => '')) ?? '').trim()), 'a phone that never opened them counts them too', 20000)
  await until(async () => (await phone.evaluate(() => document.querySelector('.read-through').scrollWidth <= innerWidth)) === true, 'and it fits')
  await shot('phone-page', phone)
  await again(phone)
  await until(async () => (await phone.getAttribute('.book-covers [aria-label^="The cover chosen before"]', 'aria-checked')) === 'true', 'a cover kept on another device stays chosen')
  await shot('phone-export', phone)
  await Promise.all([phone.waitForEvent('download'), phone.click('.book-export button.primary')])
  await until(async () => /Left out: .*the cover/.test(await phone.locator('body').innerText()), 'and the export says it’s left out')
  await phone.click('.read-through button[aria-label="Edit “The harbour”"]')
  await until(async () => same((await counts(phone))[0], '7 words'), 'the note’s count on a phone')
  await phone.waitForTimeout(600)
  await shot('phone-note', phone)

  await p.reload()
  await p.waitForSelector('.sync-online', { state: 'attached' })
  await command('salt & light')
  await p.waitForSelector('.list-title:has-text("Salt & Light")')
  await more('Word count…')
  await p.click('.word-goal button:has-text("Hide the count")')
  await until(async () => (await p.locator('.word-count').count()) === 0, 'hidden again')
  if (errors.length) throw new Error(`page errors:\n${errors.join('\n')}`)
  console.log(`\nAll good. Screenshots: ${SHOTS}`)
} catch (e) {
  failed = e
  console.error(e)
  for (const c of browser.contexts()) for (const [i, pg] of c.pages().entries()) await pg.screenshot({ path: path.join(SHOTS, `failed-${i}.png`) }).catch(() => {})
  console.error('Screenshots:', SHOTS, errors)
} finally {
  await browser.close()
  server.kill()
  fs.rmSync(DATA, { recursive: true, force: true })
}
process.exit(failed ? 1 : 0)
