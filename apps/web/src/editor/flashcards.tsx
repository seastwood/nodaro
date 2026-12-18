import { useContext, useEffect, useMemo, useRef, useState } from 'react'
import { Node, mergeAttributes, type Editor } from '@tiptap/core'
import { NodeViewWrapper, ReactNodeViewRenderer, type ReactNodeViewProps } from '@tiptap/react'
import { Check, Copy, Download, FileUp, Layers, ListPlus, Loader2, Pencil, Plus, RotateCcw, Scissors, Shuffle, Sparkles, Trash2, X } from 'lucide-react'
import { answer, cardsToTsv, isDue, newId, parseCards, readCards, resetCards, writeCards, type Flashcard } from '@nodaro/core'
import { api } from '../lib/api'
import { errorText, trackJob, waitJob } from '../lib/jobs'
import { saveBlob } from '../lib/files'
import { isSyncConfigured } from '../lib/settings'
import { unlockedFolders, useWorkspace } from '../lib/workspace'
import { NoteContext } from '../drawing/DrawingNode'
import { tap } from './nodes'
import { copyBlock } from './blockClipboard'

/**
 * A flash card deck in a note (core: flashcards.ts; server: POST /api/ai/flashcards)
 * ==================================================================================
 *
 * Cards are made by hand, imported (Anki, Quizlet, CSV or lines like
 * "front :: back") or made by your AI from a topic, this note or a folder.
 * Study shows the cards that are due (Leitner boxes); what you know is kept
 * in the note, so it syncs to your other devices.
 */

export const FlashcardsNode = Node.create({
  name: 'flashcards',
  group: 'block',
  atom: true,
  draggable: true,
  addAttributes() {
    return {
      deckId: { default: null },
      title: { default: '' },
      cards: { default: '[]' },
    }
  },
  // copied and pasted: a deck of its own (a new id), cards and progress along with it
  parseHTML() {
    return [
      {
        tag: 'div[data-flashcards]',
        getAttrs: (el) => {
          const d = (el as HTMLElement).dataset
          return { deckId: newId(), title: d.title ?? '', cards: d.cards ?? '[]' }
        },
      },
    ]
  },
  renderHTML({ HTMLAttributes: h }) {
    return ['div', mergeAttributes({ 'data-flashcards': h.deckId, 'data-title': h.title, 'data-cards': h.cards })]
  },
  addNodeView() {
    return ReactNodeViewRenderer(FlashcardsView, {
      stopEvent: ({ event }) => event.target instanceof Element && Boolean(event.target.closest('button, input, textarea, select, .fc-card')),
    })
  },
})

/** A new deck where the cursor is, opened at `panel` (cards to write them, ai to have them made). */
export function insertFlashcards(editor: Editor) {
  editor
    .chain()
    .focus()
    .insertContent([{ type: 'flashcards', attrs: { deckId: newId(), title: '', cards: '[]' } }, { type: 'paragraph' }])
    .run()
}

type Panel = 'study' | 'cards' | 'import' | 'ai' | null

