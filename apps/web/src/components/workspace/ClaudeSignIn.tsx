import { useCallback, useEffect, useRef, useState } from 'react'
import { AlertTriangle, Check, ClipboardPaste, Download, ExternalLink, Loader2, LogIn, RefreshCw } from 'lucide-react'
import { wapi } from '../../lib/workspaceApi'
import { useLive } from '../../lib/useLive'
import { WsSheet, WsWarning } from './WsWarning'

/**
 * Claude on a computer (server: claudeSignIn.ts)
 * ==============================================
 *
 * Whether Claude Code can run on the server or one of your computers from
 * Nodaro, and fixing it in place: Install, or Sign in. Signing in runs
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

type Install = { state: 'idle' } | { state: 'installing' } | { state: 'failed'; error: string }
/** What the server says of Claude there. Installing and signing in go on by themselves there: asked for until they end. */
interface Now {
  claude: ClaudeHere | null
  login: Login
  install?: Install
}

/** Claude needs something there. (With an error it couldn't be checked: that says nothing about its sign-in.) */
export const claudeNeeds = (c: ClaudeHere | null | undefined) => Boolean(c && !c.error && (!c.installed || !c.loggedIn))

/** warnings closed by you, per computer: they stay closed until Claude works there again (or the app restarts) */
const closed = new Set<string>()

/**
 * `where`: "server" or a computer's id. `banner`: the Workspace's warning, one line that shows nothing while all is
 * well, and only what a check just now confirmed; its steps open in a sheet. Otherwise a line in Computers, with
 * "Sign in again". For the banner: `live`, the Workspace is on screen; `open`, the sheet asked for from the menu
 * (`onOpen(false)`: closed); `onShown`, whether its line shows.
 */
