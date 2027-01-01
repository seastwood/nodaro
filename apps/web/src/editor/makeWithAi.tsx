import { useContext, useMemo, useState } from 'react'
import { Check, ChevronRight, FileText, Folder, Loader2, Sparkles, X } from 'lucide-react'
import { NoteContext } from '../drawing/DrawingNode'
import { api } from '../lib/api'
import { isEncryptedNote } from '../lib/bookText'
import { errorText, trackJob, waitJob } from '../lib/jobs'
import { useMakers } from '../lib/makers'
import { isSyncConfigured } from '../lib/settings'
import { unlockedFolders, useWorkspace } from '../lib/workspace'
import { tap } from './nodeCommon'

const COUNTS = { cards: [10, 15, 25, 40], questions: [5, 10, 15, 25] }
const MAKER_KEY = 'nodaro.flashcards.maker'

/**
 * Pick a note or a folder by going through your folders (tap a folder to open it), or by typing
 * part of its name. Locked folders stay out until they're unlocked on this device.
 */
function Browse({ pick, onPick, hideNote }: { pick: 'note' | 'folder'; onPick: (id: string) => void; hideNote: string | null }) {
  const { activeFolders: folders, notes } = useWorkspace()
  const live = useMemo(() => folders.filter((f) => !f.trashedAt), [folders])
  const liveIds = useMemo(() => new Set(live.map((f) => f.id)), [live])
  const [at, setAt] = useState<string | null>(null)
  const [find, setFind] = useState('')
  const byId = useMemo(() => new Map(live.map((f) => [f.id, f])), [live])
  const trail = (id: string | null) => {
    const out: { id: string; name: string }[] = []
    for (let f = id ? byId.get(id) : undefined; f; f = f.parentId ? byId.get(f.parentId) : undefined) out.unshift({ id: f.id, name: f.name })
    return out
  }
  const path = (id: string | null) => trail(id).map((f) => f.name).join(' › ')
  const usable = notes.filter((n) => !n.trashedAt && !n.template && n.id !== hideNote)
  const folderOf = (n: (typeof notes)[number]) => (n.folderId && liveIds.has(n.folderId) ? n.folderId : null)
  const q = find.trim().toLowerCase()
  const subfolders = live.filter((f) => (f.parentId && liveIds.has(f.parentId) ? f.parentId : null) === at).sort((a, b) => a.name.localeCompare(b.name))
  const here = pick === 'note' ? usable.filter((n) => folderOf(n) === at).sort((a, b) => b.updatedAt - a.updatedAt) : []
  // how many notes a folder has, with its subfolders
  const inside = (id: string): number => usable.filter((n) => folderOf(n) === id).length + live.filter((f) => f.parentId === id).reduce((t, f) => t + inside(f.id), 0)
  const foundFolders = q ? live.filter((f) => f.name.toLowerCase().includes(q)).slice(0, 12) : []
  const foundNotes = q && pick === 'note' ? usable.filter((n) => (n.title || 'Untitled').toLowerCase().includes(q)).sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 12) : []

  return (
    <div className="fc-pick fc-browse">
      <input value={find} onChange={(e) => setFind(e.target.value)} placeholder={pick === 'note' ? 'Find a note or folder…' : 'Find a folder…'} aria-label={pick === 'note' ? 'Find a note' : 'Find a folder'} />
      {!q && (
        <div className="fc-crumbs">
          <button className="fc-icon" {...tap(() => setAt(null))}>
            All notes
          </button>
          {trail(at).map((f) => (
            <span key={f.id}>
              <ChevronRight size={12} />
              <button className="fc-icon" {...tap(() => setAt(f.id))}>
                {f.name}
              </button>
            </span>
          ))}
          {pick === 'folder' && at && (
            <button className="fc-primary fc-use" {...tap(() => onPick(at))}>
              <Check size={14} /> Use this folder
            </button>
          )}
        </div>
      )}
      <ul role="listbox" aria-label={pick === 'note' ? 'Notes and folders' : 'Folders'}>
        {(q ? foundFolders : subfolders).map((f) => (
          <li key={f.id} className="fc-folder">
            <button role="option" aria-selected={false} {...tap(() => (setAt(f.id), setFind('')))} title="Open this folder">
              <Folder size={14} /> <span>{q ? path(f.id) : f.name}</span>
              <span className="fc-muted">{inside(f.id)}</span>
              <ChevronRight size={14} />
            </button>
            {pick === 'folder' && (
              <button className="fc-icon fc-use" title={`Use everything in ${f.name}`} {...tap(() => onPick(f.id))}>
                Use
              </button>
            )}
          </li>
        ))}
        {(q ? foundNotes : here).map((n) => (
          <li key={n.id}>
            <button role="option" aria-selected={false} {...tap(() => onPick(n.id))}>
              <FileText size={14} /> <span>{n.title || 'Untitled'}</span>
              {q && folderOf(n) && <span className="fc-muted">{path(folderOf(n))}</span>}
            </button>
          </li>
        ))}
        {q && !foundFolders.length && !foundNotes.length && <li className="fc-muted">Nothing called that.</li>}
        {!q && !subfolders.length && !here.length && <li className="fc-muted">{pick === 'note' ? 'No notes here.' : 'No folders in here.'}</li>}
      </ul>
    </div>
  )
}

