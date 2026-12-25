import { useContext, useEffect, useMemo, useRef, useState } from 'react'
import { Node, mergeAttributes, type Editor } from '@tiptap/core'
import { NodeViewWrapper, ReactNodeViewRenderer, type ReactNodeViewProps } from '@tiptap/react'
import { ArrowLeftRight, Check, CheckSquare, ImagePlus, ChevronRight, Copy, Download, FileText, FileUp, Folder, FolderInput, Layers, ListPlus, Loader2, Pencil, Plus, RotateCcw, Scissors, Shuffle, Sparkles, Trash2, X } from 'lucide-react'
import { answer, cardsToTsv, GRADES, isDue, mergeCards, newId, nextDays, parseCards, readCards, resetCards, shuffled, writeCards, type Flashcard, type Grade } from '@nodaro/core'
import { api } from '../lib/api'
import { errorText, trackJob, waitJob } from '../lib/jobs'
import { saveBlob } from '../lib/files'
import { apiUrl, authHeaders, isSyncConfigured } from '../lib/settings'
import { addAttachment, attachmentUrl, unsealAttachment } from '../lib/attachments'
import { unlockedFolders, useWorkspace } from '../lib/workspace'
import { NoteContext } from '../drawing/DrawingNode'
import { tap } from './nodes'
import { useDragFromHandle } from './nodeCommon'
import { useMakers } from '../lib/makers'
import { topLayer } from '../lib/layers'
import { announce } from '../lib/announce'
import { padFocus, padIsIn, registerPad, type PadAction } from '../lib/controller'
import { copyBlock } from './blockClipboard'

/**
 * A flash card deck in a note (core: flashcards.ts; server: POST /api/ai/flashcards)
 * ==================================================================================
 *
 * Cards are made by hand, imported (Anki, Quizlet, CSV or lines like
 * "front :: back") or made by your AI from a topic, this note or a folder.
 * Study shows the cards that are due (Leitner boxes, rated Again / Hard /
 * Good / Easy); what you know is kept in the note, so it syncs to your other
 * devices. A side can have pictures (attachments, e.g. from an Anki package).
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
      stopEvent: ({ event }) => event.target instanceof Element && Boolean(event.target.closest('button, input, textarea, select, .fc-card, .fc-study')),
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
  // dragged from anywhere but its text boxes, so card text can be selected
  const wrapRef = useDragFromHandle<HTMLDivElement>()
  const a = node.attrs as { deckId: string; title: string; cards: string }
  const editable = editor.isEditable
  const cards = useMemo(() => readCards(a.cards), [a.cards])
  const save = (next: Flashcard[]) => updateAttributes({ cards: writeCards(next) })
  const due = cards.filter((c) => isDue(c)).length
  const known = cards.filter((c) => (c.box ?? 0) >= 3).length
  // a new, empty deck opens ready to fill
  const [panel, setPanel] = useState<Panel>(cards.length ? null : editable ? 'cards' : null)
  const toggle = (p: Panel) => setPanel((cur) => (cur === p ? null : p))
  /** More cards, ones the deck has already left out (`sameFront`: AI-made, the same question at all). */
  const add = (more: Flashcard[], sameFront = false) => {
    const r = mergeCards(cards, more, { sameFront })
    if (r.added) save(r.cards)
    return r.added
  }

  return (
    <NodeViewWrapper ref={wrapRef} className="fc-block" data-drag-handle="">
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
        {panel === 'cards' && <CardList cards={cards} save={save} editable={editable} title={a.title} deck={ctx?.noteId && a.deckId ? { noteId: ctx.noteId, deckId: a.deckId } : null} />}
        {panel === 'import' && editable && <Import add={add} setTitle={(t) => !a.title && t && updateAttributes({ title: t })} done={() => setPanel('cards')} />}
        {panel === 'ai' && editable && <MakeWithAi add={add} deck={ctx?.noteId && a.deckId ? { noteId: ctx.noteId, deckId: a.deckId } : null} avoid={cards.map((c) => c.front)} title={a.title} setTitle={(t) => !a.title && updateAttributes({ title: t })} done={() => setPanel('cards')} />}
      </div>
    </NodeViewWrapper>
  )
}

