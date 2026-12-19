import type { Browser, BrowserContextOptions, Page } from '@playwright/test'
import { PORT, TOKEN } from '../../playwright.config'

/** one fixed moment, so "Today 9:41" and day headings look the same every run */
export const NOW = new Date('2026-03-12T09:41:00Z')

export const PHONE = { width: 390, height: 844 }
export const DESKTOP = { width: 1440, height: 900 }

export type ThemeName = 'light' | 'dark' | 'nodaro-dark'

/** a page signed in to the test server, in a theme, with the clock fixed */
export async function openApp(browser: Browser, viewport: { width: number; height: number }, theme: ThemeName = 'light', extra: BrowserContextOptions = {}) {
  const phone = viewport.width < 700
  const ctx = await browser.newContext({
    viewport,
    deviceScaleFactor: phone ? 2 : 1,
    isMobile: phone,
    hasTouch: phone,
    colorScheme: theme === 'light' ? 'light' : 'dark',
    baseURL: `http://127.0.0.1:${PORT}`,
    locale: 'en-US',
    timezoneId: 'UTC',
    ...extra,
  })
  await ctx.addInitScript(
    // (about:blank has no localStorage)
    ([u, t, dark]) => {
      if (location.protocol === 'about:' || localStorage.getItem('nodaro.visual')) return
      localStorage.setItem('nodaro.visual', '1')
      localStorage.setItem('nodaro.settings', JSON.stringify({ serverUrl: u, token: t, theme: 'system', darkTheme: dark, version: 2 }))
      // first-use extras that would cover what's being tested
      localStorage.setItem('nodaro.workspaceShown', JSON.stringify({ v: false }))
      localStorage.setItem('nodaro.tourSeen', 'true')
      localStorage.setItem('nodaro.guideHidden', 'true')
    },
    [`http://127.0.0.1:${PORT}`, TOKEN, theme === 'nodaro-dark' ? 'nodaro' : 'recon'],
  )
  const page = await ctx.newPage()
  await page.clock.setFixedTime(NOW)
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto('/')
  await page.waitForSelector('.app')
  await page.waitForSelector('.sync-online', { timeout: 15_000 })
  return { ctx, page, errors, phone }
}

/** runs a ⌘K command by its label */
export async function command(page: Page, label: string) {
  await page.keyboard.press('ControlOrMeta+k')
  const input = page.locator('.command-palette input')
  await input.waitFor()
  await input.fill(label)
  await page.locator('.cp-list li', { hasText: label }).first().click()
  await page.locator('.command-palette').waitFor({ state: 'detached' })
}

/**
 * Things that run off the side of the screen: an element that is partly on
 * screen and partly past its left or right edge. Off-canvas drawers (wholly
 * off screen) don't count, nor does content in something meant to scroll
 * sideways (code, tables, the terminal: SIDEWAYS_OK, or data-scroll-x on an
 * element of the app).
 */
const SIDEWAYS_OK = 'pre, table, .tableWrapper, .xterm, .cm-editor, .cm-scroller, [data-scroll-x]'

export async function cutOff(page: Page): Promise<string[]> {
  return page.evaluate((ok) => {
    const vw = document.documentElement.clientWidth
    const out: string[] = []
    if (document.documentElement.scrollWidth > vw + 1) out.push(`the page scrolls sideways (${document.documentElement.scrollWidth}px wide on a ${vw}px screen)`)
    const describe = (el: Element) => {
      const label = el.getAttribute('aria-label') || el.getAttribute('title') || (el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 40)
      const cls = typeof el.className === 'string' && el.className.trim() ? '.' + el.className.trim().split(/\s+/).join('.') : ''
      return `${el.tagName.toLowerCase()}${cls}${label ? ` "${label}"` : ''}`
    }
    const reported = new Set<Element>()
    for (const el of document.body.querySelectorAll('*')) {
      const r = el.getBoundingClientRect()
      if (r.width < 2 || r.height < 2) continue
      const straddles = (r.left < -1 && r.right > 1) || (r.left < vw - 1 && r.right > vw + 1)
      if (!straddles) continue
      const s = getComputedStyle(el)
      if (s.visibility === 'hidden' || s.opacity === '0' || s.position === 'fixed' && r.right <= 1) continue
      if (el.closest(ok)) continue
      let skip = false
      for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) {
        if (reported.has(a)) skip = true
      }
      // the nearest box that clips it decides: hidden on purpose, or off screen itself, is fine
      for (let a = el.parentElement; !skip && a && a !== document.body; a = a.parentElement) {
        const as = getComputedStyle(a)
        if (as.overflowX === 'visible') continue
        const ar = a.getBoundingClientRect()
        // a box that is itself off screen: a drawer, a slide-in
        if (ar.right <= 1 || ar.left >= vw - 1) skip = true
        // hidden on purpose (an ellipsis, a fade); a box that scrolls sideways is what this looks for
        if (as.overflowX === 'hidden' || as.overflowX === 'clip') skip = true
        break
      }
      if (skip) continue
      reported.add(el)
      out.push(`${describe(el)}: ${Math.round(r.left)}–${Math.round(r.right)}px on a ${vw}px screen`)
    }
    return out
  }, SIDEWAYS_OK)
}
