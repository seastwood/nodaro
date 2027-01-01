import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowLeftRight, Check, FileText, Layers, Loader2, RotateCcw, Shuffle, X } from 'lucide-react'
import { answer, GRADES, isDue, nextDays, shuffled, type CardSource, type Flashcard, type Grade } from '@nodaro/core'
import { cardGoal } from '../lib/studyGoal'
import { attachmentUrl } from '../lib/attachments'
import { topLayer } from '../lib/layers'
import { announce } from '../lib/announce'
import { padFocus, padIsIn, registerPad, type PadAction } from '../lib/controller'
import { tap } from './nodeCommon'

/**
 * Study: the due cards (or all of them, when none are), one at a time – tap to turn over. Used by a
 * deck in its note (flashcards.tsx) and by a `session` over many decks (components/StudyAll.tsx),
 * which gives exactly the cards to study, in order.
 * `save` gets the whole deck, and the answer by itself: the card as it was shown, and its grade.
 */
export function Study({
  cards,
  save,
  done,
  session,
  go,
}: {
  cards: Flashcard[]
  save: ((c: Flashcard[], answer: { card: Flashcard; grade: Grade }) => void) | null
  done: () => void
  /** go to where a card was made from */
  go?: (src: CardSource) => void
  session?: { /** where a card is from */ from: (cardId: string) => ReactNode; /** the buttons once done */ finished: ReactNode }
}) {
  const pick = (all: boolean) => shuffled(cards.filter((c) => all || isDue(c)).map((c) => c.id))
  const anyDue = cards.some((c) => isDue(c))
  const [queue, setQueue] = useState<string[]>(() => (session ? cards.map((c) => c.id) : pick(!anyDue)))
  const [flipped, setFlipped] = useState(false)
  const [tally, setTally] = useState({ right: 0, wrong: 0 })
  /** answer first, then say the question (kept for next time) */
  const [reverse, setReverse] = useState(() => localStorage.getItem('nodaro.flashcards.reverse') === '1')
  // progress kept here too, for a read-only note (where it isn't saved)
  const [local, setLocal] = useState<Record<string, Flashcard>>({})
  // only how well it's known: the rest is the deck's (its pictures get new ids when they're encrypted)
  const known = (c: Flashcard): Flashcard => (local[c.id] ? { ...c, box: local[c.id].box, due: local[c.id].due, mem: local[c.id].mem } : c)
  const byId = new Map(cards.map((c) => [c.id, known(c)]))
  // (a card deleted or moved away while studying: skipped)
  const live = queue.filter((id) => byId.has(id))
  const card = live.length ? byId.get(live[0]) : undefined
  const total = useRef(queue.length)

  const mark = (grade: Grade) => {
    if (!card) return
    const right = grade !== 'again'
    const next = answer(card, grade, Date.now(), cardGoal())
    setLocal((l) => ({ ...l, [card.id]: next }))
    save?.(cards.map((c) => (c.id === card.id ? next : known(c))), { card, grade })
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
    if (session) box.current?.querySelector<HTMLElement>('.fc-card')?.focus({ preventScroll: true })
    else if (document.activeElement?.closest('button') && deck?.contains(document.activeElement)) box.current?.querySelector<HTMLElement>('.fc-card')?.focus({ preventScroll: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps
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
        {!session && <p className="fc-muted">{left ? `${left} still due.` : 'Nothing else is due – cards you got right come back in a day or more.'}</p>}
        <div className="fc-tools">
          {session?.finished}
          {!session && left > 0 && (
            <button className="fc-primary" {...tap(() => restart(false))}>
              <Layers size={14} /> Study the due ones
            </button>
          )}
          {!session && (
            <>
              <button {...tap(() => restart(true))}>
                <Shuffle size={14} /> Study all again
              </button>
              <button {...tap(done)}>
                <Check size={14} /> Finish
              </button>
            </>
          )}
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
          {!session && !anyDue && ' · nothing was due, so all cards'}
        </span>
        <span>
          ✓ {tally.right} · ✗ {tally.wrong}
        </span>
      </div>
      <div className="fc-tools fc-study-tools">
        <button className="fc-icon" title="Shuffle the cards still to go (S)" {...tap(reshuffle)}>
          <Shuffle size={14} /> Shuffle
        </button>
        {!session && (
          <button className="fc-icon" title="Start again with every card, shuffled" {...tap(() => restart(true))}>
            <RotateCcw size={14} /> Restart
          </button>
        )}
        <button className={`fc-icon${reverse ? ' on' : ''}`} aria-pressed={reverse} title="Show the answer first and recall the question" {...tap(flipSides)}>
          <ArrowLeftRight size={14} /> Answer first
        </button>
      </div>
      {session?.from(card.id)}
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
              <span>{whenAgain(nextDays(card, g, Date.now(), cardGoal()))}</span>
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
      {flipped && go && card.src && (card.src.find || card.src.file || card.src.cfi) && (
        <button className="fc-icon study-from study-src" title="Open the place this card was made from" {...tap(() => go(card.src!))}>
          <FileText size={14} /> <span>Where it’s from{card.src.label ? `: ${card.src.label}` : ''}</span>
        </button>
      )}
    </div>
  )
}

const GRADE_LABEL: Record<Grade, string> = { again: 'Again', hard: 'Hard', good: 'Good', easy: 'Easy' }
const some = (n: number, what: string) => `${n} ${what}${n === 1 ? '' : 's'}`
/** When a card rated this way comes back: "again now", "tomorrow", "2 weeks", "3 months", "1.5 years"… */
export function whenAgain(days: number): string {
  if (days === 0) return 'again now'
  if (days === 1) return 'tomorrow'
  if (days >= 365) return some(Math.round(days / 36.5) / 10, 'year')
  if (days >= 60) return some(Math.round(days / 30.4), 'month')
  return days % 7 ? some(days, 'day') : some(days / 7, 'week')
}

/** A card's picture (an attachment), loaded from this device or the server. */
export function CardImg({ id, onRemove }: { id: string; onRemove?: () => void }) {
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
