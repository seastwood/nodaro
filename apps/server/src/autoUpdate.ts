import fs from 'node:fs'
import path from 'node:path'
import { log } from './log'
import { BUILD, type UpdateCheck, type UpdateStatus } from './updates'

/**
 * The server updates itself
 * =========================
 *
 * Settings › Updates: Off / Ask me (the default) / Automatically.
 *
 * The server runs as its own user and can't touch its code in /opt/nodaro, so a
 * small root helper does the work (scripts/auto-update.sh, installed once with
 * `sudo bash scripts/install-autoupdate.sh`). They talk through files in
 * `<data dir>/updates/`:
 *
 *   request.json  written here: {"action":"install","sha":"…"} or {"action":"rollback"}.
 *                 A systemd path unit starts the helper as soon as it appears.
 *   agent.json    written by the helper every few minutes: it's installed and alive.
 *   result.json   written by the helper: installing / done / failed / rolled back.
 *   last.log      the helper's output from its last install.
 *
 * The helper only ever installs commits that are on origin/main, keeps the build
 * before for rolling back, and goes back to it by itself when the new one doesn't
 * answer its health check.
 *
 * Here: every 10 minutes (Ask me / Automatically) it asks GitHub whether main is
 * newer and whether CI on that commit is green. With Automatically, it then asks
 * the helper to install it. A commit that was rolled back isn't tried again by
 * itself.
 */

export type UpdateMode = 'off' | 'ask' | 'auto'
export type CiState = 'green' | 'pending' | 'failed' | 'none' | 'unknown'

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
  /** what runs now */
  commit: string | null
  date: string | null
  /** the newest commit on main, how far behind, and its CI */
  latest: string | null
  behind: number | null
  ci: CiState
  checkedAt: number | null
  error: string | null
  /** a newer, green commit the helper can install now */
  ready: boolean
  helper: { installed: boolean; seenAt: number | null; previous: string | null }
  /** an install or rollback asked for and not yet picked up */
  requested: { action: string; sha?: string; at: number } | null
  last: UpdateResult | null
  installCommand: string
  manualCommand: string
}

const MIN = 60_000
/** the helper's timer runs every 5 minutes: not heard from in 15, it's gone */
const HELPER_STALE = 15 * MIN

const SHA = /^[0-9a-f]{7,40}$/

export class AutoUpdater {
  readonly dir: string
  private ci: { sha: string; state: CiState; at: number } | null = null
  private timer: NodeJS.Timeout | null = null
  private ticking: Promise<void> | null = null

  constructor(
    private ctx: {
      dataDir: string
      check: UpdateCheck
      settings: { get: () => UpdateMode | null; set: (m: UpdateMode) => void }
      build?: typeof BUILD
      fetchFn?: typeof fetch
      githubToken?: string | null
      now?: () => number
    },
  ) {
    this.dir = path.join(ctx.dataDir, 'updates')
  }

  private get now() {
    return this.ctx.now?.() ?? Date.now()
  }
  private get build() {
    return this.ctx.build ?? BUILD
  }

  mode(): UpdateMode {
    const m = this.ctx.settings.get()
    return m === 'off' || m === 'auto' ? m : 'ask'
  }

  setMode(m: UpdateMode) {
    if (m !== 'off' && m !== 'ask' && m !== 'auto') throw new Error('off, ask or auto')
    this.ctx.settings.set(m)
    if (m === 'auto') void this.tick()
  }

  start(everyMs = 10 * MIN) {
    this.timer = setInterval(() => void this.tick(), everyMs)
    this.timer.unref?.()
    setTimeout(() => void this.tick(), 30_000).unref?.()
  }

  close() {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }

  private read<T>(name: string): T | null {
    try {
      return JSON.parse(fs.readFileSync(path.join(this.dir, name), 'utf8')) as T
    } catch {
      return null
    }
  }

  private write(name: string, value: unknown) {
    fs.mkdirSync(this.dir, { recursive: true })
    const tmp = path.join(this.dir, `.${name}.${process.pid}.tmp`)
    fs.writeFileSync(tmp, JSON.stringify(value))
    fs.renameSync(tmp, path.join(this.dir, name))
  }

  helper() {
    const a = this.read<{ at?: number; previous?: string | null }>('agent.json')
    const seenAt = typeof a?.at === 'number' ? (a.at < 1e12 ? a.at * 1000 : a.at) : null
    return { installed: seenAt !== null && this.now - seenAt < HELPER_STALE, seenAt, previous: a?.previous && SHA.test(a.previous) ? a.previous : null }
  }

  last(): UpdateResult | null {
    const r = this.read<UpdateResult>('result.json')
    if (!r || typeof r.state !== 'string') return null
    return { ...r, at: r.at < 1e12 ? r.at * 1000 : r.at }
  }

  requested() {
    const r = this.read<{ action: string; sha?: string; at: number }>('request.json')
    return r && typeof r.action === 'string' ? r : null
  }

