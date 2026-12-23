import type { ExecResult } from './userSsh'

/**
 * tmux on a computer, installed from the app
 * ==========================================
 *
 * A project's terminal tabs and its automations' runs are tmux sessions where
 * the project is (projects.ts, automations.ts): that's what lets you Watch a run
 * live and keeps tabs running when the app closes. A Mac doesn't come with tmux,
 * and without it Watch only shows the run's output (followRun).
 *
 * The Workspace says so for the project's computer and offers Install tmux.
 * Where it can be done without a password (Homebrew on a Mac, or sudo that asks
 * for none), the server does it itself. Otherwise the app opens a terminal tab
 * there with the command typed in, for you to enter your password:
 * `sudo apt-get install -y tmux`, or Homebrew's own installer on a Mac that has
 * no Homebrew yet (then `brew install tmux`).
 *
 * tmux itself doesn't run in Git Bash on Windows. psmux does the same there: a
 * native Windows program that takes tmux's commands and calls itself tmux.exe.
 * Its sessions outlive the SSH connection that started them. One file in
 * ~/.local/bin (on Nodaro's PATH there), so it needs no administrator and no
 * winget (which a login over SSH often doesn't have).
 */

export interface TmuxHere {
  installed: boolean
  /** "mac", "linux", … */
  os: string
  /** the server can install it without asking anybody (Homebrew, or password-less sudo) */
  canInstall: boolean
  /** what to run in a terminal there, when it can't (asks for your password); null when it's there */
  command: string | null
  error: string | null
  at: number
}

/** Installing it can take minutes: it goes on by itself and the app asks how it's going. */
export type TmuxInstall = { state: 'idle' } | { state: 'installing' } | { state: 'failed'; error: string }

export interface TmuxSsh {
  exec(command: string, opts?: { timeoutMs?: number }): Promise<ExecResult>
}

const LOOK = `command -v tmux >/dev/null && echo HAVE-TMUX; uname -s; for t in brew apt-get dnf yum pacman zypper; do command -v $t >/dev/null && echo "has-$t"; done; sudo -n true 2>/dev/null && echo NOPASS; true`
export const BREW_INSTALL = '/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"'
/** Homebrew's own installer ends saying to add brew to the shell; this does it for the tab it ran in, then installs tmux */
const AFTER_BREW = `eval "$(/opt/homebrew/bin/brew shellenv 2>/dev/null || /usr/local/bin/brew shellenv)" && brew install tmux`
const PACKAGE: Record<string, string> = {
  'apt-get': 'apt-get install -y tmux',
  dnf: 'dnf install -y tmux',
  yum: 'yum install -y tmux',
  pacman: 'pacman -S --noconfirm tmux',
  zypper: 'zypper --non-interactive install tmux',
}
/** psmux, as released on GitHub: this version and nothing else (its zip's checksum is compared). x64 also runs on ARM PCs. */
const PSMUX = { version: '3.4.0', sha256: 'a66b6be7c13c6fa0dc3660a267b9e34eaa91a4eb7f07fbd55a0468018bd0f721' }
/** In a subshell: also typed into a terminal tab, which a failure mustn't close. */
export const PSMUX_INSTALL = [
  '( set -e; t=$(mktemp -d); trap \'rm -rf "$t"\' EXIT',
  `curl -fsSL --retry 2 -o "$t/psmux.zip" https://github.com/psmux/psmux/releases/download/v${PSMUX.version}/psmux-v${PSMUX.version}-windows-x64.zip`,
  `echo "${PSMUX.sha256}  $t/psmux.zip" | sha256sum -c - >/dev/null || { echo 'The download of psmux is not what it should be: nothing was installed.'; exit 1; }`,
  'unzip -oq "$t/psmux.zip" tmux.exe LICENSE -d "$t"',
  'mkdir -p "$HOME/.local/bin"; mv -f "$t/tmux.exe" "$HOME/.local/bin/tmux.exe"; mv -f "$t/LICENSE" "$HOME/.local/bin/psmux-LICENSE.txt" )',
].join('; ')
const STALE_MS = 10 * 60_000

