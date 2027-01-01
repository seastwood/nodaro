import { Suspense, lazy, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { row } from '../lib/keyboardNav'
import { createPortal } from 'react-dom'
import * as Y from 'yjs'
import { findTextFor } from '../lib/findText'
import { AlarmClock, CalendarCheck, CalendarDays, ChevronLeft, ChevronRight, NotebookPen, Plus, Repeat as RepeatIcon } from 'lucide-react'
import { Popover } from './Popover'
import { isoDate, occurrences, REPEAT_LABELS, type Repeat } from '@nodaro/core'
import { safeLocalGet, safeLocalSet } from '../lib/store'
import { readOnlyNote, refuseIfReadOnly } from '../lib/readOnly'
import { dayLoad, minutesText } from '../lib/dayLoad'
import { addDueItem, completeDue, createNote, daysUntil, extractDue, formatDue, formatTime, getContent, getNotes, newId, noteDocName, readNote, setDueDate } from '@nodaro/core'
import { showToast } from '../lib/toast'
import { getWorkspace, useWorkspace, workspaceDoc } from '../lib/workspace'
import { sync } from '../lib/sync'
import { useFeature } from '../lib/features'
import { showDay } from '../lib/daily'

// the calendar-subscription box shares its code with Settings › Calendar, loaded when shown
const SubscribeCalendar = lazy(() => import('./CalendarDigestSection').then((m) => ({ default: m.SubscribeCalendar })))

interface Row {
  noteId: string
  noteTitle: string
  id: string
  date: string
  text: string
  checklist: boolean
  repeat?: Repeat | null
  time?: string | null
}

const GROUPS: { label: string; test: (days: number) => boolean }[] = [
  { label: 'Overdue', test: (d) => d < 0 },
  { label: 'Today', test: (d) => d === 0 },
  { label: 'Tomorrow', test: (d) => d === 1 },
  { label: 'This week', test: (d) => d > 1 && d < 7 },
  { label: 'Later', test: (d) => d >= 7 },
]

/** Tick a due item's checklist box from the Due list. */
async function complete(noteId: string, dueId: string) {
  const { handle, close } = sync.open(noteDocName(noteId))
  try {
    await handle.loaded
    const next = completeDue(handle.doc, dueId)
    if (next) showToast(`Done – next due: ${formatDue(next)}`)
  } finally {
    close()
  }
}

/** The days that have a daily note (date → note id). */
function useDayNotes(): Map<string, string> {
  const ws = useWorkspace()
  return useMemo(() => {
    const m = new Map<string, string>()
    for (const n of ws.notes) if (n.daily && !n.trashedAt && !m.has(n.daily)) m.set(n.daily, n.id)
    return m
  }, [ws.notes])
}

/** Open (or start) a day's daily note: "Today's note", "Note for Fri, Dec 18". */
function DayNoteButton({ date, has, onOpen }: { date: string; has: boolean; onOpen: (noteId: string) => void }) {
  const today = date === isoDate(new Date())
  return (
    <button className={`day-note-btn${has ? ' has' : ''}`} onClick={() => void showDay(date, (id) => onOpen(id))} title={has ? 'Open this day’s note' : 'Start a note for this day'}>
      {today ? <CalendarCheck size={16} /> : <NotebookPen size={16} />}
      {today ? 'Today’s note' : `${has ? 'Note for' : 'Start a note for'} ${formatDue(date)}`}
    </button>
  )
}

/**
 * The Calendar: every day – a list, a week or a month of what's due, and (with Daily notes on)
 * today's note at the top and any day's note from the week or month.
 */
export function DueList({ activeNoteId, onOpen }: { activeNoteId: string | null; onOpen: (noteId: string, find?: string) => void }) {
  const ws = useWorkspace()
  const rows: Row[] = useMemo(
    () =>
      ws.notes
        .filter((n) => !n.trashedAt && !n.template)
        .flatMap((n) => n.due.filter((d) => !d.done).map((d) => ({ noteId: n.id, noteTitle: n.title || 'Untitled', ...d, checklist: true })))
        .sort((a, b) => a.date.localeCompare(b.date) || (a.time ?? '99').localeCompare(b.time ?? '99')),
    [ws.notes],
  )
  const dailyOn = useFeature('daily')
  const dayNotes = useDayNotes()
  const [mode, setModeState] = useState<'list' | 'week' | 'calendar'>(() => safeLocalGet('nodaro.dueMode', 'calendar'))
  const setMode = (m: 'list' | 'week' | 'calendar') => {
    setModeState(m)
    safeLocalSet('nodaro.dueMode', m)
  }
  const switcher = (
    <li className="due-mode">
      {dailyOn && <DayNoteButton date={isoDate(new Date())} has={dayNotes.has(isoDate(new Date()))} onOpen={(id) => onOpen(id)} />}
      <div className="segmented" role="tablist">
        <button className={mode === 'list' ? 'on' : ''} onClick={() => setMode('list')} role="tab" aria-selected={mode === 'list'}>
          List
        </button>
        <button className={mode === 'week' ? 'on' : ''} onClick={() => setMode('week')} role="tab" aria-selected={mode === 'week'}>
          Week
        </button>
        <button className={mode === 'calendar' ? 'on' : ''} onClick={() => setMode('calendar')} role="tab" aria-selected={mode === 'calendar'}>
          Month
        </button>
      </div>
    </li>
  )
  if (mode === 'calendar') return <>{switcher}<DueCalendar rows={rows} activeNoteId={activeNoteId} onOpen={onOpen} dayNotes={dailyOn ? dayNotes : null} /></>
  if (mode === 'week') return <>{switcher}<DueWeek rows={rows} activeNoteId={activeNoteId} onOpen={onOpen} dayNotes={dailyOn ? dayNotes : null} /></>
  return <DueGroups rows={rows} switcher={switcher} activeNoteId={activeNoteId} onOpen={onOpen} />
}

/** a row, for a screen reader: `day`, the one it's listed on */
const rowSays = (r: Row, day: string) => [r.text || 'Untitled item', formatDue(day), r.time && formatTime(r.time), r.repeat && REPEAT_LABELS[r.repeat], `in ${r.noteTitle}`].filter(Boolean).join(', ')

/** "Fri 16" */
const shortDay = (date: string) => new Date(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8))).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric' })

