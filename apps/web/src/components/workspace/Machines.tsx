import { useEffect, useState } from 'react'
import { Check, Copy, Laptop, Loader2, RefreshCw, Trash2 } from 'lucide-react'
import { wapi } from '../../lib/workspaceApi'
import { ClaudeSetup, type ClaudeHere } from './ClaudeSignIn'
import { TmuxSetup } from './TmuxSetup'

/**
 * Computers (server: machines.ts)
 * ===============================
 *
 * Other computers a project can be on (your MacBook). Adding one takes three
 * steps, shown one at a time:
 *   1. its address and your user name there;
 *   2. let Reconnotes in: one line for ~/.ssh/authorized_keys (Remote Login on);
 *   3. confirm it's really that computer: its fingerprint, pinned from then on.
 * Then "Check" logs in and says what's there (tmux, git, claude, gh), and
 * whether Claude is signed in there for Reconnotes (Install / Sign in, in place).
 */

export interface MachineInfo {
  id: string
  name: string
  host: string
  port: number
  user: string
  fingerprint: string | null
  status: { online: boolean | null; error: string | null; tunnel: boolean; tunnelError: string | null; at: number | null }
  claude?: ClaudeHere | null
}
interface View {
  machines: MachineInfo[]
  publicKey: { line: string; command: string }
}
interface CheckResult {
  home: string
  system: string
  tools: Record<string, boolean>
  tunnel: boolean
  tunnelError: string | null
}

export function Machines({ onChanged, onDone }: { onChanged: () => void; onDone: () => void }) {
  const [view, setView] = useState<View | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const load = () =>
    wapi<View>('GET', '/api/machines').then(
      (v) => (setView(v), setError(null), v.machines.length || setAdding(true)),
      (e: Error) => setError(e.message),
    )
  useEffect(() => void load(), [])
  const changed = () => (void load(), onChanged())
  return (
    <div className="ws-new ws-machines">
      <h3>Computers</h3>
      <p className="hint">
        A project can be on another computer, like your MacBook. Its files, git, terminal tabs and Automations then run there, over SSH, while it’s awake and on your network
        (or WireGuard/Tailscale).
      </p>
      {error && <p className="status">❌ {error}</p>}
      {!view && !error && (
        <p className="hint">
          <Loader2 size={14} className="spin" /> Loading…
        </p>
      )}
      {view?.machines.map((m) => <MachineRow key={m.id} m={m} pub={view.publicKey} onChanged={changed} />)}
      {view && adding && <AddMachine onAdded={() => (setAdding(false), changed())} onCancel={view.machines.length ? () => setAdding(false) : undefined} />}
      <div className="row">
        {view && !adding && (
          <button onClick={() => setAdding(true)}>
            <Laptop size={15} /> Add a computer
          </button>
        )}
        <button className="primary" onClick={onDone}>
          Done
        </button>
      </div>
    </div>
  )
}

