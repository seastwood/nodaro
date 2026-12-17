import { useEffect, useRef, useState } from 'react'
import { AlertTriangle, Check, ClipboardPaste, Download, ExternalLink, Loader2, LogIn } from 'lucide-react'
import { wapi } from '../../lib/workspaceApi'

/**
 * Claude on a computer (server: claudeSignIn.ts)
 * ==============================================
 *
 * Whether Claude Code can run on the server or one of your computers from
 * Reconnotes, and fixing it in place: Install, or Sign in. Signing in runs
 * `claude setup-token` there; you open claude.ai's page, approve, and tap Paste
 * for the code it shows. The server saves the token on that computer itself.
 * On a Mac this is what makes Claude work over SSH (the Keychain is shut there).
 */

export interface ClaudeHere {
  installed: boolean
  loggedIn: boolean
  method: string | null
  error: string | null
  at: number
}
type Login = { state: 'idle' } | { state: 'starting' } | { state: 'waiting'; url: string } | { state: 'finishing' } | { state: 'done'; method: string | null } | { state: 'failed'; error: string }

/** Claude needs something there. */
export const claudeNeeds = (c: ClaudeHere | null | undefined) => Boolean(c && (!c.installed || !c.loggedIn))

/**
 * `where`: "server" or a computer's id. `banner`: the Workspace's warning, which shows nothing while all is well
 * (and looks once, quietly, when nothing is known yet); otherwise a line in Computers, with "Sign in again".
 */