function FlashcardsView({ node, updateAttributes, editor, getPos }: ReactNodeViewProps) {
  const ctx = useContext(NoteContext)
  const a = node.attrs as { deckId: string; title: string; cards: string }
  const editable = editor.isEditable
  const cards = useMemo(() => readCards(a.cards), [a.cards])
  const save = (next: Flashcard[]) => updateAttributes({ cards: writeCards(next) })
  const due = cards.filter((c) => isDue(c)).length
  const known = cards.filter((c) => (c.box ?? 0) >= 3).length
  // a new, empty deck opens ready to fill
  const [panel, setPanel] = useState<Panel>(cards.length ? null : editable ? 'cards' : null)
  const toggle = (p: Panel) => setPanel((cur) => (cur === p ? null : p))
  const add = (more: Flashcard[]) => {
    // the same front and back twice: once
    const have = new Set(cards.map((c) => `${c.front}\u0000${c.back}`))
    const fresh = more.filter((c) => {
      const k = `${c.front}\u0000${c.back}`
      return !have.has(k) && Boolean(have.add(k))
    })
    save([...cards, ...fresh])
    return fresh.length
  }

  return (
    <NodeViewWrapper className="fc-block" data-drag-handle="">
      <div className="fc-deck">
        <div className="fc-head">
          <Layers size={16} />
          <input className="fc-title" value={a.title} onChange={(e) => updateAttributes({ title: e.target.value })} placeholder="Flash cards" aria-label="Deck name" readOnly={!editable} />
          <span className="fc-count" title={`${known} known well`}>
            {cards.length} card{cards.length === 1 ? '' : 's'}
            {cards.length > 0 && ` · ${due} due`}
          </span>
          {ctx && (
            <button className="fc-icon" title="Copy this deck (paste it in any note)" aria-label="Copy deck" {...tap(() => void copyBlock(editor, getPos(), ctx.doc))}>
              <Copy size={14} />
            </button>
          )}
          {ctx && editable && (
            <button className="fc-icon" title="Cut – to move it to another note" aria-label="Cut deck" {...tap(() => void copyBlock(editor, getPos(), ctx.doc, true))}>
              <Scissors size={14} />
            </button>
          )}
        </div>
        <div className="fc-tools">
          <button className={`fc-primary${panel === 'study' ? ' on' : ''}`} disabled={!cards.length} {...tap(() => toggle('study'))}>
            {panel === 'study' ? <X size={14} /> : <Layers size={14} />} {panel === 'study' ? 'Stop' : 'Study'}
          </button>
          <button className={panel === 'cards' ? 'on' : ''} {...tap(() => toggle('cards'))}>
            <Pencil size={14} /> Cards
          </button>
          {editable && (
            <>
              <button className={panel === 'import' ? 'on' : ''} {...tap(() => toggle('import'))}>
                <FileUp size={14} /> Import
              </button>
              <button className={panel === 'ai' ? 'on' : ''} {...tap(() => toggle('ai'))}>
                <Sparkles size={14} /> Make with AI
              </button>
            </>
          )}
        </div>
        {panel === 'study' && <Study cards={cards} save={editable ? save : null} done={() => setPanel(null)} />}
        {panel === 'cards' && <CardList cards={cards} save={save} editable={editable} title={a.title} />}
        {panel === 'import' && editable && <Import add={add} done={() => setPanel('cards')} />}
        {panel === 'ai' && editable && <MakeWithAi add={add} deck={ctx?.noteId && a.deckId ? { noteId: ctx.noteId, deckId: a.deckId } : null} avoid={cards.map((c) => c.front)} title={a.title} setTitle={(t) => !a.title && updateAttributes({ title: t })} done={() => setPanel('cards')} />}
      </div>
    </NodeViewWrapper>
  )
}

