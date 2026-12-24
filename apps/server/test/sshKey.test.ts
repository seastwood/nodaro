import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import ssh2 from 'ssh2'
import { Machines } from '../src/machines'
import { newSshKey, sshKeyWorks } from '../src/sshKey'

afterEach(() => vi.restoreAllMocks())

it('makes a key again when ssh2 made one that can’t be read', () => {
  const good = newSshKey('nodaro-workspace')
  const make = vi.spyOn(ssh2.utils, 'generateKeyPairSync')
  make.mockReturnValueOnce({ private: good.private.replace(/\n[^-]{20}/, '\n'), public: 'ssh-ed25519 AAAA' } as never).mockReturnValueOnce(good as never)
  expect(newSshKey('nodaro-workspace')).toBe(good)
  expect(make).toHaveBeenCalledTimes(2)
  expect(good.public).toMatch(/^ssh-ed25519 \S+ nodaro-workspace/)
})

it('replaces a saved machines key that can’t be read, and keeps a good one', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-key-'))
  try {
    const at = path.join(dir, 'machines', 'id_ed25519')
    fs.mkdirSync(path.dirname(at))
    fs.writeFileSync(at, 'not a key')
    fs.writeFileSync(`${at}.pub`, 'ssh-ed25519 AAAA')
    const store = { getSetting: () => null, setSetting: () => {} } as never
    const machines = new Machines({ store, dataDir: dir, localPort: 1, localHost: '127.0.0.1', inUse: () => false } as never)
    const { line } = machines.publicKey()
    expect(line).not.toBe('ssh-ed25519 AAAA')
    expect(sshKeyWorks({ private: fs.readFileSync(at), public: line })).toBe(true)
    expect(machines.publicKey().line).toBe(line)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
