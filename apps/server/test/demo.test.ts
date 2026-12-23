import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import WebSocket from 'ws'
import { loadConfig } from '../src/config'
import { createApp, type App } from '../src/app'
import { RateLimit, demoAllows } from '../src/demo'

let app: App
let base: string
let dir: string

beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-demo-'))
  const web = path.join(dir, 'web')
  fs.mkdirSync(web)
  fs.writeFileSync(path.join(web, 'index.html'), '<!doctype html><title>Nodaro</title>')
  // a token and AI in the env are ignored in demo mode
  app = createApp(
    loadConfig({ NODARO_DEMO: '1', NODARO_TOKEN: 'real-token-0123456789abcdef', ANTHROPIC_API_KEY: 'sk-x', NODARO_TERMINAL: '1', NODARO_DATA_DIR: dir, NODARO_WEB_DIR: web, NODARO_UPDATE_CHECK: 'false' }),
    { backups: false },
  )
  await new Promise<void>((r) => app.server.listen(0, '127.0.0.1', () => r()))
  base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`
})

afterAll(async () => {
  await app.close()
  fs.rmSync(dir, { recursive: true, force: true })
})

describe('the public demo (demo.ts)', () => {
  it('switches off everything that saves, runs or reaches out', () => {
    const c = loadConfig({ NODARO_DEMO: 'yes', NODARO_TOKEN: 't', ANTHROPIC_API_KEY: 'k', NODARO_OLLAMA_URL: 'http://x', NODARO_TERMINAL: 'on', NODARO_SHARE_PORT: '8790' })
    expect(c).toMatchObject({ demo: true, anthropicApiKey: null, ollamaUrl: null, terminal: false, sharePort: 0, maxUploadBytes: 0, handwritingProvider: 'none' })
    expect(loadConfig({}).demo).toBe(false)
  })

  it('allows only reading the web app and the health check', () => {
    expect(demoAllows('GET', '/')).toBe(true)
    expect(demoAllows('GET', '/assets/index-abc.js')).toBe(true)
    expect(demoAllows('HEAD', '/api/health')).toBe(true)
    for (const [m, p] of [
      ['POST', '/'],
      ['GET', '/api/folders'],
      ['GET', '/api/export'],
      ['PUT', '/api/attachments/abc12345'],
      ['POST', '/api/import'],
      ['GET', '/mcp'],
      ['POST', '/mcp'],
      ['GET', '/s/abc'],
      ['GET', '/ca.crt'],
      ['GET', '/calendar/abcdefghijklmnop.ics'],
      ['GET', '/sync'],
      ['GET', '/terminal'],
    ])
      expect(demoAllows(m, p), `${m} ${p}`).toBe(false)
  })

  it('refuses writes and API calls on the server, even with the real token', async () => {
    const auth = { Authorization: 'Bearer real-token-0123456789abcdef' }
    const health = await fetch(`${base}/api/health`).then((r) => r.json())
    expect(health).toMatchObject({ ok: true, demo: true })
    expect((await fetch(`${base}/`)).status).toBe(200)
    for (const [method, p] of [
      ['GET', '/api/folders'],
      ['GET', '/api/machines'],
      ['POST', '/api/machines'],
      ['POST', '/api/import'],
      ['PUT', '/api/attachments/abcdef12'],
      ['POST', '/api/terminal/open'],
      ['POST', '/mcp'],
    ]) {
      const r = await fetch(`${base}${p}`, { method, headers: auth, body: method === 'GET' ? undefined : '{}' })
      expect(r.status, `${method} ${p}`).toBe(403)
    }
  })

  it('refuses the sync socket', async () => {
    const ws = new WebSocket(`${base.replace('http', 'ws')}/sync`)
    const result = await new Promise<string>((r) => {
      ws.on('open', () => r('open'))
      ws.on('error', () => r('refused'))
      ws.on('close', () => r('refused'))
    })
    expect(result).toBe('refused')
  })

  it('rate-limits each visitor', () => {
    let t = 0
    const l = new RateLimit(2, 1000, () => t)
    expect([l.allow('a'), l.allow('a'), l.allow('a'), l.allow('b')]).toEqual([true, true, false, true])
    t = 1000
    expect(l.allow('a')).toBe(true)
  })
})
