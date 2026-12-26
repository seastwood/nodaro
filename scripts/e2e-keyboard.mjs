import { chromium, webkit } from 'playwright'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * The note moves once, one way, when the on-screen keyboard opens. Browsers for testing have no such keyboard, so the
 * visible area is shrunk as iOS does it, a moment after a tap. (iOS sliding the page itself can't be tried here.)
 *
 *   npm run build && npm run e2e:keyboard     (BROWSER=webkit: Safari's engine)
 *
 * PART=open or PART=close does one half: run both at once, each with its own PORT.
 */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-e2e-keyboard-'))
const TOKEN = 'e2e-token-0123456789abcdef'
const PORT = Number(process.env.PORT ?? 8897)
const KEYBOARD = 380
const PART = process.env.PART ?? ''
if (await fetch(`http://127.0.0.1:${PORT}/`).then(() => true, () => false)) throw new Error(`port ${PORT} is in use`)
const browser = await (process.env.BROWSER === 'webkit' ? webkit : chromium).launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {})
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
try {
  for (let i = 0; i < 50 && !(await fetch(`http://127.0.0.1:${PORT}/`).then(() => true, () => false)); i++) await new Promise((r) => setTimeout(r, 200))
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
  await page.goto(`http://127.0.0.1:${PORT}/`)
  await page.waitForSelector('.sync-online', { state: 'attached', timeout: 8000 })
  await page.locator('.side-place', { hasText: 'All Notes' }).click()
  await page.waitForTimeout(400)
  await page.locator('button[aria-label="New note"]:visible').first().click()
  await page.waitForSelector('.note-content')
  await page.waitForTimeout(500)
  await page.evaluate(() => {
    const { editor } = document.querySelector('.ProseMirror')
    const para = (text) => ({ type: 'paragraph', content: [{ type: 'text', text }] })
    const lines = (from, n) => Array.from({ length: n }, (_, i) => para(`Line ${from + i}`))
    const item = (aiId) => ({ type: 'taskItem', attrs: { checked: true, aiId, aiBy: 'Claude', aiAt: Date.now(), aiStatus: 'done', aiNeeds: 'Try it' }, content: [para('Fix the search'), para('✅ Claude: Fixed.'), para('👉 For you: Try it')] })
    editor.commands.setContent({ type: 'doc', content: [...lines(0, 30), { type: 'taskList', content: [item('middle0001')] }, ...lines(30, 40), { type: 'taskList', content: [item('last000001')] }] })
    document.activeElement?.blur()
  })
  await page.waitForTimeout(400)

  /** Put `selector` at `y` on the screen, tap `tap`, open the keyboard, and record how the note scrolled. */
  const open = async (selector, y, tap = selector, up = 0, beside = false) => {
    await page.evaluate(() => (document.activeElement?.blur(), getSelection()?.removeAllRanges(), window.keyboardIs(0)))
    await page.waitForTimeout(1400)
    await page.evaluate(([s, at]) => {
      const el = document.querySelector(s)
      const box = el.closest('.editor-scroll')
      box.scrollTop += el.getBoundingClientRect().top - at
    }, [selector, y - up])
    await page.waitForTimeout(400)
    if (up) {
      await page.evaluate(([s, by]) => (document.querySelector(s).closest('.editor-scroll').scrollTop -= by), [selector, up])
      await page.waitForTimeout(300)
    }
    const barWas = await page.evaluate(() => !!document.querySelector('.crumb-bar.away'))
    const before = await page.evaluate((s) => {
      const box = document.querySelector(s).closest('.editor-scroll')
      // (where it's seen, not how far the note is scrolled: the note slides there after one scroll)
      const seen = () => -(document.querySelector(s)?.getBoundingClientRect().top ?? window.went.at(-1))
      window.went = [seen()]
      window.scrolls = 0
      box.addEventListener('scroll', () => window.scrolls++)
      // (once the frame is drawn: what you'd see)
      const look = () => {
        setTimeout(() => Math.abs(window.went.at(-1) - seen()) >= 1 && window.went.push(seen()))
        window.looking = requestAnimationFrame(look)
      }
      look()
      return document.querySelector(s).getBoundingClientRect().top
    }, selector)
    const r = await page.locator(tap).first().boundingBox()
    // (its lower part: the top can be under a bar)
    await page.touchscreen.tap(beside ? r.x - 6 : r.x + Math.min(30, r.width / 2), r.y + r.height * (y < 200 ? 0.85 : 0.5))
    await page.waitForTimeout(60)
    for (const px of [120, 300, KEYBOARD]) {
      await page.evaluate((h) => window.keyboardIs(h), px)
      await page.waitForTimeout(50)
    }
    await page.waitForTimeout(1500)
    return page.evaluate(([s, top, barWas]) => {
      cancelAnimationFrame(window.looking)
      const steps = window.went.slice(1).map((v, i) => v - window.went[i])
      const now = document.querySelector(s).getBoundingClientRect()
      return {
        before: top,
        barWas,
        top: now.top,
        bottom: now.bottom,
        steps: steps.length,
        backwards: steps.filter((d) => Math.sign(d) !== Math.sign(window.went.at(-1) - window.went[0])).length,
        scrolls: window.scrolls,
        slides: [...document.querySelector('.editor-scroll').children].filter((c) => c.style.transform || c.style.opacity || c.getAnimations().length).length,
        moved: window.went.at(-1) - window.went[0],
        text: document.querySelector(s).textContent,
        focus: document.activeElement?.tagName,
        cursor: getSelection()?.anchorNode?.textContent,
        open: document.documentElement.classList.contains('keyboard-open'),
        padding: document.querySelector('.editor-scroll').style.paddingBottom,
      }
    }, [selector, before, barWas])
  }
  const above = 874 - KEYBOARD
  await page.evaluate(() => document.querySelectorAll('.ai-chat textarea').forEach((t, i) => (t.id = `reply${i}`)))

  let r
  if (PART !== 'close') {
  for (const [name, id] of [['the first time', 'reply0'], ['once its height is known', 'reply0'], ['at the end of the note', 'reply1']]) {
    const r = await open(`#${id}`, 760)
    check(r.open && r.focus === 'TEXTAREA' && r.bottom < above - 8, `a reply box low on the screen ends up above the keyboard, ${name}`, r)
    check(r.steps > 3 && r.backwards === 0, '…gliding there in one movement', r)
    check(r.scrolls < 5 && r.slides === 0, '…not scrolled step by step: a slide the browser runs by itself (iOS holds the page up meanwhile), with nothing left of it', r)
    check(r.padding === '', '…leaving no extra room behind', r)
  }
  await open('#reply0', 760)
  for (let i = 0; i < 8; i++) (await page.keyboard.type(`more ${i}`), await page.keyboard.press('Enter'), await page.waitForTimeout(80))
  await page.waitForTimeout(500)
  const box = await page.evaluate(() => { const b = document.querySelector('#reply0').getBoundingClientRect(); return { top: b.top, bottom: b.bottom, height: b.height } })
  check(box.height > 100 && box.bottom < above, 'a box that grows as you write stays above the keyboard', box)
  await page.locator('#reply0').fill('')
  r = await open('#reply0', 250)
  check(r.open && r.steps === 0, 'a box high on the screen: the note stays where it is', r)

  // the bar with the note's path lies over the top of the note: a box there isn't left under it
  const barAt = () => page.evaluate(() => { const b = document.querySelector('.crumb-bar'); return { bottom: b.getBoundingClientRect().bottom, away: b.classList.contains('away') } })
  const noteTop = await page.evaluate(() => document.querySelector('.editor-scroll').getBoundingClientRect().top)
  for (const [name, up, at] of [['showing', 60, 20], ['slid away', 0, -8], ['about to come back', 38, -8]]) {
    // (scrolled there downwards, which slides the bar away – then up again by `up`)
    await page.evaluate(() => (document.activeElement?.blur(), window.keyboardIs(0), (document.querySelector('.editor-scroll').scrollTop = 0)))
    await page.waitForTimeout(100)
    const got = await open('#reply0', noteTop + at, '#reply0', up)
    const bar = await barAt()
    check(got.barWas === (up !== 60), `the path bar is ${name} before the tap`, got)
    check(got.open && got.focus === 'TEXTAREA' && got.top >= noteTop + 38 && (bar.away || got.top >= bar.bottom) && got.bottom < above, `a box at the top of the note, the path bar ${name}: ends up in full view`, { ...got, bar })
    check(got.backwards === 0, '…in one movement', got)
  }

  // another tap while the keyboard is still coming up (the app makes room for it once it's there)
  for (const what of ['another box', 'the same box', 'put away']) {
    await page.evaluate(() => (document.activeElement?.blur(), getSelection()?.removeAllRanges(), window.keyboardIs(0)))
    await page.waitForTimeout(1400)
    await page.evaluate(() => { const b = document.querySelector('.editor-scroll'); b.scrollTop += document.querySelector('#reply0').getBoundingClientRect().top - 700 })
    await page.waitForTimeout(300)
    const at = await page.locator('#reply0').boundingBox()
    await page.touchscreen.tap(at.x + 30, at.y + at.height / 2)
    await page.waitForTimeout(80)
    await page.evaluate((h) => window.keyboardIs(h), KEYBOARD)
    await page.waitForTimeout(60)
    const early = await page.evaluate(() => document.documentElement.classList.contains('keyboard-open'))
    if (what === 'put away') {
      await page.evaluate(() => (window.shrunk = 0, new ResizeObserver(() => (window.shrunk = Math.max(window.shrunk, 874 - document.querySelector('#root').clientHeight))).observe(document.querySelector('#root')), document.activeElement.blur()))
      await page.waitForTimeout(450)
      await page.evaluate(() => window.keyboardIs(0))
      await page.waitForTimeout(1300)
      const s = await page.evaluate(() => ({ shrunk: window.shrunk, none: localStorage.getItem('nodaro.noScreenKeyboard'), open: document.documentElement.classList.contains('keyboard-open') }))
      check(!early && s.shrunk === 0 && s.none !== 'true' && !s.open, 'the keyboard put away as it comes up: the app never shrinks for it', { early, ...s })
      continue
    }
    if (what === 'another box') await page.evaluate(() => document.querySelector('.ProseMirror').focus({ preventScroll: true }))
    const b = await page.locator('#reply0').boundingBox()
    await page.touchscreen.tap(b.x + 30, b.y + b.height / 2)
    await page.waitForTimeout(1500)
    const now = await page.evaluate(() => { const r = document.querySelector('#reply0').getBoundingClientRect(); return { top: r.top, bottom: r.bottom, open: document.documentElement.classList.contains('keyboard-open') } })
    check(!early && now.open && now.bottom < above && now.top > above - 160, `tapped again as the keyboard comes up (${what}): it ends just above the keyboard`, { early, ...now })
  }

  // (one of the lines between the two to-dos)
  await page.evaluate(() => document.addEventListener('mouseup', (e) => (window.upOn = e.target.textContent), true))
  r = await open('.ProseMirror > :nth-child(52)', 760)
  check((await page.evaluate(() => window.upOn)) === r.text, 'the end of a tap in the text is still on what was tapped')
  check(r.open && /^Line \d+$/.test(r.text) && r.cursor === r.text, 'a line low on the screen: the cursor is on the line that was tapped', r)
  check(r.bottom < above - 8 && r.steps > 3 && r.backwards === 0, '…which glides above the keyboard in one movement', r)

  r = await open('#reply0', 760, '.ai-needs-reply')
  check(r.open && r.focus === 'TEXTAREA' && r.bottom < above - 8 && r.backwards === 0, 'Reply on a For you line goes to its box in one movement', r)
  // a long reply open above, as the cursor was last in it: it closes as you tap further down, and all below moves up
  await page.evaluate(() => {
    const { editor } = document.querySelector('.ProseMirror')
    const para = (text) => ({ type: 'paragraph', content: [{ type: 'text', text }] })
    const long = `✅ Claude: ${'What was done, at length. '.repeat(60)}`
    const todo = { type: 'taskItem', attrs: { checked: true, aiId: 'long000001', aiBy: 'Claude', aiAt: Date.now(), aiStatus: 'done' }, content: [para('Fix the list'), para(long)] }
    editor.commands.setContent({ type: 'doc', content: [...Array.from({ length: 30 }, (_, i) => para(`Before ${i}`)), { type: 'taskList', content: [todo] }, ...Array.from({ length: 40 }, (_, i) => para(`After ${i}`))] })
  })
  for (const [name, y, beside] of [['low on the screen', 700], ['high on the screen', 300], ['beside it', 300, true]]) {
    await page.evaluate(() => {
      const { editor } = document.querySelector('.ProseMirror')
      let at = 0
      editor.state.doc.descendants((n, pos) => void (n.isTextblock && n.textContent.startsWith('✅') && (at = pos + 5)))
      editor.commands.setTextSelection(at)
    })
    await page.waitForTimeout(200)
    const tall = () => page.evaluate(() => document.querySelector('.ai-reply').getBoundingClientRect().height)
    const was = await tall()
    r = await open('.ProseMirror > :nth-child(40)', y, undefined, 0, beside)
    if (beside) check(await page.evaluate(() => window.upOn.length > 1000), 'a tap beside a line is on the note itself')
    check(was > 400 && (await tall()) < 100, 'a long reply above closes with the tap', { was, now: await tall() })
    check(r.open && r.cursor === r.text && r.top >= noteTop + 38 && r.bottom < above, `…and the line tapped, ${name}, stays in view`, r)
  }

  // the same with the keyboard up already: nothing glides, and the line stays under your finger
  await page.evaluate(() => {
    const { editor } = document.querySelector('.ProseMirror')
    let at = 0
    editor.state.doc.descendants((n, pos) => void (n.isTextblock && n.textContent.startsWith('✅') && (at = pos + 5)))
    editor.commands.setTextSelection(at)
  })
  await page.waitForTimeout(600)
  const line = () => page.evaluate(() => ({ top: document.querySelector('.ProseMirror > :nth-child(40)').getBoundingClientRect().top, reply: document.querySelector('.ai-reply').getBoundingClientRect().height, cursor: getSelection().anchorNode?.textContent }))
  await page.evaluate(() => (document.querySelector('.ProseMirror').closest('.editor-scroll').scrollTop += document.querySelector('.ProseMirror > :nth-child(40)').getBoundingClientRect().top - 300))
  await page.waitForTimeout(300)
  const held = await line()
  await page.touchscreen.tap(await page.evaluate(() => document.querySelector('.ProseMirror > :nth-child(40)').getBoundingClientRect().left - 6), held.top + 12)
  await page.waitForTimeout(900)
  const after = await line()
  check(held.reply > 400 && after.reply < 100 && after.cursor === 'After 7' && Math.abs(after.top - held.top) < 3, 'tapping another line with the keyboard up: it stays where it is', { held, after })

  // the cursor in a to-do's box, a long reply open above: a tap on a line closes it too
  await page.evaluate(() => {
    const { editor } = document.querySelector('.ProseMirror')
    let at = 0
    editor.state.doc.descendants((n, pos) => void (n.isTextblock && n.textContent.startsWith('✅') && (at = pos + 5)))
    document.querySelector('.ai-chat textarea').focus({ preventScroll: true })
    editor.commands.setTextSelection(at)
  })
  // (the box is brought into view first)
  await page.waitForTimeout(1300)
  await page.evaluate(() => (document.querySelector('.ProseMirror').closest('.editor-scroll').scrollTop += document.querySelector('.ProseMirror > :nth-child(40)').getBoundingClientRect().top - 300))
  await page.waitForTimeout(300)
  const boxed = { ...(await line()), focus: await page.evaluate(() => document.activeElement.tagName) }
  await page.touchscreen.tap(60, boxed.top + 12)
  await page.waitForTimeout(900)
  const out = await line()
  check(boxed.focus === 'TEXTAREA' && boxed.reply > 400 && out.reply < 100 && Math.abs(out.top - boxed.top) < 3, 'from a box to a line of text with the keyboard up: the line stays where it is', { boxed, out })

  // someone else (an AI, your other device) writes further up: what you're typing in stays where it is
  const other = await (await browser.newContext({ viewport: { width: 402, height: 874 } })).newPage()
  await other.addInitScript(([port, token]) => {
    localStorage.setItem('nodaro.tourSeen', '1')
    localStorage.setItem('nodaro.workspaceShown', JSON.stringify({ v: false }))
    localStorage.setItem('nodaro.settings', JSON.stringify({ serverUrl: `http://127.0.0.1:${port}`, token }))
  }, [PORT, TOKEN])
  await other.goto(`http://127.0.0.1:${PORT}/`)
  await other.waitForSelector('.sync-online', { state: 'attached', timeout: 8000 })
  await other.locator('.side-place', { hasText: 'All Notes' }).click()
  await other.getByText('Before 0', { exact: true }).first().click()
  await other.waitForFunction(() => document.querySelector('.ProseMirror')?.textContent.includes('After 39'))
  for (const what of ['a line of text', 'a box']) {
    if (what === 'a box') await page.evaluate(() => {
      const box = document.querySelector('.ai-chat textarea')
      box.focus({ preventScroll: true })
      box.closest('.editor-scroll').scrollTop += box.getBoundingClientRect().top - 300
    })
    await page.waitForTimeout(900)
    const at = () => page.evaluate((box) => (box ? document.querySelector('.ai-chat textarea') : document.querySelector('.ProseMirror').editor.view.domAtPos(document.querySelector('.ProseMirror').editor.state.selection.from).node.parentElement).getBoundingClientRect().top, what === 'a box')
    const [was, count] = [await at(), await page.evaluate(() => document.querySelector('.ProseMirror').children.length)]
    await other.evaluate(() => { const { editor } = document.querySelector('.ProseMirror'); editor.view.dispatch(editor.state.tr.insert(0, editor.schema.nodes.paragraph.create(null, editor.schema.text('Written elsewhere')))) })
    await page.waitForFunction((n) => document.querySelector('.ProseMirror').children.length > n, count)
    await page.waitForTimeout(400)
    check(Math.abs((await at()) - was) < 2, `a line written further up from elsewhere: ${what} you're typing in stays where it is`, { was, now: await at() })
  }
  }

  if (PART !== 'open') {
  // the keyboard goes: the text stays exactly where it is in every frame, at the end of a note too, and also when iOS
  // had slid the page up (pretended: the visible area says it's lower down, and is back at the top as the keyboard goes)
  await page.evaluate(() => {
    let slid = 0
    Object.defineProperty(window.visualViewport, 'offsetTop', { get: () => slid })
    window.slidBy = (px) => ((slid = px), window.visualViewport.dispatchEvent(new Event('scroll')))
  })
  const last = '.ProseMirror > :last-child'
  for (const [name, selector, slid, late] of [['in the middle of a note', '.ProseMirror > :nth-child(40)', 0, 0], ['at the end of a note', last, 0, 0], ['at its end, told late', last, 0, 600], ['the page slid up', last, 90, 300]]) {
    r = await open(selector, 700)
    check(r.open, `the keyboard is open, ${name}`, r)
    if (slid) await page.evaluate((px) => window.slidBy(px), slid)
    // (as far down as it goes: with the keyboard gone there's too little below to fill the screen)
    if (selector === last) await page.evaluate(() => (document.querySelector('.editor-scroll').scrollTop = 1e6))
    await page.waitForTimeout(500)
    const got = await page.evaluate(async ([s, late]) => {
      const el = document.querySelector(s)
      const root = document.getElementById('root')
      const seen = []
      const from = performance.now()
      // (where it is in the app: the app itself follows the page)
      const at = () => el.getBoundingClientRect().top - root.getBoundingClientRect().top
      const was = at()
      document.activeElement.blur()
      let gone = false
      let heightAt = 0
      while (performance.now() - from < 1900) {
        await new Promise((done) => requestAnimationFrame(() => setTimeout(done)))
        const t = performance.now() - from
        if (!heightAt && root.getBoundingClientRect().height > 800) heightAt = t
        if (!gone && t > late) (gone = true), window.slidBy(0), window.keyboardIs(0)
        seen.push({ off: Math.round(at() - was), root: Math.round(root.getBoundingClientRect().top) })
      }
      return { off: Math.max(...seen.map((x) => Math.abs(x.off))), heightAt, open: document.documentElement.classList.contains('keyboard-open'), roots: [...new Set(seen.map((x) => x.root))] }
    }, [selector, late])
    check(got.off <= 1 && !got.open, `closing it, ${name}: the text stays where it is`, got)
    if (selector === last) check(await page.evaluate(() => parseFloat(document.querySelector('.editor-scroll').style.paddingBottom) > 100), '…with room under it')
    if (late) check(got.heightAt < 200, '…and the app is its full height before the keyboard is gone', got)
    if (slid) check(got.roots.length > 4 && got.roots.every((v, i) => !i || v <= got.roots[i - 1]) && got.roots.at(-1) === 0, '…while the app follows the page down, one way', got)
  }
  // …also when something else moves it as the keyboard goes: iOS still saying the page is slid once the keyboard has
  // gone, iOS scrolling the note itself, something above that grows. It's put back within the frame
  for (const what of ['the page still said to be slid', 'the note scrolled by something else', 'something above it growing']) {
    r = await open('.ProseMirror > :nth-child(40)', 700)
    check(r.open, `the keyboard is open: ${what}`, r)
    const got = await page.evaluate(async (what) => {
      const el = document.querySelector('.ProseMirror > :nth-child(40)')
      const box = document.querySelector('.editor-scroll')
      const was = el.getBoundingClientRect().top
      const seen = []
      const from = performance.now()
      document.activeElement.blur()
      let done = false
      window.keyboardIs(0)
      while (performance.now() - from < 1000) {
        await new Promise((next) => requestAnimationFrame(() => setTimeout(next)))
        seen.push(Math.round(el.getBoundingClientRect().top - was))
        if (done || performance.now() - from < 300) continue
        done = true
        if (what.startsWith('the page')) window.slidBy(240)
        else if (what.startsWith('the note')) box.scrollTop -= 300
        else document.querySelector('.ProseMirror').style.paddingTop = '300px'
      }
      window.slidBy(0)
      return { off: Math.max(...seen.map(Math.abs)), end: seen.at(-1), frames: seen.length }
    }, what)
    check(got.frames > 20 && got.off <= 1, `closing it, ${what}: the text stays where it is`, got)
    await page.evaluate(() => (document.querySelector('.ProseMirror').style.paddingTop = ''))
  }
  // …but your own scroll is left alone, and so is the app going somewhere (clicks from here send no touch, which would end it too)
  for (const who of ['you scroll it yourself', 'the ⋯ menu goes to the bottom']) {
    const menu = who.startsWith('the')
    r = await open('.ProseMirror > :nth-child(40)', 700)
    const went = await page.evaluate(async (menu) => {
      const box = document.querySelector('.editor-scroll')
      const wait = (ms) => new Promise((next) => setTimeout(next, ms))
      document.activeElement.blur()
      window.keyboardIs(0)
      await wait(200)
      const was = box.scrollTop
      if (menu) {
        document.querySelector('button[aria-label="More"]').click()
        await wait(100)
        ;[...document.querySelectorAll('.menu button')].find((b) => /bottom/i.test(b.textContent)).click()
      } else {
        window.dispatchEvent(new WheelEvent('wheel', { deltaY: -1 }))
        box.scrollTop -= 200
      }
      await wait(700)
      // (or the jump goes on to the end when the note is scrolled next)
      window.dispatchEvent(new WheelEvent('wheel'))
      return { by: box.scrollTop - was, left: box.scrollHeight - box.clientHeight - box.scrollTop }
    }, menu)
    check(menu ? went.by > 100 && went.left < 2 : went.by === -200, `…but not when ${who}`, went)
  }
  // a follow-up sent from a to-do's box, with the note's own cursor left far from it: the note doesn't go to that
  await page.evaluate(() => document.querySelector('.ProseMirror').editor.commands.setTextSelection(3))
  r = await open('.ai-chat[data-ai-id="middle0001"] textarea', 700)
  check(r.open && r.focus === 'TEXTAREA', "the keyboard is open in a to-do's box", r)
  await page.keyboard.type('Still moves')
  const sent = await page.evaluate(async () => {
    const row = () => document.querySelector('.ai-chat[data-ai-id="middle0001"]')
    const was = row().getBoundingClientRect().top
    row().querySelector('.ai-chat-send').click()
    window.keyboardIs(0)
    await new Promise((next) => setTimeout(next, 900))
    return { off: Math.round(row().getBoundingClientRect().top - was), sent: /Follow-up:.*Still moves/.test(document.querySelector('.ProseMirror').textContent) }
  })
  check(sent.sent && Math.abs(sent.off) <= 1, 'a follow-up sent: its box stays where it is', sent)
  // scrolling up gives the empty room under the note back
  await page.evaluate(() => (document.querySelector('.editor-scroll').scrollTop -= 700))
  await page.waitForTimeout(600)
  check((await page.evaluate(() => document.querySelector('.editor-scroll').style.paddingBottom)) === '', 'scrolling up leaves no empty room under the note')
  // straight into another box: the keyboard stays, and so does the app's height
  await open(last, 500)
  const swapped = await page.evaluate(async () => {
    document.activeElement.blur()
    await new Promise((r) => setTimeout(r, 150))
    document.querySelector('.ProseMirror').focus()
    await new Promise((r) => setTimeout(r, 1300))
    return { open: document.documentElement.classList.contains('keyboard-open'), height: document.getElementById('root').getBoundingClientRect().height }
  })
  check(swapped.open && swapped.height === above, 'typing again before it has gone: the app ends above the keyboard', swapped)
  }
  if (errors.length) throw new Error(errors.join('\n'))
} catch (e) {
  failed = e
} finally {
  await browser.close()
  server.kill()
  fs.rmSync(DATA, { recursive: true, force: true })
}
if (failed) {
  console.error(failed, errors)
  process.exit(1)
}
console.log('keyboard: all good')