/** Days to drop an item on (or snooze it to): today, tomorrow, the weekend, next week. */
function soonDays(): { label: string; date: string }[] {
  const t = new Date()
  const at = (n: number) => isoDate(new Date(t.getFullYear(), t.getMonth(), t.getDate() + n))
  const toSat = (6 - t.getDay() + 7) % 7
  const toMon = (8 - t.getDay()) % 7 || 7
  return [
    { label: 'Today', date: at(0) },
    { label: 'Tomorrow', date: at(1) },
    ...(toSat > 1 ? [{ label: 'This weekend', date: at(toSat) }] : []),
    { label: 'Next week', date: at(toMon) },
  ]
}

/** Put an item off to another day: tomorrow, the weekend, next week or a day you pick. */
function Snooze({ r }: { r: Row }) {
  const [open, setOpen] = useState(false)
  const btn = useRef<HTMLButtonElement>(null)
  return (
    <>
      <button
        ref={btn}
        className="icon due-snooze"
        aria-label="Snooze"
        title="Put off to another day"
        onClick={(e) => {
          e.stopPropagation()
          setOpen(!open)
        }}
      >
        <AlarmClock size={16} />
      </button>
      {open && (
        <Popover anchorRef={btn} align="right" onClose={() => setOpen(false)}>
          <div className="menu-label">Put off to</div>
          {soonDays()
            .filter((d) => d.date !== r.date && d.label !== 'Today')
            .map((d) => (
              <button
                key={d.label}
                onClick={(e) => {
                  e.stopPropagation()
                  setOpen(false)
                  void moveDue(r, d.date)
                }}
              >
                {d.label}
                <span className="menu-shortcut">{shortDay(d.date)}</span>
              </button>
            ))}
          <label className="due-snooze-pick" onClick={(e) => e.stopPropagation()}>
            <CalendarDays size={16} /> Pick a day
            <input
              type="date"
              value={r.date}
              aria-label="Pick a day"
              onChange={(e) => {
                if (!e.target.value) return
                setOpen(false)
                void moveDue(r, e.target.value)
              }}
            />
          </label>
        </Popover>
      )}
    </>
  )
}

/**
 * Everything overdue to another day in one step. Repeating ones stay: moving one moves its whole series
 * ("every Monday" would become every Wednesday), and ticking it already goes on to its next date.
 */
