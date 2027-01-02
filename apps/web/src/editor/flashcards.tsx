import { useContext, useEffect, useMemo, useRef, useState } from 'react'
import { Node, mergeAttributes, type Editor } from '@tiptap/core'
import type { Node as PMNode } from '@tiptap/pm/model'
import { NodeViewWrapper, ReactNodeViewRenderer, type ReactNodeViewProps } from '@tiptap/react'
import { CheckSquare, ImagePlus, Copy, Download, FileUp, FolderInput, Layers, ListChecks, ListPlus, Loader2, Pencil, Plus, RotateCcw, Scissors, Sparkles, Trash2, X } from 'lucide-react'
import { cardsToTsv, isDue, keepMemory, mergeCards, newId, parseCards, quizFromCards, readCards, resetCards, withMemory, writeCards, writeQuestions, type Flashcard } from '@nodaro/core'
import { api } from '../lib/api'
import { errorText } from '../lib/jobs'
import { saveBlob } from '../lib/files'
import { apiUrl, authHeaders, isSyncConfigured } from '../lib/settings'
import { addAttachment, unsealAttachment } from '../lib/attachments'
import { unlockedFolders } from '../lib/workspace'
import { NoteContext } from '../drawing/DrawingNode'
import { tap } from './nodes'
import { useDragFromHandle } from './nodeCommon'
import { cardsLeaving, makeCards } from '../lib/cardMaker'
import { firstWords } from '../lib/findText'
import { openCardSource } from '../lib/itemJump'
import { announce } from '../lib/announce'
import { copyBlock } from './blockClipboard'
import { CardImg, Study } from './flashcardStudy'
import { MakeWithAi } from './makeWithAi'
import { QuizView } from './quiz'
import { showToast } from '../lib/toast'

/**
 * A flash card deck in a note (core: flashcards.ts; server: POST /api/ai/flashcards)
 * ==================================================================================
 *
 * Cards are made by hand, imported (Anki, Quizlet, CSV or lines like
 * "front :: back") or made by your AI from a topic, this note or a folder.
 * Study shows the cards that are due (rated Again / Hard / Good / Easy;
 * core: fsrs.ts says when each comes back); what you know is kept in the note, so it syncs to your other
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
      // a quiz instead of cards (core: quiz.ts says why it's the same kind of block): its questions, and the times it was taken
      quiz: { default: null },
      tries: { default: null },
      // the deck of words saved while reading (core: words.ts)
      words: { default: null },
    }
  },
  // copied and pasted: a deck of its own (a new id), cards and progress along with it
  parseHTML() {
    return [
      {
        tag: 'div[data-flashcards]',
        getAttrs: (el) => {
          const d = (el as HTMLElement).dataset
          return { deckId: newId(), title: d.title ?? '', cards: d.cards ?? '[]', quiz: d.quiz ?? null, tries: d.tries ?? null, words: d.words ?? null }
        },
      },
    ]
  },
  renderHTML({ HTMLAttributes: h }) {
    return ['div', mergeAttributes({ 'data-flashcards': h.deckId, 'data-title': h.title, 'data-cards': h.cards, 'data-quiz': h.quiz, 'data-tries': h.tries, 'data-words': h.words })]
  },
  addNodeView() {
    return ReactNodeViewRenderer(DeckOrQuiz, {
      stopEvent: ({ event }) => event.target instanceof Element && Boolean(event.target.closest('button, input, textarea, select, label, .fc-card, .fc-study')),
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

/** A new quiz where the cursor is. */
export function insertQuiz(editor: Editor) {
  editor
    .chain()
    .focus()
    .insertContent([{ type: 'flashcards', attrs: { deckId: newId(), title: '', cards: '[]', quiz: '[]' } }, { type: 'paragraph' }])
    .run()
}

/** The selected text, for flash cards made from it (components/MakeCards.tsx); without any, a new deck. */
export function cardsFromSelection(editor: Editor, noteId: string) {
  const { from, to } = editor.state.selection
  // (a link and a date in the text are blocks of their own there: their words)
  const said = (n: PMNode) => (n.type.name === 'noteLink' ? n.attrs.label || n.attrs.title : n.type.name === 'dueDate' ? n.attrs.date : n.type.name === 'hardBreak' ? '\n' : '') || ''
  const text = editor.state.doc.textBetween(from, to, '\n', said).trim()
  if (!text) return insertFlashcards(editor)
  // to find it again: words typed in one go, as a search doesn't look inside a link or a date
  const runs = editor.state.doc.textBetween(from, to, '\n', '\n').split('\n').map(firstWords).filter(Boolean)
  const find = runs.find((r) => r.length >= 16) ?? [...runs].sort((a, b) => b.length - a.length)[0]
  makeCards({ noteId, text, src: { noteId, find }, title: (editor.state.doc.firstChild?.textContent.trim() || 'Flash cards').slice(0, 80) })
}