/** Study: the due cards (or all of them, when none are), one at a time – tap to turn over. */
function Study({ cards, save, done }: { cards: Flashcard[]; save: ((c: Flashcard[]) => void) | null; done: () => void }) {
  const pick = (all: boolean, shuffle: boolean) => {
    const ids = cards.filter((c) => all || isDue(c)).map((c) => c.id)
    if (shuffle) for (let i = ids.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1))
      ;[ids[i], ids[j]] = [ids[j], ids[i]]
    }
    return ids
  }
  const anyDue = cards.some((c) => isDue(c))
  const [queue, setQueue] = useState<string[]>(() => pick(!anyDue, true))
  const [flipped, setFlipped] = useState(false)
  const [tally, setTally] = useState({ right: 0, wrong: 0 })
  // progress kept here too, for a read-only note (where it isn't saved)
  const [local, setLocal] = useState<Record<string, Flashcard>>({})
  const byId = new Map(cards.map((c) => [c.id, local[c.id] ?? c]))
  const card = queue.length ? byId.get(queue[0]) : undefined
  const total = useRef(queue.length)

  const mark = (right: boolean) => {
    if (!card) return
    const next = answer(card, right)
    setLocal((l) => ({ ...l, [card.id]: next }))
    save?.(cards.map((c) => (c.id === card.id ? next : (local[c.id] ?? c))))
    setTally((t) => (right ? { ...t, right: t.right + 1 } : { ...t, wrong: t.wrong + 1 }))
    // missed: it comes round again a few cards later
    setQueue((q) => {
      const rest = q.slice(1)
      if (right) return rest
      const at = Math.min(rest.length, 3)
      return [...rest.slice(0, at), card.id, ...rest.slice(at)]
    })
    setFlipped(false)
  }
  const restart = (all: boolean) => {
    const q = pick(all, true)
    total.current = q.length
    setQueue(q)
    setTally({ right: 0, wrong: 0 })
    setFlipped(false)
  }

  // keys: space/enter turns over, 1 / ← missed, 2 / → got it
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return
      if (!card) return
      if (e.key === ' ' || e.key === 'Enter') (e.preventDefault(), setFlipped((f) => !f))
      else if (flipped && (e.key === '1' || e.key === 'ArrowLeft')) (e.preventDefault(), mark(false))
      else if (flipped && (e.key === '2' || e.key === 'ArrowRight')) (e.preventDefault(), mark(true))
      else if (e.key === 'Escape') done()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  if (!card) {
    const left = cards.filter((c) => isDue(local[c.id] ?? c)).length
    return (
      <div className="fc-study fc-finished">
        <p>
          <strong>Done!</strong> {tally.right + tally.wrong > 0 && `${tally.right} got right, ${tally.wrong} missed along the way.`}
        </p>
        <p className="fc-muted">{left ? `${left} still due.` : 'Nothing else is due – cards you got right come back in a day or more.'}</p>
        <div className="fc-tools">
          {left > 0 && (
            <button className="fc-primary" {...tap(() => restart(false))}>
              <Layers size={14} /> Study the due ones
            </button>
          )}
          <button {...tap(() => restart(true))}>
            <Shuffle size={14} /> Study all again
          </button>
          <button {...tap(done)}>
            <Check size={14} /> Finish
          </button>
        </div>
      </div>
    )
  }
  return (
    <div className="fc-study">
      <div className="fc-progress">
        <span>
          {Math.max(0, total.current - queue.length) + 1} of {Math.max(total.current, queue.length)}
          {!anyDue && ' · nothing was due, so all cards'}
        </span>
        <span>
          ✓ {tally.right} · ✗ {tally.wrong}
        </span>
      </div>
      <button className={`fc-card${flipped ? ' flipped' : ''}`} {...tap(() => setFlipped((f) => !f))} aria-label={flipped ? 'Answer – tap to see the question' : 'Question – tap to see the answer'}>
        <span className="fc-side">{flipped ? 'Answer' : 'Question'}</span>
        <span className="fc-text">{flipped ? card.back || '(no back)' : card.front || '(no front)'}</span>
        {!flipped && <span className="fc-hint">Tap to turn over</span>}
      </button>
      {flipped ? (
        <div className="fc-answer">
          <button className="fc-wrong" {...tap(() => mark(false))}>
            <X size={16} /> Missed it
          </button>
          <button className="fc-right" {...tap(() => mark(true))}>
            <Check size={16} /> Got it
          </button>
        </div>
      ) : (
        <div className="fc-answer">
          <button className="fc-show" {...tap(() => setFlipped(true))}>
            Show answer
          </button>
        </div>
      )}
    </div>
  )
}

/** One card to change: written here, saved when you leave the box (not on every key). */
function CardRow({ card, n, editable, change, remove }: { card: Flashcard; n: number; editable: boolean; change: (c: Flashcard) => void; remove: () => void }) {
  const [front, setFront] = useState(card.front)
  const [back, setBack] = useState(card.back)
  useEffect(() => setFront(card.front), [card.front])
  useEffect(() => setBack(card.back), [card.back])
  const commit = () => (front !== card.front || back !== card.back) && change({ ...card, front: front.trim(), back: back.trim() })
  return (
    <li className="fc-row">
      <span className="fc-n">{n}</span>
      <textarea rows={1} value={front} placeholder="Front" aria-label={`Card ${n} front`} readOnly={!editable} onChange={(e) => setFront(e.target.value)} onBlur={commit} />
      <textarea rows={1} value={back} placeholder="Back" aria-label={`Card ${n} back`} readOnly={!editable} onChange={(e) => setBack(e.target.value)} onBlur={commit} />
      {editable && (
        <button className="fc-icon" aria-label={`Delete card ${n}`} title="Delete card" {...tap(remove)}>
          <Trash2 size={14} />
        </button>
      )}
    </li>
  )
}

