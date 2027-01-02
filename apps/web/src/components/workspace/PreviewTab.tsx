import { useEffect, useRef, useState } from 'react'
import { Capacitor } from '@capacitor/core'
import { ExternalLink, Loader2, Play, RotateCw, Settings2, Sparkles, Square, SquareTerminal } from 'lucide-react'
import { openExternal } from '../../lib/appLinks'
import { NO_ERRORS, atMost, heard, reportText } from '../../lib/previewReport'
import { settings } from '../../lib/settings'
import { safeLocalGet, safeLocalSet } from '../../lib/store'
import { useLive } from '../../lib/useLive'
import { q, wapi, type Project, type RunConfig, type RunSuggestion, type RunView } from '../../lib/workspaceApi'
import type { MachineBrief } from './NewProject'
import { SendPreview } from './SendPreview'

/**
 * Run and preview
 * ===============
 *
 * The project's saved run command (server: runs.ts): run it, stop it, its
 * terminal, and what it shows, beside the code. The page shown is code being
 * tried out, so it comes from an address of its own (server: previewServer.ts),
 * never Nodaro's: to the browser it's another site, without your notes or your
 * sign-in. Each opening uses a ticket the unlocked workspace asks for.
 *
 * The page tells its errors (server: previewErrors.ts); with what the run said,
 * "Send to AI" makes them a to-do, once you've seen the text (SendPreview.tsx).
 */

const SIZES = { fit: null, phone: [390, 844], tablet: [820, 1180] } as const
type Size = keyof typeof SIZES
const SIZE_KEY = 'nodaro.previewSize'
/** what the frame may do. Not here: navigating the app (allow-top-navigation), or windows free of these rules */
const SANDBOX = 'allow-scripts allow-same-origin allow-forms allow-modals allow-popups allow-downloads allow-pointer-lock'
const ALLOW = 'fullscreen; autoplay; gamepad'
/** plain files played through Nodaro's own address: without allow-same-origin, ever (the server says the same) */
const PLAY_SANDBOX = 'allow-scripts allow-forms allow-modals allow-pointer-lock'
/** the frame's sign-in is over (server: CLOSED_MESSAGE) */
const CLOSED = 'nodaro-preview:closed'

/** An address that is the app's own (or its server's): never shown in the frame. */
export function ownOrigin(url: string): boolean {
  try {
    const o = new URL(url).origin
    return o === location.origin || o === new URL(settings.get().serverUrl || location.origin, location.origin).origin
  } catch {
    return true
  }
}

const api = <T,>(project: string, method: string, what: string, body?: unknown) => wapi<T>(method, `/api/projects/${project}/${what}`, body)