/** Study: the due cards (or all of them, when none are), one at a time – tap to turn over. */
function Study({ cards, save, done }: { cards: Flashcard[]; save: ((c: Flashcard[]) => void) | null; done: () => void }) {
  const pick = (all: boolean) => shuffled(cards.filter((c) => all || isDue(c)).map((c) => c.id))
  const anyDue = cards.some((c) => isDue(c))
  const [queue, setQueue] = useState<string[]>(() => pick(!anyDue))
  const [flipped, setFlipped] = useState(false)
  const [tally, setTally] = useState({ right: 0, wrong: 0 })
  /** answer first, then say the question (kept for next time) */
  const [reverse, setReverse] = useState(() => localStorage.getItem('nodaro.flashcards.reverse') === '1')
  // progress kept here too, for a read-only note (where it isn't saved)
  const [local, setLocal] = useState<Record<string, Flashcard>>({})
  // only how well it's known: the rest is the deck's (its pictures get new ids when they're encrypted)
  const known = (c: Flashcard): Flashcard => (local[c.id] ? { ...c, box: local[c.id].box, due: local[c.id].due } : c)
  const byId = new Map(cards.map((c) => [c.id, known(c)]))
  // (a card deleted or moved away while studying: skipped)
  const live = queue.filter((id) => byId.has(id))
  const card = live.length ? byId.get(live[0]) : undefined
  const total = useRef(queue.length)

  const mark = (grade: Grade) => {
    if (!card) return
    const right = grade !== 'again'
    const next = answer(card, grade)
    setLocal((l) => ({ ...l, [card.id]: next }))
    save?.(cards.map((c) => (c.id === card.id ? next : known(c))))
    setTally((t) => (right ? { ...t, right: t.right + 1 } : { ...t, wrong: t.wrong + 1 }))
    // missed: it comes round again a few cards later
    setQueue((q) => {
      const rest = q.filter((id) => id !== card.id)
      if (right) return rest
      const at = Math.min(rest.length, 3)
      return [...rest.slice(0, at), card.id, ...rest.slice(at)]
    })
    setFlipped(false)
  }
  /** from the start again: the due cards, or all of them */
  const restart = (all: boolean) => {
    const q = pick(all)
    total.current = q.length
    setQueue(q)
    setTally({ right: 0, wrong: 0 })
    setFlipped(false)
  }
  /** the cards still to go in a new order (the one showing stays first if it's turned over) */
  const reshuffle = () => {
    setQueue((q) => (flipped && q.length ? [q[0], ...shuffled(q.slice(1))] : shuffled(q)))
  }
  const flipSides = () => {
    setReverse((r) => {
      localStorage.setItem('nodaro.flashcards.reverse', r ? '0' : '1')
      return !r
    })
    setFlipped(false)
  }

  // a controller: A turns the card over; then the D-pad says how well you knew it (← Again, ↓ Hard,
  // → Good, ↑ Easy). Before that it moves between the buttons, as everywhere.
  const box = useRef<HTMLDivElement>(null)
  const pad = useRef<(a: PadAction, held: boolean) => boolean>(() => false)
  pad.current = (a, held) => {
    if (a === 'back') return (done(), true)
    if (!card) return false
    const grade = flipped ? ({ left: 'again', down: 'hard', right: 'good', up: 'easy' } as Partial<Record<PadAction, Grade>>)[a] : undefined
    if (a === 'press') {
      const onCard = box.current?.querySelector<HTMLElement>('.fc-card') ?? null
      if (padIsIn(box.current) && !padIsIn(onCard)) return false
      setFlipped((f) => !f)
    } else if (grade) {
      // (held down: only the one card)
      if (held) return true
      padFocus(null)
      mark(grade)
    } else if (/^(up|down|left|right)$/.test(a) && !padIsIn(box.current)) padFocus(box.current?.querySelector<HTMLElement>(a === 'down' ? '.fc-show' : '.fc-study-tools button') ?? null)
    else if (a === 'next') setFlipped(true)
    else if (a === 'previous') setFlipped(false)
    else if (a === 'more') reshuffle()
    else return false
    return true
  }
  useEffect(() => registerPad({ el: () => box.current, on: (a, held) => pad.current(a, held) }), [])

  // said aloud as it changes (the card you start on is read by going to it, below)
  const backSide = flipped !== reverse
  const pics = (card && (backSide ? card.backImgs : card.frontImgs)) ?? []
  const shown = !card ? '' : backSide ? card.back || (pics.length ? '' : '(no back)') : card.front || (pics.length ? '' : '(no front)')
  const says = card
    ? `${backSide ? 'Answer' : 'Question'}: ${[shown, pics.length > 0 && (pics.length === 1 ? 'a picture' : `${pics.length} pictures`)].filter(Boolean).join(', ')}`
    : `Done. ${tally.right} got right, ${tally.wrong} missed`
  const said = useRef(`${card?.id} ${flipped} ${reverse} ${tally.right + tally.wrong}`)
  const inside = useRef(false)
  useEffect(() => {
    const now = `${card?.id} ${flipped} ${reverse} ${tally.right + tally.wrong}`
    if (said.current === now) return
    said.current = now
    announce(says)
    // the button that was pressed went away with its side of the card: on from the card, not from the top of the page
    if (inside.current && document.activeElement === document.body) (box.current?.querySelector<HTMLElement>('.fc-card') ?? box.current?.querySelector<HTMLElement>('.fc-tools button'))?.focus({ preventScroll: true })
  })

  // started from its button: onto the card, so space turns it (and doesn't press Stop)
  useEffect(() => {
    const deck = box.current?.closest('.fc-deck')
    if (document.activeElement?.closest('button') && deck?.contains(document.activeElement)) box.current?.querySelector<HTMLElement>('.fc-card')?.focus({ preventScroll: true })
  }, [])

  // keys: space/enter turns over, 1–4 Again/Hard/Good/Easy (← Again, → Good), s shuffles
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return
      if (!card || e.defaultPrevented) return
      // (in a list, or a window over the note: not for the cards)
      const layer = topLayer()
      if (t?.closest?.('[data-row]') || (layer && !layer.contains(box.current))) return
      // (a button you went to with Tab is pressed by them, not the card)
      if ((e.key === ' ' || e.key === 'Enter') && t?.closest?.('button, a[href]') && !t.closest('.fc-card')) return
      if (e.key === ' ' || e.key === 'Enter') (e.preventDefault(), setFlipped((f) => !f))
      else if (flipped && /^[1-4]$/.test(e.key)) (e.preventDefault(), mark(GRADES[Number(e.key) - 1]))
      else if (flipped && e.key === 'ArrowLeft') (e.preventDefault(), mark('again'))
      else if (flipped && e.key === 'ArrowRight') (e.preventDefault(), mark('good'))
      else if (e.key === 's') (e.preventDefault(), reshuffle())
      else if (e.key === 'Escape') done()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  // (one of its buttons has the focus, or had it when it went away)
  const within = {
    onFocus: () => (inside.current = true),
    onBlur: (e: React.FocusEvent) => {
      // (nowhere: a button that goes away, too)
      if (e.relatedTarget) inside.current = Boolean(box.current?.contains(e.relatedTarget as HTMLElement))
    },
  }
  if (!card) {
    const left = cards.filter((c) => isDue(known(c))).length
    return (
      <div ref={box} className="fc-study fc-finished" {...within} onMouseDown={(e) => e.preventDefault()}>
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
    // a press anywhere while studying mustn't move the caret into the note (it opens the keyboard on phones)
    <div ref={box} className="fc-study" {...within} onMouseDown={(e) => e.preventDefault()}>
      <div className="fc-progress">
        <span>
          {Math.max(0, total.current - live.length) + 1} of {Math.max(total.current, live.length)}
          {!anyDue && ' · nothing was due, so all cards'}
        </span>
        <span>
          ✓ {tally.right} · ✗ {tally.wrong}
        </span>
      </div>
      <div className="fc-tools fc-study-tools">
        <button className="fc-icon" title="Shuffle the cards still to go (S)" {...tap(reshuffle)}>
          <Shuffle size={14} /> Shuffle
        </button>
        <button className="fc-icon" title="Start again with every card, shuffled" {...tap(() => restart(true))}>
          <RotateCcw size={14} /> Restart
        </button>
        <button className={`fc-icon${reverse ? ' on' : ''}`} aria-pressed={reverse} title="Show the answer first and recall the question" {...tap(flipSides)}>
          <ArrowLeftRight size={14} /> Answer first
        </button>
      </div>
      <button className={`fc-card${flipped ? ' flipped' : ''}`} {...tap(() => setFlipped((f) => !f))}>
        <span className="fc-side">{backSide ? 'Answer' : 'Question'}</span>
        {pics.length > 0 && (
          <span className="fc-pics">
            {pics.map((id) => (
              <CardImg key={id} id={id} />
            ))}
          </span>
        )}
        {shown && <span className="fc-text">{shown}</span>}
        {!flipped && <span className="fc-hint">Tap to turn over</span>}
        {flipped && card.by && <span className="fc-hint">Made by {card.by}</span>}
      </button>
      {flipped ? (
        <div className="fc-answer fc-grades">
          {GRADES.map((g, i) => (
            <button key={g} className={`fc-${g}`} title={`${GRADE_LABEL[g]} (${i + 1})`} {...tap(() => mark(g))}>
              <strong>{GRADE_LABEL[g]}</strong>
              <span>{whenAgain(nextDays(card, g))}</span>
            </button>
          ))}
        </div>
      ) : (
        <div className="fc-answer">
          <button className="fc-show" {...tap(() => setFlipped(true))}>
            {reverse ? 'Show question' : 'Show answer'}
          </button>
        </div>
      )}
    </div>
  )
}

const GRADE_LABEL: Record<Grade, string> = { again: 'Again', hard: 'Hard', good: 'Good', easy: 'Easy' }
/** When a card rated this way comes back: "now", "1 day", "2 weeks"… */
const whenAgain = (days: number) => (days === 0 ? 'again now' : days === 1 ? 'tomorrow' : days % 7 === 0 ? `${days / 7} week${days === 7 ? '' : 's'}` : days >= 28 ? `${Math.round(days / 30)} month${days < 45 ? '' : 's'}` : `${days} days`)

/** A card's picture (an attachment), loaded from this device or the server. */
function CardImg({ id, onRemove }: { id: string; onRemove?: () => void }) {
  const [url, setUrl] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let live = true
    attachmentUrl(id)
      .then((u) => live && (u ? setUrl(u) : setFailed(true)))
      .catch(() => live && setFailed(true))
    return () => {
      live = false
    }
  }, [id])
  return (
    <span className="fc-pic">
      {url ? <img src={url} alt="" draggable={false} /> : <span className="fc-muted">{failed ? 'Picture not here' : <Loader2 size={14} className="spin" />}</span>}
      {onRemove && (
        <button className="fc-icon fc-pic-x" aria-label="Remove picture" title="Remove picture" {...tap(onRemove)}>
          <X size={12} />
        </button>
      )}
    </span>
  )
}