/**
 * Flash cards or quiz questions made by your AI from a topic, a note or a folder. `add` puts what was made in
 * the deck or quiz (when the server couldn't) and says how many were new. `avoid`: what it asks already.
 */
export function MakeWithAi({ what, add, deck, avoid, title, setTitle, done }: { what: 'cards' | 'questions'; add: (made: unknown[]) => number; deck: { noteId: string; deckId: string } | null; avoid: string[]; title: string; setTitle: (t: string) => void; done: () => void }) {
  const ctx = useContext(NoteContext)
  const { activeFolders: folders, notes } = useWorkspace()
  const live = folders.filter((f) => !f.trashedAt)
  const [from, setFrom] = useState<'topic' | 'note' | 'other' | 'folder'>(title ? 'topic' : 'note')
  /** "Other note": the one chosen */
  const [otherId, setOtherId] = useState('')
  const other = notes.find((n) => n.id === otherId && !n.trashedAt) ?? null
  /** which AI makes them: '' as Settings › AI says, or one agent (kept for next time) */
  const makers = useMakers()?.filter((m) => m.id !== 'claude') ?? null
  const [maker, setMakerState] = useState(() => localStorage.getItem(MAKER_KEY) ?? '')
  const setMaker = (id: string) => (setMakerState(id), localStorage.setItem(MAKER_KEY, id))
  const makerOk = !maker || !makers || makers.some((m) => m.id === maker)
  const [topic, setTopic] = useState(title)
  const [folderId, setFolderId] = useState('')
  const [count, setCount] = useState(what === 'cards' ? 15 : 10)
  const [kind, setKind] = useState<'' | 'choice' | 'words'>('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  // a folder's name with the folders it sits in ("School › Biology")
  const path = (id: string): string => {
    const f = live.find((x) => x.id === id)
    return f ? (f.parentId && live.some((x) => x.id === f.parentId) ? `${path(f.parentId)} › ${f.name}` : f.name) : ''
  }
  const choices = live.map((f) => ({ id: f.id, label: path(f.id) })).sort((x, y) => x.label.localeCompare(y.label))
  const ready = from === 'topic' ? Boolean(topic.trim()) : from === 'folder' ? Boolean(folderId) : from === 'other' ? Boolean(other) : Boolean(ctx?.noteId)

  const place = what === 'cards' ? 'the deck' : 'the quiz'
  const go = async () => {
    setErr(null)
    setBusy(true)
    try {
      // the server starts a job and answers at once; waiting on the job (polls up to 50 s each)
      // means a long note on a slow model can't outlast a proxy's timeout (a 504)
      const { jobId } = await api<{ jobId: string }>('POST', what === 'cards' ? '/api/ai/flashcards' : '/api/ai/quiz', {
        topic: topic.trim(),
        count,
        ...(kind ? { kind } : {}),
        // (nothing from an encrypted note goes to an AI; what it has already is left out here all the same)
        avoid: deck && isEncryptedNote(deck.noteId) ? [] : avoid,
        ...(from === 'note' ? { noteId: ctx?.noteId } : from === 'other' ? { noteId: other?.id } : from === 'folder' ? { folderId } : {}),
        unlocked: [...unlockedFolders.get().ids],
        background: true,
        ...(maker && makerOk ? { agentId: maker } : {}),
        // the server puts the cards in this deck itself, so they arrive even if you leave the note
        // (or the phone sleeps) while a slow model works; the job's "Open note" comes here too
        deck,
      })
      trackJob(jobId)
      const job = await waitJob(jobId)
      // `added`: how many the server put in the deck (they sync in); null/absent (an older server,
      // or the deck was gone): add them here
      const added = job.result?.added
      const n = typeof added === 'number' ? added : add(Array.isArray(job.result?.[what]) ? (job.result[what] as unknown[]) : [])
      if (!n) setErr(`Your AI only came up with ${what} ${place} already has – try “Only about…” to point it somewhere new, or another model.`)
      else if (typeof added === 'number') done()
      else {
        if (from === 'topic' && topic.trim()) setTitle(topic.trim().slice(0, 80))
        else if (from === 'folder') setTitle(choices.find((c) => c.id === folderId)?.label.split(' › ').pop() ?? '')
        else if (from === 'other' && other) setTitle(other.title || '')
        done()
      }
    } catch (e) {
      setErr(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  if (!isSyncConfigured()) return <p className="fc-muted">Making {what} with AI uses your Nodaro server – connect one in Settings first. You can still write {what === 'cards' ? 'or import cards' : 'them yourself'}.</p>
  return (
    <div className="fc-ai">
      <div className="fc-seg" role="radiogroup" aria-label={`Make ${what} from`}>
        {(
          [
            ['note', 'This note'],
            ['other', 'Other note'],
            ['folder', 'Folder'],
            ['topic', 'Topic'],
          ] as const
        ).map(([k, label]) => (
          <button key={k} role="radio" aria-checked={from === k} className={from === k ? 'on' : ''} {...tap(() => setFrom(k))}>
            {label}
          </button>
        ))}
      </div>
      {from === 'folder' &&
        (folderId ? (
          <div className="fc-picked">
            <Folder size={14} />
            <span>{choices.find((c) => c.id === folderId)?.label ?? 'Folder'}</span>
            <button aria-label="Choose a different folder" title="Choose a different folder" {...tap(() => setFolderId(''))}>
              <X size={14} />
            </button>
          </div>
        ) : (
          <Browse pick="folder" onPick={setFolderId} hideNote={null} />
        ))}
      {from === 'other' &&
        (other ? (
          <div className="fc-picked">
            <FileText size={14} />
            <span>{other.title || 'Untitled'}</span>
            <button aria-label="Choose a different note" title="Choose a different note" {...tap(() => setOtherId(''))}>
              <X size={14} />
            </button>
          </div>
        ) : (
          <Browse pick="note" onPick={setOtherId} hideNote={ctx?.noteId ?? null} />
        ))}
      <input
        value={topic}
        onChange={(e) => setTopic(e.target.value)}
        onKeyDown={(e) => e.key === 'Enter' && ready && !busy && void go()}
        placeholder={from === 'topic' ? 'What about? e.g. “Spanish verbs for travel”' : 'Only about… (optional, e.g. “the dates”)'}
        aria-label={from === 'topic' ? 'Topic' : `What to make ${what} about`}
      />
      <div className="fc-tools">
        <label className="fc-muted">
          How many{' '}
          <select value={count} onChange={(e) => setCount(Number(e.target.value))}>
            {COUNTS[what].map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </label>
        {what === 'questions' && (
          <label className="fc-muted">
            Answered{' '}
            <select value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}>
              <option value="">Both ways</option>
              <option value="choice">By choosing</option>
              <option value="words">In your own words</option>
            </select>
          </label>
        )}
        {makers && makers.length > 1 && (
          <label className="fc-muted">
            Made by{' '}
            <select value={makerOk ? maker : ''} onChange={(e) => setMaker(e.target.value)} aria-label={`Which AI makes the ${what}`}>
              <option value="">Your AI (as in Settings › AI)</option>
              {makers.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                  {m.model ? ` · ${m.model}` : ''}
                </option>
              ))}
            </select>
          </label>
        )}
        <button className="fc-primary" disabled={!ready || busy} {...tap(() => void go())}>
          {busy ? <Loader2 size={14} className="spin" /> : <Sparkles size={14} />} {busy ? `Making ${what}…` : `Make ${what}`}
        </button>
      </div>
      {avoid.length > 0 && <p className="fc-muted">New {what} are added to the {avoid.length} already here; {deck && isEncryptedNote(deck.noteId) ? 'your AI isn’t told what they are, as this note is encrypted,' : 'your AI is told what they are,'} and a question {place} already asks isn’t added again.</p>}
      {busy && <p className="fc-muted">You can leave this note – the {what} go into {place} when your AI is done (see Jobs).</p>}
      {err && <p className="fc-error">❌ {err}</p>}
    </div>
  )
}
