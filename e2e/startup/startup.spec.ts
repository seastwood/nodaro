import fs from 'node:fs'
import path from 'node:path'
import { gzipSync } from 'node:zlib'
import { test, expect, type Browser } from '@playwright/test'
import { PORT, TOKEN } from '../../playwright.startup.config'
import { FOLDERS, NOTES } from './seed'

/**
 * How long the app takes to show your notes with ~1,000 of them, the CPU slowed 4× (about a phone):
 *
 * - phone (390 px): its first screen, the folder list
 * - iPad (820 px): the folders and the note list
 *
 * "First start" is a new device (everything comes from the server); "start" is every start after
 * (the notes are on the device), the one that matters day to day: the middle of 3 runs.
 * A run fails when a start takes longer than its budget. The budgets are loose, so a slower CI
 * machine doesn't fail it, but doubling the start time does.
 */
const CPU_SLOWDOWN = 4
const BUDGET = {
  phone: { first: 6000, warm: 3000 },
  ipad: { first: 6000, warm: 3000 },
}
/**
 * The JavaScript loaded before anything shows (index.html's scripts and their preloads), in KB.
 * 774 KB in Dec 2026, down from 1,567 KB once the editor, Ask chat, drawing canvas and Settings
 * sections loaded only when needed. Something big added to the start (a static import of the
 * editor, say) fails this: import it with import() / lazy() instead.
 */
const START_JS_BUDGET_KB = 900

const SCREENS = [
  { name: 'phone' as const, viewport: { width: 390, height: 844 }, mobile: true, shows: '.folder-row', count: FOLDERS, what: 'the folder list' },
  { name: 'ipad' as const, viewport: { width: 820, height: 1180 }, mobile: true, shows: '.notes .note-row', count: 20, what: 'the note list' },
]

const results: string[] = []

test('the JavaScript loaded at start stays small', () => {
  const dist = path.resolve('apps/web/dist')
  const html = fs.readFileSync(path.join(dist, 'index.html'), 'utf8')
  const files = [...new Set([...html.matchAll(/(?:src|href)="\/?(assets\/[^"]+\.js)"/g)].map((m) => m[1]))]
  let raw = 0
  let gz = 0
  for (const f of files) {
    const b = fs.readFileSync(path.join(dist, f))
    raw += b.length
    gz += gzipSync(b, { level: 9 }).length
  }
  const kb = (n: number) => Math.round(n / 1024)
  results.push(`| JavaScript at start | ${kb(raw)} KB (${kb(gz)} KB gzipped), ${files.length} files | | ${START_JS_BUDGET_KB} KB |`)
  console.log(`JavaScript at start: ${kb(raw)} KB, ${kb(gz)} KB gzipped, ${files.length} files`)
  expect(files.length).toBeGreaterThan(0)
  expect(kb(raw), `JavaScript at start (budget ${START_JS_BUDGET_KB} KB)`).toBeLessThanOrEqual(START_JS_BUDGET_KB)
})

async function measure(browser: Browser, s: (typeof SCREENS)[number]) {
  const ctx = await browser.newContext({ viewport: s.viewport, deviceScaleFactor: 2, isMobile: s.mobile, hasTouch: s.mobile })
  await ctx.addInitScript(
    ([u, t]) => {
      if (location.protocol === 'about:' || localStorage.getItem('nodaro.startup')) return
      localStorage.setItem('nodaro.startup', '1')
      localStorage.setItem('nodaro.settings', JSON.stringify({ serverUrl: u, token: t, version: 2 }))
      localStorage.setItem('nodaro.workspaceShown', JSON.stringify({ v: false }))
      localStorage.setItem('nodaro.tourSeen', 'true')
      localStorage.setItem('nodaro.guideHidden', 'true')
    },
    [`http://127.0.0.1:${PORT}`, TOKEN],
  )
  const page = await ctx.newPage()
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  const cdp = await ctx.newCDPSession(page)
  /** ms from the start of the page load until the screen shows the notes */
  const shown = async () => {
    const h = await page.waitForFunction(([sel, n]) => document.querySelectorAll(sel).length >= n && performance.now(), [s.shows, s.count] as const, {
      polling: 'raf',
      timeout: 60_000,
    })
    return Math.round((await h.jsonValue()) as number)
  }
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: CPU_SLOWDOWN })
  await page.goto('/', { waitUntil: 'commit' })
  const first = await shown()
  // all of it saved on the device before the next starts
  await page.waitForSelector('.sync-online', { timeout: 60_000 })
  await page.waitForTimeout(3000)
  const warm: number[] = []
  for (let i = 0; i < 3; i++) {
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: CPU_SLOWDOWN })
    await page.reload({ waitUntil: 'commit' })
    warm.push(await shown())
    await page.waitForTimeout(1000)
  }
  await ctx.close()
  warm.sort((a, b) => a - b)
  return { first, warm: warm[1], runs: warm, errors }
}

for (const s of SCREENS) {
  test(`${s.name}: ${s.what} with ${NOTES} notes`, async ({ browser }) => {
    const r = await measure(browser, s)
    const b = BUDGET[s.name]
    results.push(`| ${s.name} (${s.what}) | ${r.first} ms | ${r.warm} ms (${r.runs.join(', ')}) | ${b.first} / ${b.warm} ms |`)
    console.log(`${s.name}: first start ${r.first} ms, start ${r.warm} ms (runs ${r.runs.join(', ')})`)
    expect(r.errors, 'page errors').toEqual([])
    expect(r.first, `first start (budget ${b.first} ms)`).toBeLessThanOrEqual(b.first)
    expect(r.warm, `start (budget ${b.warm} ms)`).toBeLessThanOrEqual(b.warm)
  })
}

test.afterAll(() => {
  const table = [`### Startup time (${NOTES} notes, CPU ${CPU_SLOWDOWN}× slower)`, '', '| Screen | First start | Start (middle of 3) | Budget |', '|---|---|---|---|', ...results, ''].join('\n')
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, table + '\n')
})