/** A side's pictures in the card list, with a button to add one (editable). */
function SidePics({ ids, editable, side, n, set }: { ids: string[]; editable: boolean; side: 'front' | 'back'; n: number; set: (ids: string[]) => void }) {
  const file = useRef<HTMLInputElement>(null)
  // as they are once new pictures are saved (the ones there may have been encrypted meanwhile, under new ids)
  const now = useRef({ ids, set })
  now.current = { ids, set }
  if (!ids.length && !editable) return null
  return (
    <div className="fc-side-pics">
      {ids.map((id) => (
        <CardImg key={id} id={id} onRemove={editable ? () => set(ids.filter((x) => x !== id)) : undefined} />
      ))}
      {editable && (
        <>
          <button className="fc-icon fc-add-pic" aria-label={`Add a picture to card ${n} ${side}`} title={`Add a picture to the ${side}`} {...tap(() => file.current?.click())}>
            <ImagePlus size={13} />
          </button>
          <input
            ref={file}
            type="file"
            accept="image/*"
            multiple
            hidden
            onChange={async (e) => {
              const fs = [...(e.target.files ?? [])].filter((f) => f.type.startsWith('image/'))
              e.target.value = ''
              if (!fs.length) return
              const added: string[] = []
              for (const f of fs) added.push(await addAttachment(f, f.name))
              now.current.set([...now.current.ids, ...added].slice(0, 8))
            }}
          />
        </>
      )}
    </div>
  )
}