export function ClaudeSetup({
  where,
  name,
  claude,
  onChanged,
  banner,
  live = true,
  open = false,
  onOpen,
  onShown,
}: {
  where: string
  name: string
  claude: ClaudeHere | null
  onChanged: () => void
  banner?: boolean
  live?: boolean
  open?: boolean
  onOpen?: (open: boolean) => void
  onShown?: (shown: boolean) => void
}) {
  const [here, setHere] = useState<ClaudeHere | null>(claude)
  const [login, setLogin] = useState<Login>({ state: 'idle' })
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [installing, setInstalling] = useState(false)
  const [code, setCode] = useState('')
  /** the last check from here said it needs something: the banner shows nothing before that */
  const [confirmed, setConfirmed] = useState(false)
  const [hiddenByYou, setHiddenByYou] = useState(() => closed.has(where))
  const looked = useRef(false)
  // (an answer older than what a check said meanwhile isn't news)
  useEffect(() => setHere((h) => (h && (!claude || claude.at < h.at) ? h : claude)), [claude])
  /** look now (it costs no tokens) */
  const look = useCallback(
    () =>
      wapi<Now & { claude: ClaudeHere }>('POST', `/api/claude/${where}/check`).then((r) => {
        setHere(r.claude)
        setConfirmed(claudeNeeds(r.claude))
        // a sign-in under way (started before the app was closed, or on another device) goes on here
        if (r.login.state === 'starting' || r.login.state === 'waiting' || r.login.state === 'finishing') setLogin((l) => (l.state === 'idle' ? r.login : l))
        if (r.install?.state === 'installing') setInstalling(true)
      }),
    [where],
  )
  const needs = claudeNeeds(here)
  // nothing known yet, or the banner is about to warn: look first
  useEffect(() => {
    if (!needs) {
      setConfirmed(false)
      if (here && !here.error) (closed.delete(where), setHiddenByYou(false))
    }
    if (here && !(banner && needs)) return void (looked.current = false)
    if (looked.current) return
    looked.current = true
    look().catch(() => {})
  }, [banner, here, needs, look, where])
  // while it needs something: again now and then, and when you come back to the app
  useLive(look, 60_000, Boolean(banner && live && needs && login.state === 'idle' && !busy && !installing))
  const took = (r: Now) => {
    // (the server restarted meanwhile: it knows of no sign-in any more)
    setLogin(r.login.state === 'idle' ? { state: 'failed', error: 'The sign-in was interrupted. Start again.' } : r.login)
    if (r.claude) setHere(r.claude)
    if (r.login.state === 'done') onChanged()
  }
  const tookInstall = (r: Now) => {
    setInstalling(r.install?.state === 'installing')
    if (r.install?.state === 'installing') return
    if (r.install?.state === 'failed') setError(r.install.error)
    if (r.claude) setHere(r.claude)
    onChanged()
  }
  const loginGoing = login.state === 'starting' || login.state === 'waiting' || login.state === 'finishing'
  // under way on the server: ask how it's going (a sign-in can also finish by itself, from a browser on that computer)
  useEffect(() => {
    if ((!loginGoing && !installing) || busy) return
    let live = true
    const t = setInterval(() => {
      wapi<Now>('GET', `/api/claude/${where}`).then((r) => {
        if (!live) return
        if (loginGoing) took(r)
        if (installing) tookInstall(r)
      }, () => {})
    }, 2000)
    return () => ((live = false), clearInterval(t))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loginGoing, installing, busy, where])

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
  const start = () => act('login', wapi<Now>('POST', `/api/claude/${where}/login`), (r) => (setCode(''), took(r)))
  const send = (c: string) => {
    if (!c.trim()) return
    act('code', wapi<Now>('POST', `/api/claude/${where}/login/code`, { code: c }), took)
  }
  const paste = () =>
    void navigator.clipboard?.readText?.().then(
      (t) => (setCode(t.trim()), send(t)),
      () => setError('The browser didn’t let Nodaro read the clipboard: long-press the box and Paste, then Finish.'),
    )
  const install = () => act('install', wapi<Now>('POST', `/api/claude/${where}/install`), tookInstall)
  const isInstalling = installing || busy === 'install'
  const starting = login.state === 'starting' || busy === 'login'

  const signingIn = loginGoing || login.state === 'failed' || busy === 'login'
  /** the banner's line: a sign-in under way or just done, or something confirmed that you didn't close */
  const line = Boolean(banner) && !hiddenByYou && (signingIn || login.state === 'done' || isInstalling || (needs && confirmed))
  useEffect(() => onShown?.(line), [line, onShown])
  useEffect(() => () => onShown?.(false), [onShown])
  const closeSheet = useCallback(() => onOpen?.(false), [onOpen])
  if (!banner && !here && !signingIn) return null

  const flow = (
    <>
      {starting && (
        <p className="hint">
          <Loader2 size={14} className="spin" /> Starting the sign-in on {name}…
        </p>
      )}
      {login.state === 'waiting' && busy !== 'login' && (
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
      {login.state === 'failed' && busy !== 'login' && (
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
        Claude ✓ signed in{here.method === 'oauth_token' ? ' (Nodaro’ sign-in)' : ''}{' '}
        <button className="text" disabled={!!busy} onClick={start}>
          Sign in again
        </button>
        {login.state === 'done' && flow}
      </p>
    )

  const recheck = (
    <button disabled={!!busy} onClick={() => act('check', look(), () => {})}>
      {busy === 'check' ? <Loader2 size={14} className="spin" /> : <RefreshCw size={14} />} Check again
    </button>
  )
  const body = (
    <div className="ws-claude">
      <div>
        {here && !here.error && !here.installed && (
          <p>
            Claude Code isn’t installed on {name}, so Automations and Ready for AI to-dos can’t run there.{' '}
            <button className="primary" disabled={!!busy || installing} onClick={install}>
              {isInstalling ? <Loader2 size={14} className="spin" /> : <Download size={14} />} {isInstalling ? 'Installing (a minute or two)…' : 'Install Claude Code'}
            </button>
          </p>
        )}
        {here && !here.error && here.installed && !here.loggedIn && login.state === 'idle' && busy !== 'login' && (
          <p>
            Claude isn’t signed in on {name}
            {where !== 'server' ? ' for Nodaro (it needs its own sign-in there, even if you use Claude on it yourself)' : ''}, so Automations and Ready for AI to-dos can’t
            run there.{' '}
            <button className="primary" disabled={!!busy} onClick={start}>
              <LogIn size={14} /> Sign in to Claude
            </button>
            {banner && <> {recheck}</>}
          </p>
        )}
        {here?.error && !signingIn && (
          <p className="hint">
            Couldn’t check Claude on {name}: {here.error} {recheck}{' '}
            <button disabled={!!busy} onClick={start}>
              <LogIn size={14} /> Sign in to Claude
            </button>
          </p>
        )}
        {banner && !here && !signingIn && (
          <p className="hint">
            <Loader2 size={14} className="spin" /> Checking Claude on {name}…
          </p>
        )}
        {banner && here?.loggedIn && !here.error && !signingIn && login.state !== 'done' && (
          <p>
            <Check size={14} /> Claude is signed in on {name}. If its runs are refused anyway:{' '}
            <button disabled={!!busy} onClick={start}>
              <LogIn size={14} /> Sign in again
            </button>
          </p>
        )}
        {flow}
        {error && <p className="status">❌ {error}</p>}
      </div>
    </div>
  )
  if (!banner) return body

  const text =
    login.state === 'done'
      ? `Claude is signed in on ${name}`
      : login.state === 'failed'
        ? `Claude’s sign-in on ${name} didn’t work`
        : signingIn
          ? `Signing in to Claude on ${name}…`
          : isInstalling
            ? `Installing Claude Code on ${name}…`
            : here?.installed === false
              ? `Claude Code isn’t installed on ${name}`
              : `Claude isn’t signed in on ${name}`
  return (
    <>
      {line && (
        <WsWarning
          icon={login.state === 'done' ? <Check size={16} /> : <AlertTriangle size={16} />}
          text={text}
          onClose={() => {
            if (login.state === 'done') return setLogin({ state: 'idle' })
            closed.add(where)
            setHiddenByYou(true)
          }}
        >
          {login.state !== 'done' && (
            <button
              className="primary"
              onClick={() => {
                onOpen?.(true)
                // one tap: the sheet opens with the sign-in already starting
                if (!signingIn && !busy && !installing) here?.installed === false ? install() : start()
              }}
            >
              {signingIn || isInstalling ? 'Continue' : here?.installed === false ? 'Install' : 'Sign in'}
            </button>
          )}
        </WsWarning>
      )}
      {open && (
        <WsSheet title={`Claude on ${name}`} onClose={closeSheet}>
          {body}
        </WsSheet>
      )}
    </>
  )
}
