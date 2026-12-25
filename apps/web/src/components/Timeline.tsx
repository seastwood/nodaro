import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ChartGantt, ChevronDown, ChevronRight, TriangleAlert, X } from 'lucide-react'
import { projectColumns, shownColumn } from '@nodaro/core'
import { closeBoard, openBoard, useHasTimeline, useProjectOf, type BoardTarget } from '../lib/board'
import { datesOf, lastingKeys, placeOf, refOf, useCards, wordsOf, type Card } from '../lib/boardCards'
import { CARD_STATES, cardColor, cardState } from '../lib/boardStates'
import { useCardEdits } from '../lib/cardEdits'
import { useFolderAccess } from '../lib/folderLock'
import { topLayer } from '../lib/layers'
import { refuseIfReadOnly } from '../lib/readOnly'
import { safeLocalGet, safeLocalSet } from '../lib/store'
import { arrowPath, dayOf, draggedDates, draggedSpan, isoOf, monthsIn, rangeOf, spanOf, tooEarly, weekday, type DragMode, type Span } from '../lib/timeline'
import { useWorkspace } from '../lib/workspace'
import { TodoDetails } from './TodoDetails'
import { ViewSwitch } from './ViewSwitch'

/** how wide a day is */
const ZOOMS = { days: 34, weeks: 14, months: 4 } as const
type Zoom = keyof typeof ZOOMS
const ZOOM_LABELS: Record<Zoom, string> = { days: 'Days', weeks: 'Weeks', months: 'Months' }
const ZOOM_KEY = 'timeline-zoom'
const DONE_KEY = 'timeline-done'
/** the heights of a row and of the dates on top, in px (the arrows are drawn by them) */
const ROW = 44
const HEAD = 46

interface Row {
  card: Card
  key: string
  span: Span
}

const today = () => {
  const d = new Date()
  return Math.round(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86_400_000)
}

/**
 * A project's to-dos as bars from their start to their due date, with an arrow from each to what comes after it
 * (core/timeline.ts). Tap one to set its dates and what it comes after; with a mouse, drag its bar or an end of it.
 * Those without dates are in a list beside the chart (under it on a phone).
 */
