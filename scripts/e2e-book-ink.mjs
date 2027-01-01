import path from 'node:path'
import { epub, fixedEpub, zip } from './e2e-book-file.mjs'

/** Drawing in books: about a passage, and on the pages of a comic or a laid-out book (run by e2e-book-highlights.mjs). */
export async function ink({ browser, PORT, TOKEN, SHOTS, check, until, errors }) {
  const open = async (options, fingerDrawing = false) => {
    const p = await (await browser.newContext(options)).newPage()
    p.setDefaultTimeout(6000)
    p.on('pageerror', (e) => errors.push(e.stack || e.message))
    await p.addInitScript(([port, token, fingerDrawing]) => {
      localStorage.setItem('nodaro.tourSeen', '1')
      localStorage.setItem('nodaro.workspaceShown', JSON.stringify({ v: false }))
      localStorage.setItem('nodaro.settings', JSON.stringify({ serverUrl: `http://127.0.0.1:${port}`, token, fingerDrawing }))
    }, [PORT, TOKEN, fingerDrawing])
    await p.goto(`http://127.0.0.1:${PORT}/`)
    return p
  }
  // a tablet: a finger and a Pencil
  const p = await open({ viewport: { width: 1180, height: 820 }, hasTouch: true })
  await p.waitForSelector('.sync-online', { timeout: 8000 })
  const shot = (name) => p.screenshot({ path: path.join(SHOTS, `ink-${name}.png`) })
  const cdp = await p.context().newCDPSession(p)
  const pen = (type, x, y) => cdp.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, pointerType: 'pen', force: 0.5 })
  const stroke = async (x, y, dx = 90, dy = 20) => {
    await pen('mousePressed', x, y)
    for (let i = 1; i <= 8; i++) await pen('mouseMoved', x + (dx * i) / 8, y + (dy * i) / 8)
    await pen('mouseReleased', x + dx, y + dy)
    await p.waitForTimeout(80)
  }
  const touch = (type, ...points) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) })
  /** (a hand is ignored just after the Pencil) */
  const tap = async (x, y) => {
    await p.waitForTimeout(900)
    await p.touchscreen.tap(x, y)
    await p.waitForTimeout(500)
  }
  /** the middle of the page: the bars */
  const tapMiddle = async () => {
    const b = await p.locator('.book-page').boundingBox()
    await tap(b.x + b.width / 2, b.y + b.height * 0.7)
  }
  const at = () => p.evaluate(() => document.querySelector('foliate-view')?.lastLocation?.fraction ?? -1)
  const page = () => p.evaluate(() => document.querySelector('foliate-view')?.lastLocation?.section?.current ?? -1)
  const importBook = async (name, buffer) => {
    const input = p.locator('[role=dialog] input[type=file]:not([accept]), .dialog input[type=file]:not([accept])').first()
    // (by its name: Enter, before the list has caught up with the typing, runs another command)
    await p.keyboard.press('Control+k')
    await p.fill('.cp-input input', 'import')
    await p.click('.cp-list button:has-text("Import or paste")')
    await input.waitFor({ state: 'attached' })
    await input.setInputFiles({ name, mimeType: '', buffer })
    await p.waitForTimeout(400)
    await p.waitForSelector('.book-bottom', { state: 'attached', timeout: 8000 })
    await p.waitForTimeout(700)
  }
  /** the box round what's drawn in the nth drawing shown, in screen pixels; null: nothing */
  const drawn = (sel, on = p) => on.evaluate((sel) => {
    const c = document.querySelector(`${sel} canvas.ink-layer`)
    if (!c?.width) return null
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data
    let [x0, y0, x1, y1] = [Infinity, Infinity, -1, -1]
    for (let i = 3; i < d.length; i += 4) if (d[i] > 60) {
      const x = ((i - 3) / 4) % c.width
      const y = Math.floor((i - 3) / 4 / c.width)
      if (x < x0) x0 = x
      if (x > x1) x1 = x
      if (y < y0) y0 = y
      if (y > y1) y1 = y
    }
    if (x1 < 0) return null
    const r = c.getBoundingClientRect()
    const k = r.width / c.width
    return { x: r.left + x0 * k, y: r.top + y0 * k, w: (x1 - x0) * k, h: (y1 - y0) * k }
  }, sel)
  const undo = () => p.click('.book-reader .ink-toolbar [aria-label="Undo"]')

  // --- about a passage ---
  await importBook('harbour.epub', epub)
  await p.keyboard.press('ArrowRight')
  await p.waitForTimeout(700)
  const select = () => p.evaluate(() => {
    const v = document.querySelector('foliate-view').lastLocation.range
    const d = v.startContainer.ownerDocument
    // the first line of a paragraph on this page
    const f = d.defaultView.frameElement.getBoundingClientRect()
    const t = [...d.querySelectorAll('p')].find((x) => { const c = x.getClientRects()[0]; return c && f.left + c.left > 0 && f.left + c.left < innerWidth / 2 && c.top > 100 }).firstChild
    const r = d.createRange()
    r.setStart(t, 0)
    r.setEnd(t, 60)
    d.getSelection().removeAllRanges()
    d.getSelection().addRange(r)
  })
  await select()
  await p.waitForSelector('.book-act')
  await p.click('[aria-label="Draw about this passage"]')
  await p.waitForSelector('.book-draw .ink-input')
  await p.waitForSelector('.book-reader .ink-toolbar')
  check(true, 'selected words can be drawn about, with the notes’ tools')
  const spot = await at()
  const paper = await p.locator('.book-draw').boundingBox()
  await stroke(paper.x + 40, paper.y + 60)
  await stroke(paper.x + 40, paper.y + 110)
  await until(async () => (await drawn('.book-draw'))?.h > 50, 'the Pencil draws in the box')
  await shot('1-passage')
  await undo()
  await until(async () => (await drawn('.book-draw'))?.h < 40, 'undo takes back the last stroke')
  await p.keyboard.press('Control+Shift+z')
  await until(async () => (await drawn('.book-draw'))?.h > 50, 'and the keyboard puts it back')
  check((await p.locator('.note-content').first().textContent()).includes('The Quiet Harbour'), 'the note under the book is as it was')
  // the hand holding the Pencil
  await stroke(paper.x + 200, paper.y + 60)
  await p.touchscreen.tap(1100, 600)
  await p.waitForTimeout(400)
  check((await at()) === spot && (await p.locator('.book-reader .ink-toolbar').count()) === 1, 'a hand on the page just after it does nothing')
  await tap(1100, 600)
  check((await at()) === spot && (await p.locator('.book-reader .ink-toolbar').count()) === 0, 'a tap beside the box ends the drawing, and doesn’t turn the page')
  await tapMiddle()
  await until(async () => (await p.locator('.book-act').count()) === 0, 'the next one closes the box')
  const openList = async () => {
    if (!(await p.locator('.book-reader.bars').count())) await tapMiddle()
    await p.click('[aria-label="Contents"]')
    await p.click('.book-tabs >> text=Highlights')
  }
  await openList()
  await until(async () => (await p.locator('.book-list [aria-label="Has a drawing"]').count()) === 1, 'the list shows it has a drawing')
  await shot('2-list')
  await p.click('.book-list [aria-label="Remove this highlight"]')
  await until(async () => (await p.locator('.book-list .book-mark').count()) === 0, 'the highlight can be removed')
  await p.click('.toast >> text=Undo')
  await until(async () => (await p.locator('.book-list [aria-label="Has a drawing"]').count()) === 1, 'and Undo brings it back with its drawing')
  await p.keyboard.press('Escape')

  // --- fixed pages ---
  await importBook('fixed.epub', fixedEpub)
  await p.waitForFunction(() => document.querySelector('.book-title b')?.textContent === 'Fixed')
  if (!(await p.locator('.book-reader.bars').count())) await tapMiddle()
  await p.click('[aria-label="Draw on the page"]')
  await p.waitForSelector('.book-ink.on .ink-input')
  const sheet = async () => p.locator('.book-ink').first().boundingBox()
  const s = await sheet()
  const frame = await p.evaluate(() => {
    const f = document.querySelector('foliate-view').renderer.getContents().find((c) => /Page a/.test(c.doc.body?.textContent ?? '')).doc.defaultView.frameElement.getBoundingClientRect()
    return { x: f.x, y: f.y, width: f.width, height: f.height }
  })
  check(Math.abs(s.x - frame.x) + Math.abs(s.y - frame.y) + Math.abs(s.width - frame.width) + Math.abs(s.height - frame.height) < 2, 'the ink lies exactly over the page')
  await stroke(s.x + s.width * 0.3, s.y + s.height * 0.6, 100, 30)
  await until(async () => Boolean(await drawn('.book-ink')), 'the Pencil draws on a fixed page')
  const one = await drawn('.book-ink')
  check(Math.abs(one.x - (s.x + s.width * 0.3)) < 6 && Math.abs(one.y - (s.y + s.height * 0.6)) < 6, 'where it touches it')
  await shot('3-page')
  // zoomed: the ink stays on its place on the page
  const share = async () => {
    const [box, i] = [await sheet(), await drawn('.book-ink')]
    return i && [(i.x - box.x) / box.width, (i.y - box.y) / box.height, i.w / box.width]
  }
  const before = await share()
  await p.keyboard.press('+')
  await p.keyboard.press('+')
  await p.waitForTimeout(500)
  check((await sheet()).width > s.width * 1.4, 'the page zooms while it’s drawn on')
  await until(async () => (await share())?.every((v, i) => Math.abs(v - before[i]) < 0.01), 'and its ink with it')
  await shot('4-zoomed')
  await p.keyboard.press('-')
  await p.keyboard.press('-')
  await p.keyboard.press('-')
  await p.waitForTimeout(500)
  check(!errors.length, `no page errors ${errors.join(' | ')}`)

  // a comic: a finger turns, the Pencil starts drawing by itself
  const svg = (c) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 900" width="600" height="900"><rect width="600" height="900" fill="${c}"/></svg>`
  await importBook('panels.cbz', zip(['#fdd', '#dfd', '#ddf', '#ffd', '#dff', '#fdf'].map((c, i) => [`${i + 1}.svg`, svg(c)])))
  await p.waitForTimeout(500)
  const first = await page()
  const c = await sheet()
  await p.waitForTimeout(900)
  await pen('mousePressed', c.x + 200, c.y + 200)
  await pen('mouseReleased', c.x + 200, c.y + 200)
  await p.waitForSelector('.book-ink.on .ink-input')
  await p.waitForTimeout(400)
  check((await page()) === first, 'the Pencil on a comic starts drawing, and doesn’t turn the page')
  await stroke(c.x + 200, c.y + 200)
  await until(async () => Boolean(await drawn('.book-ink')), 'and draws')
  const box = await p.locator('.book-page').boundingBox()
  await tap(box.x + box.width * 0.95, box.y + 300)
  await until(async () => (await page()) > first, 'a finger still turns the page')
  await until(() => p.evaluate(() => Boolean(document.querySelector('.book-ink.on')) && Boolean(document.querySelector('.book-reader .ink-toolbar'))), 'which goes on being drawn on')
  check(await p.locator('.book-reader .ink-toolbar [aria-label="Undo"]').isDisabled(), 'undo doesn’t reach the page before')
  const onPage = await sheet()
  await tap(onPage.x + onPage.width * 0.9, onPage.y + 300)
  await until(async () => (await page()) >= first, 'a tap on the page itself reaches it')
  await p.click('.book-ink-turn >> text=Done')
  await until(async () => (await p.locator('.book-ink.on').count()) === 0, 'Done ends it')
  await shot('5-comic')
  while ((await page()) > first) {
    const was = await page()
    await p.keyboard.press('ArrowLeft')
    await until(async () => (await page()) < was, 'back a page')
  }
  await until(async () => Boolean(await drawn('.book-ink')), 'the drawing is still on its page')
  // two pages side by side, on a screen wide enough: both can be drawn on
  await p.setViewportSize({ width: 2000, height: 820 })
  await p.waitForTimeout(500)
  await p.keyboard.press('ArrowRight')
  await until(async () => (await p.locator('.book-ink').count()) === 2, 'two pages side by side')
  await p.keyboard.press('Control+k')
  await p.keyboard.type('draw on this page')
  await p.waitForTimeout(250)
  await p.keyboard.press('Enter')
  await p.waitForSelector('.book-ink.on')
  for (const n of [0, 1]) {
    const b = await p.locator('.book-ink').nth(n).boundingBox()
    await stroke(b.x + 80, b.y + 300)
  }
  await until(() => p.evaluate(() => [...document.querySelectorAll('.book-ink')].every((x) => {
    const c = x.querySelector('canvas')
    return c?.width && c.getContext('2d').getImageData(0, 0, c.width, c.height).data.some((v, i) => i % 4 === 3 && v > 60)
  })), 'can both be drawn on')
  await shot('5b-two')
  await p.keyboard.press('Escape')
  await p.setViewportSize({ width: 1180, height: 820 })
  await p.waitForTimeout(500)
  // pinching while drawing
  await p.waitForTimeout(900)
  if (!(await p.locator('.book-reader.bars').count())) await tapMiddle()
  await p.click('[aria-label="Draw on the page"]')
  await p.waitForTimeout(300)
  const mx = box.x + box.width / 2
  const small = (await sheet()).width
  await touch('touchStart', [mx - 50, 400], [mx + 50, 400])
  for (let i = 1; i <= 8; i++) await touch('touchMove', [mx - 50 - i * 12, 400], [mx + 50 + i * 12, 400])
  await touch('touchEnd')
  await until(async () => (await sheet()).width > small * 1.2, 'two fingers zoom the page while it’s drawn on')
  // the pencil has the most to set: Done stays in sight, however narrow the screen is
  await p.click('.ink-toolbar [aria-label="Pencil"]')
  await p.waitForSelector('.ink-toolbar .ink-shade')
  const inSight = await p.evaluate(() => {
    const bar = document.querySelector('.ink-toolbar')
    bar.style.maxWidth = '500px'
    bar.scrollLeft = 0
    const [b, d] = [bar, bar.querySelector('[aria-label="Done drawing"]')].map((x) => x.getBoundingClientRect())
    bar.style.maxWidth = ''
    return d.left >= b.left && d.right <= b.right
  })
  check(inSight, 'Done stays in sight in a narrow toolbar')
  await p.click('[aria-label="Done drawing"]')

  // --- another device: a phone, held upright (one page) ---
  await p.waitForTimeout(1200)
  const q = await open({ viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 }, true)
  await q.locator('text=All Notes').first().click()
  await q.getByText('Fixed', { exact: true }).first().click()
  await q.locator('.file-actions button', { hasText: /Continue reading|Read/ }).click({ timeout: 8000 })
  await until(() => drawn('.book-ink', q), 'the ink shows on another device')
  const there = await q.locator('.book-ink').first().boundingBox()
  const i2 = await drawn('.book-ink', q)
  check(Math.abs((i2.x - there.x) / there.width - before[0]) < 0.02 && Math.abs((i2.y - there.y) / there.height - before[1]) < 0.02, 'at the same place on its page')
  await q.screenshot({ path: path.join(SHOTS, 'ink-6-phone.png') })
  // a finger draws there, on one page of two at a time
  await q.goto(`http://127.0.0.1:${PORT}/`)
  await q.locator('text=All Notes').first().click().catch(() => {})
  await q.getByText('panels', { exact: true }).first().click()
  await q.locator('.file-actions button', { hasText: /Continue reading|Read/ }).click({ timeout: 8000 }).catch(() => {})
  await q.waitForSelector('.book-bottom', { state: 'attached', timeout: 8000 })
  await q.waitForTimeout(600)
  await q.evaluate(() => document.querySelector('foliate-view').goTo(3))
  await q.waitForTimeout(600)
  if (!(await q.locator('.book-reader.bars').count())) await q.touchscreen.tap(195, 400)
  await q.click('[aria-label="Draw on the page"]')
  await q.waitForSelector('.book-ink.on')
  const qcdp = await q.context().newCDPSession(q)
  const finger = async () => {
    const send = (type, ...points) => qcdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) })
    await send('touchStart', [120, 350])
    for (let i = 1; i <= 8; i++) await send('touchMove', [120 + i * 12, 350 + i * 4])
    await send('touchEnd')
    await q.waitForTimeout(200)
  }
  const inkShown = () => q.evaluate(() => [...document.querySelectorAll('.book-ink')].filter((x) => x.clientWidth).map((x) => {
    const c = x.querySelector('canvas')
    return Boolean(c?.width) && c.getContext('2d').getImageData(0, 0, c.width, c.height).data.some((v, i) => i % 4 === 3 && v > 60)
  }).join())
  await finger()
  await until(async () => (await inkShown()) === 'true', 'with “draw with finger” a finger draws on a phone')
  await q.click('.book-ink-turn [aria-label="Next page"]')
  await until(async () => (await inkShown()) === 'false', 'the arrow turns to the page beside it')
  await finger()
  await until(async () => (await inkShown()) === 'true', 'which a finger draws on at once')
  await q.goto(`http://127.0.0.1:${PORT}/`)
  await q.locator('text=All Notes').first().click().catch(() => {})
  await q.getByText('The Quiet Harbour', { exact: true }).first().click()
  await q.locator('.file-actions button', { hasText: /Continue reading|Read/ }).click({ timeout: 8000 }).catch(() => {})
  await q.waitForSelector('.book-bottom', { state: 'attached', timeout: 8000 })
  await q.waitForTimeout(800)
  if (!(await q.locator('.book-reader.bars').count())) await q.touchscreen.tap(195, 400)
  await q.click('[aria-label="Contents"]')
  await q.click('.book-tabs >> text=Highlights')
  await q.locator('.book-list .book-mark > button').first().click()
  await q.waitForTimeout(700)
  const word = await q.evaluate(() => {
    const c = document.querySelector('foliate-view').renderer.getContents()[0]
    const r = c.overlayer.element.querySelector('rect').getBoundingClientRect()
    // (the marks on flowing text lie outside its frame: where they are on the screen)
    return { x: r.left + 20, y: r.top + r.height / 2 }
  })
  await q.touchscreen.tap(word.x, word.y)
  await until(() => drawn('.book-draw', q), 'a highlight opens with its drawing on a phone')
  await q.click('[aria-label="Draw about this passage"]')
  await q.waitForSelector('.book-reader .ink-toolbar')
  await q.screenshot({ path: path.join(SHOTS, 'ink-7-phone-passage.png') })
  const [act, bar] = [await q.locator('.book-act').boundingBox(), await q.locator('.book-reader .ink-toolbar').boundingBox()]
  check(act.x >= 0 && act.x + act.width <= 390 && act.y >= 0 && act.y + act.height <= bar.y, 'the box and the pens fit a phone')
  check(!errors.length, `no page errors ${errors.join(' | ')}`)
  await q.context().close()
  await p.context().close()
}
