import { useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { Loader2, X } from 'lucide-react'
import { packageAsk, type PackageAsk } from '../lib/packageAsk'
import { makePackage, packageContents } from '../lib/packages'
import { madeFrom, updateFromPackage, updateSummary } from '../lib/packageUpdate'
import { isSyncConfigured } from '../lib/settings'
import { copyText, packageLinkOf, putPackageLink, stopPackageLink, type PackageLink } from '../lib/shares'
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
  const [link, setLink] = useState<PackageLink | null>(null)
  const [copied, setCopied] = useState(false)
  const online = isSyncConfigured()
  useEffect(() => {
    if (!online) return
    // (what you said about it last time)
    void packageLinkOf(folderId).then(
      (l) => l && (setLink(l), setTitle((t) => (t === (folder?.name ?? '') ? l.title : t)), setDescription((d) => d || l.description)),
      () => undefined,
    )
  }, [folderId])
  // (a button that's switched off while it works loses the keyboard: back in the window, so Escape closes it)
  useEffect(() => {
    if (!busy && (message || error)) document.querySelector<HTMLElement>('.package-dialog header button')?.focus()
  }, [busy, message, error])
  const close = () => packageAsk.set({ ask: null })
  const stop = async () => {
    if (!confirm('Stop this link? It stops working at once. People who downloaded the package keep their copy.')) return
    setError('')
    try {
      await stopPackageLink(folderId)
      setLink(null)
      setMessage('The link is stopped.')
    } catch (e) {
      setError((e as Error).message)
    }
  }
  const go = async (to: 'file' | 'link' = 'file') => {
    if (busy) return
    setBusy('Making it…')
    setMessage('')
    setError('')
    safeLocalSet(AUTHOR, author.trim())
    try {
      const r = await makePackage(folderId, { title, author, description, progress }, (n, of) => setBusy(`Note ${n} of ${of}…`))
      if (to === 'link') {
        setBusy('Putting it on the link…')
        setLink(await putPackageLink(folderId, r.zip))
      } else await saveBlob(r.zip, r.name)
      setMessage(
        (to === 'link'
          ? `✅ It’s on the link: ${many(r.notes, 'note')}, ${formatSize(r.zip.size)}. What you change in the folder from now on isn’t in it until you put a new version on the link.`
          : `✅ “${r.name}” is made: ${many(r.notes, 'note')}, ${formatSize(r.zip.size)}. Send it to anyone with Nodaro.`) +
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
        imports it gets a copy of their own, and can update it when you send a newer version. Anyone who has the file or its link can read it, so only put in what’s yours to share.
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
      {link && (
        <div className="package-link">
          <label>
            Link to download it (version of {new Date(link.made).toLocaleDateString(undefined, { dateStyle: 'medium' })})
            <input readOnly value={link.url} onFocus={(e) => e.target.select()} />
          </label>
          {link.paused && <p className="hint">⚠ The link shows nothing now: a folder in it has a password since, or your server lost its copy. Put this version on the link to open it again.</p>}
          <div className="row">
            <button type="button" onClick={() => void copyText(link.url).then(() => (setCopied(true), setTimeout(() => setCopied(false), 1500)))}>
              {copied ? 'Copied' : 'Copy link'}
            </button>
            <button type="button" disabled={Boolean(busy)} onClick={() => void stop()}>
              Stop the link
            </button>
          </div>
        </div>
      )}
      {message && <p className="hint package-done" role="status">{message}</p>}
      {error && <p className="error-text" role="alert">{error}</p>}
      <div className="row">
        <button type="button" onClick={close} disabled={Boolean(busy)}>
          {message ? 'Done' : 'Cancel'}
        </button>
        {online && (
          <button type="button" disabled={Boolean(busy) || !inIt.notes.length} title="Anyone with the link can download it from your server" onClick={() => void go('link')}>
            {link ? 'Put this version on the link' : 'Make a link'}
          </button>
        )}
        <button type="submit" className="primary" disabled={Boolean(busy) || !inIt.notes.length}>
          {busy ? <Loader2 size={15} className="spin" /> : null} {busy || (message ? 'Make the file again' : 'Make the file')}
        </button>
      </div>
    </Frame>
  )
}

function LookAt({ ask }: { ask: Extract<PackageAsk, { kind: 'import' }> }) {
  const ws = useWorkspace()
  const { manifest: m, counts, hadOrders, files } = ask.pack
  const into = ws.folders.find((f) => f.id === ask.into)?.name
  // folders made from an older version of it (or this one): the first is offered
  const [mine] = useState(() => madeFrom(ask.pack))
  const [target, setTarget] = useState<string>(() => mine[0]?.id ?? '')
  const [plan, setPlan] = useState<{ text: string; ok: boolean } | null>(null)
  useEffect(() => {
    if (!target) return
    let on = true
    setPlan(null)
    updateFromPackage(ask.pack, target, true).then(
      (r) => on && setPlan({ text: updateSummary(r, 'plan'), ok: r.changed + r.added + r.beside + r.places > 0 }),
      (e: Error) => on && setPlan({ text: e.message, ok: false }),
    )
    return () => {
      on = false
    }
  }, [target])
  // (Return imports it, Escape doesn't: the keyboard has to be in the window)
  useEffect(() => document.querySelector<HTMLElement>('.package-dialog button.primary')?.focus(), [])
  return (
    <Frame title={mine.length ? 'Update or import this package?' : 'Import this package?'} onClose={() => ask.answer(false)} onSubmit={() => (target ? plan?.ok && ask.answer(target) : ask.answer(true))}>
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
      {mine.length > 0 && (
        <fieldset className="package-into">
          <legend>You have this package already</legend>
          {mine.map((f) => (
            <label key={f.id} className="check">
              <input type="radio" name="into" checked={target === f.id} onChange={() => setTarget(f.id)} />
              <span>
                Update “{f.name}”
                {target === f.id && <small role="status">{plan?.text ?? 'Looking at what’s new…'}</small>}
              </span>
            </label>
          ))}
          <label className="check">
            <input type="radio" name="into" checked={!target} onChange={() => setTarget('')} />
            <span>Import it as a new folder</span>
          </label>
        </fieldset>
      )}
      <p className="hint">
        {!target && <>It becomes a new folder, “{m.folders[0].name}”, {into ? `in “${into}”` : 'at the top of your folders'}. Nothing you have is changed. </>}Import only what you got from someone you trust: open its files and links with the same care as any others.
      </p>
      {hadOrders > 0 && <p className="hint package-orders">⚠ {many(hadOrders, 'note')} in it {hadOrders === 1 ? 'is' : 'are'} marked as instructions for AI (#ai-context or #ai-skill). Your AI won’t go by {hadOrders === 1 ? 'it' : 'them'}: nothing in a package counts as that.</p>}
      <div className="row">
        <button type="button" onClick={() => ask.answer(false)}>
          Cancel
        </button>
        <button type="submit" className="primary" disabled={Boolean(target) && !plan?.ok}>
          {target ? 'Update it' : 'Import it'}
        </button>
      </div>
    </Frame>
  )
}
