import { defineConfig } from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

/**
 * Startup time with a big library: ~1,000 notes in 20 folders, the built app
 * served by the real server, the CPU slowed 4× (about a phone). Fails when a
 * start takes longer than its budget (see e2e/startup/startup.spec.ts), and
 * writes the numbers to the CI job's summary.
 *
 *   npm run build && npm run e2e:startup
 */
export const PORT = 8814
export const TOKEN = 'startup-token-0123456789abcdef'
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-startup-'))

export default defineConfig({
  testDir: 'e2e/startup',
  outputDir: 'test-results/startup',
  workers: 1,
  retries: 0,
  timeout: 180_000,
  reporter: 'list',
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    browserName: 'chromium',
    locale: 'en-US',
    timezoneId: 'UTC',
    launchOptions: process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {},
  },
  globalSetup: './e2e/startup/seed.ts',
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