export function ClaudeSetup({ where, name, claude, onChanged, banner }: { where: string; name: string; claude: ClaudeHere | null; onChanged: () => void; banner?: boolean }) {
  const [here, setHere] = useState<ClaudeHere | null>(claude)
  const [login, setLogin] = useState<Login>({ state: 'idle' })
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [code, setCode] = useState('')
  const looked = useRef(false)
  useEffect(() => setHere(claude), [claude])
  // nothing known yet: look (it costs no tokens)
  useEffect(() => {
    if (claude || looked.current) return
    looked.current = true
    wapi<{ claude: ClaudeHere; login: Login }>('POST', `/api/claude/${where}/check`).then(
      (r) => (setHere(r.claude), r.login.state !== 'idle' && setLogin(r.login)),
      () => {},
    )
  }, [claude, where])
  // waiting for you: it can also finish by itself (signed in from a browser on that computer)
  useEffect(() => {
    if (login.state !== 'waiting') return
    const t = setInterval(() => {
      wapi<{ claude: ClaudeHere | null; login: Login }>('GET', `/api/claude/${where}`).then((r) => {
        if (r.login.state === 'done' || r.login.state === 'failed') {
          setLogin(r.login)
          if (r.claude) setHere(r.claude)
          if (r.login.state === 'done') onChanged()
        }
      }, () => {})
    }, 3000)
    return () => clearInterval(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [login.state, where])

  // the banner's "signed in" goes away by itself
  useEffect(() => {
    if (!banner || login.state !== 'done') return
    const t = setTimeout(() => setLogin({ state: 'idle' }), 10_000)
    return () => clearTimeout(t)
  }, [banner, login.state])

  const act = <T,>(what: string, p: Promise<T>, then: (r: T) => void) => {
    setBusy(what)
    setError(null)
    p.then(then, (e: Error) => setError(e.message)).finally(() => setBusy(null))
  }
  const start = () => act('login', wapi<{ login: Login }>('POST', `/api/claude/${where}/login`), (r) => (setCode(''), setLogin(r.login)))
  const send = (c: string) => {
    if (!c.trim()) return
    act('code', wapi<{ login: Login; claude: ClaudeHere | null }>('POST', `/api/claude/${where}/login/code`, { code: c }), (r) => {
      setLogin(r.login)
      if (r.claude) setHere(r.claude)
      if (r.login.state === 'done') onChanged()
    })
  }
  const paste = () =>
    void navigator.clipboard?.readText?.().then(
      (t) => (setCode(t.trim()), send(t)),
      () => setError('The browser didn’t let Reconnotes read the clipboard: long-press the box and Paste, then Finish.'),
    )
  const install = () => act('install', wapi<{ claude: ClaudeHere }>('POST', `/api/claude/${where}/install`), (r) => (setHere(r.claude), onChanged()))

  const signingIn = login.state === 'waiting' || login.state === 'finishing' || login.state === 'failed' || busy === 'login'
  if (banner && !signingIn && login.state !== 'done' && !claudeNeeds(here)) return null
  if (!banner && !here && !signingIn) return null

  const flow = (
    <>
      {busy === 'login' && (
        <p className="hint">
          <Loader2 size={14} className="spin" /> Starting the sign-in on {name}…
        </p>
      )}
      {login.state === 'waiting' && (
        <ol className="ws-claude-steps">
          <li>
            <a className="button primary" href={login.url} target="_blank" rel="noreferrer">
              <ExternalLink size={14} /> Open claude.ai to sign in
            </a>{' '}
            <span className="hint">and tap Authorize.</span>
          </li>
          <li>
            It shows a code: copy it, come back and{' '}
            <button className="primary" disabled={!!busy} onClick={paste}>
              {busy === 'code' ? <Loader2 size={14} className="spin" /> : <ClipboardPaste size={14} />} Paste it
            </button>
            <form
              className="ws-claude-code"
              onSubmit={(e) => {
                e.preventDefault()
                send(code)
              }}
            >
              <input value={code} onChange={(e) => setCode(e.target.value)} placeholder="or paste the code here" autoCapitalize="off" autoCorrect="off" spellCheck={false} />
              <button type="submit" disabled={!!busy || !code.trim()}>
                Finish
              </button>
            </form>
          </li>
        </ol>
      )}
      {login.state === 'finishing' && (
        <p className="hint">
          <Loader2 size={14} className="spin" /> Signing in…
        </p>
      )}
      {login.state === 'done' && (
        <p className="ws-claude-ok">
          <Check size={14} /> Claude is signed in on {name}. Automations and Ready for AI to-dos can run there now{banner ? ' (Start now on a to-do that was waiting).' : '.'}
        </p>
      )}
      {login.state === 'failed' && (
        <p className="status">
          ❌ {login.error}{' '}
          <button disabled={!!busy} onClick={start}>
            Try again
          </button>
        </p>
      )}
    </>
  )

  if (!banner && here?.loggedIn && !signingIn)
    return (
      <p className="hint ws-claude-line">
        Claude ✓ signed in{here.method === 'oauth_token' ? ' (Reconnotes’ sign-in)' : ''}{' '}
        <button className="text" disabled={!!busy} onClick={start}>
          Sign in again
        </button>
        {login.state === 'done' && flow}
      </p>
    )

  return (
    <div className={banner ? 'ws-notice ws-claude-warn' : 'ws-claude'}>
      {banner && <AlertTriangle size={16} />}
      <div>
        {here && !here.installed && (
          <p>
            Claude Code isn’t installed on {name}, so Automations and Ready for AI to-dos can’t run there.{' '}
            <button className="primary" disabled={!!busy} onClick={install}>
              {busy === 'install' ? <Loader2 size={14} className="spin" /> : <Download size={14} />} {busy === 'install' ? 'Installing (a minute or two)…' : 'Install Claude Code'}
            </button>
          </p>
        )}
        {here?.installed && !here.loggedIn && login.state === 'idle' && busy !== 'login' && (
          <p>
            Claude isn’t signed in on {name}
            {where !== 'server' ? ' for Reconnotes (a Mac keeps its sign-in in the Keychain, which Reconnotes can’t open)' : ''}, so Automations and Ready for AI to-dos can’t
            run there.{' '}
            <button className="primary" disabled={!!busy} onClick={start}>
              <LogIn size={14} /> Sign in to Claude
            </button>
          </p>
        )}
        {here?.error && !signingIn && <p className="hint">{here.error}</p>}
        {flow}
        {error && <p className="status">❌ {error}</p>}
      </div>
    </div>
  )
}