function MoveOverdue({ rows }: { rows: Row[] }) {
  const [open, setOpen] = useState(false)
  const btn = useRef<HTMLButtonElement>(null)
  const overdue = rows.filter((r) => daysUntil(r.date) < 0)
  const late = overdue.filter((r) => !r.repeat)
  const some = late.length < overdue.length
  if (!late.length) return null
  return (
    <>
      <button ref={btn} className="text due-move-all" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        {some ? `Move ${late.length} to…` : late.length === 1 ? 'Move it to…' : `Move all ${late.length} to…`}
      </button>
      {open && (
        <Popover anchorRef={btn} align="right" onClose={() => setOpen(false)}>
          <div className="menu-label">{some ? 'Move to (repeating to-dos stay)' : 'Move what’s overdue to'}</div>
          {soonDays().map((d) => (
            <button
              key={d.label}
              onClick={() => {
                setOpen(false)
                void moveAllDue(late, d.date)
              }}
            >
              {d.label}
              <span className="menu-shortcut">{shortDay(d.date)}</span>
            </button>
          ))}
        </Popover>
      )}
    </>
  )
}

/** "2 h 15 min planned", when to-dos of that day say how long they take. */
function DayLoad({ items }: { items: Row[] }) {
  const load = dayLoad(items)
  if (!load) return null
  return (
    <span className="due-load" title={`Added up from the to-dos that end with a length, such as “30 min”${load.unknown ? ` (${load.unknown} without one)` : ''}`}>
      {minutesText(load.minutes)} planned
    </span>
  )
}

/** The list: overdue, today, tomorrow, this week, later – drag an item onto a day to move it, or snooze it. */
function DueGroups({ rows, switcher, activeNoteId, onOpen }: { rows: Row[]; switcher: React.ReactNode; activeNoteId: string | null; onOpen: (noteId: string, find?: string) => void }) {
  const drag = useDayDrag((r, date) => void moveDue(r, date))
  const soon = soonDays()
  const dropDate = (label: string) => soon.find((d) => d.label === label)?.date ?? null
  if (!rows.length)
    return (
      <>
        {switcher}
        <li className="empty-hint">Nothing due. Type “!friday” (or !tomorrow, !oct 12, !every monday) in a checklist item to give it a date – and a time after it (“!friday 3pm”) for a reminder then. End it with a length (“30 min”) and the Calendar adds up your day.</li>
      </>
    )
  return (
    <>
      {switcher}
      {/* while an item is dragged: the days it can go to */}
      {drag.dragging &&
        createPortal(
          <div className="due-drop-bar">
            {soon.map((d) => (
              <span key={d.label} data-date={d.date} className={drag.over === d.date ? 'drop-over' : ''}>
                {d.label}
                <small>{shortDay(d.date)}</small>
              </span>
            ))}
          </div>,
          document.body,
        )}
      {drag.layer}
      {GROUPS.map((g) => {
        const items = rows.filter((r) => g.test(daysUntil(r.date)))
        if (!items.length) return null
        return (
          <li key={g.label} className="due-group">
            <div
              className={`due-group-label${g.label === 'Overdue' ? ' overdue' : ''}${dropDate(g.label) && drag.over === dropDate(g.label) ? ' drop-over' : ''}`}
              {...(dropDate(g.label) ? { 'data-date': dropDate(g.label) } : {})}
            >
              {g.label}
              {g.label === 'Overdue' && <MoveOverdue rows={items} />}
              {(g.label === 'Today' || g.label === 'Tomorrow') && <DayLoad items={items} />}
            </div>
            <ul role="grid" aria-label={g.label}>
              {items.map((r) => (
                <li key={r.id} {...row('note', { role: 'row', label: rowSays(r, r.date) })} className={`note-row due-row movable${r.noteId === activeNoteId ? ' active' : ''}`} onClick={() => onOpen(r.noteId, findTextFor(r.text))} {...drag.handle(r)}>
                  <span role="gridcell" className="cell">
                  <input
                    type="checkbox"
                    aria-label="Mark done"
                    onClick={(e) => e.stopPropagation()}
                    onChange={(e) => (refuseIfReadOnly(r.noteId) ? void (e.target.checked = false) : void complete(r.noteId, r.id))}
                  />
                  </span>
                  <div role="gridcell">
                    <div className="note-title">{r.text || 'Untitled item'}</div>
                    <div className="note-snippet">
                      {formatDue(r.date)}
                      {r.time && ` ${formatTime(r.time)}`}
                      {r.repeat && <RepeatIcon size={11} className="due-repeat" aria-label={REPEAT_LABELS[r.repeat]} />} · {r.noteTitle}
                    </div>
                  </div>
                  <span role="gridcell" className="cell">
                    <Snooze r={r} />
                  </span>
                </li>
              ))}
            </ul>
          </li>
        )
      })}
    </>
  )
}

