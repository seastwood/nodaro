import type { ExecResult, PtyChannel } from './userSsh'

/**
 * Sign Claude in on a computer, inside the app
 * ============================================
 *
 * Automations and to-dos run Claude Code over SSH, on the server or on another
 * computer (machines.ts). On a Mac that fails even when you're signed in at the
 * Mac itself: Claude keeps its sign-in in the Keychain, which an SSH login can't
 * open. The fix is a long-lived token (`claude setup-token`) in
 * ~/.config/nodaro/claude-token, which every Nodaro command there loads
 * (userSsh.ts, CLAUDE_TOKEN_ENV).
 *
 * Instead of you running that in Terminal and copying the token around, the
 * server runs `claude setup-token` there in a terminal of its own, shows you its
 * sign-in link, takes the code claude.ai gives you (one tap: Paste), reads the
 * token it prints and saves it there itself. The token never goes to the browser.
 *
 * It also says whether Claude is signed in there at all (`claude auth status`,
 * which asks nobody: no tokens are spent), so the Workspace can tell you before
 * a run fails, and installs Claude Code when it's missing.
 */

/** What's on a computer, for Claude. */
export interface ClaudeHere {
  /** claude is installed */
  installed: boolean
  /** it can sign in from an SSH login (a token, a stored login or an API key) */
  loggedIn: boolean
  /** how: "oauth_token" (the saved token), "claude.ai", "api_key"… */
  method: string | null
  /** couldn't tell (offline, an answer that can't be read…): the rest is then what was known before, not news */
  error: string | null
  at: number
  /** which computer that is, and as whom: "seth@homeserver" (none: not told) */
  on?: string
}

export type ClaudeLogin =
  | { state: 'idle' }
  | { state: 'starting' }
  /** userCode: a code to type on that page (Codex); without one, the page shows a code to bring back (Claude) */
  | { state: 'waiting'; url: string; userCode?: string }
  | { state: 'finishing' }
  | { state: 'done'; method: string | null }
  | { state: 'failed'; error: string }

/** Installing Claude Code there: it can take minutes, so it goes on by itself and the app asks how it's going. */
export type ClaudeInstall = { state: 'idle' } | { state: 'installing' } | { state: 'failed'; error: string }

/** What the flow needs of a connection (UserSsh, or a stand-in in tests). */
export interface SignInSsh {
  exec(command: string, opts?: { input?: string; timeoutMs?: number }): Promise<ExecResult>
  pty(command: string, size?: { cols: number; rows: number }): Promise<PtyChannel>
}

/** says which computer this is, and as whom */
const WHO = 'echo "NODARO-ON $(id -un 2>/dev/null)@$(uname -n 2>/dev/null)"'
export const TOKEN_FILE = '"$HOME/.config/nodaro/claude-token"'
const STATUS = 'command -v claude >/dev/null 2>&1 || { echo NO-CLAUDE; exit 0; }; claude auth status --json 2>&1 </dev/null'
/** (CLAUDE_CODE_OAUTH_TOKEN off: an old saved token mustn't get in the way of making a new one) */
const SETUP = 'BROWSER=true env -u CLAUDE_CODE_OAUTH_TOKEN claude setup-token'
/**
 * Anthropic's installer, fetched with curl or wget. Without either, `curl … | bash` used to "succeed"
 * (bash read nothing and exited 0), so Install seemed to do nothing: now it says NO-DOWNLOADER.
 */
export const INSTALL = [
  'set -o pipefail',
  // a Windows PC (Git Bash): Anthropic's PowerShell installer, into ~/.local/bin as well
  'case "$(uname -s)" in MINGW*|MSYS*|CYGWIN*) powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "irm https://claude.ai/install.ps1 | iex" 2>&1 | cat; exit $?;; esac',
  'URL=https://claude.ai/install.sh',
  'if command -v curl >/dev/null 2>&1; then curl -fsSL "$URL" | bash 2>&1',
  'elif command -v wget >/dev/null 2>&1; then wget -qO- "$URL" | bash 2>&1',
  'else echo NO-DOWNLOADER; exit 127; fi',
].join('\n')
/** What to say when the computer has neither curl nor wget. */
export const NO_DOWNLOADER =
  'That computer has neither curl nor wget, so the installer can’t be downloaded. Install curl there (and git, which Automations use), e.g. sudo apt install -y curl git, then try again.'