  /** Is CI on this commit green? (GitHub's check runs; kept 5 minutes, for good once it's settled) */
  async ciOf(sha: string): Promise<CiState> {
    const repo = this.build.repo
    if (!repo) return 'unknown'
    if (this.ci?.sha === sha && (this.ci.state === 'green' || this.ci.state === 'failed' || this.now - this.ci.at < 5 * MIN)) return this.ci.state
    let state: CiState
    try {
      const res = await (this.ctx.fetchFn ?? fetch)(`https://api.github.com/repos/${repo}/commits/${sha}/check-runs?per_page=100`, {
        headers: {
          Accept: 'application/vnd.github+json',
          'User-Agent': 'nodaro-server',
          ...(this.ctx.githubToken ? { Authorization: `Bearer ${this.ctx.githubToken}` } : {}),
        },
        signal: AbortSignal.timeout(8_000),
      })
      if (!res.ok) throw new Error(`GitHub answered ${res.status}`)
      state = ciState(((await res.json()) as { check_runs?: CheckRun[] }).check_runs ?? [])
    } catch (e) {
      log.warn(`update CI check: ${(e as Error).message}`)
      return 'unknown'
    }
    this.ci = { sha, state, at: this.now }
    return state
  }

  async status(refresh = false): Promise<AutoUpdateStatus> {
    const mode = this.mode()
    const u: UpdateStatus = await this.ctx.check.status(refresh)
    const ci = u.latest && u.behind ? await this.ciOf(u.latest) : 'none'
    const helper = this.helper()
    const last = this.last()
    return {
      mode,
      commit: u.commit,
      date: u.date,
      latest: u.latest,
      behind: u.behind,
      ci,
      checkedAt: u.checkedAt,
      error: u.error,
      ready: Boolean(u.behind && u.latest && ci === 'green' && helper.installed),
      helper,
      requested: this.requested(),
      last,
      installCommand: `sudo bash ${codeDir()}/scripts/install-autoupdate.sh`,
      manualCommand: u.command,
    }
  }

  /** Ask the helper to install the newest green commit of main (Install, or Automatically). */
  async install(): Promise<AutoUpdateStatus> {
    const s = await this.status(true)
    if (!s.helper.installed) throw new Error(`The updater isn’t installed on the server yet. Run once: ${s.installCommand}`)
    if (!s.behind || !s.latest) throw new Error('The server already runs the newest version.')
    if (s.ci !== 'green') throw new Error(s.ci === 'failed' ? 'CI failed on the newest commit, so it isn’t installed.' : 'CI hasn’t finished on the newest commit yet.')
    this.write('request.json', { action: 'install', sha: s.latest, at: this.now })
    log.info(`update: asked the helper to install ${s.latest.slice(0, 7)}`)
    return { ...s, requested: this.requested() }
  }

  /** Ask the helper to go back to the build before. */
  async rollBack(): Promise<AutoUpdateStatus> {
    const h = this.helper()
    if (!h.installed) throw new Error('The updater isn’t installed on the server yet.')
    if (!h.previous) throw new Error('There’s no earlier build kept to go back to.')
    this.write('request.json', { action: 'rollback', at: this.now })
    log.info(`update: asked the helper to roll back to ${h.previous.slice(0, 7)}`)
    return this.status()
  }

  /** Automatically: install a newer main once CI on it is green. */
  tick(): Promise<void> {
    this.ticking ??= this.step()
      .catch((e) => log.warn(`update: ${(e as Error).message}`))
      .finally(() => (this.ticking = null))
    return this.ticking
  }

  private async step() {
    const mode = this.mode()
    if (mode === 'off') return
    const s = await this.status(true)
    if (mode !== 'auto' || !s.ready || !s.latest || s.requested) return
    if (s.last?.state === 'installing' && this.now - s.last.at < 30 * MIN) return
    // tried and it didn't come up: not again by itself (Install still can)
    if ((s.last?.state === 'rolled-back' || s.last?.state === 'failed') && s.last.to === s.latest) return
    await this.install()
  }
}

/** where this server's code is (…/apps/server/dist/index.js → …), for the install command */
function codeDir(): string {
  const main = process.argv[1]
  if (main && /[\\/]apps[\\/]server[\\/]dist[\\/][^\\/]+$/.test(main)) {
    const dir = path.resolve(main, '../../../..')
    if (fs.existsSync(path.join(dir, 'scripts', 'install-autoupdate.sh'))) return dir
  }
  return '/opt/nodaro'
}

interface CheckRun {
  status: string
  conclusion: string | null
}

/** All check runs finished and none failed: green. */
export function ciState(runs: CheckRun[]): CiState {
  if (!runs.length) return 'none'
  if (runs.some((r) => r.status === 'completed' && !['success', 'skipped', 'neutral'].includes(r.conclusion ?? ''))) return 'failed'
  if (runs.some((r) => r.status !== 'completed')) return 'pending'
  return 'green'
}
