import { Capacitor } from '@capacitor/core'
import { api } from './api'
import { isSyncConfigured } from './settings'
import { Store, useStore } from './store'

/**
 * The server updating itself (server: autoUpdate.ts, scripts/auto-update.sh).
 * Settings › Sync › Updates and the "Update ready" banner share this: the
 * status, Install / Roll back, and following an install until the server is
 * back on the new version.
 */

export type UpdateMode = 'off' | 'ask' | 'auto'

export interface UpdateResult {
  state: 'installing' | 'done' | 'failed' | 'rolled-back'
  action?: 'install' | 'rollback'
  from?: string | null
  to?: string | null
  message?: string
  at: number
}

export interface AutoUpdateStatus {
  mode: UpdateMode
  commit: string | null
  date: string | null
  latest: string | null
  behind: number | null
  /** CI on latest (cancelled: stopped because a newer commit was pushed) */
  ci: 'green' | 'pending' | 'failed' | 'cancelled' | 'none' | 'unknown'
  /** the newest commit that passed CI, which Install puts on (older servers leave it out) */
  target?: string | null
  targetBehind?: number
  checkedAt: number | null
  error: string | null
  ready: boolean
  helper: { installed: boolean; seenAt: number | null; previous: string | null }
  requested: { action: string; sha?: string; at: number } | null
  last: UpdateResult | null
  /** Install waits for these Automation runs to start up or save their work before the restart (null or left out: not waiting) */
  waitingFor?: string[] | null
  installCommand: string
  manualCommand: string
  /** room left on the server's disk; these three are left out by older servers */
  diskFreeMb?: number | null
  lowDisk?: boolean
  /** what the updater did lately, newest last */
  history?: string
  /** it runs in Docker: a newer image is the update (left out by older servers) */
  docker?: boolean
}

interface State {
  status: AutoUpdateStatus | null
  /** the server is too old to have /api/server/updates */
  unsupported: boolean
  error: string | null
  /** following an install or rollback: what we're waiting for */
  following: { action: 'install' | 'rollback'; from: string | null; since: number; asked?: number } | null
  /** the server runs another version than this page was loaded from: reload for it */
  reloadFor: string | null
}

/** What Install would put on: the newest newer commit that passed CI, and how many commits it brings. */
export function installable(s: AutoUpdateStatus | null): { sha: string; behind: number } | null {
  if (!s?.behind || !s.latest) return null
  if (s.target !== undefined) return s.target ? { sha: s.target, behind: s.targetBehind ?? s.behind } : null
  return s.ci === 'green' ? { sha: s.latest, behind: s.behind } : null
}

export const updates = new Store<State>({ status: null, unsupported: false, error: null, following: null, reloadFor: null })
export const useUpdates = () => useStore(updates, (s) => s)

/** the server version this page first saw (a later one means the app was updated under it) */
let loadedWith: string | null = null

export async function loadUpdates(refresh = false): Promise<AutoUpdateStatus | null> {
  if (!isSyncConfigured()) return null
  try {
    const s = await api<AutoUpdateStatus>('GET', `/api/server/updates${refresh ? '?refresh=1' : ''}`)
    loadedWith ??= s.commit
    const f = updates.get().following
    let following = f
    // the install finished (or went back): stop following
    // (times from the server's clock: when it wrote the request, and the helper's result)
    if (f?.asked && s.last && s.last.at >= f.asked - 2000 && s.last.state !== 'installing' && !s.requested) following = null
    if (f && Date.now() - f.since > 35 * 60_000) following = null
    // a web page can pick up the new version by reloading; the iPhone/iPad app carries its own
    const reloadFor = !Capacitor.isNativePlatform() && loadedWith && s.commit && s.commit !== loadedWith ? s.commit : null
    updates.set({ status: s, unsupported: false, error: null, following, reloadFor })
    return s
  } catch (e) {
    const msg = (e as Error).message
    // while the server restarts it doesn't answer: that's expected when following an install
    if (updates.get().following) return null
    updates.set(/not found|404/i.test(msg) ? { unsupported: true, error: null } : { error: msg })
    return null
  }
}

async function act(body: Record<string, unknown>) {
  const s = await api<AutoUpdateStatus>('POST', '/api/server/updates', body)
  const f = updates.get().following
  updates.set({ status: s, error: null, following: f && s.requested ? { ...f, asked: s.requested.at } : f })
  return s
}

export const setUpdateMode = (mode: UpdateMode) => act({ action: 'mode', mode })

/** now: don't wait for Automation runs that are just starting or saving their work */
export async function installUpdate(now = false) {
  const from = updates.get().status?.commit ?? null
  updates.set({ following: { action: 'install', from, since: Date.now() } })
  try {
    const s = await act({ action: 'install', ...(now ? { now: true } : {}) })
    // waiting for a run to start up or save its work: nothing to follow yet (the 15-minute look and the Settings page show it)
    if (s.waitingFor?.length) updates.set({ following: null })
  } catch (e) {
    updates.set({ following: null })
    throw e
  }
}

export async function rollBackUpdate() {
  const from = updates.get().status?.commit ?? null
  updates.set({ following: { action: 'rollback', from, since: Date.now() } })
  try {
    await act({ action: 'rollback' })
  } catch (e) {
    updates.set({ following: null })
    throw e
  }
}

let started = false
/** Look now and then (every 15 minutes, every 4 seconds while an install runs, and when the app comes back). */
export function startUpdateWatch() {
  if (started) return
  started = true
  let last = 0
  const look = () => {
    const following = updates.get().following
    const waiting = Boolean(updates.get().status?.waitingFor?.length)
    if (!following && Date.now() - last < (waiting ? 30_000 : 15 * 60_000)) return
    last = Date.now()
    void loadUpdates()
  }
  setTimeout(() => void loadUpdates().then(() => (last = Date.now())), 5000)
  setInterval(look, 4000)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && Date.now() - last > 60_000) {
      last = Date.now()
      void loadUpdates()
    }
  })
}

/** "the Calendar run" / "2 Automation runs (A, B)" */
export function runsText(names: string[]): string {
  return names.length === 1 ? `the “${names[0]}” run` : `${names.length} Automation runs (${names.join(', ')})`
}

export const diskText = (s: AutoUpdateStatus) =>
  `The server’s disk is almost full (${s.diskFreeMb! < 1000 ? `${s.diskFreeMb} MB` : `${(s.diskFreeMb! / 1024).toFixed(1)} GB`} free). Free some space, or saving and updating may fail.`

export const short = (sha: string | null | undefined) => (sha ? sha.slice(0, 7) : '')
