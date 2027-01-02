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
 *   busy          touched here every 5 seconds while an install is under way and a run is starting or
 *                 wrapping up: the helper restarts the server once it's gone or old.
 *
 * What the helper did across runs, with the server's log when it had to repair it, is in the code's
 * `.git/nodaro-history.log` (only root writes there; Settings shows its end).
 *
 * The helper only ever installs commits that are on origin/main, keeps the build
 * before for rolling back, and goes back to it by itself when the new one doesn't
 * answer its health check.
 *
 * Here: every 10 minutes (Ask me / Automatically) it asks GitHub whether main is
 * newer and which of the newer commits passed CI. It installs the newest one that
 * did, not only the very newest: CI stops a commit's run when a newer push comes
 * (cancel-in-progress), and AI to-dos push every few minutes, so the newest commit
 * is often still being tested. With Automatically, it asks the helper to install
 * it. A commit that was rolled back isn't tried again by itself.
 *
 * Installing restarts Nodaro. Automation runs go on through that: each is in a
 * session of its own on its computer, and Nodaro picks it up again
 * (Automations.pickUp). Only a run that is just starting (its session isn't up
 * yet) or wrapping up (committing, keeping its output) could be spoiled, so
 * Install (and Automatically) waits for those moments: it looks every 5 seconds
 * and asks the helper once there are none. While it waits and until the restart,
 * no new run starts (holding()). "Install now" doesn't wait. A run that wraps up
 * while the helper builds is waited for too (the busy file), and at the restart
 * itself the server still gives it a little time (index.ts).
 *
 * AI to-dos push a commit each, so while runs are going Automatically installs at
 * most every 30 minutes, not after every to-do. Install does it right away.
 */

export type UpdateMode = 'off' | 'ask' | 'auto'
/** cancelled: CI was stopped (a newer push came), so it says nothing about the commit */
export type CiState = 'green' | 'pending' | 'failed' | 'cancelled' | 'none' | 'unknown'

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
  /** the newest commit newer than this server that passed CI (may be older than latest), and how many commits it brings */
  target: string | null
  targetBehind: number
  checkedAt: number | null
  error: string | null
  /** target is there and the helper can install it now */
  ready: boolean
  helper: { installed: boolean; seenAt: number | null; previous: string | null }
  /** an install or rollback asked for and not yet picked up */
  requested: { action: string; sha?: string; at: number } | null
  last: UpdateResult | null
  /** Install is waiting for these Automation runs to start up or wrap up (null: not waiting) */
  waitingFor: string[] | null
  installCommand: string
  manualCommand: string
  /** room left where the code or the data is, in MB (null: can't tell); lowDisk: time to free some */
  diskFreeMb: number | null
  lowDisk: boolean
  /** the end of the helper's history */
  history: string
  /** in a container there's no helper: manualCommand gets the newer image */
  docker: boolean
}

const MIN = 60_000
/** the helper's timer runs every 5 minutes: not heard from in 15, it's gone */
const HELPER_STALE = 15 * MIN
/** how many of the newest commits are checked for a green one (each is one GitHub request, kept once settled) */
const LOOK_BACK = 10

/** under this the app warns; under NEED_MB the helper builds nothing (scripts/auto-update.sh) */
const LOW_MB = 2000
const NEED_MB = 1500
/** how much of the helper's history the app gets */
const HISTORY_BYTES = 8_000

const SHA = /^[0-9a-f]{7,40}$/
/** how often a waiting install looks whether the runs got through it */
const WAIT_LOOK = 5_000
/** Automatically, while runs are going: at most one install in this time */
const AUTO_EVERY = 30 * MIN

export class AutoUpdater {
  readonly dir: string
  private ci = new Map<string, { state: CiState; at: number }>()
  private timer: NodeJS.Timeout | null = null
  private ticking: Promise<void> | null = null
  /** an install waiting for Automation runs to start up or wrap up */
  private waiting: { since: number; timer: NodeJS.Timeout } | null = null
  private busyTimer: NodeJS.Timeout | null = null
  /** the install asked for doesn't wait for runs (Install now) */
  private noWait = false
  /** afterRuns is at it */
  private asking = false

