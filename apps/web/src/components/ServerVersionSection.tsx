import { useEffect, useState } from 'react'
import { Copy, RefreshCw, RotateCcw, Download } from 'lucide-react'
import { diskText, installUpdate, installable, loadUpdates, rollBackUpdate, runsText, setUpdateMode, short, useUpdates, type UpdateMode } from '../lib/serverUpdates'

const MODES: { id: UpdateMode; label: string; hint: string }[] = [
  { id: 'off', label: 'Off', hint: 'The server only updates when you run the command below.' },
  { id: 'ask', label: 'Ask me', hint: 'When a newer version has passed CI, the app shows “Update ready – Install”.' },
  { id: 'auto', label: 'Automatically', hint: 'When a newer version on main has passed CI, the server installs it by itself (while AI runs are going, at most every 30 minutes). If it doesn’t start, it goes back to the version before.' },
]

function CopyCommand({ command, label }: { command: string; label?: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <div className="row">
      {!label && <code className="server-update-command">{command}</code>}
      <button
        onClick={async () => {
          await navigator.clipboard.writeText(command).catch(() => {})
          setCopied(true)
          setTimeout(() => setCopied(false), 1400)
        }}
        title={label ?? 'Copy the command'}
      >
        <Copy size={14} /> {copied ? 'Copied' : (label ?? 'Copy')}
      </button>
    </div>
  )
}

/** Settings › Sync › Updates: which version the server runs, how it updates (Off / Ask me / Automatically), Install and Roll back. */
export function ServerVersionSection() {
  const { status: s, unsupported, error, following } = useUpdates()
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState<string | null>(null)

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true)
    setFailed(null)
    try {
      await fn()
    } catch (e) {
      setFailed((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  useEffect(() => void loadUpdates(), [])

  const runs = s?.commit ? `${short(s.commit)}${s.date ? `, from ${new Date(s.date).toLocaleDateString()}` : ''}` : null
  const ci = s?.behind
    ? { green: 'passed CI', pending: 'CI still running', failed: 'CI failed', cancelled: 'CI stopped for a newer commit', none: 'CI hasn’t started on it yet', unknown: 'CI result unknown' }[s.ci]
    : null
  const target = installable(s)
  const mode = MODES.find((m) => m.id === s?.mode)

  return (
    <section>
      <h3>Updates</h3>
      {unsupported && (
        <p className="status">
          This server is too old for updates from the app. Update it once on the server with <code>cd /opt/nodaro && sudo git pull && sudo bash scripts/update.sh</code>; after that it’s <code>sudo nodaro-update</code>.
        </p>
      )}
      {(error || failed) && <p className="status">❌ {failed ?? error}</p>}
      {s && (
        <>
          <p className="hint">
            {runs ? `The server runs ${runs}. ` : ''}
            {s.behind === 0 && 'That’s the newest version.'}
            {s.behind !== null && s.behind > 0 && (
              <strong>
                {s.behind} update{s.behind === 1 ? '' : 's'} behind ({short(s.latest)}, {ci}).
              </strong>
            )}
            {!s.docker && s.behind !== null && s.behind > 0 && s.ci !== 'green' && (
              <>
                {' '}
                {target
                  ? `The newest one that passed CI is ${short(target.sha)} (${target.behind} of the ${s.behind}): that’s what gets installed.`
                  : s.ci === 'failed'
                    ? 'None of the newer ones has passed CI, so nothing is installed until a fix does.'
                    : 'None of the newer ones has passed CI yet; it installs once one does (CI takes about 10 minutes).'}
              </>
            )}
            {s.behind === null && s.error}
          </p>

          {s.lowDisk && s.diskFreeMb != null && <p className="status">⚠ {diskText(s)}</p>}

          {!s.docker && (
            <label>
              Update the server
              <select value={s.mode} disabled={busy} onChange={(e) => void run(() => setUpdateMode(e.target.value as UpdateMode))}>
                {MODES.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </select>
            </label>
          )}
          {!s.docker && mode && <p className="hint">{mode.hint}</p>}

          {!following && !!s.waitingFor?.length && (
            <div className="row">
              <p className="status">
                ⏳ The update installs in a moment: {runsText(s.waitingFor)} {s.waitingFor.length === 1 ? 'is' : 'are'} just starting or saving finished work. Runs in the middle of their work don’t hold it up: they go on while Nodaro restarts.
              </p>
              <button onClick={() => void run(() => installUpdate(true))} disabled={busy} title="Install without waiting: a run that is just starting or saving its work may be interrupted">
                <Download size={14} /> Install now
              </button>
            </div>
          )}

          {following ? (
            <p className="status">{following.action === 'install' ? 'Installing the update' : 'Going back'} – the server restarts, which takes a minute or two…</p>
          ) : (
            s.last && (
              <p className={s.last.state === 'done' ? 'hint' : 'status'}>
                {s.last.state === 'done' ? '✅' : s.last.state === 'installing' ? '⏳' : '⚠'} {s.last.message} <span className="hint">({new Date(s.last.at).toLocaleString()})</span>
              </p>
            )
          )}

          {s.helper.installed ? (
            <div className="row">
              {s.behind !== null && s.behind > 0 && (
                <button onClick={() => void run(installUpdate)} disabled={busy || !!following || !s.ready || !!s.waitingFor?.length} title={s.ready && target ? `Install ${short(target.sha)}` : 'Only versions that passed CI are installed'}>
                  <Download size={14} /> Install {short(target?.sha ?? s.latest)}
                </button>
              )}
              {s.helper.previous && (
                <button onClick={() => void run(rollBackUpdate)} disabled={busy || !!following} title={`Go back to the version before (${short(s.helper.previous)})`}>
                  <RotateCcw size={14} /> Roll back to {short(s.helper.previous)}
                </button>
              )}
            </div>
          ) : (
            !s.docker &&
            s.mode !== 'off' &&
            s.commit && (
              <>
                <p className="hint">For the server to update itself, install its updater once. On the server, run:</p>
                <CopyCommand command={s.installCommand} />
              </>
            )
          )}

          {!!s.history && (
            <details>
              <summary>Update history</summary>
              <pre className="server-update-history">{s.history}</pre>
              <CopyCommand command={s.history} label="Copy the history" />
            </details>
          )}

          {s.docker && s.behind !== 0 && (
            <>
              <p className="hint">The server runs in Docker. To update it, run this on the server, in the folder with docker-compose.yml:</p>
              <CopyCommand command={s.manualCommand} />
              <p className="hint">
                It gets the newest published version (one is made after each change that passed CI) and restarts the server. Your notes aren’t touched. If you build the image yourself, get the newest code and run{' '}
                <code>docker compose up -d --build</code> instead.
              </p>
            </>
          )}

          {!s.docker && s.commit && (s.behind === null || s.behind > 0) && !s.helper.installed && s.mode === 'off' && (
            <>
              <p className="hint">On the server, run:</p>
              <CopyCommand command={s.manualCommand} />
              <p className="hint">It gets the newest code, builds it, restarts the server and checks it came back. Your notes aren’t touched.</p>
            </>
          )}
        </>
      )}
      <div className="row">
        <button onClick={() => void run(() => loadUpdates(true))} disabled={busy}>
          <RefreshCw size={14} /> {busy ? 'Checking…' : 'Check for updates'}
        </button>
      </div>
    </section>
  )
}