function CardList({ cards, save, editable, title }: { cards: Flashcard[]; save: (c: Flashcard[]) => void; editable: boolean; title: string }) {
  const [front, setFront] = useState('')
  const [back, setBack] = useState('')
  const frontRef = useRef<HTMLTextAreaElement>(null)
  const addOne = () => {
    if (!front.trim() && !back.trim()) return
    save([...cards, { id: newId(), front: front.trim(), back: back.trim() }])
    setFront('')
    setBack('')
    frontRef.current?.focus()
  }
  const progress = cards.some((c) => c.box || c.due)
  return (
    <div className="fc-list">
      {cards.length > 0 && (
        <ol className="fc-rows">
          {cards.map((c, i) => (
            <CardRow key={c.id} card={c} n={i + 1} editable={editable} change={(nc) => save(cards.map((x) => (x.id === c.id ? nc : x)))} remove={() => save(cards.filter((x) => x.id !== c.id))} />
          ))}
        </ol>
      )}
      {editable && (
        <div className="fc-new">
          <textarea
            ref={frontRef}
            rows={1}
            value={front}
            placeholder="Front (question or term)"
            aria-label="New card front"
            onChange={(e) => setFront(e.target.value)}
          />
          <textarea
            rows={1}
            value={back}
            placeholder="Back (answer)"
            aria-label="New card back"
            onChange={(e) => setBack(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) (e.preventDefault(), addOne())
            }}
          />
          <button className="fc-primary" disabled={!front.trim() && !back.trim()} {...tap(addOne)}>
            <Plus size={14} /> Add card
          </button>
        </div>
      )}
      {cards.length > 0 && (
        <div className="fc-tools">
          <button title="A tab-separated file: Anki and Quizlet import it" {...tap(() => void saveBlob(new Blob([cardsToTsv(cards)], { type: 'text/plain' }), `${(title || 'flash cards').replace(/[^\w -]+/g, '').trim() || 'flash cards'}.txt`))}>
            <Download size={14} /> Export
          </button>
          {editable && progress && (
            <button title="Every card new again" {...tap(() => window.confirm('Forget how well you know these cards and start them all again?') && save(resetCards(cards)))}>
              <RotateCcw size={14} /> Start over
            </button>
          )}
        </div>
      )}
    </div>
  )
}

function Import({ add, done }: { add: (c: Flashcard[]) => number; done: () => void }) {
  const [text, setText] = useState('')
  const [msg, setMsg] = useState<string | null>(null)
  const file = useRef<HTMLInputElement>(null)
  const found = useMemo(() => parseCards(text), [text])
  const go = () => {
    const n = add(found)
    setMsg(n === found.length ? null : `${found.length - n} were already in the deck.`)
    setText('')
    if (n) done()
  }
  return (
    <div className="fc-import">
      <p className="fc-muted">
        Paste cards, or open a file: an Anki “Notes in plain text” export, a Quizlet export, a CSV, or one card a line like <code>front :: back</code>, <code>front - back</code> or <code>Q: … A: …</code>.
      </p>
      <textarea rows={6} value={text} onChange={(e) => setText(e.target.value)} placeholder={'Hund :: dog\nKatze :: cat'} aria-label="Cards to import" />
      <div className="fc-tools">
        <button className="fc-primary" disabled={!found.length} {...tap(go)}>
          <ListPlus size={14} /> {found.length ? `Add ${found.length} card${found.length === 1 ? '' : 's'}` : 'Add cards'}
        </button>
        <button {...tap(() => file.current?.click())}>
          <FileUp size={14} /> Open a file…
        </button>
        <input
          ref={file}
          type="file"
          accept=".txt,.csv,.tsv,.md,text/plain,text/csv,text/tab-separated-values"
          hidden
          onChange={async (e) => {
            const f = e.target.files?.[0]
            e.target.value = ''
            if (!f) return
            if (/\.(apkg|colpkg)$/i.test(f.name)) return setMsg('That’s an Anki package. In Anki, use File › Export › “Notes in Plain Text” and open that file here.')
            setText(await f.text())
            setMsg(null)
          }}
        />
      </div>
      {text.trim() && !found.length && <p className="fc-error">No cards found in that – put a tab, “::” or “ - ” between each front and back.</p>}
      {msg && <p className="fc-muted">{msg}</p>}
    </div>
  )
}

const COUNTS = [10, 15, 25, 40]

