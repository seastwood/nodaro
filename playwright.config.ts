import { defineConfig } from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

/**
 * Screenshot tests: the main screens in light and both dark themes, at phone
 * and desktop widths, against the built app served by the real server.
 *
 *   npm run build && npm run e2e:visual            compare with the baselines
 *   npm run e2e:visual -- --update-snapshots       write new baselines
 *
 * The baselines are only comparable with pictures from the same browser and
 * fonts, so CI runs this in the official Playwright image (see ci.yml; its
 * version must match @playwright/test's), and the baselines come from CI too:
 * Actions › CI › Run workflow with "Update the screenshot baselines" ticked
 * commits new ones. Pictures made on another machine are only for looking at.
 * Every screen is also checked for things cut off by the screen's edge, which
 * needs no baseline.
 */
export const PORT = 8813
export const TOKEN = 'visual-token-0123456789abcdef'
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-visual-'))

export default defineConfig({
  testDir: 'e2e/visual',
  snapshotPathTemplate: '{testDir}/baseline/{arg}{ext}',
  outputDir: 'test-results/visual',
  // one server and one library shared by all tests: keep them in order
  workers: 1,
  fullyParallel: false,
  retries: process.env.CI ? 1 : 0,
  timeout: 60_000,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never', outputFolder: 'test-results/visual-report' }]] : 'list',
  expect: {
    toHaveScreenshot: {
      // small anti-aliasing noise is fine; a moved panel or a changed colour is not
      maxDiffPixelRatio: 0.002,
      threshold: 0.2,
      animations: 'disabled',
      caret: 'hide',
    },
  },
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    browserName: 'chromium',
    actionTimeout: 10_000,
    locale: 'en-US',
    timezoneId: 'UTC',
    launchOptions: process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {},
  },
  globalSetup: './e2e/visual/seed.ts',
  webServer: {
    command: 'node apps/server/dist/index.js',
    url: `http://127.0.0.1:${PORT}/api/health`,
    reuseExistingServer: false,
    timeout: 20_000,
    env: {
      NODARO_TOKEN: TOKEN,
      NODARO_DATA_DIR: DATA,
      NODARO_PORT: String(PORT),
      NODARO_WEB_DIR: 'apps/web/dist',
      NODARO_BACKUP_INTERVAL_HOURS: '0',
      NODARO_SHARE_PORT: '0',
    },
  },
})
