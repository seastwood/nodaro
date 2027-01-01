import { openSectionAround } from '../editor/sectionFold'
import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ArrowUpDown, Layers, ListChecks, Loader2, Plus, Sparkles, X } from 'lucide-react'
import { addCards, clozeCard, clozeWords, noteDecks, noteQuizzes, type Flashcard } from '@nodaro/core'
import type * as Y from 'yjs'
import { api } from '../lib/api'
import { isEncryptedNote } from '../lib/bookText'
import { setOpenBook } from '../lib/books'
import { closeCardMaker, type CardMaking } from '../lib/cardMaker'
import { errorText, navigateToNote, trackJob, waitJob } from '../lib/jobs'
import { topLayer } from '../lib/layers'
import { isSyncConfigured } from '../lib/settings'
import { showActionToast, showToast } from '../lib/toast'
import { unlockedFolders } from '../lib/workspace'

/**
 * Flash cards from selected text (lib/cardMaker.ts says from what): written by hand with the text on one
 * side, with words of it left out, or by your AI. They go in a deck in the same note, each with a link back.
 */

type Way = 'write' | 'blank' | 'ai' | 'quiz'
const COUNTS = [3, 5, 10, 15, 25]
/** more words than this aren't one card */
const MOST_WORDS = 250
/** what one side of a card holds (core: flashcards.ts) */
const MOST_SIDE = 2000
/** what your AI reads at once */
const MOST_AI = 60_000
/** the deck last used in each note, while the app is open */
const lastDeck = new Map<string, string>()

/** Scroll to a deck in its note, out of the book it may be under. */
function showDeck(noteId: string, deckId: string) {
  const find = () => document.querySelector(`.fc-deck[data-deck="${CSS.escape(deckId)}"]`)
  if (!find()) return navigateToNote(noteId)
  setOpenBook(noteId, null)
  setTimeout(() => {
    openSectionAround(find())
    find()?.scrollIntoView({ block: 'center', behavior: 'smooth' })
  }, 60)
}

