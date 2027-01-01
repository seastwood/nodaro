import { useEffect, useState } from 'react'
import { Check, Copy, Laptop, Loader2, Monitor, RefreshCw, Trash2, UserPlus } from 'lucide-react'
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
 *   2. let Nodaro in: one line for ~/.ssh/authorized_keys (Remote Login on);
 *   3. confirm it's really that computer: its fingerprint, pinned from then on.
 * Then "Check" logs in and says what's there (tmux, git, claude, gh), and
 * whether Claude is signed in there for Nodaro (Install / Sign in, in place).
 *
 * A Windows PC (server: windowsSetup.ts) gets one PowerShell block instead of
 * step 2: it turns on OpenSSH Server, installs Git for Windows, makes Git Bash
 * the SSH shell and puts the key where Windows looks (an administrator's in
 * C:\ProgramData\ssh). Its tmux is psmux (server: tmuxSetup.ts). More users on one computer: "Add another user" (the
 * host key confirmed for one carries over to the others).
 */

export interface MachineInfo {
  id: string
  name: string
  host: string
  port: number
  user: string
  os?: 'windows'
  /** for a Windows PC: the PowerShell block that lets Nodaro in */
  windowsSetup?: string
  fingerprint: string | null
  status: { online: boolean | null; error: string | null; tunnel: boolean; tunnelError: string | null; at: number | null }
  claude?: ClaudeHere | null
  /** only there once a project works with Codex */
  codex?: ClaudeHere | null
  /** all projects work with Codex: Claude isn't asked for */
  onlyCodex?: boolean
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
  windows?: boolean
}

/** Copy text, or show it to copy by hand where the clipboard can't be used. */
function useCopy(): [string | null, (key: string, text: string, ask: string) => void] {
  const [copied, setCopied] = useState<string | null>(null)
  const copy = (key: string, text: string, ask: string) =>
    void navigator.clipboard?.writeText(text).then(
      () => (setCopied(key), setTimeout(() => setCopied(null), 1500)),
      () => window.prompt(ask, text),
    )
  return [copied, copy]
}

/** Prefilled from a computer already here: another user on it. */
interface SameComputer {
  host: string
  port: number
  os?: 'windows'
  name: string
}

