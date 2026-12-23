import { useCallback, useEffect, useState } from 'react'
import { Check, Download, Loader2, RefreshCw, TerminalSquare } from 'lucide-react'
import { wapi } from '../../lib/workspaceApi'
import { WsSheet, WsWarning } from './WsWarning'

/**
 * tmux where a project is (server: tmuxSetup.ts)
 * ==============================================
 *
 * Without tmux on the project's computer (a Mac doesn't come with it), you can't
 * watch a run live and terminal tabs stop when the app closes. This says so and
 * fixes it in place: Install tmux (the server does it, via Homebrew), or, when
 * it needs your password there, a terminal tab on that computer with the
 * command typed in, then Check again. On a Windows PC it's psmux, a tmux for
 * Windows, which the server installs by itself.
 */

interface TmuxHere {
  installed: boolean
  os: string
  canInstall: boolean
  command: string | null
  error: string | null
}

interface InstallNow {
  tmux: TmuxHere | null
  install?: { state: 'idle' } | { state: 'installing' } | { state: 'failed'; error: string }
}

/** what's known per computer this page session (one look each, not one per project switch) */
const known = new Map<string, TmuxHere>()
const laterKey = (where: string) => `rn-tmux-later-${where}`

/**
 * `where`: "server" or a computer's id. `onTerminal`: types a command into a terminal tab on that computer
 * (the Workspace's project there); without it the command is shown to copy. `banner`: the Workspace's warning
 * (one line, its steps in a sheet; closing it means not now); otherwise a line in Computers.
 */
export function TmuxSetup({ where, name, banner, onTerminal }: { where: string; name: string; banner?: boolean; onTerminal?: (command: string) => void }) {
  const [here, setHere] = useState<TmuxHere | null>(known.get(where) ?? null)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [installing, setInstalling] = useState(false)
  const [done, setDone] = useState(false)
  const [typed, setTyped] = useState(false)
  const [open, setOpen] = useState(false)
  const closeSheet = useCallback(() => setOpen(false), [])
  const [later, setLater] = useState(() => Boolean(banner && localStorage.getItem(laterKey(where))))

  const look = (what: string | null) => {
    if (what) setBusy(what)
    setError(null)
    return wapi<{ tmux: TmuxHere }>('POST', `/api/tmux/${where}/check`)
      .then(
        (r) => {
          const was = known.get(where)
          known.set(where, r.tmux)
          setHere(r.tmux)
          if (r.tmux.installed && was && !was.installed) setDone(true)
          if (what && !r.tmux.installed) setError('tmux still isn’t there. Did the command finish?')
        },
        (e: Error) => what && setError(e.message),
      )
      .finally(() => what && setBusy(null))
  }
  useEffect(() => {
    setHere(known.get(where) ?? null)
    if (!known.has(where) && !later) void look(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [where])

  const tookInstall = (r: InstallNow) => {
    if (r.install?.state === 'installing') return setInstalling(true)
    setInstalling(false)
    if (r.tmux) (known.set(where, r.tmux), setHere(r.tmux))
    if (r.tmux?.installed) setDone(true)
    else setError(r.install?.state === 'failed' ? r.install.error : 'The installation was interrupted. Try again.')
  }
  const install = () => {
    setBusy('install')
    setError(null)
    wapi<InstallNow>('POST', `/api/tmux/${where}/install`)
      .then(tookInstall, (e: Error) => setError(e.message))
      .finally(() => setBusy(null))
  }
  // it goes on by itself on the server: ask until it ends
  useEffect(() => {
    if (!installing) return
    let live = true
    const t = setInterval(() => void wapi<InstallNow>('GET', `/api/tmux/${where}`).then((r) => live && tookInstall(r), () => {}), 2000)
    return () => ((live = false), clearInterval(t))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [installing, where])
  const inTerminal = () => {
    if (!here?.command || !onTerminal) return
    onTerminal(here.command)
    setTyped(true)
    // the terminal is behind the sheet
    setOpen(false)
  }

  if (done && banner)
    return (
      <WsWarning icon={<Check size={16} />} text={`tmux is installed on ${name}: new runs can be watched live`} onClose={() => setDone(false)}>
        {null}
      </WsWarning>
    )
  if (done)
    return (
      <div className="ws-claude">
        <p className="ws-claude-ok">
          <Check size={14} /> tmux is installed on {name}. Runs started from now on can be watched live (Watch), and terminal tabs keep running when you close the app.
        </p>
      </div>
    )
  if (!here || here.installed || later) return null

  const mac = here.os === 'mac'
  const noBrew = mac && !here.canInstall
  const body = (
    <div className="ws-claude">
      <div>
        <p>
          tmux isn’t installed on {name}, so you can’t watch Automations and Ready for AI runs live there (Watch shows only their output), and terminal tabs stop when you close the
          app.{' '}
          {here.canInstall && (
            <button className="primary" disabled={!!busy || installing} onClick={install}>
              {busy === 'install' || installing ? <Loader2 size={14} className="spin" /> : <Download size={14} />} {busy === 'install' || installing ? 'Installing (a minute or two)…' : 'Install tmux'}
            </button>
          )}
        </p>
        {here.os === 'windows' && (
          <p className="hint">On Windows this installs psmux, a free program that does what tmux does. It’s one file in this user’s own folder (.local\bin), and needs no administrator.</p>
        )}
        {!here.canInstall && here.command && (
          <>
            <p className="hint">
              {noBrew
                ? 'Your Mac has no Homebrew yet (the usual way to add tools like tmux). Installing it asks for your Mac password once, then tmux is installed with it:'
                : 'Installing it needs your password there:'}
            </p>
            {onTerminal ? (
              <p>
                <button className="primary" disabled={!!busy} onClick={inTerminal}>
                  <TerminalSquare size={14} /> Open a terminal on {name} to install it
                </button>{' '}
                {typed && <span className="hint">Enter your password there when it asks (it doesn’t show as you type), wait for it to finish, then </span>}
                <button disabled={!!busy} onClick={() => void look('check')}>
                  {busy === 'check' ? <Loader2 size={14} className="spin" /> : <RefreshCw size={14} />} Check again
                </button>
              </p>
            ) : (
              <p>
                <code className="ws-machine-cmd">{here.command}</code>{' '}
                <span className="hint">in Terminal there (or open a project on {name} and use the banner there), then </span>
                <button disabled={!!busy} onClick={() => void look('check')}>
                  {busy === 'check' ? <Loader2 size={14} className="spin" /> : <RefreshCw size={14} />} Check again
                </button>
              </p>
            )}
          </>
        )}
        {here.error && <p className="hint">{here.error}</p>}
        {error && <p className="status">❌ {error}</p>}
      </div>
    </div>
  )
  if (!banner) return body
  return (
    <>
      <WsWarning
        icon={<TerminalSquare size={16} />}
        text={error ?? `tmux isn’t installed on ${name}: runs can’t be watched live`}
        onClose={() => {
          localStorage.setItem(laterKey(where), String(Date.now()))
          setLater(true)
        }}
      >
        {typed ? (
          <button disabled={!!busy} onClick={() => void look('check')}>
            {busy === 'check' && <Loader2 size={14} className="spin" />} Check again
          </button>
        ) : (
          <button onClick={() => setOpen(true)}>Install…</button>
        )}
      </WsWarning>
      {open && (
        <WsSheet title={`tmux on ${name}`} onClose={closeSheet}>
          {body}
        </WsSheet>
      )}
    </>
  )
}
