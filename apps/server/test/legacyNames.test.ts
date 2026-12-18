import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { adoptLegacyEnv, dbFileIn, renameLegacyDb } from '../src/legacyNames'
import { Store } from '../src/store'

describe('names from before the rename (Reconnotes → Nodaro)', () => {
  it('reads RECON_* and RECONNOTES_* settings as NODARO_*, a NODARO_* one winning', () => {
    const env: NodeJS.ProcessEnv = { RECON_TOKEN: 'old', RECON_PORT: '9000', NODARO_PORT: '8787', RECONNOTES_URL: 'http://x' }
    adoptLegacyEnv(env)
    expect(env.NODARO_TOKEN).toBe('old')
    expect(env.NODARO_PORT).toBe('8787')
    expect(env.NODARO_URL).toBe('http://x')
  })

  it('renames reconnotes.db to nodaro.db as the store opens, keeping the data', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-legacy-'))
    const old = new Store(dir)
    old.db.exec('CREATE TABLE kept (v TEXT); INSERT INTO kept VALUES (\'hello\')')
    old.db.close()
    fs.renameSync(path.join(dir, 'nodaro.db'), path.join(dir, 'reconnotes.db'))
    for (const ext of ['-wal', '-shm']) if (fs.existsSync(path.join(dir, `nodaro.db${ext}`))) fs.renameSync(path.join(dir, `nodaro.db${ext}`), path.join(dir, `reconnotes.db${ext}`))
    expect(dbFileIn(dir)).toBe(path.join(dir, 'reconnotes.db'))

    const s = new Store(dir)
    expect(fs.existsSync(path.join(dir, 'reconnotes.db'))).toBe(false)
    expect(s.db.prepare('SELECT v FROM kept').get()).toEqual({ v: 'hello' })
    expect(dbFileIn(dir)).toBe(path.join(dir, 'nodaro.db'))
    s.db.close()
    renameLegacyDb(dir) // nothing to do now
    fs.rmSync(dir, { recursive: true, force: true })
  })
})