export function Machines({ onChanged, onDone }: { onChanged: () => void; onDone: () => void }) {
  const [view, setView] = useState<View | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [adding, setAdding] = useState<false | true | SameComputer>(false)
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
      {view?.machines.map((m) => (
        <MachineRow key={m.id} m={m} pub={view.publicKey} onChanged={changed} onAnotherUser={() => setAdding({ host: m.host, port: m.port, os: m.os, name: m.name })} />
      ))}
      {view && adding && (
        <AddMachine
          key={typeof adding === 'object' ? adding.host : 'new'}
          same={typeof adding === 'object' ? adding : null}
          onAdded={() => (setAdding(false), changed())}
          onCancel={view.machines.length ? () => setAdding(false) : undefined}
        />
      )}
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

function AddMachine({ same, onAdded, onCancel }: { same: SameComputer | null; onAdded: () => void; onCancel?: () => void }) {
  const [kind, setKind] = useState<'unix' | 'windows'>(same?.os === 'windows' ? 'windows' : 'unix')
  const [name, setName] = useState('')
  const [host, setHost] = useState(same?.host ?? '')
  const [user, setUser] = useState('')
  const [port, setPort] = useState(same && same.port !== 22 ? String(same.port) : '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  return (
    <form
      className="ws-machine-add"
      onSubmit={(e) => {
        e.preventDefault()
        setBusy(true)
        setError(null)
        wapi('POST', '/api/machines', { name: name.trim() || undefined, host: host.trim(), user: user.trim(), port: port.trim() || undefined, os: kind === 'windows' ? 'windows' : 'unix' })
          .then(onAdded, (err: Error) => setError(err.message))
          .finally(() => setBusy(false))
      }}
    >
      {same ? (
        <p className="hint">
          Another user on <b>{same.name}</b>: Nodaro logs in as them too, as a computer of its own in this list. Its fingerprint is already confirmed.
        </p>
      ) : (
        <div className="ws-machine-kind" role="radiogroup" aria-label="What kind of computer">
          <button type="button" role="radio" aria-checked={kind === 'unix'} className={kind === 'unix' ? 'on' : ''} onClick={() => setKind('unix')}>
            <Laptop size={15} /> Mac or Linux
          </button>
          <button type="button" role="radio" aria-checked={kind === 'windows'} className={kind === 'windows' ? 'on' : ''} onClick={() => setKind('windows')}>
            <Monitor size={15} /> Windows
          </button>
        </div>
      )}
      {!same && (
        <p className="hint">
          {kind === 'windows' ? (
            <>Nothing to do on the PC yet: the next step gives you one block to paste into PowerShell there, which sets everything up.</>
          ) : (
            <>
              On a Mac, first turn on <b>Remote Login</b> (System Settings › General › Sharing).
            </>
          )}
        </p>
      )}
      <label>
        Name
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder={same ? `${same.name} (their user name)` : kind === 'windows' ? 'Gaming PC' : 'MacBook'} />
      </label>
      <label>
        Address
        <input
          value={host}
          onChange={(e) => setHost(e.target.value)}
          placeholder={kind === 'windows' ? '192.168.1.20 or the PC’s name' : '192.168.1.20, macbook.local or its WireGuard address'}
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          required
          readOnly={!!same}
        />
      </label>
      <label>
        {same ? 'Their user name there' : 'Your user name there'}
        <input
          value={user}
          onChange={(e) => setUser(e.target.value)}
          placeholder={kind === 'windows' ? 'the folder name in C:\\Users (whoami prints pc\\name: just the name)' : 'as `whoami` prints it'}
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          required
        />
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

function MachineRow({ m, pub, onChanged, onAnotherUser }: { m: MachineInfo; pub: View['publicKey']; onChanged: () => void; onAnotherUser: () => void }) {
  const [scanned, setScanned] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [check, setCheck] = useState<CheckResult | null>(null)
  const [copied, copy] = useCopy()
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
  const win = m.os === 'windows'
  return (
    <div className="ws-machine">
      <div className="ws-machine-head">
        {win ? <Monitor size={16} /> : <Laptop size={16} />}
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
          {win && m.windowsSetup ? (
            <li>
              Set up {m.name}: on it, open <b>PowerShell as administrator</b> (Start, type PowerShell, then Run as administrator), paste this and press Enter. It turns on
              Windows’ OpenSSH Server, installs Git for Windows if needed, makes Git Bash the SSH shell and lets in Nodaro’s own key for {m.user} (nothing else gets in). It’s
              safe to run again.
              <pre className="ws-machine-cmd ws-machine-script">{m.windowsSetup}</pre>
              <button onClick={() => copy('setup', m.windowsSetup!, 'Copy this and paste it into PowerShell (as administrator) on the PC:')}>
                {copied === 'setup' ? <Check size={14} /> : <Copy size={14} />} {copied === 'setup' ? 'Copied' : 'Copy'}
              </button>
              <span className="hint">It ends by printing a fingerprint: keep it for the next step.</span>
            </li>
          ) : (
            <li>
              Let Nodaro in: run this in Terminal on {m.name} (it adds Nodaro’s own key, nothing else gets in):
              <code className="ws-machine-cmd">{pub.command}</code>
              <button onClick={() => copy('key', pub.command, 'Copy this and run it in Terminal on the computer:')}>
                {copied === 'key' ? <Check size={14} /> : <Copy size={14} />} {copied === 'key' ? 'Copied' : 'Copy'}
              </button>
            </li>
          )}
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
                  {win ? (
                    <>It should match the fingerprint the setup printed.</>
                  ) : (
                    <>
                      On {m.name}, <code>ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub</code> should print the same.
                    </>
                  )}{' '}
                  At home on your own network you can simply trust it.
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
      {check?.windows && !m.onlyCodex && check.tools.claude === false && (
        <p className="hint">Claude Code on Windows uses Git Bash, which the setup installed. Install it below.</p>
      )}
      {check?.tools.tmux === false && <TmuxSetup where={m.id} name={m.name} />}
      {ready && m.status.online !== false && !m.onlyCodex && <ClaudeSetup key="claude" where={m.id} name={m.name} claude={m.claude ?? null} onChanged={onChanged} />}
      {ready && m.status.online !== false && m.codex !== undefined && <ClaudeSetup key="codex" agent="codex" where={m.id} name={m.name} claude={m.codex} onChanged={onChanged} />}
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
        <button className="text" onClick={onAnotherUser} title="Log in as another user on this computer too">
          <UserPlus size={14} /> Add another user
        </button>
        <button
          className="text"
          disabled={!!busy}
          onClick={() => run('kind', wapi('PATCH', `/api/machines/${m.id}`, { os: win ? 'unix' : 'windows' }), onChanged)}
          title={win ? 'It’s a Mac or Linux computer' : 'It’s a Windows PC: show its PowerShell setup'}
        >
          {win ? 'Not Windows?' : 'It’s Windows'}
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