  constructor(
    private ctx: {
      dataDir: string
      check: UpdateCheck
      settings: { get: () => UpdateMode | null; set: (m: UpdateMode) => void }
      build?: typeof BUILD
      fetchFn?: typeof fetch
      githubToken?: string | null
      now?: () => number
      /** names of the Automation runs a restart would spoil now (just starting, or wrapping up) */
      busy?: () => string[]
      /** names of all the Automation runs going now */
      running?: () => string[]
      /** room left on the server's disk in MB (tests) */
      freeMb?: () => number | null
      /** where the server's code is (tests) */
      codeDir?: string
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
    if (m === 'off') this.stopWaiting()
    if (m === 'auto') void this.tick()
  }

  start(everyMs = 10 * MIN) {
    this.timer = setInterval(() => void this.tick(), everyMs)
    this.timer.unref?.()
    this.busyTimer = setInterval(() => this.tellHelper(), WAIT_LOOK)
    this.busyTimer.unref?.()
    setTimeout(() => void this.tick(), 30_000).unref?.()
  }

  close() {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    if (this.busyTimer) clearInterval(this.busyTimer)
    this.busyTimer = null
    this.stopWaiting()
  }

  private busy(): string[] {
    try {
      return this.ctx.busy?.() ?? []
    } catch {
      return []
    }
  }

  /** While the helper installs: tell it whether a run is starting or wrapping up, so it doesn't restart the server just then. */
  tellHelper(): void {
    const file = path.join(this.dir, 'busy')
    try {
      if (!this.noWait && this.busy().length && this.holding()) fs.writeFileSync(file, '')
      else fs.rmSync(file, { force: true })
    } catch (e) {
      log.warn(`update: ${(e as Error).message}`)
    }
  }

  private anyRunning(): boolean {
    try {
      return Boolean(this.ctx.running?.().length)
    } catch {
      return false
    }
  }

  private stopWaiting() {
    if (this.waiting) clearInterval(this.waiting.timer)
    this.waiting = null
  }

  /**
   * Don't start new Automation runs now: an install is waiting for a run to start up or wrap up, or the helper was asked
   * and the server is about to restart (kept to 30 minutes, so a helper that never answers can't stop them for good).
   */
  holding(): boolean {
    if (this.waiting) return true
    const r = this.requested()
    if (r && this.now - r.at < 30 * MIN) return true
    const l = this.last()
    return l?.state === 'installing' && this.now - l.at < 30 * MIN
  }

  /** Waiting: once no run is starting or wrapping up, ask the helper (install looks again, as one may be by then). */
  async afterRuns(): Promise<void> {
    if (!this.waiting || this.asking || this.busy().length) return
    this.asking = true
    try {
      await this.install()
    } catch (e) {
      this.stopWaiting()
      log.warn(`update: ${(e as Error).message}`)
    } finally {
      this.asking = false
    }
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

  private get code() {
    return this.ctx.codeDir ?? codeDir()
  }

  /** The least room on the disks holding the data and the code. */
  freeMb(): number | null {
    if (this.ctx.freeMb) return this.ctx.freeMb()
    const free = [this.ctx.dataDir, this.code].flatMap((dir) => {
      try {
        const s = fs.statfsSync(dir)
        return [Math.floor((s.bavail * s.bsize) / 1024 / 1024)]
      } catch {
        return []
      }
    })
    return free.length ? Math.min(...free) : null
  }

  private history(): string {
    let fd: number | null = null
    try {
      fd = fs.openSync(path.join(this.code, '.git', 'nodaro-history.log'), 'r')
      const size = fs.fstatSync(fd).size
      const buf = Buffer.alloc(Math.min(size, HISTORY_BYTES))
      fs.readSync(fd, buf, 0, buf.length, size - buf.length)
      const text = buf.toString('utf8')
      // not from the middle of a line
      return size > buf.length ? text.slice(text.indexOf('\n') + 1) : text
    } catch {
      return ''
    } finally {
      if (fd !== null) fs.closeSync(fd)
    }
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
    const known = this.ci.get(sha)
    if (known && (settled(known.state) || this.now - known.at < 5 * MIN)) return known.state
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
    if (this.ci.size > 200) this.ci.clear()
    this.ci.set(sha, { state, at: this.now })
    return state
  }

  /** The newest of these commits (oldest first) that passed CI, looking at the last LOOK_BACK. */
  private async newestGreen(commits: string[]): Promise<{ sha: string; behind: number } | null> {
    for (let i = commits.length - 1; i >= Math.max(0, commits.length - LOOK_BACK); i--) {
      if ((await this.ciOf(commits[i])) === 'green') return { sha: commits[i], behind: i + 1 }
    }
    return null
  }

  async status(refresh = false): Promise<AutoUpdateStatus> {
    const mode = this.mode()
    const u: UpdateStatus = await this.ctx.check.status(refresh)
    const ci = u.latest && u.behind ? await this.ciOf(u.latest) : 'none'
    const commits = u.commits?.length ? u.commits : u.latest ? [u.latest] : []
    const green = !u.behind || !u.latest ? null : ci === 'green' ? { sha: u.latest, behind: u.behind } : await this.newestGreen(commits.slice(0, -1))
    const helper = this.helper()
    const last = this.last()
    const diskFreeMb = this.freeMb()
    return {
      mode,
      commit: u.commit,
      date: u.date,
      latest: u.latest,
      behind: u.behind,
      ci,
      target: green?.sha ?? null,
      targetBehind: green?.behind ?? 0,
      checkedAt: u.checkedAt,
      error: u.error,
      ready: Boolean(green && helper.installed),
      helper,
      requested: this.requested(),
      last,
      waitingFor: this.waiting ? this.busy() : null,
      installCommand: `sudo bash ${codeDir()}/scripts/install-autoupdate.sh`,
      manualCommand: u.command,
      docker: u.docker,
      diskFreeMb,
      lowDisk: diskFreeMb !== null && diskFreeMb < LOW_MB,
      history: this.history(),
    }
  }

  /**
   * Ask the helper to install the newest green commit of main (Install, or Automatically). While an Automation
   * run is starting or wrapping up it waits for that first (see the top), unless now.
   */
  async install(now = false): Promise<AutoUpdateStatus> {
    const s = await this.status(true)
    if (!s.helper.installed) throw new Error(`The updater isn’t installed on the server yet. Run once: ${s.installCommand}`)
    if (!s.behind || !s.latest) throw new Error('The server already runs the newest version.')
    if (!s.target)
      throw new Error(
        s.ci === 'failed' ? 'CI failed on the newest commit, and none of the ones before it passed, so nothing is installed.' : 'None of the newer commits has passed CI yet (the newest is still being tested).',
      )
    const busy = now ? [] : this.busy()
    if (busy.length) {
      if (!this.waiting) {
        const timer = setInterval(() => void this.afterRuns(), WAIT_LOOK)
        timer.unref?.()
        this.waiting = { since: this.now, timer }
        log.info(`update: ${s.target.slice(0, 7)} waits for ${busy.length === 1 ? 'an Automation run' : `${busy.length} Automation runs`} to start up or wrap up (${busy.join(', ')})`)
      }
      return { ...s, waitingFor: busy }
    }
    this.stopWaiting()
    this.noWait = now
    this.write('request.json', { action: 'install', sha: s.target, at: this.now })
    log.info(`update: asked the helper to install ${s.target.slice(0, 7)}${s.target === s.latest ? '' : ` (the newest that passed CI; ${s.latest.slice(0, 7)} is ${s.ci})`}`)
    return { ...s, requested: this.requested() }
  }

  /** Ask the helper to go back to the build before. */
  async rollBack(): Promise<AutoUpdateStatus> {
    const h = this.helper()
    if (!h.installed) throw new Error('The updater isn’t installed on the server yet.')
    if (!h.previous) throw new Error('There’s no earlier build kept to go back to.')
    this.noWait = false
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
    if (mode !== 'auto' || !s.ready || !s.target || s.requested) return
    if (s.last?.state === 'installing' && this.now - s.last.at < 30 * MIN) return
    // the helper found no room (it names no commit then): not again until there is some
    if (s.last?.state === 'failed' && !s.last.to && s.diskFreeMb !== null && s.diskFreeMb < NEED_MB) return
    // tried and it didn't come up: not again by itself (Install still can)
    if ((s.last?.state === 'rolled-back' || s.last?.state === 'failed') && s.last.to === s.target) return
    // a restart after every finished to-do is too much: the newest goes in once the runs are done, or later
    if (this.anyRunning() && s.last?.state === 'done' && this.now - s.last.at < AUTO_EVERY) return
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
  name?: string
  status: string
  conclusion: string | null
}

/** Checks that say nothing about what the server installs: the iOS build (.github/workflows/ios.yml)
 * waits on GitHub's scarce macOS runners and can fail for want of one. The Docker image (docker.yml)
 * is only built once CI has passed. */
const ignoredCheck = (r: CheckRun) => /^(iOS|Docker)\b/.test(r.name ?? '')

const settled = (s: CiState) => s === 'green' || s === 'failed' || s === 'cancelled'

/** All check runs (but the iOS and Docker builds) finished and none failed: green. Stopped (cancelled) without a failure: cancelled. */
export function ciState(all: CheckRun[]): CiState {
  const runs = all.filter((r) => !ignoredCheck(r))
  if (!runs.length) return 'none'
  const done = runs.filter((r) => r.status === 'completed')
  if (done.some((r) => !['success', 'skipped', 'neutral', 'cancelled'].includes(r.conclusion ?? ''))) return 'failed'
  if (done.length < runs.length) return 'pending'
  if (done.some((r) => r.conclusion === 'cancelled')) return 'cancelled'
  return 'green'
}