/** One card to change: written here, saved when you leave the box (not on every key). */
function CardRow({ card, n, editable, change, remove, picked }: { card: Flashcard; n: number; editable: boolean; change: (c: Flashcard) => void; remove: () => void; picked: { on: boolean; set: (on: boolean) => void } | null }) {
  const [front, setFront] = useState(card.front)
  const [back, setBack] = useState(card.back)
  useEffect(() => setFront(card.front), [card.front])
  useEffect(() => setBack(card.back), [card.back])
  const commit = () => (front !== card.front || back !== card.back) && change({ ...card, front: front.trim(), back: back.trim() })
  return (
    <li className={`fc-row${picked ? ' selecting' : ''}${picked?.on ? ' picked' : ''}`}>
      {picked ? (
        <input type="checkbox" className="fc-n fc-check" checked={picked.on} onChange={(e) => picked.set(e.target.checked)} aria-label={`Select card ${n}`} />
      ) : (
        <span className="fc-n" title={card.by ? `Made by ${card.by}` : undefined}>
          {card.by ? <Sparkles size={11} aria-label={`Card ${n}, made by ${card.by}`} /> : n}
        </span>
      )}
      <div className="fc-sidebox">
        <textarea rows={1} value={front} placeholder="Front" aria-label={`Card ${n} front`} readOnly={!editable} onChange={(e) => setFront(e.target.value)} onBlur={commit} />
        <SidePics ids={card.frontImgs ?? []} editable={editable && !picked} side="front" n={n} set={(ids) => change(withPics({ ...card, front: front.trim(), back: back.trim() }, 'frontImgs', ids))} />
      </div>
      <div className="fc-sidebox">
        <textarea rows={1} value={back} placeholder="Back" aria-label={`Card ${n} back`} readOnly={!editable} onChange={(e) => setBack(e.target.value)} onBlur={commit} />
        <SidePics ids={card.backImgs ?? []} editable={editable && !picked} side="back" n={n} set={(ids) => change(withPics({ ...card, front: front.trim(), back: back.trim() }, 'backImgs', ids))} />
      </div>
      {editable && !picked && (
        <button className="fc-icon" aria-label={`Delete card ${n}`} title="Delete card" {...tap(remove)}>
          <Trash2 size={14} />
        </button>
      )}
    </li>
  )
}

