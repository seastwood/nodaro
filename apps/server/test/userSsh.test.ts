import { spawnSync } from 'node:child_process'
import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SERVER_PATH, UserSsh } from '../src/userSsh'

/** A stand-in ssh2 client: each exec gives a stream that ends only when told. */
function fakeClient() {
  const streams: (EventEmitter & { stderr: EventEmitter; end: () => void; close: () => void })[] = []
  const client = {
    ended: false,
    end() {
      client.ended = true
      // the connection going away closes what runs on it
      for (const s of streams) s.emit('close', null)
    },
    exec(_cmd: string, a: unknown, b?: unknown) {
      const cb = (typeof a === 'function' ? a : b) as (err: Error | null, s: unknown) => void
      const s = Object.assign(new EventEmitter(), { stderr: new EventEmitter(), end: () => {}, close: () => s.emit('close', null) })
      streams.push(s)
      cb(null, s)
    },
  }
  return { client, streams }
}

afterEach(() => vi.useRealTimers())

describe('UserSsh', () => {
  it('keeps the connection while a long command runs on it (an automation’s run), and closes it once idle', async () => {
    vi.useFakeTimers()
    const { client, streams } = fakeClient()
    const u = new UserSsh(() => ({ host: 'x', port: 22, username: 'u' }) as never)
    const conn = Promise.resolve({ client, sftp: null })
    Object.assign(u, { conn, connect: () => conn })
    const run = u.exec('a long run', { timeoutMs: 60 * 60_000 })
    await vi.advanceTimersByTimeAsync(0)
    await vi.advanceTimersByTimeAsync(20 * 60_000)
    expect(client.ended).toBe(false)
    streams[0].emit('close', 0)
    expect((await run).code).toBe(0)
    await vi.advanceTimersByTimeAsync(6 * 60_000)
    expect(client.ended).toBe(true)
  })

  it('tells a dropped connection from a command that ended or was killed', async () => {
    const { client, streams } = fakeClient()
    const u = new UserSsh(() => ({ host: 'x', port: 22, username: 'u' }) as never)
    const conn = Promise.resolve({ client, sftp: null })
    Object.assign(u, { conn, connect: () => conn })
    const go = async (...close: unknown[]) => {
      const r = u.exec('x')
      await new Promise((f) => setTimeout(f, 0))
      streams.at(-1)!.emit('close', ...close)
      return r
    }
    expect(await go(3)).toEqual({ code: 3, stdout: '', stderr: '' })
    expect((await go(null, 'SIGTERM')).lost).toBeUndefined()
    expect(await go(undefined)).toEqual({ code: 1, stdout: '', stderr: '', lost: true })
    u.close()
  })
})

describe('Claude on the server', () => {
  it('is found even when a ~/.bash_profile keeps ~/.profile from being read', () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'rn-home-'))
    try {
      fs.mkdirSync(path.join(home, '.local/bin'), { recursive: true })
      fs.writeFileSync(path.join(home, '.local/bin/claude'), '#!/bin/sh\n', { mode: 0o755 })
      fs.writeFileSync(path.join(home, '.bash_profile'), '')
      const r = spawnSync('bash', ['-lc', `${SERVER_PATH}command -v claude`], { env: { HOME: home, PATH: '/usr/bin:/bin' }, encoding: 'utf8' })
      expect(r.stdout.trim()).toBe(path.join(home, '.local/bin/claude'))
    } finally {
      fs.rmSync(home, { recursive: true, force: true })
    }
  })
})
