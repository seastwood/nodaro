import type { ExecResult } from './userSsh'
import { ClaudeSignIn, FLOW_MS, lastWords, plain, type ClaudeHere, type ClaudeLogin, type Flow } from './claudeSignIn'

/**
 * Sign Codex in on a computer, inside the app
 * ===========================================
 *
 * Like claudeSignIn.ts, for automations that run on Codex. Two ways:
 *  - your ChatGPT plan: `codex login --device-auth` there shows a link and a
 *    code; you open the link on any device, sign in and type the code. Codex
 *    waits for that by itself. (ChatGPT's security settings must allow it.)
 *  - an OpenAI API key, billed per use: handed to `codex login --with-api-key`
 *    on its stdin.
 * Codex keeps the sign-in itself (~/.codex/auth.json, only for that user).
 * Nodaro never reads that file, and keeps no copy of the key.
 */

const SIGNED_IN = 'NODARO-SIGNED-IN'
const STATUS = 'command -v codex >/dev/null 2>&1 || { echo NO-CODEX; exit 0; }; codex login status 2>&1 </dev/null'
/** OpenAI's installer (into ~/.local/bin). Without curl or wget it says NO-DOWNLOADER, as Claude's does. */
const INSTALL = [
  'set -o pipefail',
  'export CODEX_NON_INTERACTIVE=true',
  'case "$(uname -s)" in MINGW*|MSYS*|CYGWIN*) powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "irm https://chatgpt.com/codex/install.ps1 | iex" 2>&1 | cat; exit $?;; esac',
  'URL=https://chatgpt.com/codex/install.sh',
  'if command -v curl >/dev/null 2>&1; then curl -fsSL "$URL" | sh 2>&1',
  'elif command -v wget >/dev/null 2>&1; then wget -qO- "$URL" | sh 2>&1',
  'else echo NO-DOWNLOADER; exit 127; fi',
].join('\n')

/** The link and the one-time code `codex login --device-auth` shows. */
export function deviceCodeIn(out: string): { url: string; userCode: string } | null {
  const m = /(https:\/\/auth\.openai\.com\/[^\s"'<>]+)[^]*?\b([A-Z0-9]{4,5}-[A-Z0-9]{4,6})\b/.exec(plain(out))
  return m ? { url: m[1], userCode: m[2] } : null
}

/** `codex login status` (or NO-CODEX) → what's there. */
export function readCodexStatus(r: ExecResult): ClaudeHere {
  const at = Date.now()
  const said = r.stdout + r.stderr
  if (r.stdout.includes('NO-CODEX')) return { installed: false, loggedIn: false, method: null, error: null, at }
  if (r.code === 0) return { installed: true, loggedIn: true, method: /api key/i.test(said) ? 'api_key' : 'chatgpt', error: null, at }
  return { installed: true, loggedIn: false, method: null, error: /not logged in/i.test(said) ? null : `Couldn’t tell (${lastWords(said).slice(0, 160) || `exit ${r.code}`}). Update Codex there.`, at }
}

export class CodexSignIn extends ClaudeSignIn {
  protected override readonly program = 'codex'
  protected override readonly statusCommand = STATUS
  protected override readonly installCommand = INSTALL
  protected override readStatus(r: ExecResult) {
    return readCodexStatus(r)
  }

  /** Start `codex login --device-auth` there; resolves once its link and code are known (or it failed). */
  override async start(where: string): Promise<ClaudeLogin> {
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
    const here = await this.check(where)
    if (!live()) return this.login(where)
    if (!here.installed) {
      fail(here.error ? `Couldn’t reach Codex there: ${here.error}` : 'Codex isn’t installed there yet: Install it first.')
      return f.s
    }
    try {
      f.ch = await this.sshFor(where).pty(`BROWSER=true codex login --device-auth && echo ${SIGNED_IN}`, { cols: 500, rows: 40 })
    } catch (e) {
      fail((e as Error).message)
      return f.s
    }
    if (!live()) return (f.ch.close(), this.login(where))
    f.timer = setTimeout(() => fail('It waited 15 minutes for the sign-in. Start again when you’re ready.'), FLOW_MS)
    f.timer.unref?.()
    const shown = new Promise<void>((resolve) => {
      f.ch!.onData((d) => {
        f.out = (f.out + d).slice(-64_000)
        const code = f.s.state === 'starting' ? deviceCodeIn(f.out) : null
        if (code) {
          f.s = { state: 'waiting', ...code }
          resolve()
        }
      })
      f.ch!.onClose(() => {
        if (f.out.includes(SIGNED_IN)) void this.signedIn(where, f)
        else if (f.s.state === 'starting' || f.s.state === 'waiting') fail(`Codex stopped before signing in: ${lastWords(f.out) || 'it said nothing'}. If ChatGPT refused the code, allow device code sign-in in its security settings first.`)
        resolve()
      })
    })
    const slow = new Promise<void>((r) => setTimeout(r, 30_000).unref?.())
    await Promise.race([shown, slow])
    if (f.s.state === 'starting') fail(`Codex didn’t show a sign-in link: ${lastWords(f.out) || 'it said nothing'}`)
    return f.s
  }

  /** An OpenAI API key instead of a ChatGPT plan. Codex saves it there itself; it's never logged or kept here. */
  override async code(where: string, key: string): Promise<ClaudeLogin> {
    const k = key.trim()
    if (!/^sk-[\w-]{20,300}$/.test(k)) throw new Error('That doesn’t look like an OpenAI API key (it starts with sk-).')
    this.cancel(where)
    const f: Flow = { s: { state: 'finishing' }, ch: null, out: '', timer: null, saving: false }
    this.flows.set(where, f)
    try {
      const r = await this.sshFor(where).exec('codex login --with-api-key 2>&1', { input: k + '\n', timeoutMs: 30_000 })
      if (r.code !== 0) throw new Error(`Codex didn’t take that key: ${lastWords((r.stdout + r.stderr).split(k).join('sk-…')) || `exit ${r.code}`}`)
      await this.signedIn(where, f)
    } catch (e) {
      f.s = { state: 'failed', error: (e as Error).message }
    }
    return f.s
  }

  private async signedIn(where: string, f: Flow) {
    if (f.timer) clearTimeout(f.timer)
    f.s = { state: 'finishing' }
    let k: ClaudeHere
    try {
      k = await this.checkAfresh(where)
    } catch (e) {
      // the computer was removed meanwhile, say
      f.s = { state: 'failed', error: (e as Error).message }
      return
    }
    f.s = k.loggedIn ? { state: 'done', method: k.method } : { state: 'failed', error: `Codex finished, but still says it isn’t signed in${k.error ? ` (${k.error})` : ''}.` }
  }
}