type UpdateCards = (update: (cards: Flashcard[]) => Flashcard[]) => void

type Panel = 'study' | 'cards' | 'import' | 'ai' | null

function DeckOrQuiz(props: ReactNodeViewProps) {
  return props.node.attrs.quiz === null ? <FlashcardsView {...props} /> : <QuizView {...props} />
}

function FlashcardsView({ node, updateAttributes, editor, getPos }: ReactNodeViewProps) {
  const ctx = useContext(NoteContext)
  // dragged from anywhere but its text boxes, so card text can be selected
  const wrapRef = useDragFromHandle<HTMLDivElement>()
  const a = node.attrs as { deckId: string; title: string; cards: string }
  const editable = editor.isEditable
  const cards = useMemo(() => (ctx ? withMemory(ctx.doc, readCards(a.cards)) : readCards(a.cards)), [a.cards, ctx])
  const save = (next: Flashcard[]) => {
    updateAttributes({ cards: writeCards(next) })
    if (ctx) keepMemory(ctx.doc)
  }
  const currentDeck = () => {
    const pos = getPos()
    const live = typeof pos === 'number' ? editor.state.doc.nodeAt(pos) : null
    return editor.isEditable && live?.type === node.type && live.attrs.deckId === a.deckId && live.attrs.quiz === null ? live : null
  }
  const currentCards = (live = currentDeck()) => {
    // Older decks can have rows without stored IDs. Keep their rendered IDs until the next save.
    if (!live || live.attrs.cards === a.cards) return cards
    const saved = readCards(live.attrs.cards)
    return ctx ? withMemory(ctx.doc, saved) : saved
  }
  const updateCards: UpdateCards = (update) => {
    const live = currentDeck()
    if (live) save(update(currentCards(live)))
  }
  const setTitle = (title: string) => {
    const live = currentDeck()
    if (live && !live.attrs.title && title) updateAttributes({ title })
  }
  const due = cards.filter((c) => isDue(c)).length
  const known = cards.filter((c) => (c.box ?? 0) >= 3).length
  // a new, empty deck opens ready to fill
  const [panel, setPanel] = useState<Panel>(cards.length ? null : editable ? 'cards' : null)
  const toggle = (p: Panel) => setPanel((cur) => (cur === p ? null : p))
  /** More cards, ones the deck has already left out (`sameFront`: AI-made, the same question at all). */
  const add = (more: Flashcard[], sameFront = false) => {
    const live = currentDeck()
    if (!live) return 0
    const r = mergeCards(currentCards(live), more, { sameFront })
    if (r.added) save(r.cards)
    return r.added
  }

  /** a quiz of these cards, under the deck; an empty deck becomes one itself */
  const quiz = () => {
    const cards = currentCards()
    if (!cards.length) return updateAttributes({ quiz: '[]' })
    const questions = quizFromCards(cards)
    const pos = getPos()
    if (!questions.length || typeof pos !== 'number') return showToast('A quiz needs cards with words on both sides')
    const deckId = newId()
    editor.commands.insertContentAt(pos + node.nodeSize, { type: 'flashcards', attrs: { deckId, title: a.title ? `${a.title.slice(0, 70)}: quiz` : 'Quiz', cards: '[]', quiz: writeQuestions(questions) } }, { updateSelection: false })
    requestAnimationFrame(() => document.querySelector(`.fc-deck[data-deck="${deckId}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }))
  }

  return (
    <NodeViewWrapper ref={wrapRef} className="fc-block" data-drag-handle="">
      <div className="fc-deck" data-deck={a.deckId} onPointerUpCapture={(e) => {
        if (e.pointerType === 'mouse' || !(e.target instanceof Element)) return
        const button = e.target.closest('button:not(:disabled)')
        const field = document.activeElement
        if (!button || !(field instanceof HTMLTextAreaElement) || !e.currentTarget.contains(field) || !field.closest('.fc-row')) return
        const rect = button.getBoundingClientRect()
        // Touch buttons act before the browser changes focus. Save before the action reads the deck.
        if (e.clientX >= rect.left && e.clientX <= rect.right && e.clientY >= rect.top && e.clientY <= rect.bottom) field.blur()
      }}>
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
              <button title={cards.length ? 'A graded quiz of these cards, under this deck' : 'Questions to answer and get graded on, instead of cards'} {...tap(quiz)}>
                <ListChecks size={14} /> {cards.length ? 'Quiz' : 'Make it a quiz'}
              </button>
            </>
          )}
        </div>
        {panel === 'study' && <Study cards={cards} save={editable ? save : null} done={() => setPanel(null)} go={(src) => openCardSource(src, ctx?.noteId)} />}
        {panel === 'cards' && <CardList cards={cards} currentCards={currentCards} updateCards={updateCards} editable={editable} title={a.title} deck={ctx?.noteId && a.deckId ? { noteId: ctx.noteId, deckId: a.deckId } : null} />}
        {panel === 'import' && editable && <Import add={add} setTitle={setTitle} done={() => setPanel('cards')} />}
        {panel === 'ai' && editable && <MakeWithAi what="cards" add={(made) => add(readCards(made), true)} deck={ctx?.noteId && a.deckId ? { noteId: ctx.noteId, deckId: a.deckId } : null} avoid={cards.map((c) => c.front)} title={a.title} setTitle={setTitle} done={() => setPanel('cards')} />}
      </div>
    </NodeViewWrapper>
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
function CardRow({ card, n, editable, change, remove, picked }: { card: Flashcard; n: number; editable: boolean; change: (update: (c: Flashcard) => Flashcard) => void; remove: () => void; picked: { on: boolean; set: (on: boolean) => void } | null }) {
  const [front, setFront] = useState(card.front)
  const [back, setBack] = useState(card.back)
  useEffect(() => setFront(card.front), [card.front])
  useEffect(() => setBack(card.back), [card.back])
  const edits = {
    ...(front !== card.front ? { front: front.trim() } : {}),
    ...(back !== card.back ? { back: back.trim() } : {}),
  }
  const commit = () => {
    if (front !== card.front || back !== card.back) change((current) => ({ ...current, ...edits }))
  }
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
        <SidePics ids={card.frontImgs ?? []} editable={editable && !picked} side="front" n={n} set={(ids) => change((current) => withPics({ ...current, ...edits }, 'frontImgs', ids))} />
      </div>
      <div className="fc-sidebox">
        <textarea rows={1} value={back} placeholder="Back" aria-label={`Card ${n} back`} readOnly={!editable} onChange={(e) => setBack(e.target.value)} onBlur={commit} />
        <SidePics ids={card.backImgs ?? []} editable={editable && !picked} side="back" n={n} set={(ids) => change((current) => withPics({ ...current, ...edits }, 'backImgs', ids))} />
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

function CardList({ cards, currentCards, updateCards, editable, title, deck }: { cards: Flashcard[]; currentCards: () => Flashcard[]; updateCards: UpdateCards; editable: boolean; title: string; deck: { noteId: string; deckId: string } | null }) {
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
    updateCards((current) => [...current, { id: newId(), front: front.trim(), back: back.trim() }])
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
    updateCards((current) => current.filter((c) => !sel.has(c.id)))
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
      const selected = currentCards().filter((c) => sel.has(c.id))
      if (!selected.length) return
      const moving = await Promise.all(cardsLeaving(selected, null).map(readablePics))
      // into the other deck first (on the server: it may be in a note that isn't open); out of this one once that worked
      const r = await api<{ added: number; skipped: number }>('POST', '/api/flashcards/add', { deck: { noteId: d.noteId, deckId: d.deckId }, cards: moving })
      const ids = new Set(moving.map((c) => c.id))
      updateCards((current) => current.filter((c) => !ids.has(c.id)))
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
              change={(update) => updateCards((current) => current.map((x) => (x.id === c.id ? update(x) : x)))}
              remove={() => updateCards((current) => current.filter((x) => x.id !== c.id))}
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
          <button title="A tab-separated file: Anki and Quizlet import it" {...tap(() => void saveBlob(new Blob([cardsToTsv(currentCards())], { type: 'text/plain' }), `${(title || 'flash cards').replace(/[^\w -]+/g, '').trim() || 'flash cards'}.txt`))}>
            <Download size={14} /> Export
          </button>
          {editable && progress && (
            <button title="Every card new again" {...tap(() => window.confirm('Forget how well you know these cards and start them all again?') && updateCards(resetCards))}>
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
