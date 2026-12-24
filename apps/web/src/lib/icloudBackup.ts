import { Capacitor, registerPlugin } from '@capacitor/core'
import { listNotes } from '@nodaro/core'
import { settings } from './settings'
import { safeLocalGet, safeLocalSet, Store } from './store'
import { sync } from './sync'
import { showActionToast, showToast } from './toast'

/**
 * Tier 1: daily backups to iCloud Drive
 * =====================================
 *
 * In the iPhone/iPad app, with no server needed: once a day, while the app is open,
 * the "Export everything" zip (exportLocal.ts: Markdown plus an exact copy) is saved to
 * the app's iCloud Drive folder (Files › iCloud Drive › Nodaro › Backups) by the
 * native ICloudBackup plugin (ios/App/App/SceneDelegate.swift). The newest KEEP stay.
 * On a new device signed in to the same Apple account, "Restore from iCloud" merges one
 * back in (importLocal.ts restoreExact: nothing is duplicated).
 */

interface ICloudBackupPlugin {
  status(): Promise<{ available: boolean; reason?: 'signed-out' | 'no-container' }>
  begin(o: { name: string }): Promise<void>
  append(o: { data: string }): Promise<void>
  finish(o: { keep: number }): Promise<{ name: string; size: number }>
  list(): Promise<{ backups: ICloudBackup[] }>
  fetch(o: { name: string }): Promise<{ path: string }>
}
export interface ICloudBackup {
  name: string
  size: number
  /** ms */
  modified: number
  /** on this device already (otherwise it's downloaded first) */
  downloaded: boolean
}

const Native = registerPlugin<ICloudBackupPlugin>('ICloudBackup')
/** In the iOS app with the plugin built in (an app built before it hasn't). */
export const icloudBackupBuiltIn = () => Capacitor.getPlatform() === 'ios' && Capacitor.isPluginAvailable('ICloudBackup')

/** How many daily backups are kept in iCloud Drive. */
export const KEEP = 14
const DAY = 24 * 60 * 60 * 1000
/** a day's backup is due this long after the last (a little under a day, so it doesn't drift later each day) */
const DUE_AFTER = DAY - 2 * 60 * 60 * 1000
/** bytes per call to the plugin (sent as base64) */
const CHUNK = 512 * 1024
const LAST = 'nodaro.icloudBackupAt'

export type IcloudState = {
  /** null: not known yet */
  available: boolean | null
  reason?: 'signed-out' | 'no-container' | 'not-built'
  /** when the last backup was saved from this device (ms), 0: never */
  last: number
  busy: 'backup' | 'restore' | null
  /** what's happening, or the last error */
  message: string | null
}
export const icloud = new Store<IcloudState>({ available: null, last: safeLocalGet<number>(LAST, 0), busy: null, message: null })
const set = (p: Partial<IcloudState>) => icloud.set(p)

/** Is iCloud Drive there for the app? (Remembered in `icloud`.) */
export async function checkIcloud(): Promise<boolean> {
  if (!icloudBackupBuiltIn()) {
    set({ available: false, reason: 'not-built' })
    return false
  }
  try {
    const s = await Native.status()
    set({ available: s.available, reason: s.reason })
    return s.available
  } catch {
    set({ available: false, reason: 'no-container' })
    return false
  }
}

/** A blob as base64 (without reading it all into a string at once). */
function base64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve(String(r.result).slice(String(r.result).indexOf(',') + 1))
    r.onerror = () => reject(r.error ?? new Error('Couldn’t read the backup'))
    r.readAsDataURL(blob)
  })
}

const nameFor = (d = new Date()) => {
  const p = (n: number) => String(n).padStart(2, '0')
  return `Nodaro ${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}.zip`
}

