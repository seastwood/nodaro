import fs from 'node:fs'
import path from 'node:path'

/**
 * The app was called Reconnotes before it became Nodaro. An install from then keeps
 * working without changes: its RECON_* / RECONNOTES_* settings are read as NODARO_*
 * (a NODARO_* one wins), and its database file is renamed the first time it opens.
 * Imported first by index.ts, so every module sees the new names.
 */
export function adoptLegacyEnv(env: NodeJS.ProcessEnv = process.env): void {
  for (const [k, v] of Object.entries(env)) {
    const m = /^(?:RECONNOTES_|RECON_)(.+)$/.exec(k)
    if (m && v !== undefined && env[`NODARO_${m[1]}`] === undefined) env[`NODARO_${m[1]}`] = v
  }
}

/** The database file in a data folder (or a backup): nodaro.db, else the old reconnotes.db. */
export function dbFileIn(dir: string): string {
  const now = path.join(dir, 'nodaro.db')
  const old = path.join(dir, 'reconnotes.db')
  return !fs.existsSync(now) && fs.existsSync(old) ? old : now
}

/** Rename an old reconnotes.db (with its -wal and -shm) to nodaro.db, before it's opened. */
export function renameLegacyDb(dir: string): void {
  if (fs.existsSync(path.join(dir, 'nodaro.db')) || !fs.existsSync(path.join(dir, 'reconnotes.db'))) return
  for (const ext of ['-wal', '-shm', '']) {
    const from = path.join(dir, `reconnotes.db${ext}`)
    if (fs.existsSync(from)) fs.renameSync(from, path.join(dir, `nodaro.db${ext}`))
  }
}

/** Where an installed service is set up: the Nodaro names, then the Reconnotes ones. */
export const SERVICE_FILES = ['/etc/systemd/system/nodaro.service', '/etc/nodaro.env', '/etc/systemd/system/reconnotes.service', '/etc/reconnotes.env']
export const DEFAULT_DATA_DIRS = ['/var/lib/nodaro', '/var/lib/reconnotes']

adoptLegacyEnv()