/** The card with readable copies of its encrypted pictures (one that can't be opened stays as it is). */
async function readablePics(c: Flashcard): Promise<Flashcard> {
  const open = async (ids: string[]) => Promise.all(ids.map(async (id) => (await unsealAttachment(id)) ?? id))
  return {
    ...c,
    ...(c.frontImgs && { frontImgs: await open(c.frontImgs) }),
    ...(c.backImgs && { backImgs: await open(c.backImgs) }),
  }
}

/** The card with a side's pictures set (none: the list left off). */
function withPics(c: Flashcard, side: 'frontImgs' | 'backImgs', ids: string[]): Flashcard {
  const next = { ...c }
  if (ids.length) next[side] = ids
  else delete next[side]
  return next
}

interface DeckInfo {
  noteId: string
  noteTitle: string
  deckId: string
  title: string
  count: number
}

function CardList({ cards, save, editable, title, deck }: { cards: Flashcard[]; save: (c: Flashcard[]) => void; editable: boolean; title: string; deck: { noteId: string; deckId: string } | null }) {
  const [front, setFront] = useState('')
  const [back, setBack] = useState('')
  const [find, setFind] = useState('')
  /** the cards ticked to move or delete (null: not selecting) */
  const [sel, setSel] = useState<Set<string> | null>(null)
  /** "Move to…": the decks to choose from (null: not open; 'loading') */
  const [decks, setDecks] = useState<DeckInfo[] | 'loading' | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const frontRef = useRef<HTMLTextAreaElement>(null)
  const addOne = () => {
    if (!front.trim() && !back.trim()) return
    save([...cards, { id: newId(), front: front.trim(), back: back.trim() }])
    setFront('')
    setBack('')
    frontRef.current?.focus()
  }
  const progress = cards.some((c) => c.box || c.due)
  const q = find.trim().toLowerCase()
  const shown = q ? cards.filter((c) => c.front.toLowerCase().includes(q) || c.back.toLowerCase().includes(q)) : cards
  // who made the cards: "12 by Ollama · qwen3:8b · 3 by hand"
  const makers = useMemo(() => {
    const m = new Map<string, number>()
    for (const c of cards) m.set(c.by ?? '', (m.get(c.by ?? '') ?? 0) + 1)
    return m.size > 1 || m.has('') === false ? [...m].map(([by, n]) => `${n} by ${by || 'hand'}`).join(' · ') : ''
  }, [cards])
  const picked = sel ? cards.filter((c) => sel.has(c.id)) : []

  const removePicked = () => {
    if (!sel || !picked.length || !window.confirm(`Delete ${picked.length} card${picked.length === 1 ? '' : 's'}?`)) return
    save(cards.filter((c) => !sel.has(c.id)))
    setSel(null)
  }
  const openMove = async () => {
    setMsg(null)
    setDecks('loading')
    try {
      const { decks } = await api<{ decks: DeckInfo[] }>('GET', `/api/flashcards/decks?unlocked=${[...unlockedFolders.get().ids].join(',')}`)
      setDecks(decks.filter((d) => !(deck && d.noteId === deck.noteId && d.deckId === deck.deckId)))
    } catch (e) {
      setDecks(null)
      setMsg((e as Error).message)
    }
  }
  const moveTo = async (d: DeckInfo) => {
    if (!sel) return
    try {
      // the decks to move to are in readable notes: pictures encrypted here go along as readable copies
      const moving = await Promise.all(picked.map(readablePics))
      // into the other deck first (on the server: it may be in a note that isn't open); out of this one once that worked
      const r = await api<{ added: number; skipped: number }>('POST', '/api/flashcards/add', { deck: { noteId: d.noteId, deckId: d.deckId }, cards: moving })
      const ids = new Set(moving.map((c) => c.id))
      save(cards.filter((c) => !ids.has(c.id)))
      setSel(null)
      setDecks(null)
      setMsg(`Moved ${moving.length} to “${d.title || 'Flash cards'}” in ${d.noteTitle}${r.skipped ? ` (${r.skipped} it already had)` : ''}.`)
    } catch (e) {
      setMsg((e as Error).message)
    }
  }

  return (
    <div className="fc-list">
      {cards.length > 8 && <input value={find} onChange={(e) => setFind(e.target.value)} placeholder={`Find in ${cards.length} cards…`} aria-label="Find a card" />}
      {makers && <p className="fc-muted">Made: {makers}</p>}
      {sel && (
        <div className="fc-tools fc-selbar">
          <button className="fc-icon" {...tap(() => setSel(sel.size === shown.length ? new Set() : new Set(shown.map((c) => c.id))))}>
            <CheckSquare size={14} /> {sel.size === shown.length && shown.length ? 'None' : 'All'}
          </button>
          <span className="fc-muted">{picked.length} selected</span>
          {isSyncConfigured() && (
            <button disabled={!picked.length} {...tap(() => void openMove())}>
              <FolderInput size={14} /> Move to…
            </button>
          )}
          <button disabled={!picked.length} className="fc-danger" {...tap(removePicked)}>
            <Trash2 size={14} /> Delete
          </button>
          <button className="fc-icon" {...tap(() => (setSel(null), setDecks(null)))}>
            <X size={14} /> Done
          </button>
        </div>
      )}
      {sel && decks && (
        <div className="fc-pick">
          <p className="fc-muted">Move {picked.length} card{picked.length === 1 ? '' : 's'} to:</p>
          <ul role="listbox" aria-label="Decks">
            {decks === 'loading' ? (
              <li className="fc-muted">
                <Loader2 size={14} className="spin" /> Finding your decks…
              </li>
            ) : decks.length ? (
              decks.map((d) => (
                <li key={`${d.noteId}:${d.deckId}`}>
                  <button role="option" aria-selected={false} {...tap(() => void moveTo(d))}>
                    <Layers size={14} /> <strong>{d.title || 'Flash cards'}</strong> <span className="fc-muted">in {d.noteTitle} · {d.count} cards</span>
                  </button>
                </li>
              ))
            ) : (
              <li className="fc-muted">No other decks yet – add one to a note (Flash cards in the toolbar), then move cards to it.</li>
            )}
          </ul>
        </div>
      )}
      {msg && <p className="fc-muted">{msg}</p>}
      {shown.length > 0 && (
        <ol className="fc-rows">
          {shown.map((c) => (
            <CardRow
              key={c.id}
              card={c}
              n={cards.indexOf(c) + 1}
              editable={editable}
              change={(nc) => save(cards.map((x) => (x.id === c.id ? nc : x)))}
              remove={() => save(cards.filter((x) => x.id !== c.id))}
              picked={sel ? { on: sel.has(c.id), set: (on) => setSel((s) => { const n = new Set(s); if (on) n.add(c.id); else n.delete(c.id); return n }) } : null}
            />
          ))}
        </ol>
      )}
      {q && !shown.length && <p className="fc-muted">No card has “{find.trim()}”.</p>}
      {editable && !sel && (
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
      {cards.length > 0 && !sel && (
        <div className="fc-tools">
          {editable && (
            <button title="Tick cards to move them to another deck or delete them" {...tap(() => (setSel(new Set()), setMsg(null)))}>
              <CheckSquare size={14} /> Select
            </button>
          )}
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

/** An Anki package read on the server: its cards with every field, pictures and progress. */
async function importAnkiPackage(f: File): Promise<{ cards: Flashcard[]; title: string; notes: number; pictures: number; missing: number }> {
  if (!isSyncConfigured()) throw new Error('Opening an Anki package uses your Nodaro server – connect one in Settings, or in Anki use File › Export › “Notes in Plain Text” and open that here.')
  const res = await fetch(apiUrl('/api/flashcards/anki'), { method: 'POST', headers: { ...authHeaders(), 'Content-Type': 'application/octet-stream' }, body: f })
  const body = (await res.json().catch(() => ({}))) as { error?: string; cards?: unknown }
  if (!res.ok) throw new Error(body.error || `Couldn’t read that package (${res.status}).`)
  return { ...(body as { title: string; notes: number; pictures: number; missing: number }), cards: readCards(body.cards) }
}

function Import({ add, setTitle, done }: { add: (c: Flashcard[]) => number; setTitle: (t: string) => void; done: () => void }) {
  const [text, setText] = useState('')
  const [msg, setMsg] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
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
        Paste cards, or open a file: an Anki package (.apkg, with its pictures and progress), an Anki “Notes in plain text” export, a Quizlet export, a CSV, or one card a line like <code>front :: back</code>, <code>front - back</code> or <code>Q: … A: …</code>.
      </p>
      <textarea rows={6} value={text} onChange={(e) => setText(e.target.value)} placeholder={'Hund :: dog\nKatze :: cat'} aria-label="Cards to import" />
      <div className="fc-tools">
        <button className="fc-primary" disabled={!found.length} {...tap(go)}>
          <ListPlus size={14} /> {found.length ? `Add ${found.length} card${found.length === 1 ? '' : 's'}` : 'Add cards'}
        </button>
        <button disabled={busy} {...tap(() => file.current?.click())}>
          {busy ? <Loader2 size={14} className="spin" /> : <FileUp size={14} />} {busy ? 'Reading the package…' : 'Open a file…'}
        </button>
        <input
          ref={file}
          type="file"
          accept=".apkg,.colpkg,.txt,.csv,.tsv,.md,text/plain,text/csv,text/tab-separated-values"
          hidden
          onChange={async (e) => {
            const f = e.target.files?.[0]
            e.target.value = ''
            if (!f) return
            if (/\.(apkg|colpkg)$/i.test(f.name)) {
              setBusy(true)
              setMsg(null)
              try {
                const r = await importAnkiPackage(f)
                const n = add(r.cards)
                setTitle(r.title)
                const left = [
                  r.cards.length - n > 0 && `${r.cards.length - n} were already in the deck`,
                  r.notes > r.cards.length && `${r.notes - r.cards.length} left out (a deck holds ${r.cards.length} at most)`,
                  r.missing > 0 && `${r.missing} picture${r.missing === 1 ? ' wasn’t' : 's weren’t'} in the package`,
                ].filter(Boolean)
                setMsg(`Added ${n} card${n === 1 ? '' : 's'}${r.pictures ? ` with ${r.pictures} picture${r.pictures === 1 ? '' : 's'}` : ''}.${left.length ? ` ${left.join(', ')}.` : ''}`)
              } catch (err) {
                setMsg(errorText(err))
              } finally {
                setBusy(false)
              }
              return
            }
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
const MAKER_KEY = 'nodaro.flashcards.maker'

/**
 * Pick a note or a folder by going through your folders (tap a folder to open it), or by typing
 * part of its name. Locked folders stay out until they're unlocked on this device.
 */
function Browse({ pick, onPick, hideNote }: { pick: 'note' | 'folder'; onPick: (id: string) => void; hideNote: string | null }) {
  const { folders, notes } = useWorkspace()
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
              <button className="fc-icon fc-use" title={`Make cards from everything in ${f.name}`} {...tap(() => onPick(f.id))}>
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

function MakeWithAi({ add, deck, avoid, title, setTitle, done }: { add: (c: Flashcard[], sameFront?: boolean) => number; deck: { noteId: string; deckId: string } | null; avoid: string[]; title: string; setTitle: (t: string) => void; done: () => void }) {
  const ctx = useContext(NoteContext)
  const { folders, notes } = useWorkspace()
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
      const n = typeof added === 'number' ? added : add(Array.isArray(job.result?.cards) ? (job.result.cards as Flashcard[]) : [], true)
      if (!n) setErr('Your AI only came up with cards the deck already has – try “Only about…” to point it somewhere new, or another model.')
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
        {makers && makers.length > 1 && (
          <label className="fc-muted">
            Made by{' '}
            <select value={makerOk ? maker : ''} onChange={(e) => setMaker(e.target.value)} aria-label="Which AI makes the cards">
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
          {busy ? <Loader2 size={14} className="spin" /> : <Sparkles size={14} />} {busy ? 'Making cards…' : 'Make cards'}
        </button>
      </div>
      {avoid.length > 0 && <p className="fc-muted">New cards are added to the {avoid.length} already here; your AI is told what they are, and a question the deck already asks isn’t added again.</p>}
      {busy && <p className="fc-muted">You can leave this note – the cards go into this deck when your AI is done (see Jobs).</p>}
      {err && <p className="fc-error">❌ {err}</p>}
    </div>
  )
}
