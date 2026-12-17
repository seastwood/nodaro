import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { Store } from '../src/store'
import { copyData } from '../src/copyData'

describe('copy-data', () => {
  it('copies a live server into a folder that runs, and tops it up', async () => {
    const data = fs.mkdtempSync(path.join(os.tmpdir(), 'rn-live-'))
    const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'rn-copy-')), 'data')
    const store = new Store(data)
    store.saveDocument('workspace', new Uint8Array([1, 2, 3]))
    fs.writeFileSync(path.join(store.blobDir, 'abc12345'), 'picture')
    // a timestamp with a fraction of a millisecond that rounds down (used to make the top-up copy it again)
    fs.utimesSync(path.join(store.blobDir, 'abc12345'), 1700000000.0004, 1700000000.0004)
    fs.mkdirSync(path.join(data, 'tls'))
    fs.writeFileSync(path.join(data, 'tls', 'key.pem'), 'secret', { mode: 0o600 })
    fs.mkdirSync(path.join(data, 'backups'))
    fs.writeFileSync(path.join(data, 'backups', 'big'), 'x')

    // while the server has it open
    const r = await copyData(data, out, { backupDir: path.join(data, 'backups') })
    expect(r.files).toBe(3)
    expect(fs.existsSync(path.join(out, 'backups'))).toBe(false)
    expect(fs.statSync(path.join(out, 'tls', 'key.pem')).mode & 0o777).toBe(0o600)
    const copy = new Store(out)
    expect(copy.loadDocument('workspace')).toEqual(new Uint8Array([1, 2, 3]))
    copy.db.close()

    // again: only what's new
    fs.writeFileSync(path.join(store.blobDir, 'def67890'), 'another')
    const again = await copyData(data, out)
    expect(again.files).toBe(2) // the database and the new attachment
    expect(again.skipped).toBe(2)

    // a file changed since (same size, newer) is copied again
    fs.writeFileSync(path.join(data, 'tls', 'key.pem'), 'SECRET')
    fs.utimesSync(path.join(data, 'tls', 'key.pem'), Date.now() / 1000 + 10, Date.now() / 1000 + 10)
    const changed = await copyData(data, out)
    expect(changed.files).toBe(2) // the database and the changed key
    expect(fs.readFileSync(path.join(out, 'tls', 'key.pem'), 'utf8')).toBe('SECRET')
    store.db.close()
    await expect(copyData(data, path.join(data, 'inside'))).rejects.toThrow(/outside/)
  })
})