/** a status this old is checked again when asked for */
const STALE_MS = 10 * 60_000
/** ...and bad news, or none, sooner: it may be fixed by now */
const RECHECK_MS = 60_000
/**
 * a run's refusal counts this long over `claude auth status`, which only says that a sign-in is saved there,
 * not that claude.ai still takes it
 */
const REFUSED_MS = 10 * 60_000
/** how long a sign-in may wait for you */
export const FLOW_MS = 15 * 60_000
/** after the code: how long for the token to show */
const FINISH_MS = 60_000

/** Terminal output as plain text: colours, cursor moves and OSC/DCS sequences out (the link's text stays). */
export function plain(s: string): string {
  return s
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '')
    .replace(/\x1bP[^\x1b]*\x1b\\/g, '')
    .replace(/\x1b\[[0-9;?<>=]*[ -/]*[@-~]/g, ' ')
    .replace(/\x1b[78=>]/g, '')
    .replace(/\r/g, '')
}

/** The sign-in link setup-token shows. */
export function linkIn(out: string): string | null {
  return plain(out).match(/https:\/\/[^\s"'<>]+\/oauth\/authorize\?[^\s"'<>]+/)?.[0] ?? null
}

/** The token it prints once you're signed in. */
export function tokenIn(out: string): string | null {
  return plain(out).match(/sk-ant-oat\d*-[A-Za-z0-9_-]{20,}/)?.[0] ?? null
}

/** `claude auth status --json` (or NO-CLAUDE) → what's there. */
export function readStatus(r: ExecResult): ClaudeHere {
  const at = Date.now()
  if (r.stdout.includes('NO-CLAUDE')) return { installed: false, loggedIn: false, method: null, error: null, at }
  const j = r.stdout.match(/\{[\s\S]*\}/)?.[0]
  try {
    const s = JSON.parse(j ?? '') as { loggedIn?: boolean; authMethod?: string }
    return { installed: true, loggedIn: s.loggedIn === true, method: s.authMethod && s.authMethod !== 'none' ? s.authMethod : null, error: null, at }
  } catch {
    // an older claude without `auth status`: it's there, but whether it's signed in can't be told
    const said = (r.stdout + r.stderr).trim().split('\n').pop() ?? ''
    return { installed: true, loggedIn: false, method: null, error: said ? `Couldn’t tell (${said.slice(0, 160)}). Update Claude Code there.` : 'Couldn’t tell. Update Claude Code there.', at }
  }
}

/** The last few lines it said, for an error. */
export function lastWords(out: string): string {
  return plain(out)
    .split('\n')
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter((l) => l && !/^>?$/.test(l))
    .slice(-3)
    .join(' · ')
    .slice(0, 300)
}

export interface Flow {
  s: ClaudeLogin
  ch: PtyChannel | null
  out: string
  timer: NodeJS.Timeout | null
  saving: boolean
}

export class ClaudeSignIn {
  // (codexSignIn.ts does the same for Codex, with these its own)
  protected readonly program: string = 'claude'
  protected readonly statusCommand: string = STATUS
  protected readonly installCommand: string = INSTALL
  protected readStatus(r: ExecResult): ClaudeHere {
    return readStatus(r)
  }

  private known = new Map<string, ClaudeHere>()
  private checking = new Map<string, Promise<ClaudeHere>>()
  protected flows = new Map<string, Flow>()
  private installs = new Map<string, ClaudeInstall>()
  /** where a run was refused, and when */
  private refused = new Map<string, number>()

  /** `where`: "server", or a machine's id. */
  constructor(
    protected sshFor: (where: string) => SignInSsh,
    private onChange?: (where: string) => void,
  ) {}

  /** What's known (checked again in the background when old); null: not yet known. */
  status(where: string): ClaudeHere | null {
    const k = this.known.get(where) ?? null
    const old = k && !k.error && k.installed && k.loggedIn ? STALE_MS : RECHECK_MS
    if (!k || Date.now() - k.at > old) void this.check(where).catch(() => {})
    return k
  }

  /** Look now. */
  check(where: string): Promise<ClaudeHere> {
    const going = this.checking.get(where)
    if (going) return going
    const p = this.sshFor(where)
      .exec(`${WHO}; ${this.statusCommand}`, { timeoutMs: 30_000 })
      .then((r): ClaudeHere => {
        const on = /^NODARO-ON (\S+@\S+)$/m.exec(r.stdout)?.[1]
        return { ...this.readStatus({ ...r, stdout: r.stdout.replace(/^NODARO-ON .*\n?/m, '') }), ...(on ? { on } : {}) }
      }, (e: Error): ClaudeHere => ({ installed: false, loggedIn: false, method: null, error: e.message, at: Date.now() }))
      .then((now) => {
        const was = this.known.get(where)
        // couldn't tell: what was known stays
        const k = now.error && was ? { ...was, error: now.error, at: now.at } : now
        if (k.loggedIn && Date.now() - (this.refused.get(where) ?? 0) < REFUSED_MS) k.loggedIn = false
        this.known.set(where, k)
        if (!was || was.loggedIn !== k.loggedIn || was.installed !== k.installed) this.onChange?.(where)
        return k
      })
      .finally(() => this.checking.delete(where))
    this.checking.set(where, p)
    return p
  }

  /** A run there just failed for want of a sign-in: say so now, not in 10 minutes. */
  signedOut(where: string) {
    const k = this.known.get(where)
    this.refused.set(where, Date.now())
    this.known.set(where, { installed: true, loggedIn: false, method: null, error: null, at: Date.now(), ...(k?.on ? { on: k.on } : {}) })
    if (k?.loggedIn !== false) this.onChange?.(where)
  }

  /** Signed in there just now: what a check says next is new (a refusal from before, or a check already going, isn't). */
  protected async checkAfresh(where: string): Promise<ClaudeHere> {
    this.refused.delete(where)
    await this.checking.get(where)?.catch(() => {})
    return this.check(where)
  }

  /** Install Claude Code there (Anthropic's installer, into ~/.local/bin). */
  async install(where: string): Promise<ClaudeHere> {
    const r = await this.sshFor(where).exec(this.installCommand, { timeoutMs: 5 * 60_000 })
    if (r.stdout.includes('NO-DOWNLOADER')) throw new Error(NO_DOWNLOADER)
    if (r.code !== 0) throw new Error(`The installer failed: ${lastWords(r.stdout + r.stderr) || `exit ${r.code}`}`)
    const k = await this.check(where)
    // it said it worked, yet there's no claude: say so, rather than leave the button as it was
    if (!k.installed) throw new Error(
        k.error
          ? `The installer finished, but that computer couldn’t be checked after it: ${k.error}`
          : `The installer finished, but ${this.program} still isn’t found${k.on ? ` on ${k.on}` : ' there'}. Nodaro looks in ~/.local/bin, ~/bin and that user’s PATH. To see where it went, open a terminal on that computer (not on your phone or another one) and run: command -v ${this.program}${lastWords(r.stdout + r.stderr) ? ` – The installer’s last words: ${lastWords(r.stdout + r.stderr)}` : ''}`,
      )
    return k
  }

  installing(where: string): ClaudeInstall {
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

  /** Start signing in, in the background. The promise never rejects: a failure is in login(). */
  async beginLogin(where: string): Promise<void> {
    try {
      await this.start(where)
    } catch (e) {
      this.cancel(where)
      this.flows.set(where, { s: { state: 'failed', error: (e as Error).message }, ch: null, out: '', timer: null, saving: false })
    }
  }

  login(where: string): ClaudeLogin {
    return this.flows.get(where)?.s ?? { state: 'idle' }
  }

  cancel(where: string) {
    const f = this.flows.get(where)
    if (!f) return
    this.flows.delete(where)
    if (f.timer) clearTimeout(f.timer)
    f.ch?.close()
  }

  /** Start `claude setup-token` there; resolves once its sign-in link is known (or it failed). */
  async start(where: string): Promise<ClaudeLogin> {
    this.cancel(where)
    const f: Flow = { s: { state: 'starting' }, ch: null, out: '', timer: null, saving: false }
    this.flows.set(where, f)
    const live = () => this.flows.get(where) === f
    const fail = (error: string) => {
      if (!live()) return
      f.s = { state: 'failed', error }
      if (f.timer) clearTimeout(f.timer)
      f.ch?.close()
    }
    const ssh = this.sshFor(where)
    const here = await this.check(where)
    if (!live()) return this.login(where)
    if (!here.installed) {
      if (here.error) return (fail(`Couldn’t reach Claude there: ${here.error}`), f.s)
      fail('Claude Code isn’t installed there yet: Install it first.')
      return f.s
    }
    try {
      f.ch = await ssh.pty(SETUP, { cols: 500, rows: 40 })
    } catch (e) {
      fail((e as Error).message)
      return f.s
    }
    if (!live()) return (f.ch.close(), this.login(where))
    f.timer = setTimeout(() => fail('It waited 15 minutes for the sign-in. Start again when you’re ready.'), FLOW_MS)
    f.timer.unref?.()
    const linked = new Promise<void>((resolve) => {
      f.ch!.onData((d) => {
        f.out = (f.out + d).slice(-64_000)
        if (f.s.state === 'starting') {
          const url = linkIn(f.out)
          if (url) {
            f.s = { state: 'waiting', url }
            resolve()
          }
        }
        // signed in (the code, or the browser came back to it by itself on that computer)
        const token = tokenIn(f.out)
        if (token && (f.s.state === 'waiting' || f.s.state === 'finishing')) void this.save(where, f, token)
      })
      f.ch!.onClose(() => {
        if (f.s.state === 'starting' || f.s.state === 'waiting' || f.s.state === 'finishing') {
          const token = tokenIn(f.out)
          if (token) void this.save(where, f, token)
          else fail(`Claude stopped before signing in: ${lastWords(f.out) || 'it said nothing'}`)
        }
        resolve()
      })
    })
    const slow = new Promise<void>((r) => setTimeout(r, 30_000).unref?.())
    await Promise.race([linked, slow])
    if (f.s.state === 'starting') fail(`Claude didn’t show a sign-in link: ${lastWords(f.out) || 'it said nothing'}`)
    return f.s
  }

  /** The code claude.ai shows after you approve: typed into setup-token, which then prints the token. */
  async code(where: string, code: string): Promise<ClaudeLogin> {
    const f = this.flows.get(where)
    const c = code.replace(/\s+/g, '')
    if (!f || f.s.state !== 'waiting' || !f.ch) throw new Error('That sign-in isn’t waiting for a code any more: start again.')
    if (!c || c.length > 2000) throw new Error('That doesn’t look like the code from claude.ai.')
    f.s = { state: 'finishing' }
    f.out = ''
    f.ch.write(c)
    await new Promise((r) => setTimeout(r, 300))
    f.ch.write('\r')
    // wait for the token (save() makes it done), a refusal, or the end
    const until = Date.now() + FINISH_MS
    while (Date.now() < until && this.flows.get(where) === f && f.s.state === 'finishing') {
      await new Promise((r) => setTimeout(r, 250))
      if (/invalid|expired|error|failed/i.test(plain(f.out)) && !tokenIn(f.out)) {
        // let it finish saying why
        await new Promise((r) => setTimeout(r, 800))
        if (f.s.state === 'finishing') {
          f.s = { state: 'failed', error: `claude.ai didn’t take that code: ${lastWords(f.out)}. Start again for a new link.` }
          f.ch.close()
        }
      }
    }
    if (f.s.state === 'finishing') {
      f.s = { state: 'failed', error: `No token came back: ${lastWords(f.out) || 'it said nothing'}. Start again.` }
      f.ch.close()
    }
    return f.s
  }

  /** Keep the token where every Nodaro command there loads it (only that user can read it), then look again. */
  private async save(where: string, f: Flow, token: string) {
    if (f.saving) return
    f.saving = true
    f.s = { state: 'finishing' }
    if (f.timer) clearTimeout(f.timer)
    f.ch?.close()
    try {
      const ssh = this.sshFor(where)
      const w = await ssh.exec(`umask 077 && mkdir -p "$HOME/.config/nodaro" && cat > ${TOKEN_FILE} && chmod 600 ${TOKEN_FILE}`, { input: token + '\n', timeoutMs: 20_000 })
      if (w.code !== 0) throw new Error(`Couldn’t save the token there: ${(w.stderr || w.stdout).trim().slice(0, 200)}`)
      const k = await this.checkAfresh(where)
      if (this.flows.get(where) !== f) return
      f.s = k.loggedIn ? { state: 'done', method: k.method } : { state: 'failed', error: `The token is saved, but Claude still says it isn’t signed in${k.error ? ` (${k.error})` : ''}.` }
    } catch (e) {
      if (this.flows.get(where) === f) f.s = { state: 'failed', error: (e as Error).message }
    }
  }

  close() {
    for (const w of [...this.flows.keys()]) this.cancel(w)
  }
}
