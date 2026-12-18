import fs from 'node:fs'
import path from 'node:path'
import { dbFileIn } from './legacyNames'
import Database from 'better-sqlite3'

/**
 * Moving the whole server (nodaro-server copy-data <folder>)
 * ===============================================================
 *
 * Everything the server keeps is its data folder: one SQLite database, the
 * attachments (`blobs/`), certificates, the terminal's keys and so on. To move
 * to another machine – or keep a ready-to-run copy on a NAS – this writes a
 * complete data folder somewhere else, safely while the server runs:
 *
 * - the database through SQLite's backup API (a consistent copy, even mid-edit;
 *   copying nodaro.db by hand while it runs can catch it half-written)
 * - attachments never change, so only new ones are copied (run it again and
 *   it just tops up)
 * - backups/ and tools/ are left out (backups are copies already; tools are
 *   downloaded again)
 *
 * Point NODARO_DATA_DIR at the copy (or copy it to /var/lib/nodaro) on the
 * new machine and start the server: every note, setting, share and device
 * login is there. Keep the live data folder on a local disk – SQLite on a
 * network share (NFS/SMB) can corrupt; the NAS is the place for copies.
 */

const SKIP = new Set(['backups', 'tools', 'nodaro.db', 'nodaro.db-wal', 'nodaro.db-shm', 'nodaro.db-journal', 'reconnotes.db', 'reconnotes.db-wal', 'reconnotes.db-shm'])

const MTIME_SLACK_MS = 2000

export interface CopyResult {
  dir: string
  files: number
  skipped: number
  bytes: number
}

export async function copyData(dataDir: string, target: string, opts: { backupDir?: string } = {}): Promise<CopyResult> {
  const from = path.resolve(dataDir)
  const to = path.resolve(target)
  if (to === from || to.startsWith(from + path.sep)) throw new Error(`Copy to a folder outside the data folder (${from}).`)
  const db = dbFileIn(from)
  if (!fs.existsSync(db)) throw new Error(`No database in ${from} – is NODARO_DATA_DIR right?`)
  fs.mkdirSync(to, { recursive: true })
  const res: CopyResult = { dir: to, files: 0, skipped: 0, bytes: 0 }

  // the database: a consistent copy, written beside and then put in place (a copy cut short never looks whole)
  const src = new Database(db, { readonly: true, fileMustExist: true })
  const tmp = path.join(to, 'nodaro.db.copying')
  try {
    await src.backup(tmp)
  } finally {
    src.close()
  }
  const check = new Database(tmp, { readonly: true })
  try {
    const ok = (check.pragma('quick_check', { simple: true }) as string) === 'ok'
    if (!ok) throw new Error('The copied database failed its check – nothing was replaced. Try again.')
  } finally {
    check.close()
  }
  for (const f of ['nodaro.db-wal', 'nodaro.db-shm']) fs.rmSync(path.join(to, f), { force: true })
  fs.renameSync(tmp, path.join(to, 'nodaro.db'))
  res.files++
  res.bytes += fs.statSync(path.join(to, 'nodaro.db')).size

  // everything else: new or changed files only
  const backupDir = opts.backupDir ? path.resolve(opts.backupDir) : null
  const walk = (rel: string) => {
    for (const e of fs.readdirSync(path.join(from, rel), { withFileTypes: true })) {
      const r = path.join(rel, e.name)
      if (!rel && SKIP.has(e.name)) continue
      const abs = path.join(from, r)
      if (backupDir && (abs === backupDir || abs.startsWith(backupDir + path.sep))) continue
      const out = path.join(to, r)
      if (e.isDirectory()) {
        fs.mkdirSync(out, { recursive: true })
        walk(r)
      } else if (e.isFile()) {
        const st = fs.statSync(abs)
        const there = fs.statSync(out, { throwIfNoEntry: false })
        // same size and not older (allowing for timestamps rounded to the ms here, or to 2 s on FAT/SMB shares)
        if (there && there.size === st.size && there.mtimeMs + MTIME_SLACK_MS >= st.mtimeMs) {
          res.skipped++
          continue
        }
        fs.copyFileSync(abs, out)
        // keys stay private (the terminal's, TLS)
        fs.chmodSync(out, st.mode & 0o777)
        fs.utimesSync(out, st.atimeMs / 1000, st.mtimeMs / 1000)
        res.files++
        res.bytes += st.size
      }
    }
  }
  walk('')
  return res
}
