// Workspace (Workspace.tsx): the terminal's password, asked before it opens.
import { useEffect, useRef, useState } from 'react'
import { rememberedWithFaceId, unlock, unlockWithFaceId } from '../../lib/workspaceApi'
import { biometricName } from '../../lib/biometric'
import { DockResizer } from './Resizers'
import type { WsPlace } from '../../lib/workspaceLayout'

/** The terminal's password: what's behind it opens once it's right (unlockState). */
export function UnlockForm({ about, extras, coming = false }: { about: string; extras?: React.ReactNode; /** being pulled in with a finger: it asks once it's there */ coming?: boolean }) {
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  // remembered by default only where Face ID guards it; in a browser, by choice
  const [remember, setRemember] = useState(false)
  const [bio, setBio] = useState<string | null>(null)
  const faceId = rememberedWithFaceId()
  const box = useRef<HTMLInputElement>(null)
  useEffect(() => void biometricName().then((b) => (setBio(b), b && setRemember(true))), [])
  useEffect(() => {
    if (coming) return
    // remembered behind Face ID: ask straight away
    if (faceId) void unlockWithFaceId()
    else box.current?.focus()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [coming])
  return (
  <form
    className="terminal-login"
    onSubmit={(e) => {
      e.preventDefault()
      setBusy(true)
      unlock(password, remember)
        .catch((err: Error) => setError(err.message))
        .finally(() => (setBusy(false), setPassword('')))
    }}
  >
    <p>{about}</p>
    <input type="password" ref={box} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="off" placeholder="The terminal’s password" />
    <label className="ws-remember">
      <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
      <span>
        Remember this device for 30 days{bio ? `, opening with ${bio}` : ''}
        <small>
          {' '}
          – only this device’s key can use it; Lock, a new terminal password or Settings › Advanced › Workspace › Forget ends it.{' '}
          {!bio && 'Anyone who can use this device’s browser could open the workspace: leave it off on a shared computer.'}
        </small>
      </span>
    </label>
    {error && <p className="status">❌ {error}</p>}
    <div className="row">
      <button className="primary" type="submit" disabled={!password || busy}>
        {busy ? 'Opening…' : 'Open'}
      </button>
      {faceId && bio && (
        <button type="button" onClick={() => void unlockWithFaceId()}>
          Use {bio}
        </button>
      )}
    </div>
    {extras}
  </form>
  )
}

/** The terminal's password, for the workspace (it works through the terminal on the server). */
export function Unlock({ className, docked, place, topEnd, extras, coming = false }: { className: string; docked: boolean; place: WsPlace; topEnd: React.ReactNode; extras?: React.ReactNode; coming?: boolean }) {
  return (
    <div className={className} role="dialog" aria-label="Workspace">
      {docked && <DockResizer place={place} />}
      <div className="ws-top">
        <span className="ws-title">Workspace</span>
        <span className="ws-grow" />
        {topEnd}
      </div>
      <UnlockForm about="Your projects’ code, terminals and notes in one place. It works through the terminal on your server, so it opens with the terminal’s password, and stays open while you use it." extras={extras} coming={coming} />
    </div>
  )
}