export function PreviewTab({ project, machines, visible, onTerminal, onOpenTodo }: { project: Project; machines: MachineBrief[]; visible: boolean; /** its terminal, as a tab */ onTerminal: () => void; /** "noteId:itemId" */ onOpenTodo: (ref: string) => void }) {
  const [view, setView] = useState<RunView | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [said, setSaid] = useState<string[]>([])
  const [busy, setBusy] = useState<'start' | 'stop' | 'pull' | null>(null)
  const [editing, setEditing] = useState(false)
  const [path, setPath] = useState('/')
  const [frame, setFrame] = useState<{ url: string; n: number; here: boolean } | null>(null)
  /** does this device reach the preview address? null: not asked yet */
  const [reach, setReach] = useState<boolean | null>(null)
  const [size, setSizeOnly] = useState<Size>(() => {
    const v = safeLocalGet<{ v: Size }>(SIZE_KEY, { v: 'fit' }).v
    return v in SIZES ? v : 'fit'
  })
  const setSize = (v: Size) => (setSizeOnly(v), safeLocalSet(SIZE_KEY, { v }))
  const [hereNoteHidden, setHereNoteHidden] = useState(false)
  const [addressHelp, setAddressHelp] = useState<'auto' | 'open' | 'closed'>('auto')
  const addressButton = useRef<HTMLButtonElement>(null)
  /** the port kept although its output names another */
  const [keptPort, setKeptPort] = useState<number | null>(null)
  const frameEl = useRef<HTMLIFrameElement | null>(null)
  const opened = useRef(0)
  /** what the page shown said went wrong */
  const [pageErrors, setPageErrors] = useState(NO_ERRORS)
  /** the text about to be sent to AI, as it was when asked for */
  const [sending, setSending] = useState<string | null>(null)
  const [sent, setSent] = useState<string | null>(null)

  const run = view?.run ?? null
  const status = view?.status
  const running = status?.state === 'running'
  const files = run?.kind === 'files'
  const address = view?.preview.address ?? ''

  const load = async () => {
    try {
      setView(await api<RunView>(project.id, 'GET', 'run'))
      setError(null)
    } catch (e) {
      setError((e as Error).message)
    }
  }
  useEffect(() => {
    void load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project.id])
  useLive(load, running && !status?.answering ? 2500 : 10_000, visible && !busy && !editing && Boolean(run))

  const act = async (what: 'start' | 'stop' | 'pull') => {
    setBusy(what)
    setError(null)
    setSaid([])
    try {
      const r = await api<RunView>(project.id, 'POST', `run/${what}`)
      setView(r)
      setSaid(r.messages ?? [])
      if (what !== 'pull') setFrame(null)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(null)
    }
  }

  // plain files play without the preview's address: where it isn't reached, they come through Nodaro's own, sandboxed
  const here = files && reach === false && view!.preview.port !== 0

  /** a ticket's address: opens the preview once, within a minute */
  const ticket = async (to: string) => {
    if (here) {
      const { path } = await api<{ path: string }>(project.id, 'POST', 'preview', { to, here: true })
      return new URL(path, settings.get().serverUrl || location.origin).href
    }
    const { url } = await api<{ url: string }>(project.id, 'POST', 'preview', { to })
    if (ownOrigin(url)) throw new Error('The preview’s address is Nodaro’s own. Set another one below.')
    return url
  }
  const open = async (to = path) => {
    opened.current = Date.now()
    try {
      const url = await ticket(to)
      setFrame((f) => ({ url, n: (f?.n ?? 0) + 1, here }))
    } catch (e) {
      setError((e as Error).message)
    }
  }
  const openWindow = async () => {
    if (Capacitor.isNativePlatform()) return void ticket(path).then(openExternal, (e: Error) => setError(e.message))
    // the window first: one opened after waiting for the server is blocked as a pop-up
    const w = window.open('', '_blank')
    // what runs there can't reach back to the app
    if (w) w.opener = null
    try {
      const url = await ticket(path)
      if (w) w.location.replace(url)
      else setError('The browser blocked the window: allow pop-ups for Nodaro.')
    } catch (e) {
      w?.close()
      setError((e as Error).message)
    }
  }

  // before showing it: is the address reached from here at all? (a frame that can't load says nothing)
  const ask = async () => {
    setReach(null)
    try {
      const r = await fetch(`${address}/__nodaro/ping`, { signal: AbortSignal.timeout(files ? 3000 : 6000), cache: 'no-store', credentials: 'omit' })
      setReach(((await r.json()) as { nodaroPreview?: boolean }).nodaroPreview === true)
    } catch {
      setReach(false)
      setFrame(null)
    }
  }
  useEffect(() => {
    if (address && view?.preview.port) void ask()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [address, view?.preview.port, view?.preview.listening])
  const ready = Boolean(run && status?.answering && (reach || here))
  useEffect(() => {
    if (ready && visible && !frame && !editing) void open()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, visible, frame === null, editing])
  // the preview's own address is reached after all: shown from there instead
  useEffect(() => {
    if (reach && frame?.here) setFrame(null)
  }, [reach, frame])
  // it ended: its last words instead of a page that no longer answers
  const over = Boolean(run && !files && status && !running && status.state !== 'unknown')
  useEffect(() => {
    if (over) setFrame(null)
  }, [over])

  useEffect(() => {
    setPageErrors(NO_ERRORS)
    if (!frame) return
    // from the page in the frame, at the preview's own address, and nowhere else (not a site it went on to – though
    // a sandboxed page, played here, can't be told from one: what's heard is shown before it's sent anyway)
    // (a sandboxed page's origin is "null")
    const from = frame.here ? 'null' : new URL(frame.url).origin
    const ok = atMost(20)
    const message = (e: MessageEvent) => {
      if (!frameEl.current || e.source !== frameEl.current.contentWindow || e.origin !== from || e.data === CLOSED || !ok()) return
      setPageErrors((now) => heard(now, e.data))
    }
    window.addEventListener('message', message)
    return () => window.removeEventListener('message', message)
  }, [frame])

  const openRef = useRef(open)
  openRef.current = open
  useEffect(() => {
    // the server restarted, or the sign-in ran out: opened again, but never in a tight loop
    const message = (e: MessageEvent) => {
      if (e.data !== CLOSED || !frameEl.current || e.source !== frameEl.current.contentWindow) return
      if (Date.now() - opened.current > 8000) void openRef.current()
    }
    window.addEventListener('message', message)
    return () => window.removeEventListener('message', message)
  }, [])
  useEffect(() => {
    if (!files) return
    // plain files have no live reload of their own: a file saved here shows at once
    const onSaved = (e: Event) => (e as CustomEvent<{ project: string }>).detail?.project === project.id && frameEl.current && void openRef.current()
    window.addEventListener('nodaro:file-saved', onSaved)
    return () => window.removeEventListener('nodaro:file-saved', onSaved)
  }, [files, project.id])

  // a phone's or tablet's size, made to fit the room there is
  const [stage, setStage] = useState<HTMLDivElement | null>(null)
  const [room, setRoom] = useState({ w: 0, h: 0 })
  useEffect(() => {
    if (!stage) return
    const ro = new ResizeObserver(() => setRoom({ w: stage.clientWidth, h: stage.clientHeight }))
    ro.observe(stage)
    return () => ro.disconnect()
  }, [stage])
  const dims = SIZES[size]
  const scale = dims && room.w && room.h ? Math.min(1, (room.w - 24) / dims[0], (room.h - 24) / dims[1]) : 1

  if (!view) return <div className="ws-preview">{error ? <p className="ws-empty">❌ {error}</p> : <p className="ws-empty">Looking…</p>}</div>
  if (!run || editing)
    return (
      <RunForm
        project={project}
        machines={machines}
        run={run}
        onCancel={run ? () => setEditing(false) : null}
        onSaved={(v) => {
          setView(v)
          setSaid(v.messages ?? [])
          setEditing(false)
          setFrame(null)
          setError(null)
        }}
      />
    )

  const whereId = run.where === null ? (project.machineId ?? null) : run.where === 'server' ? null : run.where
  const where = whereId ? (machines.find((m) => m.id === whereId)?.name ?? 'the other computer') : 'the server'
  const state =
    status!.state === 'unknown'
      ? `Can’t tell: ${status!.error ?? 'its computer didn’t answer'}`
      : files
        ? `Plain files on ${where}`
        : busy === 'start'
          ? 'Starting…'
          : running
            ? status!.answering
              ? `Running on ${where}, port ${status!.port}`
              : status!.port
                ? `Starting on ${where}: nothing answers on port ${status!.port} yet`
                : `Running on ${where}: waiting for it to say its port`
            : status!.state === 'ended'
              ? `Ended by itself${status!.code ? ` with an error (exit ${status!.code})` : ''}`
              : 'Not running'
  // it moved to another port than the saved one (that one was taken, maybe by another project, which then shows
  // here); or no port is saved and its output names several
  const port = status!.port
  const other = running && port !== null && port !== keptPort && (run.port === null || !status!.ports.includes(port)) ? status!.ports.find((p) => p !== port) : undefined
  const useOther = async () => {
    try {
      setView(await api<RunView>(project.id, 'PUT', 'run', { ...run, port: other }))
      setFrame(null)
    } catch (e) {
      setError((e as Error).message)
    }
  }

  // (played here, its errors name addresses with the key in them: never in a to-do)
  const report = () => reportText({ state, command: files ? '' : run.command, errors: pageErrors, log: files ? '' : status!.log, address: frame ? new URL(frame.url).origin : '' }).replace(/(https?:\/\/[^\s/]+)?\/__play\/[\w-]+/g, '')
  const wrong = pageErrors.list.length
  const addressUnavailable = view.preview.port !== 0 && reach === false
  const showAddress = addressUnavailable && (addressHelp === 'open' || (addressHelp === 'auto' && !here))
  const showHereNote = here && !hereNoteHidden && !showAddress

  return (
    <div className="ws-preview">
      <div className="ws-preview-bar">
        {!files &&
          (running ? (
            <button onClick={() => void act('stop')} disabled={busy !== null} title="Stop it, and everything it started">
              {busy === 'stop' ? <Loader2 size={14} className="spin" /> : <Square size={14} />} Stop
            </button>
          ) : (
            <button className="primary" onClick={() => void act('start')} disabled={busy !== null} title={run.command}>
              {busy === 'start' ? <Loader2 size={14} className="spin" /> : <Play size={14} />} Run
            </button>
          ))}
        {!files && (
          <button onClick={onTerminal} disabled={status!.state === 'none'} aria-label="Its terminal" title="Its terminal: everything it says, and the keys it takes">
            <SquareTerminal size={14} />
          </button>
        )}
        {run.where !== null && (
          <button onClick={() => void act('pull')} disabled={busy !== null} title={`Get the latest from git into the copy on ${where}`}>
            {busy === 'pull' ? <Loader2 size={14} className="spin" /> : null} Pull first
          </button>
        )}
        <span className="ws-preview-state" role="status">
          {state}
        </span>
        <form
          onSubmit={(e) => {
            e.preventDefault()
            const to = path.trim().startsWith('/') ? path.trim() : `/${path.trim()}`
            setPath(to)
            if (ready) void open(to)
          }}
        >
          <input value={path} onChange={(e) => setPath(e.target.value)} aria-label="Page to show" title="The page to show, like /about" autoCapitalize="off" autoCorrect="off" spellCheck={false} />
        </form>
        <button onClick={() => void open()} disabled={!ready} aria-label="Reload the preview" title="Reload">
          <RotateCw size={14} />
        </button>
        <select value={size} onChange={(e) => setSize(e.target.value as Size)} aria-label="Size of the preview" title="Size">
          <option value="fit">Full size</option>
          <option value="phone">Phone</option>
          <option value="tablet">Tablet</option>
        </select>
        <button
          onClick={() => (setSent(null), setSending(report()))}
          disabled={!wrong && (files || !status!.log.trim())}
          aria-label={wrong ? `Send to AI: ${wrong} ${wrong === 1 ? 'error' : 'errors'} in the page` : 'Send to AI'}
          title="Send the page’s errors and what the run said to AI. You see the text first."
        >
          <Sparkles size={14} /> {wrong ? `${wrong} ${wrong === 1 ? 'error' : 'errors'}` : 'Send to AI'}
        </button>
        <button onClick={() => void openWindow()} disabled={!ready && !(Capacitor.isNativePlatform() && status!.answering)} aria-label="Open the preview in its own window" title="Open in its own window">
          <ExternalLink size={14} />
        </button>
        <button onClick={() => (setEditing(true), setFrame(null))} aria-label="How it’s run" title="How it’s run: the command, port, computer and folder">
          <Settings2 size={14} />
        </button>
        {addressUnavailable && !showHereNote && (
          <button ref={addressButton} aria-expanded={showAddress} onClick={() => setAddressHelp(showAddress ? 'closed' : 'open')}>
            Preview address
          </button>
        )}
      </div>
      {error && (
        <p className="ws-preview-note" role="alert">
          <span>❌ {error}</span>
          <button onClick={() => setError(null)}>OK</button>
        </p>
      )}
      {sent && (
        <p className="ws-preview-note" role="status">
          <span>Sent: it’s a to-do now, Ready for AI.</span>
          <button onClick={() => onOpenTodo(sent)}>Open it</button>
          <button onClick={() => setSent(null)}>OK</button>
        </p>
      )}
      {sending !== null && <SendPreview project={project.id} text={sending} onClose={() => setSending(null)} onSent={(task) => (setSending(null), setSent(task))} />}
      {said.length > 0 && (
        <p className="ws-preview-note">
          <span>{said.join(' ')}</span>
          <button onClick={() => setSaid([])}>OK</button>
        </p>
      )}
      {other !== undefined && (
        <p className="ws-preview-note">
          <span>{run.port === null ? `Its output also names port ${other}.` : `Its output says it’s on port ${other}, not ${port}. What answers on ${port} may be another project.`}</span>
          <button onClick={() => void useOther()}>Use {other}</button>
          <button onClick={() => setKeptPort(port)}>Keep {port}</button>
        </p>
      )}
      {view.preview.port === 0 ? (
        <p className="ws-preview-note">
          <span>Previews are switched off on this server (NODARO_PREVIEW_PORT is 0). Running still works.</span>
        </p>
      ) : showAddress ? (
        <AddressHelp
          view={view}
          onAgain={() => void ask()}
          onSet={(preview) => (setFrame(null), setView({ ...view, preview }))}
          onClose={() => {
            setAddressHelp('closed')
            addressButton.current?.focus()
          }}
        />
      ) : showHereNote ? (
        <p className="ws-preview-note">
          <span>Playing through Nodaro’s own address, sealed off from your notes. What the page saves is forgotten when it reloads, and some games need previews set up.</span>
          <button onClick={() => (setHereNoteHidden(true), setAddressHelp('open'))}>Set up previews</button>
          <button onClick={() => setHereNoteHidden(true)}>OK</button>
        </p>
      ) : null}
      {frame ? (
        <div className={`ws-preview-stage${dims ? ' sized' : ''}`} ref={setStage}>
          <iframe
            key={frame.n}
            ref={frameEl}
            src={frame.url}
            title={`Preview of ${project.name}`}
            sandbox={frame.here ? PLAY_SANDBOX : SANDBOX}
            allow={ALLOW}
            referrerPolicy="no-referrer"
            style={dims ? { width: dims[0], height: dims[1], transform: `scale(${scale})` } : undefined}
          />
        </div>
      ) : !files && status!.log ? (
        <pre className="ws-preview-log" tabIndex={0} aria-label="What it said last">
          {status!.log}
        </pre>
      ) : (
        <p className="ws-empty">{files ? (status!.answering ? 'Opening…' : 'Its folder can’t be found.') : running ? 'It hasn’t said anything yet.' : `Run starts “${run.command}” and shows it here. It goes on when you close Nodaro, until you stop it.`}</p>
      )}
    </div>
  )
}

/** The preview address isn't reached from this device: why that can be, and setting another. */
function AddressHelp({ view, onAgain, onSet, onClose }: { view: RunView; onAgain: () => void; onSet: (p: RunView['preview']) => void; onClose: () => void }) {
  const { address, port, listening } = view.preview
  const [value, setValue] = useState(view.preview.addressSet ? address : '')
  const [error, setError] = useState<string | null>(null)
  const save = () =>
    wapi<RunView['preview']>('PUT', '/api/preview-address', { address: value.trim() || null }).then(
      (p) => (setError(null), onSet(p), p.address === address && onAgain()),
      (e: Error) => setError(e.message),
    )
  return (
    <form className="ws-preview-note" onSubmit={(e) => (e.preventDefault(), void save())}>
      <span>
        {listening ? (
          <>
            This device can’t reach the preview’s address, <b>{address}</b>. If your browser warns about its certificate, <button type="button" className="text" onClick={() => openExternal(`${address}/__nodaro/ping`)}>open it once</button> and accept it. If a
            firewall is in the way, allow port {port}. If you open Nodaro through a domain, give previews one of their own that leads to port {port}, and set it here. Typing that address into the browser yourself shows
            “closed”: a preview opens only from this tab.
          </>
        ) : (
          <>The preview port ({port}) isn’t open on the server: another program may be using it. The server’s log says why.</>
        )}
        {error && <span role="alert"> ❌ {error}</span>}
      </span>
      <input value={value} onChange={(e) => setValue(e.target.value)} placeholder="https://preview.example.com" aria-label="Address for previews" autoCapitalize="off" autoCorrect="off" spellCheck={false} />
      <button type="submit">Save</button>
      <button type="button" onClick={onAgain}>
        Try again
      </button>
      <button type="button" onClick={onClose}>Close</button>
    </form>
  )
}

/** How the project is run: suggestions from its files, and each thing to change. */
function RunForm({ project, machines, run, onCancel, onSaved }: { project: Project; machines: MachineBrief[]; run: RunConfig | null; onCancel: (() => void) | null; onSaved: (v: RunView) => void }) {
  const [kind, setKind] = useState<RunConfig['kind']>(run?.kind ?? 'command')
  const [command, setCommand] = useState(run?.command ?? '')
  const [port, setPort] = useState(run?.port ? String(run.port) : '')
  const [where, setWhere] = useState(run?.where ?? '')
  const [dir, setDir] = useState(run?.dir ?? '')
  const [pull, setPull] = useState(run?.pull ?? false)
  const [found, setFound] = useState<{ dir: string; suggestions: RunSuggestion[] } | null>(null)
  const [foundError, setFoundError] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const own = project.machineId ? (machines.find((m) => m.id === project.machineId)?.name ?? 'the other computer') : 'the server'

  const pick = (s: RunSuggestion) => {
    setKind(s.kind)
    if (s.kind === 'command') {
      setCommand(s.command)
      setPort(s.port ? String(s.port) : '')
    }
    setDir(s.dir)
  }
  const touched = useRef(Boolean(run))
  // what the folder can be run with (after a pause, while its name is typed)
  useEffect(() => {
    let live = true
    setFoundError(null)
    const t = setTimeout(
      () =>
        void api<{ dir: string; suggestions: RunSuggestion[] }>(project.id, 'GET', `run/suggest?where=${q(where)}&dir=${q(dir)}`).then(
          (r) => {
            if (!live) return
            setFound(r)
            // nothing filled in yet: the likeliest one
            if (!touched.current && r.suggestions[0]) pick(r.suggestions[0])
            touched.current = true
          },
          (e: Error) => live && (setFound(null), setFoundError(e.message)),
        ),
      touched.current ? 500 : 0,
    )
    return () => {
      live = false
      clearTimeout(t)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project.id, where, dir])

  const save = async () => {
    setBusy(true)
    setError(null)
    try {
      onSaved(await api<RunView>(project.id, 'PUT', 'run', { kind, command, port: port.trim() || null, where: where || null, dir, pull }))
    } catch (e) {
      setError((e as Error).message)
      setBusy(false)
    }
  }
  const plain = { autoCapitalize: 'off', autoCorrect: 'off', spellCheck: false }
  return (
    <form
      className="ws-new ws-run-form"
      onSubmit={(e) => {
        e.preventDefault()
        void save()
      }}
      onChange={() => (touched.current = true)}
    >
      <h3>Run {project.name}</h3>
      <p className="hint">See the project beside its code: a website, a browser game, or plain HTML files. It opens at an address apart from Nodaro’s, so what you try out can’t reach your notes.</p>
      <p className="hint">A game or app with a window of its own (made with Godot, Unity or Electron, say) can’t be shown here: make a web version of it to see it, or open it on your computer.</p>
      {found && found.suggestions.length > 0 && (
        <div className="ws-preview-picks" role="group" aria-label="Suggestions">
          {found.suggestions.map((s) => (
            <button key={`${s.kind} ${s.command} ${s.dir}`} type="button" onClick={() => pick(s)} title={s.command || `The files in ${s.dir || 'the folder'}`}>
              {s.from}
            </button>
          ))}
        </div>
      )}
      <label>
        What it is
        <select value={kind} onChange={(e) => setKind(e.target.value as RunConfig['kind'])}>
          <option value="command">A command that serves it</option>
          <option value="files">Plain HTML files</option>
        </select>
      </label>
      {kind === 'command' && (
        <>
          <label>
            Command
            <input value={command} onChange={(e) => setCommand(e.target.value)} placeholder="npm run dev" {...plain} />
          </label>
          <label>
            Port
            <input value={port} onChange={(e) => setPort(e.target.value)} placeholder="The one its output names" inputMode="numeric" {...plain} />
          </label>
        </>
      )}
      <label>
        Where it runs
        <select value={where} onChange={(e) => (setWhere(e.target.value), setDir(''))}>
          <option value="">{own === 'the server' ? 'The server' : own} (where the project is)</option>
          {project.machineId && <option value="server">The server</option>}
          {machines
            .filter((m) => m.ready && m.id !== project.machineId)
            .map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
                {m.online === false ? ' (offline)' : ''}
              </option>
            ))}
        </select>
      </label>
      <label>
        Folder
        <input value={dir} onChange={(e) => setDir(e.target.value)} placeholder={where ? `The same folder there: ~/${project.dir.replace(/^\/(Users|home)\/[^/]+\/|^\/root\/|^\/c\/Users\/[^/]+\//, '')}` : 'The project’s own folder'} {...plain} />
        {foundError && <small>❌ {foundError}</small>}
      </label>
      {where && <p className="hint">It runs the copy of the project that’s already on that computer. Changes you haven’t committed and pushed here aren’t in it.</p>}
      {kind === 'command' && (
        <label className="ws-preview-pull">
          <input type="checkbox" checked={pull} onChange={(e) => setPull(e.target.checked)} /> Get the latest from git each time it starts
        </label>
      )}
      {error && <p className="status" role="alert">❌ {error}</p>}
      <div className="row">
        <button className="primary" type="submit" disabled={busy || (kind === 'command' && !command.trim())}>
          {busy ? 'Saving…' : 'Save'}
        </button>
        {onCancel && (
          <button type="button" className="text" onClick={onCancel}>
            Cancel
          </button>
        )}
      </div>
    </form>
  )
}