/**
 * A week at a time: each day with what's due (repeating items on each day they come up). Drag an
 * item to another day to move it; tick it done; snooze it. Side by side on a wide screen.
 */
function DueWeek({ rows, activeNoteId, onOpen, dayNotes }: { rows: Row[]; activeNoteId: string | null; onOpen: (noteId: string, find?: string) => void; dayNotes: Map<string, string> | null }) {
  const today = isoDate(new Date())
  const [start, setStart] = useState(() => {
    const d = new Date()
    return new Date(d.getFullYear(), d.getMonth(), d.getDate() - d.getDay())
  })
  const box = useRef<HTMLLIElement>(null)
  const [roomy, setRoomy] = useState(false)
  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    const ro = new ResizeObserver(() => setRoomy(el.clientWidth >= 760))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const days = Array.from({ length: 7 }, (_, i) => isoDate(new Date(start.getFullYear(), start.getMonth(), start.getDate() + i)))
  const byDay = useMemo(() => {
    const map = new Map<string, Row[]>()
    for (const r of rows) for (const d of occurrences(r.date, r.repeat, days[0], days[6])) map.set(d, [...(map.get(d) ?? []), r])
    return map
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, days[0]])
  const overdue = rows.filter((r) => r.date < today && days.includes(today))
  const drag = useDayDrag((r, date) => void moveDue(r, date))
  const shift = (n: number) => setStart(new Date(start.getFullYear(), start.getMonth(), start.getDate() + n * 7))
  const thisWeek = days.includes(today)
  const open = (r: Row) => onOpen(r.noteId, findTextFor(r.text))
  const item = (r: Row, d: string) => (
    <li
      key={`${r.id}-${d}`}
      {...row('note', { role: 'row', label: rowSays(r, d) })}
      className={`note-row due-row${r.noteId === activeNoteId ? ' active' : ''}${r.date === d ? ' movable' : ''}`}
      onClick={() => open(r)}
      {...(r.date === d ? drag.handle(r) : {})}
    >
      <span role="gridcell" className="cell">
      {r.date === d ? (
        <input type="checkbox" aria-label="Mark done" onClick={(e) => e.stopPropagation()} onChange={(e) => (refuseIfReadOnly(r.noteId) ? void (e.target.checked = false) : void complete(r.noteId, r.id))} />
      ) : (
        <RepeatIcon size={15} className="due-repeat" aria-label="Repeats" />
      )}
      </span>
      <div role="gridcell">
        <div className="note-title">{r.text || 'Untitled item'}</div>
        <div className="note-snippet">
          {r.time ? `${formatTime(r.time)} · ` : ''}
          {r.noteTitle}
        </div>
      </div>
      {r.date === d && (
        <span role="gridcell" className="cell">
          <Snooze r={r} />
        </span>
      )}
    </li>
  )
  return (
    <li ref={box} className={`due-week${roomy ? ' roomy' : ''}${drag.dragging ? ' dragging' : ''}`}>
      <div className="cal-head">
        <button className="icon" onClick={() => shift(-1)} aria-label="Previous week">
          <ChevronLeft size={18} />
        </button>
        <span className="cal-title">
          {new Date(start).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} – {new Date(start.getFullYear(), start.getMonth(), start.getDate() + 6).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}
        </span>
        {!thisWeek && (
          <button
            className="text cal-today"
            onClick={() => {
              const d = new Date()
              setStart(new Date(d.getFullYear(), d.getMonth(), d.getDate() - d.getDay()))
            }}
          >
            This week
          </button>
        )}
        <button className="icon" onClick={() => shift(1)} aria-label="Next week">
          <ChevronRight size={18} />
        </button>
      </div>
      {overdue.length > 0 && (
        <div className="week-overdue">
          <div className="due-group-label overdue">
            Overdue
            <MoveOverdue rows={overdue} />
          </div>
          <ul role="grid" aria-label="Overdue">{overdue.map((r) => item(r, r.date))}</ul>
        </div>
      )}
      <div className="week-days">
        {days.map((d) => {
          const here = byDay.get(d) ?? []
          const dt = new Date(Number(d.slice(0, 4)), Number(d.slice(5, 7)) - 1, Number(d.slice(8)))
          return (
            <section key={d} data-date={d} className={`week-day${d === today ? ' today' : ''}${d < today ? ' past' : ''}${drag.over === d ? ' drop-over' : ''}`}>
              <div className="week-day-head">
                <span className="week-wd">{dt.toLocaleDateString(undefined, { weekday: 'short' })}</span>
                <span className="week-num">{dt.getDate()}</span>
                {dayNotes && (
                  <button
                    className={`icon week-day-note${dayNotes.has(d) ? ' has' : ''}`}
                    onClick={() => void showDay(d, (id) => onOpen(id))}
                    aria-label={dayNotes.has(d) ? `Open the note for ${formatDue(d)}` : `Start a note for ${formatDue(d)}`}
                    title={dayNotes.has(d) ? 'Open this day’s note' : 'Start a note for this day'}
                  >
                    <NotebookPen size={14} />
                  </button>
                )}
              </div>
              <DayLoad items={here} />
              {here.length > 0 && (
                <ul role="grid" aria-label={formatDue(d)}>
                  {here.map((r) => item(r, d))}
                </ul>
              )}
              {!here.length && <div className="week-empty">{roomy ? '' : 'Nothing due'}</div>}
            </section>
          )
        })}
      </div>
      {drag.layer}
      <Suspense fallback={null}>
        <SubscribeCalendar />
      </Suspense>
    </li>
  )
}