function MakeWithAi({ add, deck, avoid, title, setTitle, done }: { add: (c: Flashcard[]) => number; deck: { noteId: string; deckId: string } | null; avoid: string[]; title: string; setTitle: (t: string) => void; done: () => void }) {
  const ctx = useContext(NoteContext)
  const { folders, notes } = useWorkspace()
  const live = folders.filter((f) => !f.trashedAt)
  const [from, setFrom] = useState<'topic' | 'note' | 'other' | 'folder'>(title ? 'topic' : 'note')
  /** "Another note": the one chosen, and what's typed to find it */
  const [otherId, setOtherId] = useState('')
  const [find, setFind] = useState('')
  const other = notes.find((n) => n.id === otherId && !n.trashedAt) ?? null
  // (the notes this device may see: locked folders stay out until unlocked; not this note, which has its own choice)
  const found = useMemo(() => {
    const q = find.trim().toLowerCase()
    return notes
      .filter((n) => !n.trashedAt && n.id !== ctx?.noteId && (!q || (n.title || 'Untitled').toLowerCase().includes(q)))
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, 8)
  }, [notes, find, ctx?.noteId])
  const [topic, setTopic] = useState(title)
  const [folderId, setFolderId] = useState('')
  const [count, setCount] = useState(15)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  // a folder's name with the folders it sits in ("School › Biology")
  const path = (id: string): string => {
    const f = live.find((x) => x.id === id)
    return f ? (f.parentId && live.some((x) => x.id === f.parentId) ? `${path(f.parentId)} › ${f.name}` : f.name) : ''
  }
  const choices = live.map((f) => ({ id: f.id, label: path(f.id) })).sort((x, y) => x.label.localeCompare(y.label))
  const ready = from === 'topic' ? Boolean(topic.trim()) : from === 'folder' ? Boolean(folderId) : from === 'other' ? Boolean(other) : Boolean(ctx?.noteId)

  const go = async () => {
    setErr(null)
    setBusy(true)
    try {
      // the server starts a job and answers at once; waiting on the job (polls up to 50 s each)
      // means a long note on a slow model can't outlast a proxy's timeout (a 504)
      const { jobId } = await api<{ jobId: string }>('POST', '/api/ai/flashcards', {
        topic: topic.trim(),
        count,
        avoid,
        ...(from === 'note' ? { noteId: ctx?.noteId } : from === 'other' ? { noteId: other?.id } : from === 'folder' ? { folderId } : {}),
        unlocked: [...unlockedFolders.get().ids],
        background: true,
        // the server puts the cards in this deck itself, so they arrive even if you leave the note
        // (or the phone sleeps) while a slow model works; the job's "Open note" comes here too
        deck,
      })
      trackJob(jobId)
      const job = await waitJob(jobId)
      // `added`: how many the server put in the deck (they sync in); null/absent (an older server,
      // or the deck was gone): add them here
      const added = job.result?.added
      const n = typeof added === 'number' ? added : add(Array.isArray(job.result?.cards) ? (job.result.cards as Flashcard[]) : [])
      if (!n) setErr('Your AI only came up with cards the deck already has.')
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

  if (!isSyncConfigured()) return <p className="fc-muted">Making cards with AI uses your Nodaro server – connect one in Settings first. You can still write or import cards.</p>
  return (
    <div className="fc-ai">
      <div className="fc-seg" role="radiogroup" aria-label="Make cards from">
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
      {from === 'folder' && (
        <select value={folderId} onChange={(e) => setFolderId(e.target.value)} aria-label="Folder">
          <option value="">Choose a folder…</option>
          {choices.map((c) => (
            <option key={c.id} value={c.id}>
              {c.label}
            </option>
          ))}
        </select>
      )}
      {from === 'other' &&
        (other ? (
          <div className="fc-picked">
            <span>{other.title || 'Untitled'}</span>
            <button aria-label="Choose a different note" title="Choose a different note" {...tap(() => (setOtherId(''), setFind('')))}>
              <X size={14} />
            </button>
          </div>
        ) : (
          <div className="fc-pick">
            <input value={find} onChange={(e) => setFind(e.target.value)} placeholder="Find a note…" aria-label="Find a note" autoFocus />
            <ul role="listbox" aria-label="Notes">
              {found.map((n) => (
                <li key={n.id}>
                  <button role="option" aria-selected={false} {...tap(() => setOtherId(n.id))}>
                    {n.title || 'Untitled'}
                  </button>
                </li>
              ))}
              {!found.length && <li className="fc-muted">No note called that.</li>}
            </ul>
          </div>
        ))}
      <input
        value={topic}
        onChange={(e) => setTopic(e.target.value)}
        onKeyDown={(e) => e.key === 'Enter' && ready && !busy && void go()}
        placeholder={from === 'topic' ? 'What about? e.g. “Spanish verbs for travel”' : 'Only about… (optional, e.g. “the dates”)'}
        aria-label={from === 'topic' ? 'Topic' : 'What to make cards about'}
      />
      <div className="fc-tools">
        <label className="fc-muted">
          How many{' '}
          <select value={count} onChange={(e) => setCount(Number(e.target.value))}>
            {COUNTS.map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </label>
        <button className="fc-primary" disabled={!ready || busy} {...tap(() => void go())}>
          {busy ? <Loader2 size={14} className="spin" /> : <Sparkles size={14} />} {busy ? 'Making cards…' : 'Make cards'}
        </button>
      </div>
      {avoid.length > 0 && <p className="fc-muted">New cards are added to the {avoid.length} already here.</p>}
      {err && <p className="fc-error">❌ {err}</p>}
    </div>
  )
}