/** What LOOK said → what's there and how to install it. */
export function readTmux(r: ExecResult): TmuxHere {
  const out = r.stdout
  const at = Date.now()
  const has = (t: string) => out.includes(`has-${t}`)
  const windows = /MINGW|MSYS|CYGWIN/i.test(out)
  const os = windows ? 'windows' : /Darwin/.test(out) ? 'mac' : /Linux/.test(out) ? 'linux' : (out.split('\n').find((l) => l && !l.startsWith('has-') && l !== 'HAVE-TMUX' && l !== 'NOPASS') ?? '').toLowerCase()
  if (out.includes('HAVE-TMUX')) return { installed: true, os, canInstall: false, command: null, error: null, at }
  if (windows) return { installed: false, os, canInstall: true, command: PSMUX_INSTALL, error: null, at }
  if (has('brew')) return { installed: false, os, canInstall: true, command: 'brew install tmux', error: null, at }
  if (os === 'mac') return { installed: false, os, canInstall: false, command: `${BREW_INSTALL} && ${AFTER_BREW}`, error: null, at }
  const pm = Object.keys(PACKAGE).find(has)
  if (!pm) return { installed: false, os, canInstall: false, command: null, error: 'No package manager Nodaro knows was found there: install tmux the way that computer installs software.', at }
  return { installed: false, os, canInstall: out.includes('NOPASS'), command: `sudo ${PACKAGE[pm]}`, error: null, at }
}

export class TmuxSetup {
  private known = new Map<string, TmuxHere>()
  private installs = new Map<string, TmuxInstall>()

  /** `where`: "server", or a machine's id. */
  constructor(private sshFor: (where: string) => TmuxSsh) {}

  async check(where: string, fresh = false): Promise<TmuxHere> {
    const k = this.known.get(where)
    if (k && !fresh && Date.now() - k.at < STALE_MS) return k
    const r = await this.sshFor(where).exec(LOOK, { timeoutMs: 30_000 })
    const t = readTmux(r)
    this.known.set(where, t)
    return t
  }

  /** What's known, without looking. */
  status(where: string): TmuxHere | null {
    return this.known.get(where) ?? null
  }

  installing(where: string): TmuxInstall {
    return this.installs.get(where) ?? { state: 'idle' }
  }

  /** Install in the background (one at a time per computer). The promise never rejects: a failure is in installing(). */
  async beginInstall(where: string): Promise<void> {
    if (this.installing(where).state === 'installing') return
    this.installs.set(where, { state: 'installing' })
    try {
      await this.install(where)
      this.installs.delete(where)
    } catch (e) {
      this.installs.set(where, { state: 'failed', error: (e as Error).message })
    }
  }

  /** Install it there, when that needs no password (else the app types `command` into a terminal there). */
  async install(where: string): Promise<TmuxHere> {
    const t = await this.check(where, true)
    if (t.installed) return t
    if (!t.canInstall || !t.command) throw new Error(t.command ? `This needs your password there: run ${t.command}` : (t.error ?? 'Can’t install tmux there.'))
    const cmd = t.os === 'windows' ? t.command : t.command.startsWith('sudo ') ? t.command.replace(/^sudo /, 'sudo -n ') : `HOMEBREW_NO_AUTO_UPDATE=1 HOMEBREW_NO_INSTALL_CLEANUP=1 ${t.command}`
    const r = await this.sshFor(where).exec(`${cmd} 2>&1`, { timeoutMs: 10 * 60_000 })
    const after = await this.check(where, true)
    if (!after.installed) {
      const said = (r.stdout + r.stderr).trim().split('\n').slice(-3).join(' · ').slice(0, 300)
      throw new Error(`Installing tmux failed${said ? `: ${said}` : ` (exit ${r.code})`}`)
    }
    return after
  }
}
