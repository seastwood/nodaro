import { chromium, type FullConfig } from '@playwright/test'
import { DESKTOP, openApp } from './app'

/** a small library for the screenshots: two folders, three notes */
export default async function seed(config: FullConfig) {
  const browser = await chromium.launch(config.projects[0]?.use.launchOptions ?? {})
  try {
    const { page: p, errors } = await openApp(browser, DESKTOP)
    const folder = async (name: string) => {
      await p.click('button[aria-label="New folder"]')
      await p.keyboard.type(name)
      await p.keyboard.press('Enter')
      await p.locator('.folder-row', { has: p.locator('.folder-name', { hasText: new RegExp(`^${name}$`) }) }).waitFor()
    }
    const note = async (folderName: string, lines: (string | (() => Promise<void>))[]) => {
      await p.locator('.folder-row', { has: p.locator('.folder-name', { hasText: new RegExp(`^${folderName}$`) }) }).click()
      await p.click('button[aria-label="New note"]')
      await p.waitForSelector('.note-content')
      await p.click('.note-content')
      for (const l of lines) {
        if (typeof l === 'function') await l()
        else {
          await p.keyboard.type(l)
          await p.keyboard.press('Enter')
        }
      }
      await p.waitForTimeout(300)
    }
    const title = async () => {
      await p.click('button[title="Text style"]')
      await p.click('.menu >> text=Title')
    }
    await folder('Work')
    await folder('Home')
    await note('Home', [title, 'Groceries', '[ ] Oat milk', 'Coffee beans', 'Lemons'])
    await note('Work', [title, 'Weekly planning', 'Goals for the week, and who does what.', '[ ] Draft the release notes', 'Review the sync pull request', 'Book the room for Thursday'])
    await note('Work', [
      title,
      'Site survey',
      'Measured the north wall: 4.2 m, with a window 1.1 m from the corner. The long line here checks that text wraps on a phone instead of running off the edge of the screen.',
      '[ ] Order beams',
      'Check permits',
    ])
    // let the server keep it
    await p.waitForTimeout(2500)
    if (errors.length) throw new Error(`page errors while seeding: ${errors.join('; ')}`)
  } finally {
    await browser.close()
  }
}