/** Save a backup to iCloud Drive now (today's replaces an earlier one from today). */
export async function backupNow(): Promise<boolean> {
  if (icloud.get().busy) return false
  if (!(await checkIcloud())) {
    set({ message: 'iCloud Drive isn’t available. Check you’re signed in to iCloud with iCloud Drive on for Nodaro (Settings › your name › iCloud).' })
    return false
  }
  set({ busy: 'backup', message: 'Backing up to iCloud Drive…' })
  try {
    // loaded only for a backup: it brings in the editor's document code
    const { exportAllLocal } = await import('./exportLocal')
    const r = await exportAllLocal((n, total) => set({ message: `Backing up ${n} of ${total} notes…` }))
    await Native.begin({ name: nameFor() })
    for (let at = 0; at < r.zip.size; at += CHUNK) await Native.append({ data: await base64(r.zip.slice(at, at + CHUNK)) })
    await Native.finish({ keep: KEEP })
    const now = Date.now()
    safeLocalSet(LAST, now)
    set({ busy: null, last: now, message: r.missing ? `Backed up. ${r.missing} picture${r.missing > 1 ? 's or files weren’t' : ' or file wasn’t'} on this device, so not in it.` : null })
    return true
  } catch (e) {
    set({ busy: null, message: `Couldn’t back up to iCloud: ${(e as Error).message}` })
    return false
  }
}

/** The backups in iCloud Drive, newest first. */
export async function listBackups(): Promise<ICloudBackup[]> {
  if (!(await checkIcloud())) return []
  return (await Native.list()).backups
}

/** Restore a backup from iCloud Drive into what's here (merging). Returns how many notes it held. */
export async function restoreFromIcloud(name: string): Promise<number> {
  set({ busy: 'restore', message: 'Getting the backup from iCloud…' })
  try {
    const { path } = await Native.fetch({ name })
    const res = await fetch(Capacitor.convertFileSrc(path))
    if (!res.ok) throw new Error('Couldn’t open the downloaded backup')
    set({ message: 'Restoring…' })
    // the restore code (importLocal brings in the editor's node types) loads only for a restore
    const { readZip, restoreExact, exactCopyIn } = await import('./importLocal')
    const entries = await readZip(await res.blob())
    if (exactCopyIn(entries) === null) throw new Error('That isn’t a Nodaro backup.')
    const ids = await restoreExact(entries)
    set({ busy: null, message: `Restored ${ids.length} note${ids.length === 1 ? '' : 's'} from ${name.replace(/\.zip$/, '')}.` })
    return ids.length
  } catch (e) {
    set({ busy: null, message: `Couldn’t restore: ${(e as Error).message}` })
    throw e
  }
}

/** Back up if it's on and a day has gone by. */
async function backupIfDue() {
  if (!settings.get().icloudBackup || icloud.get().busy || document.visibilityState !== 'visible') return
  if (Date.now() - icloud.get().last < DUE_AFTER) return
  await backupNow()
}

let started = false
/**
 * In the iOS app: the daily backup (checked a little after start, on coming back to the app, and
 * hourly while it's open), and on a device with no notes yet, an offer to restore from iCloud.
 */
export function startIcloudBackup() {
  if (started || !icloudBackupBuiltIn()) return
  started = true
  setTimeout(() => {
    void checkIcloud().then(async (ok) => {
      if (!ok) return
      await offerRestore()
      void backupIfDue()
    })
  }, 20_000)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') setTimeout(() => void backupIfDue(), 5_000)
  })
  setInterval(() => void backupIfDue(), 60 * 60 * 1000)
}

const OFFERED = 'nodaro.icloudRestoreOffered'
/** A new device (no notes, no server): if there are backups in iCloud, offer the newest, once. */
async function offerRestore() {
  if (safeLocalGet<boolean>(OFFERED, false)) return
  const s = settings.get()
  if (s.serverUrl && s.token) return
  await sync.workspace.loaded
  if (listNotes(sync.workspace.doc).some((n) => !n.trashedAt)) return
  const newest = (await listBackups())[0]
  if (!newest) return
  safeLocalSet(OFFERED, true)
  showActionToast(`There’s a Nodaro backup in iCloud Drive from ${new Date(newest.modified).toLocaleDateString()}`, 'Restore', () => {
    void restoreFromIcloud(newest.name).then(
      (n) => {
        showToast(`Restored ${n} note${n === 1 ? '' : 's'} from iCloud`)
        settings.set({ icloudBackup: true })
      },
      () => showToast(icloud.get().message ?? 'Couldn’t restore'),
    )
  })
}