function AddMachine({ onAdded, onCancel }: { onAdded: () => void; onCancel?: () => void }) {
  const [name, setName] = useState('')
  const [host, setHost] = useState('')
  const [user, setUser] = useState('')
  const [port, setPort] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  return (
    <form
      className="ws-machine-add"
      onSubmit={(e) => {
        e.preventDefault()
        setBusy(true)
        setError(null)
        wapi('POST', '/api/machines', { name: name.trim() || undefined, host: host.trim(), user: user.trim(), port: port.trim() || undefined })
          .then(onAdded, (err: Error) => setError(err.message))
          .finally(() => setBusy(false))
      }}
    >
      <p className="hint">
        On a Mac, first turn on <b>Remote Login</b> (System Settings › General › Sharing).
      </p>
      <label>
        Name
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="MacBook" />
      </label>
      <label>
        Address
        <input value={host} onChange={(e) => setHost(e.target.value)} placeholder="192.168.1.20, macbook.local or its WireGuard address" autoCapitalize="off" autoCorrect="off" spellCheck={false} required />
      </label>
      <label>
        Your user name there
        <input value={user} onChange={(e) => setUser(e.target.value)} placeholder="as `whoami` prints it" autoCapitalize="off" autoCorrect="off" spellCheck={false} required />
      </label>
      <label>
        SSH port
        <input value={port} onChange={(e) => setPort(e.target.value)} placeholder="22" inputMode="numeric" />
      </label>
      {error && <p className="status">❌ {error}</p>}
      <div className="row">
        <button className="primary" type="submit" disabled={busy || !host.trim() || !user.trim()}>
          {busy ? 'Adding…' : 'Add it'}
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

function MachineRow({ m, pub, onChanged }: { m: MachineInfo; pub: View['publicKey']; onChanged: () => void }) {
  const [scanned, setScanned] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [check, setCheck] = useState<CheckResult | null>(null)
  const [copied, setCopied] = useState(false)
  const [editing, setEditing] = useState(false)
  const [host, setHost] = useState(m.host)
  const [name, setName] = useState(m.name)
  const run = <T,>(what: string, p: Promise<T>, then?: (r: T) => void) => {
    setBusy(what)
    setError(null)
    p.then(then, (e: Error) => setError(e.message)).finally(() => setBusy(null))
  }
  const ready = Boolean(m.fingerprint)
  const state = !ready ? 'Not set up yet' : m.status.online === false ? 'Offline' : m.status.online ? 'Online' : 'Not connected yet'
  const copy = () =>
    void navigator.clipboard?.writeText(pub.command).then(
      () => (setCopied(true), setTimeout(() => setCopied(false), 1500)),
      () => window.prompt('Copy this and run it in Terminal on the computer:', pub.command),
    )
  return (
    <div className="ws-machine">
      <div className="ws-machine-head">
        <Laptop size={16} />
        <b>{m.name}</b>
        <span className="ws-machine-addr">
          {m.user}@{m.host}
          {m.port !== 22 ? `:${m.port}` : ''}
        </span>
        <span className="ws-grow" />
        <span className={`ws-machine-state ${m.status.online === false ? 'off' : m.status.online ? 'on' : ''}`}>{state}</span>
      </div>
      {m.status.online === false && m.status.error && <p className="hint">{m.status.error}</p>}
      {!ready && (
        <ol className="ws-machine-steps">
          <li>
            Let Reconnotes in: run this in Terminal on {m.name} (it adds Reconnotes’ own key, nothing else gets in):
            <code className="ws-machine-cmd">{pub.command}</code>
            <button onClick={copy}>
              {copied ? <Check size={14} /> : <Copy size={14} />} {copied ? 'Copied' : 'Copy'}
            </button>
          </li>
          <li>
            Make sure it’s really {m.name}:{' '}
            {!scanned ? (
              <button disabled={!!busy} onClick={() => run('scan', wapi<{ fingerprint: string }>('POST', `/api/machines/${m.id}/scan`), (r) => setScanned(r.fingerprint))}>
                {busy === 'scan' ? <Loader2 size={14} className="spin" /> : null} Get its fingerprint
              </button>
            ) : (
              <>
                <code className="ws-machine-cmd">{scanned}</code>
                <span className="hint">
                  On {m.name}, <code>ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub</code> should print the same. At home on your own network you can simply trust it.
                </span>
                <button className="primary" disabled={!!busy} onClick={() => run('trust', wapi('POST', `/api/machines/${m.id}/trust`, { fingerprint: scanned }), onChanged)}>
                  {busy === 'trust' ? <Loader2 size={14} className="spin" /> : <Check size={14} />} It matches: trust it
                </button>
              </>
            )}
          </li>
        </ol>
      )}
      {check && (
        <p className="hint">
          {check.system} · home {check.home} ·{' '}
          {Object.entries(check.tools)
            .map(([t, ok]) => `${t} ${ok ? '✓' : '✗ missing'}`)
            .join(' · ')}
        </p>
      )}
      {check?.tools.tmux === false && <TmuxSetup where={m.id} name={m.name} />}
      {ready && m.status.online !== false && <ClaudeSetup where={m.id} name={m.name} claude={m.claude ?? null} onChanged={onChanged} />}
      {editing && (
        <form
          className="ws-machine-add"
          onSubmit={(e) => {
            e.preventDefault()
            run('edit', wapi('PATCH', `/api/machines/${m.id}`, { name: name.trim(), host: host.trim() }), () => (setEditing(false), onChanged()))
          }}
        >
          <label>
            Name
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="MacBook" />
          </label>
          <label>
            Address
            <input value={host} onChange={(e) => setHost(e.target.value)} autoCapitalize="off" autoCorrect="off" spellCheck={false} required />
          </label>
          {host.trim() !== m.host && <p className="hint">A new address asks you to confirm its fingerprint again.</p>}
          <div className="row">
            <button className="primary" type="submit" disabled={!!busy || !name.trim() || !host.trim()}>
              Save
            </button>
            <button type="button" className="text" onClick={() => (setEditing(false), setName(m.name), setHost(m.host))}>
              Cancel
            </button>
          </div>
        </form>
      )}
      {error && <p className="status">❌ {error}</p>}
      <div className="row ws-machine-tools">
        {ready && (
          <button disabled={!!busy} onClick={() => run('check', wapi<CheckResult>('POST', `/api/machines/${m.id}/check`), (r) => (setCheck(r), onChanged()))}>
            {busy === 'check' ? <Loader2 size={14} className="spin" /> : <RefreshCw size={14} />} Check
          </button>
        )}
        <button className="text" onClick={() => (setEditing(!editing), setName(m.name), setHost(m.host))}>
          Rename / change address
        </button>
        <button
          className="text"
          disabled={!!busy}
          onClick={() => {
            if (confirm(`Remove ${m.name}? Nothing on it is touched.`)) run('remove', wapi('DELETE', `/api/machines/${m.id}`), onChanged)
          }}
        >
          <Trash2 size={14} /> Remove
        </button>
      </div>
    </div>
  )
}
