import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { dayLabel } from '@nodaro/core'
import { loadConfig } from '../src/config'
import { createApp, type App } from '../src/app'
import { planTitle } from '../src/aiPlans'
import { isTimeZone } from '../src/timeZone'

const TOKEN = 'test-token-0123456789abcdef'
const before = process.env.TZ
let app: App
let dir: string

const start = () => createApp(loadConfig({ NODARO_TOKEN: TOKEN, NODARO_DATA_DIR: dir, NODARO_AUTO_HANDWRITING: 'false' }), { backups: false })
const listen = async () => {
  await new Promise<void>((r) => app.server.listen(0, '127.0.0.1', () => r()))
  return `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`
}

beforeAll(() => {
  delete process.env.TZ
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-zone-'))
  app = start()
})

afterAll(async () => {
  await app.close()
  fs.rmSync(dir, { recursive: true, force: true })
  if (before === undefined) delete process.env.TZ
  else process.env.TZ = before
})

describe('your time zone', () => {
  const at = Date.UTC(2026, 11, 26, 16, 24)
  const night = Date.UTC(2026, 11, 27, 3)

  it('is used for the times the server writes, once the app has said it', async () => {
    const base = await listen()
    const get = (q: string, token = TOKEN) => fetch(`${base}/api/jobs${q}`, { headers: { Authorization: `Bearer ${token}` } })
    expect((await get('?tz=America%2FChicago')).status).toBe(200)
    expect(planTitle(at)).toBe('Plan · Sat 26 Dec 2026, 10:24')
    // 9 in the evening there: still the 26th
    expect(dayLabel(night)).toContain('26')
    // nonsense, or someone without the token, changes nothing
    await get('?tz=Nowhere%2FElse')
    await get('')
    expect((await get('?tz=Asia%2FTokyo', 'wrong')).status).toBe(401)
    expect(planTitle(at)).toContain('10:24')
    // from the list's long poll too (a change of time zone while the app is open)
    await fetch(`${base}/api/jobs/changes?since=-1&tz=Europe%2FParis`, { headers: { Authorization: `Bearer ${TOKEN}` } })
    expect(planTitle(at)).toContain('17:24')
  })

  it('is remembered after a restart, but gives way to a TZ of the server’s own', async () => {
    await app.close()
    process.env.TZ = 'Asia/Tokyo'
    app = start()
    expect(planTitle(at)).toContain('01:24')
    await app.close()
    delete process.env.TZ
    app = start()
    expect(planTitle(at)).toContain('17:24')
  })

  it('takes only names of time zones', () => {
    expect(isTimeZone('America/Argentina/Buenos_Aires')).toBe(true)
    expect(isTimeZone('Etc/GMT+6')).toBe(true)
    for (const z of ['+06:00', '', 'x'.repeat(80), ':/etc/passwd', null, 6]) expect(isTimeZone(z)).toBe(false)
  })
})