const WEEKDAYS = Array.from({ length: 7 }, (_, i) => new Date(2026, 9, 4 + i).toLocaleDateString(undefined, { weekday: 'narrow' }))

/** Move a due item to another day (a repeating one: its series starts there) – with Undo. */
async function moveDue(r: Row, date: string) {
  if (date === r.date || refuseIfReadOnly(r.noteId)) return
  const set = async (to: string) => {
    const { handle, close } = sync.open(noteDocName(r.noteId))
    try {
      await handle.loaded
      return setDueDate(handle.doc, r.id, to)
    } finally {
      close()
    }
  }
  if (await set(date)) showToast(`Moved to ${formatDue(date)}`, () => void set(r.date))
}

/** a note that won't open (offline, not on this device yet) doesn't hold up the others */
const inTime = (p: Promise<unknown>, ms = 10_000) => {
  let t: ReturnType<typeof setTimeout>
  return Promise.race([p, new Promise((_, no) => (t = setTimeout(() => no(new Error('timeout')), ms)))]).finally(() => clearTimeout(t))
}

/** Move several to one day, with one Undo for all of them. Those in read-only notes stay. */
async function moveAllDue(rows: Row[], date: string) {
  const can = rows.filter((r) => !readOnlyNote(r.noteId))
  /** each to its day, unless it was moved elsewhere meanwhile; how many moved */
  const move = async (list: { r: Row; from: string; to: string }[]) => {
    let moved = 0
    const inNote = async (noteId: string) => {
      const { handle, close } = sync.open(noteDocName(noteId))
      try {
        await inTime(handle.loaded)
        const now = new Map(extractDue(handle.doc).map((d) => [d.id, d.date]))
        for (const x of list) if (x.r.noteId === noteId && now.get(x.r.id) === x.from && setDueDate(handle.doc, x.r.id, x.to)) moved++
      } catch {
        /* counted as not moved */
      } finally {
        close()
      }
    }
    await Promise.all([...new Set(list.map((x) => x.r.noteId))].map(inNote))
    return moved
  }
  const moved = await move(can.map((r) => ({ r, from: r.date, to: date })))
  const stay = rows.length - can.length
  const missed = can.length - moved
  const why = [stay && `${stay} in read-only notes stayed`, missed && `${missed} couldn’t be opened or had changed`].filter(Boolean).join(', ')
  const left = why && ` (${why})`
  if (!moved) return showToast(`Nothing was moved${left}`)
  showToast(`Moved ${moved} to ${formatDue(date)}${left}`, () => void move(can.map((r) => ({ r, from: date, to: r.date }))))
}

