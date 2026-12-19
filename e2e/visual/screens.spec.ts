import { expect, test, type Page } from '@playwright/test'
import { DESKTOP, PHONE, command, cutOff, openApp, type ThemeName } from './app'

/**
 * The main screens in each theme, at phone and desktop widths. Each one:
 *  - must not have anything cut off by the screen's edge (always checked, no baseline needed)
 *  - must look like its baseline picture in e2e/visual/baseline (layout and theme colours)
 */
const THEMES: ThemeName[] = ['light', 'dark', 'nodaro-dark']
const SIZES = { phone: PHONE, desktop: DESKTOP }

/** the Work folder's list: All Notes holds the server's own notes, whose order (same time) can change */
async function openWork(p: Page) {
  await p.locator('.folder-row', { has: p.locator('.folder-name', { hasText: /^Work$/ }) }).click()
  await p.locator('.note-row', { hasText: 'Site survey' }).waitFor()
}

/** how to get to each screen from a freshly opened app */
const SCREENS: Record<string, (page: Page, phone: boolean) => Promise<void>> = {
  'note-list': openWork,
  editor: async (p) => {
    await openWork(p)
    await p.locator('.note-row', { hasText: 'Site survey' }).click()
    await p.locator('.note-content h1', { hasText: 'Site survey' }).waitFor()
    // no focus ring or toolbar state from a click in the text
    await p.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  },
  workspace: async (p, phone) => {
    if (!phone) await openWork(p)
    await command(p, 'Workspace: projects, code and terminals')
    await p.locator('[role="dialog"][aria-label="Workspace"]').first().waitFor()
  },
  settings: async (p) => {
    await command(p, 'Settings')
    await p.locator('.settings-page').first().waitFor()
  },
  ask: async (p, phone) => {
    if (!phone) await openWork(p)
    await command(p, 'Ask your notes (chat)')
    await p.locator('.ask-chat').first().waitFor()
  },
}

for (const [size, viewport] of Object.entries(SIZES)) {
  for (const theme of THEMES) {
    test.describe(`${size} ${theme}`, () => {
      for (const [screen, go] of Object.entries(SCREENS)) {
        test(screen, async ({ browser }) => {
          const { ctx, page, errors, phone } = await openApp(browser, viewport, theme)
          try {
            await go(page, phone)
            // fonts, lazy chunks and the last layout pass
            await page.evaluate(() => document.fonts.ready)
            await page.waitForTimeout(500)
            const cut = await cutOff(page)
            expect.soft(cut, `cut off at ${viewport.width}px`).toEqual([])
            await expect(page).toHaveScreenshot(`${screen}-${size}-${theme}.png`, {
              // the connection badge, and dates: the notes the server makes for itself are dated when it starts
              mask: [page.locator('.sync-badge, .sync-online, time, .note-date')],
            })
            expect(errors, 'page errors').toEqual([])
          } finally {
            await ctx.close()
          }
        })
      }
    })
  }
}
