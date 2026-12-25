import { useEffect, useRef, useState } from 'react'
import { ArrowUpRight, Bot, X } from 'lucide-react'
import { isDay } from '@nodaro/core'
import { datesOf, refOf, wordsOf, type Card } from '../lib/boardCards'
import { CARD_STATES, cardState } from '../lib/boardStates'

/** others offered at a time to come after */
const OFFERED = 8

interface DetailsProps {
  card: Card
  cards: Card[]
  style: React.CSSProperties
  onClose: () => void
  /** left out: its dates aren't shown */
  onDates?: (d: { start?: string | null; due?: string | null }) => void
  onAfter: (other: Card) => void
  onRemove: (ref: string) => void
  onOpenInNote: () => void
  /** go to one it comes after (null: it can't be gone to) */
  onShow?: (ref: string) => (() => void) | null
  /** said under its state */
  about?: string | null
  /** what waits for it, and other things to do with it */
  children?: React.ReactNode
}

/** One to-do, beside the timeline and the flow: its dates, what it comes after, and the way to its note. */
export function TodoDetails({ card: c, cards, style, onClose, onDates, onAfter, onRemove, onOpenInNote, onShow, about, children }: DetailsProps) {
  const [find, setFind] = useState<string | null>(null)
  const box = useRef<HTMLElement>(null)
  // (void: newer browsers return a promise, which isn’t a clean-up)
  useEffect(() => void box.current?.scrollIntoView({ block: 'nearest' }), [])
  const state = cardState(c)
  const has = new Set((c.after ?? []).map((a) => a.ref))
  const own = refOf(c)
  const others =
    find === null
      ? []
      : cards.filter((o) => o !== c && o.column !== 'done' && !has.has(refOf(o) ?? '') && !(own && o.after?.some((a) => a.ref === own)) && wordsOf(o).toLocaleLowerCase().includes(find.trim().toLocaleLowerCase()))
  return (
    <section className="tl-details" ref={box} style={style} aria-label={wordsOf(c)}>
      <header>
        <p>{c.label ?? c.text}</p>
        <button className="icon" onClick={onClose} aria-label="Close the details">
          <X size={18} />
        </button>
      </header>
      {state && (
        <p className="tl-state">
          <span className="board-dot" aria-hidden />
          {c.ai && <Bot size={14} aria-label="With AI" />}
          {CARD_STATES[state].label}
        </p>
      )}
      {about && <p className="tl-about">{about}</p>}
      {onDates && (
        <>
          <DateField label="Start" value={c.start} max={c.due} onSet={(start) => onDates({ start })} />
          <DateField label="Due" value={c.due} min={c.start} onSet={(due) => onDates({ due })} />
        </>
      )}
      <h4>Comes after</h4>
      {has.size > 0 && (
        <ul>
          {c.after!.map((a) => (
            <li key={a.ref} className={a.done ? 'done' : ''}>
              <LinkedTodo text={a.text} go={onShow?.(a.ref) ?? null} />
              <button className="icon" onClick={() => onRemove(a.ref)} aria-label={`Not after “${a.text || 'a to-do in a locked note'}” any more`}>
                <X size={15} />
              </button>
            </li>
          ))}
        </ul>
      )}
      {find === null ? (
        <button className="tl-tool" onClick={() => setFind('')}>
          Add a to-do it comes after
        </button>
      ) : (
        <>
          <input className="tl-find" autoFocus value={find} onChange={(e) => setFind(e.target.value)} placeholder="Find a to-do…" aria-label="Find a to-do it comes after" />
          <ul className="tl-found">
            {others.slice(0, OFFERED).map((o) => (
              <li key={`${o.noteId}:${o.i}`}>
                <button onClick={() => (setFind(null), onAfter(o))}>
                  {wordsOf(o)}
                  <small>{[o.title || 'Untitled', datesOf(o)].join(' · ')}</small>
                </button>
              </li>
            ))}
          </ul>
          <p className="tl-note">{others.length > OFFERED ? `${others.length - OFFERED} more: type to find them` : others.length ? '' : 'No other open to-do here matches.'}</p>
        </>
      )}
      {c.ai && c.column === 'todo' && <p className="tl-note">It’s with AI, which starts on it only once these are finished.</p>}
      {children}
      <p className="tl-note">{[...c.folder, c.title || 'Untitled'].join(' › ')}</p>
      <button className="bcard-open" onClick={onOpenInNote}>
        Open in note <ArrowUpRight size={15} aria-hidden />
      </button>
    </section>
  )
}

/** Another to-do, as a way to it when there is one. */
export function LinkedTodo({ text, go }: { text: string; go: (() => void) | null }) {
  const words = text || 'A to-do in a locked note'
  return go ? (
    <button className="tl-link" onClick={go}>
      {words}
    </button>
  ) : (
    <span>{words}</span>
  )
}

/** A date that's saved once it's whole: typing one goes through others first ("2" for the 24th). */
function DateField({ label, value = '', min, max, onSet }: { label: string; value?: string; min?: string; max?: string; onSet: (v: string | null) => void }) {
  const [draft, setDraft] = useState(value)
  useEffect(() => setDraft(value), [value])
  const latest = useRef({ draft, value, onSet })
  latest.current = { draft, value, onSet }
  /** false: it isn't a whole date (yet). Half a one reads as none: clearing it is what × is for */
  const save = () => {
    const { draft, value, onSet } = latest.current
    if (draft === value) return true
    if (!isDay(draft) || draft < '1970' || draft >= '2200') return false
    onSet(draft)
    return true
  }
  const finish = () => void (save() || setDraft(value))
  // closed (Escape) before it was saved
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => () => void save(), [])
  useEffect(() => {
    if (!draft || draft === value) return
    const t = setTimeout(save, 900)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft, value])
  return (
    <div className="tl-date">
      <label>
        <span>{label}</span>
        <input type="date" value={draft} min={min} max={max} onChange={(e) => setDraft(e.target.value)} onBlur={finish} onKeyDown={(e) => e.key === 'Enter' && finish()} />
      </label>
      {value && (
        <button className="icon" onClick={() => onSet(null)} aria-label={`Clear the ${label.toLowerCase()} date`}>
          <X size={15} />
        </button>
      )}
    </div>
  )
}