export function MakeCards({ making, doc }: { making: CardMaking; doc: Y.Doc }) {
  const { noteId, src } = making
  const [choosing, setChoosing] = useState(Boolean(making.choose))
  const [text, setText] = useState(making.text.trim())
  const [part, setPart] = useState('')
  const decks = useMemo(() => noteDecks(doc).filter((d) => d.deckId), [doc])
  const [deckId, setDeckId] = useState<string | null>(() => {
    const last = lastDeck.get(noteId)
    return (decks.find((d) => d.deckId === last) ?? decks.find((d) => d.title === making.title))?.deckId ?? null
  })
  /** a deck made here since this opened */
  const [made, setMade] = useState<{ deckId: string; title: string } | null>(null)
  const [way, setWay] = useState<Way>('write')
  const quizzes = useMemo(() => noteQuizzes(doc).filter((d) => d.deckId), [doc])
  /** the quiz the questions go in: '' for a new one */
  const [quizId, setQuizId] = useState('')
  const [front, setFront] = useState('')
  const [back, setBack] = useState(making.choose ? '' : making.text.trim())
  const [hidden, setHidden] = useState<ReadonlySet<number>>(new Set())
  const [count, setCount] = useState(5)
  const [added, setAdded] = useState(0)
  const [msg, setMsg] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const frontRef = useRef<HTMLTextAreaElement>(null)
  const fileRef = useRef<HTMLTextAreaElement>(null)
  const box = useRef<HTMLDivElement>(null)

  useEffect(() => {
    box.current?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || !topLayer()?.contains(box.current)) return
      e.stopImmediatePropagation()
      closeCardMaker()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])

  // (the browser's own events: React's leaves out a selection changed by its handles, or a script)
  useEffect(() => {
    const el = fileRef.current
    if (!choosing || !el) return
    const look = () => setPart(el.value.slice(el.selectionStart, el.selectionEnd))
    el.addEventListener('select', look)
    document.addEventListener('selectionchange', look)
    return () => {
      el.removeEventListener('select', look)
      document.removeEventListener('selectionchange', look)
    }
  }, [choosing])

  const use = (t: string) => {
    const s = t.trim()
    setText(s)
    setBack(s.slice(0, MOST_SIDE))
    setHidden(new Set())
    setWay(s.length > MOST_SIDE ? 'ai' : 'write')
    setCount(COUNTS.find((n) => n >= s.length / 250) ?? 25)
    setChoosing(false)
  }
  useEffect(() => {
    if (!making.choose) use(making.text)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const all = made && !decks.some((d) => d.deckId === made.deckId) ? [...decks, made] : decks
  const deckName = (deckId && all.find((d) => d.deckId === deckId)?.title) || (deckId ? 'Flash cards' : making.title)
  const words = useMemo(() => clozeWords(text), [text])
  const tooLong = words.length > MOST_WORDS * 2 || text.length > MOST_SIDE
  const blank = useMemo(() => clozeCard(text, hidden), [text, hidden])
  const noAi = isEncryptedNote(noteId)
    ? `This note is encrypted, so your AI can’t read it. You can still ${way === 'quiz' ? 'add a quiz to the note and write its questions' : 'write cards, or hide words'}.`
    : !isSyncConfigured()
      ? `This uses the AI on your Nodaro server – connect one in Settings. You can still ${way === 'quiz' ? 'add a quiz to the note and write its questions' : 'write cards, or hide words'}.`
      : null

  const add = (card: { front: string; back: string }) => {
    const r = addCards(doc, deckId, making.title, [{ ...card, src } as Partial<Flashcard>])
    if (!r) {
      setDeckId(null)
      return setMsg('That deck isn’t in the note any more. Add it again to start a new one.')
    }
    if (!r.added) return setMsg(r.skipped ? 'That card is in the deck already.' : 'Write something on the card first.')
    if (deckId === null) setMade({ deckId: r.deckId, title: making.title })
    setDeckId(r.deckId)
    lastDeck.set(noteId, r.deckId)
    setAdded((n) => n + 1)
    setMsg(null)
    if (way === 'write') {
      setFront('')
      frontRef.current?.focus()
    } else {
      setHidden(new Set())
      // (its button goes off, and the focus with it: not to the book behind)
      box.current?.focus()
    }
  }

  const askAi = async () => {
    setBusy(true)
    setMsg(null)
    let jobId: string
    try {
      const r = await api<{ jobId: string }>('POST', '/api/ai/flashcards', {
        noteId,
        text: text.slice(0, MOST_AI),
        src,
        count,
        ...(deckId ? { deck: { noteId, deckId } } : { newDeck: making.title }),
        unlocked: [...unlockedFolders.get().ids],
        background: true,
      })
      jobId = r.jobId
    } catch (e) {
      setBusy(false)
      return setMsg(errorText(e))
    }
    trackJob(jobId)
    closeCardMaker()
    showToast(`Making flash cards. They go in “${deckName}”; you can go on reading.`)
    try {
      const result = (await waitJob(jobId)).result
      if (result?.added === null) return showToast('The cards couldn’t go in their deck: it may have been deleted. Jobs still has them.')
      const n = Number(result?.added ?? 0)
      if (!n) return showToast('Your AI only came up with cards that deck already has')
      showActionToast(`${n} flash card${n === 1 ? '' : 's'} added to “${deckName}”`, 'Show', () => {
        const at = deckId ?? noteDecks(doc).find((d) => d.title === making.title)?.deckId
        if (at) showDeck(noteId, at)
        else navigateToNote(noteId)
      })
    } catch (e) {
      // (null: cancelled in Jobs)
      const why = errorText(e)
      if (why) showToast(`No flash cards were made: ${why}`)
    }
  }

  const askQuiz = async () => {
    setBusy(true)
    setMsg(null)
    const into = quizzes.find((d) => d.deckId === quizId)
    const before = new Set(quizzes.map((d) => d.deckId))
    let jobId: string
    try {
      jobId = (
        await api<{ jobId: string }>('POST', '/api/ai/quiz', {
          noteId,
          text: text.slice(0, MOST_AI),
          src,
          count,
          ...(into ? { deck: { noteId, deckId: into.deckId }, avoid: into.questions.map((q) => q.q) } : { newDeck: making.title }),
          unlocked: [...unlockedFolders.get().ids],
        })
      ).jobId
    } catch (e) {
      setBusy(false)
      return setMsg(errorText(e))
    }
    trackJob(jobId)
    closeCardMaker()
    showToast('Making a quiz. It goes in this note; you can go on reading.')
    try {
      const added = (await waitJob(jobId)).result?.added
      if (typeof added !== 'number') return showToast('The questions couldn’t go in the note: the quiz may have been deleted. Jobs still has them.')
      if (!added) return showToast('Your AI only came up with questions that quiz already has')
      showActionToast(`A quiz with ${added} new question${added === 1 ? '' : 's'} is ready`, 'Show', () => {
        const at = into?.deckId ?? noteQuizzes(doc).filter((d) => !before.has(d.deckId)).pop()?.deckId
        if (at) showDeck(noteId, at)
        else navigateToNote(noteId)
      })
    } catch (e) {
      const why = errorText(e)
      if (why) showToast(`No quiz was made: ${why}`)
    }
  }

  const toggle = (i: number) =>
    setHidden((h) => {
      const next = new Set(h)
      if (!next.delete(i)) next.add(i)
      return next
    })

  return createPortal(
    <div className="dialog-backdrop" onClick={closeCardMaker}>
      <div ref={box} tabIndex={-1} className="dialog make-cards" role="dialog" aria-modal="true" aria-label="Make flash cards or a quiz" onClick={(e) => e.stopPropagation()}>
        <header>
          <h2>Flash cards or a quiz</h2>
          <button type="button" className="icon" onClick={closeCardMaker} aria-label="Close">
            <X size={20} />
          </button>
        </header>
        {choosing ? (
          <div className="fc-deck">
            <p className="fc-muted">Select the part to make cards from{src.label ? `, in the text of “${src.label}”` : ''}.</p>
            <textarea className="make-cards-file" readOnly value={text} aria-label="The file’s text" ref={fileRef} />
            <div className="fc-tools">
              <button className="fc-primary" disabled={!part.trim()} onClick={() => use(part)}>
                <Layers size={14} /> Use the selected text
              </button>
              <button onClick={() => use(text)}>Use all of it</button>
            </div>
          </div>
        ) : (
          <div className="fc-deck">
            <div className="fc-seg" role="radiogroup" aria-label="How to make them">
              {(
                [
                  ['write', 'Write one'],
                  ['blank', 'Hide words'],
                  ['ai', 'With AI'],
                  ['quiz', 'Quiz'],
                ] as const
              ).map(([k, label]) => (
                <button key={k} role="radio" aria-checked={way === k} className={way === k ? 'on' : ''} onClick={() => (setWay(k), setMsg(null))}>
                  {label}
                </button>
              ))}
            </div>
            {way === 'write' && (
              <>
                <textarea ref={frontRef} rows={2} value={front} maxLength={MOST_SIDE} placeholder="Front (question or term)" aria-label="Front" onChange={(e) => setFront(e.target.value)} />
                <button className="fc-icon make-cards-swap" onClick={() => (setFront(back), setBack(front))}>
                  <ArrowUpDown size={14} /> Swap sides
                </button>
                <textarea rows={3} value={back} maxLength={MOST_SIDE} placeholder="Back (answer)" aria-label="Back" onChange={(e) => setBack(e.target.value)} />
              </>
            )}
            {way === 'blank' &&
              (tooLong ? (
                <p className="fc-muted">That’s too much for one card: select a sentence or two.</p>
              ) : (
                <>
                  <p className="fc-muted">Tap the words the card should ask for.</p>
                  <div className="make-cards-words" role="group" aria-label="Words to hide">
                    {words.map((w, i) =>
                      w.trim() ? (
                        <button key={i} type="button" className={hidden.has(i) ? 'on' : ''} aria-pressed={hidden.has(i)} onClick={() => toggle(i)}>
                          {w}
                        </button>
                      ) : w.includes('\n') ? (
                        <br key={i} />
                      ) : (
                        ' '
                      ),
                    )}
                  </div>
                </>
              ))}
            {(way === 'ai' || way === 'quiz') && (
              <>
                <blockquote className="make-cards-text">{text.length > 600 ? `${text.slice(0, 600)}…` : text}</blockquote>
                {noAi ? (
                  <p className="fc-muted">{noAi}</p>
                ) : (
                  <label className="fc-muted make-cards-count">
                    How many
                    <select value={count} onChange={(e) => setCount(Number(e.target.value))}>
                      {COUNTS.map((n) => (
                        <option key={n}>{n}</option>
                      ))}
                    </select>
                  </label>
                )}
                {!noAi && text.length > MOST_AI && <p className="fc-muted">That’s a lot of text: your AI reads the first {MOST_AI.toLocaleString()} characters.</p>}
              </>
            )}
            {way === 'quiz' && quizzes.length > 0 && (
              <label className="fc-muted make-cards-count">
                In
                <select value={quizId} onChange={(e) => setQuizId(e.target.value)}>
                  <option value="">New quiz: {making.title}</option>
                  {quizzes.map((d) => (
                    <option key={d.deckId} value={d.deckId}>
                      {d.title || 'Quiz'}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {way !== 'quiz' && <label className="fc-muted make-cards-count">
              Deck
              <select value={deckId ?? ''} onChange={(e) => setDeckId(e.target.value || null)}>
                {all.map((d) => (
                  <option key={d.deckId} value={d.deckId}>
                    {d.title || 'Flash cards'}
                  </option>
                ))}
                <option value="">New deck: {making.title}</option>
              </select>
            </label>}
            <div className="fc-tools">
              {way === 'write' && (
                <button className="fc-primary" disabled={!front.trim() || !back.trim()} onClick={() => add({ front, back })}>
                  <Plus size={14} /> Add card
                </button>
              )}
              {way === 'blank' && (
                <button className="fc-primary" disabled={tooLong || !blank} onClick={() => blank && add(blank)}>
                  <Plus size={14} /> Add card
                </button>
              )}
              {way === 'ai' && (
                <button className="fc-primary" disabled={busy || Boolean(noAi)} onClick={() => void askAi()}>
                  {busy ? <Loader2 size={14} className="spin" /> : <Sparkles size={14} />} Make cards
                </button>
              )}
              {way === 'quiz' && (
                <button className="fc-primary" disabled={busy || Boolean(noAi)} onClick={() => void askQuiz()}>
                  {busy ? <Loader2 size={14} className="spin" /> : <ListChecks size={14} />} Make a quiz
                </button>
              )}
              {added > 0 && <button onClick={closeCardMaker}>Done</button>}
              <span className="fc-muted" role="status">
                {msg ?? (added ? `${added} card${added === 1 ? '' : 's'} added` : '')}
              </span>
            </div>
          </div>
        )}
      </div>
    </div>,
    document.body,
  )
}
