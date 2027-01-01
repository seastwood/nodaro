import { useCallback, useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { ChevronDown, ChevronRight, MessageSquarePlus, Send, Upload, X } from 'lucide-react'
import { parseDiff, type DiffFile, type DiffLine } from '../lib/diffLines'
import { q, unlockState, wapi } from '../lib/workspaceApi'
import { safeLocalGet, safeLocalSet, useStore } from '../lib/store'
import { reviewing } from '../lib/review'
import { unlockedFolders } from '../lib/workspace'
import { refreshAfterChange } from '../lib/aiQueue'
import { startNow } from '../lib/aiStart'
import { showActionToast, showToast } from '../lib/toast'
import { UnlockForm } from './workspace/Unlock'

/**
 * What an AI to-do changed in the code (server: reviewChanges.ts): each of its commits, file by file. Tap a line to
 * write what should be different there; all of it goes back to the AI as one follow-up. Commits that wait for your
 * approval are pushed from here. What you've written is kept on this device until it's sent.
 */
interface Commit {
  repo: string | null
  hash: string
  branch: string
  pushed: boolean
  pr: boolean
  url: string | null
  subject: string
  body: string
  at: number | null
  diff: string
  cut: boolean
  missing?: boolean
  /** not this to-do's: it goes along when its commits are pushed */
  other?: boolean
  /** a follow-up made a newer branch of this work */
  replaced?: boolean
}
interface Review {
  text: string
  status: string | null
  project: { id: string; name: string }
  commits: Commit[]
  pushes: { repo: string | null; branch: string; hashes: string[]; along: { hash: string; subject: string }[] }[]
  warning?: string | null
}
interface Comment {
  hash: string
  path: string
  line: number | null
  old: boolean
  code: string
  text: string
}
type Draft = { comments: Record<string, Comment>; general: string }

const DRAFTS = 'nodaro.reviewDrafts'
const EMPTY: Draft = { comments: {}, general: '' }
const draftOf = (task: string): Draft => safeLocalGet<Record<string, Draft>>(DRAFTS, {})[task] ?? EMPTY
function keepDraft(task: string, d: Draft) {
  const { [task]: _, ...others } = safeLocalGet<Record<string, Draft>>(DRAFTS, {})
  const empty = !d.general.trim() && !Object.values(d.comments).some((c) => c.text.trim())
  // (the newest last: old ones go first)
  safeLocalSet(DRAFTS, Object.fromEntries([...Object.entries(others), ...(empty ? [] : [[task, d] as const])].slice(-20)))
}

/** More lines than this: folded until opened. */
const LONG = 400
const keyOf = (hash: string, path: string, l: DiffLine | null) => `${hash}|${path}|${l ? `${l.kind === 'del' ? '-' : ''}${l.line}` : ''}`

/** Comments on a commit that has another hash by now (put on top of newer ones): on the one that changed the same file. */
function moved(d: Draft, commits: Commit[]): Draft {
  const has = new Set(commits.map((c) => c.hash))
  if (Object.values(d.comments).every((c) => has.has(c.hash))) return d
  const changes = commits.map((c) => ({ hash: c.hash, paths: new Set(parseDiff(c.diff).map((f) => f.path)) }))
  const comments: Draft['comments'] = {}
  for (const c of Object.values(d.comments)) {
    const hash = has.has(c.hash) ? c.hash : (changes.find((x) => x.paths.has(c.path))?.hash ?? c.hash)
    comments[`${hash}|${c.path}|${c.line === null ? '' : `${c.old ? '-' : ''}${c.line}`}`] = { ...c, hash }
  }
  return { ...d, comments }
}

export function ReviewChanges({ task }: { task: string }) {
  const open = useStore(unlockState, (s) => Boolean(s.token))
  const [review, setReview] = useState<Review | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<'push' | 'send' | null>(null)
  const [draft, setDraft] = useState<Draft>(() => draftOf(task))
  const close = () => reviewing.set({ ref: null })
  const url = (what = '') => `/api/ai/review${what}?task=${q(task)}&unlocked=${q([...unlockedFolders.get().ids].join(','))}`

  const load = useCallback(async () => {
    setError(null)
    try {
      const r = await wapi<Review>('GET', url())
      setReview(r)
      setDraft((d) => moved(d, r.commits))
    } catch (e) {
      const { status, message } = e as Error & { status?: number }
      // (423: locked again, so the password is asked for)
      if (status !== 423) setError(message)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [task])
  useEffect(() => {
    if (open) void load()
  }, [open, load])

  const change = (d: Draft) => (setDraft(d), keepDraft(task, d))
  const setComment = (key: string, c: Comment | null) => {
    const { [key]: _, ...others } = draft.comments
    change({ ...draft, comments: c ? { ...draft.comments, [key]: c } : others })
  }
  // written on code that isn't shown any more: still listed, as they're sent too
  const lost = review ? Object.entries(draft.comments).filter(([, c]) => !review.commits.some((x) => x.hash === c.hash)) : []
  const written = Object.values(draft.comments).filter((c) => c.text.trim())
  const ready = written.length > 0 || draft.general.trim() !== ''

  const send = async () => {
    setBusy('send')
    try {
      const { sent } = await wapi<{ sent: 'ready' | 'message' | 'question' }>('POST', url('/comments'), { comments: written, general: draft.general })
      keepDraft(task, EMPTY)
      close()
      if (sent === 'ready') showActionToast('Sent: the to-do is Ready for AI again', 'Start now', () => void startNow())
      else showToast(sent === 'message' ? 'Sent: the AI working on it reads it before it finishes' : 'Added to the to-do: the AI reads it once you’ve answered its question')
      void refreshAfterChange()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(null)
    }
  }
  const approve = async () => {
    if (!review) return
    setBusy('push')
    let failed: string | null = null
    try {
      const { said } = await wapi<{ said: string }>('POST', url('/approve'), { hashes: review.pushes.flatMap((p) => [...p.hashes, ...p.along.map((a) => a.hash)]) })
      showToast(said)
      void refreshAfterChange()
    } catch (e) {
      failed = (e as Error).message
    }
    // (also when it failed: what there is to push may have changed)
    await load()
    if (failed) setError(failed)
    setBusy(null)
  }

  return createPortal(
    <div className="dialog-backdrop over-ws review-backdrop" onClick={close} onPointerDown={(e) => e.stopPropagation()}>
      <div
        className="dialog review"
        role="dialog"
        aria-modal="true"
        aria-label="Review changes"
        tabIndex={-1}
        ref={(el) => {
          if (el && !el.contains(document.activeElement)) el.focus({ preventScroll: true })
        }}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          e.stopPropagation()
          if (e.key === 'Escape') close()
        }}
      >
        <header>
          <h2>Review changes</h2>
          <button className="icon" aria-label="Close" onClick={close}>
            <X size={18} />
          </button>
        </header>
        {!open ? (
          <UnlockForm about="The code is behind the Workspace’s password." />
        ) : (
          <>
            <div className="review-body">
              {review && <p className="save-later-what">{review.text}</p>}
              {error && (
                <p className="status" role="alert">
                  ❌ {error}{' '}
                  {!review && (
                    <button className="text" onClick={() => void load()}>
                      Try again
                    </button>
                  )}
                </p>
              )}
              {!review && !error && <p className="hint">Reading the changes from git…</p>}
              {review && review.pushes.length > 0 && (
                <div className="review-push">
                  <div>
                    <strong>Not pushed yet.</strong> {review.pushes.map((p) => `${p.hashes.length === 1 ? 'One commit' : `${p.hashes.length} commits`} for ${p.repo ? `${p.repo}, ` : ''}${p.branch}`).join('; ')}.
                    {review.pushes.some((p) => p.along.length > 0) && (
                      <>
                        {' '}
                        These are on the same branch and not pushed either, so they go along (their changes are below too):
                        <ul>
                          {review.pushes.flatMap((p) =>
                            p.along.map((a) => (
                              <li key={a.hash}>
                                <code>{a.hash.slice(0, 7)}</code> {a.subject}
                              </li>
                            )),
                          )}
                        </ul>
                      </>
                    )}
                    {review.warning && <p className="review-warning">⚠ {review.warning}</p>}
                  </div>
                  <button className="primary" disabled={busy !== null} onClick={() => void approve()}>
                    <Upload size={15} /> {busy === 'push' ? 'Pushing…' : 'Approve and push'}
                  </button>
                </div>
              )}
              {review && <p className="hint">Tap a line to say what should be different there.</p>}
              {lost.map(([key, c]) => (
                <div key={key}>
                  <p className="hint">
                    {c.path}
                    {c.line === null ? '' : ` line ${c.line}`} (in a commit that’s no longer here)
                  </p>
                  <CommentBox c={c} onChange={(text) => setComment(key, { ...c, text })} onRemove={() => setComment(key, null)} />
                </div>
              ))}
              {review?.commits.map((c) => (
                <CommitView key={`${c.repo}/${c.hash}`} c={c} comments={draft.comments} onComment={setComment} />
              ))}
            </div>
            {review && (
              <form
                className="review-send"
                onSubmit={(e) => {
                  e.preventDefault()
                  void send()
                }}
              >
                <textarea rows={1} value={draft.general} onChange={(e) => change({ ...draft, general: e.target.value })} placeholder="Something about all of it (optional)" aria-label="A comment about all of it" maxLength={2000} />
                <button type="submit" className="primary" disabled={!ready || busy !== null}>
                  <Send size={15} /> {busy === 'send' ? 'Sending…' : written.length ? `Send ${written.length} comment${written.length === 1 ? '' : 's'} to AI` : 'Send to AI'}
                </button>
              </form>
            )}
          </>
        )}
      </div>
    </div>,
    document.body,
  )
}

interface Commenting {
  comments: Record<string, Comment>
  onComment: (key: string, c: Comment | null) => void
}

function CommitView({ c, ...rest }: { c: Commit } & Commenting) {
  const files = useMemo(() => parseDiff(c.diff), [c.diff])
  const short = c.hash.slice(0, 7)
  return (
    <section className="review-commit">
      <h3>{c.subject || `Commit ${short}`}</h3>
      <p className="hint">
        {c.url ? (
          <a href={c.url} target="_blank" rel="noopener noreferrer">
            {short}
          </a>
        ) : (
          short
        )}
        {c.repo ? ` in ${c.repo}` : ''} · {c.pr ? `pull request from ${c.branch}` : c.pushed ? `pushed to ${c.branch}` : `on ${c.branch}, not pushed`}
        {c.other ? ' · goes along' : c.replaced ? ' · replaced by the newer branch' : ''}
        {c.at ? ` · ${new Date(c.at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}` : ''}
      </p>
      {c.body && <p className="review-about">{c.body}</p>}
      {c.missing ? (
        <p className="hint">Git doesn’t have this commit in the project’s folder any more.{c.url ? ' Its link above may still work.' : ''}</p>
      ) : !files.length ? (
        <p className="hint">No changes to files in this commit.</p>
      ) : (
        files.map((f, i) => <FileView key={`${i}:${f.path}`} f={f} hash={c.hash} startOpen={f.lines.length <= LONG && i < 25} {...rest} />)
      )}
      {c.cut && <p className="hint">There’s more: the changes are too long to show whole.{c.url ? ' The link above has all of them.' : ''}</p>}
    </section>
  )
}

const HOW = { added: 'new', deleted: 'deleted', renamed: 'renamed', changed: '' }

function FileView({ f, hash, startOpen, comments, onComment }: { f: DiffFile; hash: string; startOpen: boolean } & Commenting) {
  const [open, setOpen] = useState(startOpen)
  const start = (l: DiffLine | null) => {
    const key = keyOf(hash, f.path, l)
    if (!comments[key]) onComment(key, { hash, path: f.path, line: l?.line ?? null, old: l?.kind === 'del', code: l?.text ?? '', text: '' })
  }
  const box = (l: DiffLine | null) => {
    const key = keyOf(hash, f.path, l)
    const c = comments[key]
    return c && <CommentBox c={c} onChange={(text) => onComment(key, { ...c, text })} onRemove={() => onComment(key, null)} />
  }
  const count = Object.values(comments).filter((c) => c.hash === hash && c.path === f.path).length
  return (
    <div className="review-file">
      <div className="review-file-head">
        <button aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
          <span className="review-path">{f.from ? `${f.from} → ${f.path}` : f.path}</span>
          {HOW[f.how] && <span className="hint">{HOW[f.how]}</span>}
          <span className="review-count">
            <span className="add">+{f.add}</span> <span className="del">−{f.del}</span>
          </span>
          {!open && count > 0 && <span className="hint">{count === 1 ? '1 comment' : `${count} comments`}</span>}
        </button>
        <button className="icon" title="Comment on this file" aria-label={`Comment on ${f.path}`} onClick={() => (setOpen(true), start(null))}>
          <MessageSquarePlus size={16} />
        </button>
      </div>
      {open && (
        <>
          {box(null)}
          {f.binary && <p className="hint">Not a text file.</p>}
          <div className="review-lines">
            {f.lines.map((l, i) =>
              l.kind === 'hunk' ? (
                <div key={i} className="hunk">
                  {l.text || '…'}
                </div>
              ) : (
                <div key={i}>
                  {/* (a click that ends a selection is for copying) */}
                  <div className={`review-line ${l.kind}`} onClick={() => !window.getSelection()?.toString() && start(l)}>
                    <button aria-label={`Comment on ${l.kind === 'del' ? 'removed ' : ''}line ${l.line}`} onClick={(e) => (e.stopPropagation(), start(l))}>
                      {l.line}
                    </button>
                    <span className="sign" aria-hidden>
                      {l.kind === 'add' ? '+' : l.kind === 'del' ? '−' : ''}
                    </span>
                    <code>{l.text}</code>
                  </div>
                  {box(l)}
                </div>
              ),
            )}
          </div>
        </>
      )}
    </div>
  )
}

function CommentBox({ c, onChange, onRemove }: { c: Comment; onChange: (text: string) => void; onRemove: () => void }) {
  // just opened: to type in; one kept from before doesn't take the cursor
  const [fresh] = useState(!c.text)
  return (
    <div className="review-comment">
      <textarea rows={2} value={c.text} autoFocus={fresh} onChange={(e) => onChange(e.target.value)} placeholder="What should be different here?" aria-label={`Your comment on ${c.line === null ? c.path : `line ${c.line}`}`} maxLength={2000} />
      <button className="icon" aria-label="Remove this comment" title="Remove this comment" onClick={onRemove}>
        <X size={16} />
      </button>
    </div>
  )
}