/** A new to-do due on `date`, in the "To-dos" note (made the first time). */
async function addTodo(text: string, date: string) {
  const notes = getNotes(workspaceDoc)
  let id: string | null = null
  // (not one in the archive: what's added would go out of sight)
  const archived = new Set(getWorkspace().archivedNotes.map((n) => n.id))
  notes.forEach((m, k) => {
    const n = readNote(m)
    if (!id && !n.trashedAt && !archived.has(k) && !n.template && /^to-?dos$/i.test(n.title.trim())) id = k
  })
  const made = !id
  if (!id) id = createNote(workspaceDoc, { folderId: null, title: 'To-dos' })
  const { handle, close } = sync.open(noteDocName(id))
  try {
    await handle.loaded
    if (made) {
      const title = new Y.XmlElement('paragraph')
      title.insert(0, [new Y.XmlText('To-dos')])
      getContent(handle.doc).insert(0, [title])
    }
    addDueItem(handle.doc, text, date, newId())
  } finally {
    close()
  }
  showToast(`Added to To-dos, due ${formatDue(date)}`)
}

/**
 * Dragging due items onto another day: a mouse drags straight away; a finger holds a moment first
 * (so a swipe still scrolls). The day under it lights up; let go on one and the item moves there.
 */
function useDayDrag(onDrop: (r: Row, date: string) => void) {
  const [over, setOver] = useState<string | null>(null)
  const [ghost, setGhost] = useState<{ text: string; x: number; y: number } | null>(null)
  const swallowClick = useRef(false)
  const dayAt = (x: number, y: number) => (document.elementFromPoint(x, y)?.closest('[data-date]') as HTMLElement | null)?.dataset.date ?? null
  const begin = (r: Row, x0: number, y0: number, touch: boolean) => {
    let dragging = false
    let hold: ReturnType<typeof setTimeout> | null = null
    const go = (x: number, y: number) => {
      dragging = true
      swallowClick.current = true
      navigator.vibrate?.(10)
      setGhost({ text: r.text || 'Untitled item', x, y })
      setOver(dayAt(x, y))
    }
    const moveTo = (x: number, y: number) => {
      setGhost((g) => (g ? { ...g, x, y } : g))
      setOver(dayAt(x, y))
    }
    const finish = (x: number, y: number) => {
      if (hold) clearTimeout(hold)
      cleanup()
      setGhost(null)
      setOver(null)
      if (!dragging) return void (swallowClick.current = false)
      const day = dayAt(x, y)
      if (day) onDrop(r, day)
      setTimeout(() => (swallowClick.current = false), 50)
    }
    const mm = (e: MouseEvent) => {
      if (!dragging && Math.hypot(e.clientX - x0, e.clientY - y0) > 5) go(e.clientX, e.clientY)
      else if (dragging) moveTo(e.clientX, e.clientY)
    }
    const mu = (e: MouseEvent) => finish(e.clientX, e.clientY)
    const tm = (e: TouchEvent) => {
      const t = e.touches[0]
      if (!t) return
      if (!dragging) {
        // moved before the hold: it's a scroll
        if (Math.hypot(t.clientX - x0, t.clientY - y0) > 8) finish(t.clientX, t.clientY)
        return
      }
      e.preventDefault()
      moveTo(t.clientX, t.clientY)
    }
    const te = (e: TouchEvent) => {
      const t = e.changedTouches[0]
      if (dragging) e.preventDefault()
      finish(t?.clientX ?? x0, t?.clientY ?? y0)
    }
    const cleanup = () => {
      window.removeEventListener('mousemove', mm)
      window.removeEventListener('mouseup', mu)
      window.removeEventListener('touchmove', tm)
      window.removeEventListener('touchend', te)
      window.removeEventListener('touchcancel', te)
    }
    if (touch) {
      hold = setTimeout(() => go(x0, y0), 300)
      window.addEventListener('touchmove', tm, { passive: false })
      window.addEventListener('touchend', te, { passive: false })
      window.addEventListener('touchcancel', te)
    } else {
      window.addEventListener('mousemove', mm)
      window.addEventListener('mouseup', mu)
    }
  }
  /** what makes an item draggable */
  const handle = (r: Row) => ({
    onMouseDown: (e: React.MouseEvent) => {
      if (e.button !== 0 || (e.target as HTMLElement).closest('input, button')) return
      e.preventDefault()
      begin(r, e.clientX, e.clientY, false)
    },
    onTouchStart: (e: React.TouchEvent) => {
      const t = e.touches[0]
      if (!t || e.touches.length !== 1 || (e.target as HTMLElement).closest('input, button')) return
      begin(r, t.clientX, t.clientY, true)
    },
    onClickCapture: (e: React.MouseEvent) => {
      if (swallowClick.current) {
        e.stopPropagation()
        e.preventDefault()
      }
    },
  })
  const layer = ghost
    ? createPortal(
        <div className="due-drag-ghost" style={{ left: ghost.x, top: ghost.y }}>
          {ghost.text}
        </div>,
        document.body,
      )
    : null
  return { over, handle, layer, dragging: Boolean(ghost) }
}