export function Timeline({ target, onOpenNote }: { target: BoardTarget; onOpenNote: (noteId: string, find?: string) => void }) {
  const ws = useWorkspace()
  const access = useFolderAccess()
  const noteId = 'noteId' in target ? target.noteId : null
  const folderId = 'folderId' in target ? target.folderId : null
  const note = noteId ? ws.allNotes.find((n) => n.id === noteId) : null
  const inFolder = noteId ? note?.folderId : folderId
  const project = useProjectOf(inFolder)
  const cols = useMemo(() => projectColumns(project?.project), [project])
  const locked = access.lockedFolder(inFolder)
  useEffect(() => void (locked && closeBoard()), [locked])

  const [zoom, setZoom] = useState<Zoom>(() => {
    const z = safeLocalGet<string>(ZOOM_KEY, 'weeks')
    return Object.hasOwn(ZOOMS, z) ? (z as Zoom) : 'weeks'
  })
  const [withDone, setWithDone] = useState(() => safeLocalGet(DONE_KEY, false))
  const [selected, setSelected] = useState<string | null>(null)
  const [undatedOpen, setUndatedOpen] = useState(true)
  const [drag, setDrag] = useState<{ key: string; mode: DragMode; days: number } | null>(null)
  const press = useRef<{ row: Row; mode: DragMode; x: number; id: number; days: number; moving: boolean } | null>(null)
  const dragged = useRef(false)
  const close = useRef<HTMLButtonElement>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const px = ZOOMS[zoom]

  const query = `${noteId ? `note=${noteId}` : `folders=${folderId}`}&links=1&unlocked=${encodeURIComponent(access.unlockedIds.join(','))}`
  const { data, setData, error, load, outdate } = useCards(query, 'the timeline', () => Boolean(press.current))
  useEffect(() => setSelected(null), [query])

  const selectedRef = useRef(selected)
  selectedRef.current = selected
  useEffect(() => {
    close.current?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || !topLayer()?.matches('.board')) return
      e.stopPropagation()
      if (selectedRef.current) setSelected(null)
      else closeBoard()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])

  const keys = useMemo(() => lastingKeys(data?.cards ?? []), [data])
  const { rows, undated } = useMemo(() => {
    const rows: Row[] = []
    const undated: { card: Card; key: string }[] = []
    for (const card of data?.cards ?? []) {
      if (card.column === 'done' && !withDone) continue
      const key = keys.get(card)!
      const span = spanOf(card)
      if (span) rows.push({ card, key, span })
      else if (card.column !== 'done') undated.push({ card, key })
    }
    rows.sort((a, b) => a.span.from - b.span.from || a.span.to - b.span.to)
    return { rows, undated }
  }, [data, keys, withDone])
  /** what each comes after among the ones with dates, also those not shown (finished) */
  const spans = useMemo(() => new Map((data?.cards ?? []).flatMap((c) => (refOf(c) && spanOf(c) ? [[refOf(c)!, spanOf(c)!] as const] : []))), [data])
  const early = (card: Card, span: Span) => card.column !== 'done' && (card.after ?? []).some((a) => spans.has(a.ref) && tooEarly(span, spans.get(a.ref)!, a.done))

  // --- the days shown, and where the chart is scrolled to ---
  const now = today()
  const [room, setRoom] = useState(0)
  useLayoutEffect(() => {
    const el = scroller.current
    if (!el) return
    const measure = () => setRoom(el.clientWidth)
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const range = useMemo(() => rangeOf(rows.map((r) => r.span), now, px, room), [rows, now, px, room])
  const width = (range.to - range.from + 1) * px
  const x = (day: number) => (Math.max(range.from, Math.min(range.to + 1, day)) - range.from) * px
  // the day at the left edge stays there as the range or the zoom changes; at first that's a little before today
  const left = useRef<number | null>(null)
  const placing = useRef(false)
  useLayoutEffect(() => {
    const el = scroller.current
    if (!el || !data || !room) return
    left.current ??= now - Math.max(2, Math.round(60 / px))
    placing.current = true
    el.scrollLeft = (left.current - range.from) * px
    const t = requestAnimationFrame(() => (placing.current = false))
    return () => (cancelAnimationFrame(t), void (placing.current = false))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [range.from, px, room, Boolean(data)])
  const goToday = () => scroller.current?.scrollTo({ left: Math.max(0, x(now - Math.max(2, Math.round(60 / px)))) })

  // --- changes ---
  const { card, send, addAfter, removeAfter, openInNote } = useCardEdits({ cards: data?.cards, keys, selected, setSelected, setData, load, outdate, onOpenNote })
  const setDates = async (card: Card, dates: { start?: string | null; due?: string | null }) => {
    if (refuseIfReadOnly(card.noteId)) return
    const put = (was: string | undefined, to: string | null | undefined) => (to === undefined ? was : (to ?? undefined))
    await send('/api/board/dates', { ...placeOf(card), ...dates }, (c) => ({ ...c, start: put(c.start, dates.start), due: put(c.due, dates.due) }), card)
  }

  // --- dragging a bar with a mouse (a finger or a pen scrolls; those set dates in the details) ---
  const down = (e: React.PointerEvent, row: Row) => {
    dragged.current = false
    if (e.pointerType !== 'mouse' || e.button !== 0) return
    const mode = ((e.target as HTMLElement).dataset.end as DragMode | undefined) ?? 'move'
    press.current = { row, mode, x: e.clientX, id: e.pointerId, days: 0, moving: false }
  }
  const setDatesRef = useRef(setDates)
  setDatesRef.current = setDates
  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      const p = press.current
      if (!p || e.pointerId !== p.id) return
      if (!p.moving && Math.abs(e.clientX - p.x) < 4) return
      p.moving = true
      p.days = Math.round((e.clientX - p.x) / px)
      setDrag({ key: p.row.key, mode: p.mode, days: p.days })
    }
    const end = (e: PointerEvent) => {
      const p = press.current
      if (!p || e.pointerId !== p.id) return
      press.current = null
      setDrag(null)
      if (!p.moving) return
      dragged.current = true // the click that follows doesn't open it
      setTimeout(() => (dragged.current = false))
      if (e.type === 'pointerup' && p.days) void setDatesRef.current(p.row.card, draggedDates(p.row.span, p.mode, p.days, p.row.card.start))
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', end)
    window.addEventListener('pointercancel', end)
    return () => {
      press.current = null
      setDrag(null)
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', end)
      window.removeEventListener('pointercancel', end)
    }
  }, [px])
  const spanNow = (r: Row) => (drag?.key === r.key ? draggedSpan(r.span, drag.mode, drag.days) : r.span)

  const toggle = (key: string) => {
    if (dragged.current) return void (dragged.current = false)
    setSelected((was) => (was === key ? null : key))
  }
  const at = new Map(rows.map((r, i) => [refOf(r.card), i]))
  const arrows = rows.flatMap((r, i) => {
    const span = spanNow(r)
    return (r.card.after ?? []).flatMap((a) => {
      const j = at.get(a.ref)
      if (j === undefined || j === i) return []
      const before = spanNow(rows[j])
      const [x1, y1, x2, y2] = [x(before.to + 1), HEAD + j * ROW + ROW / 2, x(span.from), HEAD + i * ROW + ROW / 2]
      return [{ key: `${a.ref}>${r.key}`, d: arrowPath(x1, y1, x2, y2, ROW), tip: `M${x2} ${y2}l-6 -4v8z`, late: r.card.column !== 'done' && tooEarly(span, before, a.done), lit: selected === r.key || selected === rows[j].key }]
    })
  })

  const folder = (id: string | null | undefined) => (id ? ws.folders.find((f) => f.id === id) : undefined)
  const here = folder(folderId)
  const name = noteId ? note?.title || 'Untitled' : (here?.name ?? 'Folder')
  const wider = folder(noteId ? note?.folderId : here?.parentId)
  const up = useHasTimeline(wider?.id) ? wider : null
  const height = HEAD + rows.length * ROW
  const color = (c: Card) => ({ '--state': cardColor(c, shownColumn(c.column, cols)) }) as React.CSSProperties

  return (
    <div className="board timeline" role="dialog" aria-modal="true" aria-label={`Timeline: ${name}`}>
      <header className="board-head">
        <ChartGantt size={20} aria-hidden />
        <h2>{name}</h2>
        <ViewSwitch target={target} view="timeline" folderId={inFolder} />
        {up && (
          <button className="board-up" onClick={() => openBoard({ folderId: up.id }, 'timeline')} title={`The timeline of everything in “${up.name}”`}>
            All of {up.name}
          </button>
        )}
        <button ref={close} className="icon" onClick={closeBoard} aria-label="Close the timeline">
          <X size={20} />
        </button>
      </header>
      <div className="tl-tools">
        <div className="segmented" role="group" aria-label="Zoom">
          {(Object.keys(ZOOMS) as Zoom[]).map((z) => (
            <button key={z} className={z === zoom ? 'on' : ''} aria-pressed={z === zoom} onClick={() => (setZoom(z), safeLocalSet(ZOOM_KEY, z))}>
              {ZOOM_LABELS[z]}
            </button>
          ))}
        </div>
        <button className="tl-tool" onClick={goToday}>
          Today
        </button>
        <button className={`tl-tool${withDone ? ' on' : ''}`} aria-pressed={withDone} onClick={() => (setWithDone(!withDone), safeLocalSet(DONE_KEY, !withDone))}>
          Finished
        </button>
      </div>
      {error && <p className="board-hint">{error}</p>}
      {data && !rows.length && (
        <p className="board-hint">
          {undated.length ? 'Nothing here has a date yet. Choose a to-do from the list and give it a start or due date.' : `No open to-dos here${noteId ? '' : ' yet'}. Add one in ${noteId ? 'the note' : 'a note'} (type [ ] and a space). Encrypted notes aren’t on the timeline.`}
        </p>
      )}
      <div className="tl-body">
        <div
          className={`tl-chart${drag ? ' dragging' : ''}`}
          ref={scroller}
          data-scroll-x
          onScroll={(e) => {
            if (!placing.current && left.current !== null) left.current = range.from + e.currentTarget.scrollLeft / px
          }}
        >
          <div className="tl-sheet" style={{ height: Math.max(height, HEAD) }}>
            <div className="tl-row tl-head" style={{ height: HEAD }}>
              <div className="tl-name" />
              <div className="tl-track" style={{ width }} aria-hidden>
                {monthsIn(range.from, range.to).map((m) => (
                  <div key={m.day} className="tl-month" style={{ left: x(m.day), width: m.days * px }}>
                    <span>{m.days * px > 60 ? m.label : ''}</span>
                  </div>
                ))}
                {zoom !== 'months' &&
                  Array.from({ length: range.to - range.from + 1 }, (_, i) => range.from + i)
                    .filter((d) => zoom === 'days' || weekday(d) === 0)
                    .map((d) => (
                      <div key={d} className={`tl-day${d === now ? ' now' : ''}`} style={{ left: x(d), width: zoom === 'days' ? px : px * 7 }}>
                        {Number(isoOf(d).slice(8))}
                      </div>
                    ))}
              </div>
            </div>
            <svg className="tl-lines" width={width} height={height} aria-hidden>
              {zoom !== 'months' &&
                Array.from({ length: range.to - range.from + 1 }, (_, i) => range.from + i)
                  .filter((d) => weekday(d) === 5)
                  .map((d) => <rect key={d} className="tl-weekend" x={x(d)} y={HEAD} width={Math.min(2 * px, width - x(d))} height={height - HEAD} />)}
              {monthsIn(range.from, range.to).map((m) => (
                <path key={m.day} className="tl-first" d={`M${x(m.day)} ${HEAD}V${height}`} />
              ))}
              <path className="tl-now" d={`M${x(now) + px / 2} ${HEAD}V${height}`} />
            </svg>
            <ul>
              {rows.map((r) => {
                const { card: c, key } = r
                const span = spanNow(r)
                const [from, to] = [Math.min(x(span.from), width - 8), Math.max(x(span.to + 1), 8)]
                const bad = early(c, span)
                const late = c.column !== 'done' && Boolean(c.due) && span.to < now
                const state = cardState(c)
                const says = `${wordsOf(c)} · ${datesOf(c)}${state ? ` · ${CARD_STATES[state].label}` : ''}${late ? ' · Overdue' : ''}${bad ? ' · Starts before something it comes after is finished' : ''}`
                return (
                  <li key={key} className={`tl-row${selected === key ? ' on' : ''}${c.column === 'done' ? ' done' : ''}`} style={{ ...color(c), height: ROW }}>
                    <button className="tl-name" onClick={() => toggle(key)} aria-expanded={selected === key} aria-label={says} title={wordsOf(c)}>
                      <span className="board-dot" aria-hidden />
                      <span className="tl-words">{wordsOf(c)}</span>
                      {bad && <TriangleAlert size={14} className="tl-bad" aria-hidden />}
                    </button>
                    <div className="tl-track" style={{ width }}>
                      <div className={`tl-bar${span.open ? ` open-${span.open}` : ''}${late ? ' late' : ''}`} style={{ left: from, width: Math.max(8, to - from) }} title={says} onPointerDown={(e) => down(e, r)} onClick={() => toggle(key)}>
                        <span data-end="from" />
                        <span data-end="to" />
                      </div>
                    </div>
                  </li>
                )
              })}
            </ul>
            {/* (over the bars, so none hides an arrow; it doesn't take their taps) */}
            <svg className="tl-lines tl-arrows" width={width} height={height} aria-hidden>
              {arrows.map((a) => (
                <g key={a.key} className={`${a.late ? 'late' : ''}${a.lit ? ' lit' : ''}`}>
                  <path d={a.d} />
                  <path className="tip" d={a.tip} />
                </g>
              ))}
            </svg>
          </div>
        </div>
        {data && (card || undated.length > 0) && (
          <aside className="tl-side">
            {card && <TodoDetails key={selected} card={card} cards={data.cards} style={color(card)} onClose={() => setSelected(null)} onDates={(d) => void setDates(card, d)} onAfter={(o) => void addAfter(card, o)} onRemove={(ref) => void removeAfter(card, ref)} onOpenInNote={() => openInNote(card)} />}
            {undated.length > 0 && (
              <section aria-label="Without dates">
                <h3>
                  <button onClick={() => setUndatedOpen(!undatedOpen)} aria-expanded={undatedOpen}>
                    {undatedOpen ? <ChevronDown size={16} aria-hidden /> : <ChevronRight size={16} aria-hidden />}
                    Without dates <span className="tl-count">{undated.length}</span>
                  </button>
                </h3>
                {undatedOpen && (
                  <ul>
                    {undated.map(({ card: c, key }) => (
                      <li key={key} style={color(c)}>
                        <button className={`tl-undated${selected === key ? ' on' : ''}`} onClick={() => toggle(key)} aria-expanded={selected === key}>
                          <span className="board-dot" aria-hidden />
                          <span className="tl-words">{wordsOf(c)}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            )}
          </aside>
        )}
      </div>
    </div>
  )
}
