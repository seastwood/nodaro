import { useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { Loader2, X } from 'lucide-react'
import { packageAsk, type PackageAsk } from '../lib/packageAsk'
import { makePackage, packageContents } from '../lib/packages'
import { formatSize, saveBlob } from '../lib/files'
import { safeLocalGet, safeLocalSet } from '../lib/store'
import { useWorkspace } from '../lib/workspace'

const AUTHOR = 'nodaro.packageAuthor'
const many = (n: number, one: string, more = `${one}s`) => (n ? `${n} ${n === 1 ? one : more}` : '')
const listed = (parts: string[]) => {
  const all = parts.filter(Boolean)
  return all.length > 1 ? `${all.slice(0, -1).join(', ')} and ${all.at(-1)}` : (all[0] ?? '')
}

/** A folder made into a package, or a package looked at before it's imported (lib/packages.ts). */
export function PackageDialog({ ask }: { ask: PackageAsk }) {
  return ask.kind === 'make' ? <Make folderId={ask.folderId} /> : <LookAt ask={ask} />
}

function Frame({ title, busy, onClose, onSubmit, children }: { title: string; busy?: boolean; onClose: () => void; onSubmit: () => void; children: React.ReactNode }) {
  const close = () => !busy && onClose()
  return createPortal(
    <div className="dialog-backdrop package-backdrop" onClick={close}>
      <form
        className="dialog package-dialog"
        role="dialog"
        aria-label={title}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.key === 'Escape' && (e.stopPropagation(), close())}
        onSubmit={(e) => (e.preventDefault(), onSubmit())}
      >
        <header>
          <h2>{title}</h2>
          <button type="button" className="icon" onClick={close} disabled={busy} aria-label="Close">
            <X size={20} />
          </button>
        </header>
        {children}
      </form>
    </div>,
    document.body,
  )
}

function Make({ folderId }: { folderId: string }) {
  const ws = useWorkspace()
  const folder = ws.folders.find((f) => f.id === folderId)
  const inIt = useMemo(() => packageContents(folderId), [folderId, ws.folders, ws.notes])
  const [title, setTitle] = useState(folder?.name ?? '')
  const [author, setAuthor] = useState(() => safeLocalGet<string>(AUTHOR, ''))
  const [description, setDescription] = useState('')
  const [progress, setProgress] = useState(false)
  const [busy, setBusy] = useState('')
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const close = () => packageAsk.set({ ask: null })
  const go = async () => {
    if (busy) return
    setBusy('Making it…')
    setMessage('')
    setError('')
    safeLocalSet(AUTHOR, author.trim())
    try {
      const r = await makePackage(folderId, { title, author, description, progress }, (n, of) => setBusy(`Note ${n} of ${of}…`))
      await saveBlob(r.zip, r.name)
      setMessage(
        `✅ “${r.name}” is made: ${many(r.notes, 'note')}, ${formatSize(r.zip.size)}. Send it to anyone with Nodaro.` +
          (r.missing ? ` ⚠ ${many(r.missing, 'note or file', 'notes or files')} couldn’t be had on this device now, so ${r.missing === 1 ? 'it isn’t' : 'they aren’t'} in it. Connect to your server and make it again.` : ''),
      )
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy('')
    }
  }
  return (
    <Frame title="Make a package" busy={Boolean(busy)} onClose={close} onSubmit={() => void go()}>
      <p className="hint">
        One file with this folder: {listed([many(inIt.notes.length, 'note'), many(Math.max(0, inIt.folders.length - 1), 'subfolder')]) || 'no notes yet'}, with the flash cards, quizzes, drawings, 3D models, trackers, pictures and files in it. Whoever
        imports it gets a copy of their own. Anyone who has the file can read it, so only put in what’s yours to share.
      </p>
      {inIt.locked > 0 && <p className="hint">🔒 {many(inIt.locked, 'note')} in a folder with a password {inIt.locked === 1 ? 'stays' : 'stay'} out.</p>}
      <label>
        Name
        <input value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} />
      </label>
      <label>
        Made by (optional)
        <input value={author} maxLength={200} onChange={(e) => setAuthor(e.target.value)} />
      </label>
      <label>
        What it’s for (optional)
        <textarea rows={3} value={description} maxLength={4000} placeholder="Who it’s for, and where to start" onChange={(e) => setDescription(e.target.value)} />
      </label>
      <label className="check">
        <input type="checkbox" checked={progress} onChange={(e) => setProgress(e.target.checked)} />
        <span>
          Include my progress
          <small>Ticked boxes, when cards are due, quiz results, what’s logged in trackers, and your highlights in books. Leave it off for someone else.</small>
        </span>
      </label>
      {message && <p className="hint package-done" role="status">{message}</p>}
      {error && <p className="error-text" role="alert">{error}</p>}
      <div className="row">
        <button type="button" onClick={close} disabled={Boolean(busy)}>
          {message ? 'Done' : 'Cancel'}
        </button>
        <button type="submit" className="primary" disabled={Boolean(busy) || !inIt.notes.length}>
          {busy ? <Loader2 size={15} className="spin" /> : null} {busy || (message ? 'Make it again' : 'Make the package')}
        </button>
      </div>
    </Frame>
  )
}

function LookAt({ ask }: { ask: Extract<PackageAsk, { kind: 'import' }> }) {
  const ws = useWorkspace()
  const { manifest: m, counts, hadOrders, files } = ask.pack
  const into = ws.folders.find((f) => f.id === ask.into)?.name
  // (Return imports it, Escape doesn't: the keyboard has to be in the window)
  useEffect(() => document.querySelector<HTMLElement>('.package-dialog button.primary')?.focus(), [])
  return (
    <Frame title="Import this package?" onClose={() => ask.answer(false)} onSubmit={() => ask.answer(true)}>
      <h3 className="package-title">{m.title}</h3>
      {(m.author || m.made > 0) && (
        <p className="muted package-by">{[m.author && `by ${m.author}`, m.made > 0 && new Date(m.made).toLocaleDateString(undefined, { dateStyle: 'medium' })].filter(Boolean).join(' · ')}</p>
      )}
      {m.description && <p className="package-about">{m.description}</p>}
      <p>
        {listed([
          many(m.notes.length, 'note') || 'No notes',
          many(m.folders.length - 1, 'subfolder'),
          many(counts.cards, 'flash card'),
          many(counts.questions, 'quiz question'),
          many(counts.models, '3D model'),
          many(counts.drawings, 'drawing'),
          many(m.trackers.length, 'tracker'),
          many(files.size, 'file'),
        ])}
        .
      </p>
      <p className="hint">
        It becomes a new folder, “{m.folders[0].name}”, {into ? `in “${into}”` : 'at the top of your folders'}. Nothing you have is changed. Import only what you got from someone you trust: open its files and links with the same care as any others.
      </p>
      {hadOrders > 0 && <p className="hint package-orders">⚠ {many(hadOrders, 'note')} in it {hadOrders === 1 ? 'is' : 'are'} marked as instructions for AI (#ai-context or #ai-skill). Your AI won’t go by {hadOrders === 1 ? 'it' : 'them'}: nothing in a package counts as that.</p>}
      <div className="row">
        <button type="button" onClick={() => ask.answer(false)}>
          Cancel
        </button>
        <button type="submit" className="primary">
          Import it
        </button>
      </div>
    </Frame>
  )
}