/**
 * A month at a time: each day shows what's due (repeating items on every date they come up) – on a
 * wide screen as the items themselves. Drag an item to another day to move it (or pick its date);
 * tick it done; add a to-do to the day you picked.
 */
function DueCalendar({ rows, activeNoteId, onOpen, dayNotes }: { rows: Row[]; activeNoteId: string | null; onOpen: (noteId: string, find?: string) => void; dayNotes: Map<string, string> | null }) {
  const today = isoDate(new Date())
  const [month, setMonth] = useState(() => {
    const d = new Date()
    return new Date(d.getFullYear(), d.getMonth(), 1)
  })
  const [picked, setPicked] = useState<string>(today)
  // room for the items themselves in each day (else dots)
  const box = useRef<HTMLLIElement>(null)
  const [roomy, setRoomy] = useState(false)
  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    const ro = new ResizeObserver(() => setRoomy(el.clientWidth >= 620))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const first = isoDate(month)
  const days = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate()
  const last = isoDate(new Date(month.getFullYear(), month.getMonth(), days))
  const byDay = useMemo(() => {
    const map = new Map<string, Row[]>()
    for (const r of rows) {
      for (const d of occurrences(r.date, r.repeat, first, last)) {
        if (!map.has(d)) map.set(d, [])
        map.get(d)!.push(r)
      }
    }
    return map
  }, [rows, first, last])
  const drag = useDayDrag((r, date) => {
    setPicked(date)
    void moveDue(r, date)
  })
  const lead = month.getDay() // Sunday first
  const cells: (string | null)[] = [...Array(lead).fill(null), ...Array.from({ length: days }, (_, i) => isoDate(new Date(month.getFullYear(), month.getMonth(), i + 1)))]
  while (cells.length % 7) cells.push(null)
  const shift = (n: number) => setMonth(new Date(month.getFullYear(), month.getMonth() + n, 1))
  const items = byDay.get(picked) ?? []
  const late = rows.filter((r) => !r.repeat && r.date < today).length
  const [adding, setAdding] = useState('')
  const open = (r: Row) => onOpen(r.noteId, findTextFor(r.text))
  return (
    <li ref={box} className={`due-calendar${roomy ? ' roomy' : ''}${drag.dragging ? ' dragging' : ''}`}>
      <div className="cal-head">
        <button className="icon" onClick={() => shift(-1)} aria-label="Previous month">
          <ChevronLeft size={18} />
        </button>
        <span className="cal-title">{month.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}</span>
        {(month.getFullYear() !== new Date().getFullYear() || month.getMonth() !== new Date().getMonth()) && (
          <button className="text cal-today" onClick={() => (setMonth(new Date(new Date().getFullYear(), new Date().getMonth(), 1)), setPicked(today))}>
            Today
          </button>
        )}
        <button className="icon" onClick={() => shift(1)} aria-label="Next month">
          <ChevronRight size={18} />
        </button>
      </div>
      <div className="cal-grid">
        {WEEKDAYS.map((w, i) => (
          <span key={`w${i}`} className="cal-wd">
            {w}
          </span>
        ))}
        {cells.map((d, i) => {
          if (!d) return <span key={`e${i}`} />
          const here = byDay.get(d) ?? []
          return (
            <div
              key={d}
              role="button"
              tabIndex={0}
              data-date={d}
              className={`cal-day${d === today ? ' today' : ''}${d === picked ? ' picked' : ''}${d < today && here.length ? ' overdue' : ''}${drag.over === d ? ' drop-over' : ''}${dayNotes?.has(d) ? ' has-note' : ''}`}
              onClick={() => setPicked(d)}
              onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && setPicked(d)}
              aria-pressed={d === picked}
              aria-label={`${new Date(month.getFullYear(), month.getMonth(), Number(d.slice(8))).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}${d === today ? ', today' : ''}${here.length ? `, ${here.length} due` : ''}${dayNotes?.has(d) ? ', has a note' : ''}`}
            >
              <span className="cal-num">{Number(d.slice(8))}</span>
              {roomy ? (
                <span className="cal-chips">
                  {here.slice(0, 3).map((r) => (
                    <span
                      key={r.id}
                      className={`cal-chip${r.date !== d ? ' repeat' : ''}${d < today ? ' overdue' : ''}`}
                      title={`${r.text} – ${r.noteTitle}${r.date === d ? ' (drag to another day to move it)' : ''}`}
                      onClick={(e) => (e.stopPropagation(), open(r))}
                      {...(r.date === d ? drag.handle(r) : {})}
                    >
                      {r.repeat && <RepeatIcon size={10} />} {r.time && <b>{formatTime(r.time)}</b>} {r.text || 'Untitled item'}
                    </span>
                  ))}
                  {here.length > 3 && <span className="cal-more">+{here.length - 3} more</span>}
                </span>
              ) : (
                here.length > 0 && <i className="cal-dots">{'•'.repeat(Math.min(3, here.length))}</i>
              )}
            </div>
          )
        })}
      </div>
      {late > 0 && (
        <div className="due-group-label overdue">
          {late} overdue
          <MoveOverdue rows={rows} />
        </div>
      )}
      <div className="cal-day-label">
        {formatDue(picked)}
        <DayLoad items={items} />
        {dayNotes && picked !== today && <DayNoteButton date={picked} has={dayNotes.has(picked)} onOpen={(id) => onOpen(id)} />}
      </div>
      <ul {...(items.length ? { role: 'grid', 'aria-label': `Due ${formatDue(picked)}` } : {})}>
        {items.map((r) => (
          <li
            key={`${r.id}-${picked}`}
            {...row('note', { role: 'row', label: rowSays(r, picked) })}
            className={`note-row due-row${r.noteId === activeNoteId ? ' active' : ''}${r.date === picked ? ' movable' : ''}`}
            onClick={() => open(r)}
            {...(r.date === picked ? drag.handle(r) : {})}
          >
            <span role="gridcell" className="cell">
            {r.date === picked ? (
              <input type="checkbox" aria-label="Mark done" onClick={(e) => e.stopPropagation()} onChange={(e) => (refuseIfReadOnly(r.noteId) ? void (e.target.checked = false) : void complete(r.noteId, r.id))} />
            ) : (
              <RepeatIcon size={15} className="due-repeat" aria-label="Repeats" />
            )}
            </span>
            <div role="gridcell">
              <div className="note-title">{r.text || 'Untitled item'}</div>
              <div className="note-snippet">
                {r.time ? `${formatTime(r.time)} · ` : ''}
                {r.repeat ? `${REPEAT_LABELS[r.repeat]} · ` : ''}
                {r.noteTitle}
              </div>
            </div>
            {r.date === picked && (
              <span role="gridcell" className="cell">
                <label className="due-move" title="Move to another day" onClick={(e) => e.stopPropagation()}>
                  <CalendarDays size={16} />
                  <input type="date" value={r.date} aria-label="Due date" onChange={(e) => e.target.value && void moveDue(r, e.target.value)} />
                </label>
              </span>
            )}
          </li>
        ))}
        {!items.length && <li className="empty-hint">Nothing due this day.</li>}
        <li className="due-add" role={items.length ? 'row' : undefined}>
          <Plus size={16} />
          <span role={items.length ? 'gridcell' : undefined} className="cell">
          <input
            value={adding}
            onChange={(e) => setAdding(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && adding.trim()) {
                void addTodo(adding, picked)
                setAdding('')
              }
            }}
            placeholder={`Add a to-do for ${formatDue(picked)}…`}
            aria-label="Add a to-do for this day"
          />
          </span>
        </li>
      </ul>
      <Suspense fallback={null}>
        <SubscribeCalendar />
      </Suspense>
      {drag.layer}
    </li>
  )
}
