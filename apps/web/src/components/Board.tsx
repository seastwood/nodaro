import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { topLayer } from '../lib/layers'
import { ArrowUpRight, Bot, Check, ChevronDown, ChevronRight, GripVertical, MoreHorizontal, Repeat as RepeatIcon, Settings2, SquareKanban, X } from 'lucide-react'
import { daysUntil, formatDue, projectColumns, projectsOf, shownColumn, type BoardCard, type BoardColumn, type ProjectColumn } from '@nodaro/core'
import { api } from '../lib/api'
import { closeBoard, openBoard, useProjectOf, type BoardTarget } from '../lib/board'
import { CARD_STATES, cardColor, cardState, columnColor } from '../lib/boardStates'
import { findTextFor } from '../lib/findText'
import { useFolderAccess } from '../lib/folderLock'
import { openItem } from '../lib/itemJump'
import { refuseIfReadOnly } from '../lib/readOnly'
import { safeLocalGet, safeLocalSet } from '../lib/store'
import { showToast } from '../lib/toast'
import { useWorkspace } from '../lib/workspace'
import { BoardColumnsEditor } from './BoardColumnsEditor'
import { Popover } from './Popover'
import { PriorityMark } from './PriorityMark'

interface Card extends BoardCard {
  noteId: string
  title: string
  folder: string[]
  /** the unfinished to-dos it comes after ('' for one in a locked note) */
  waits?: string[]
}

/** columns are stacked, not side by side (as in board.css) */
const STACKED = '(max-width: 700px)'
/** finished cards shown at first */
const DONE_SHOWN = 20
const keyOf = (c: Card) => `${c.noteId}:${c.i}:${c.text}`
/** which columns are folded, by id, on this device: all boards alike. Done starts folded */
const FOLDED_KEY = 'board-folded'

/** A key per card that lasts while its note is edited (its place in the note changes), so an open card stays open. */
function lastingKeys(cards: Card[]): Map<Card, string> {
  const seen = new Map<string, number>()
  return new Map(
    cards.map((c) => {
      const k = `${c.noteId}:${c.id ?? `=${c.text}`}`
      const n = seen.get(k) ?? 0
      seen.set(k, n + 1)
      return [c, n ? `${k}#${n}` : k]
    }),
  )
}

/**
 * A project's board: its to-dos as cards in the project's columns (core/board.ts), read by the server from the notes.
 * Drag a card of yours to another column (with a finger: by its grip), or use its ⋯ menu; Done ticks it in its note.
 * Those with AI say how it's going and move by themselves as it works. Cards start closed: a tap opens one, with its
 * details and a way to its note. Columns fold; on a phone they're stacked, with a row of counts on top.
 */
export function Board({ target, onOpenNote }: { target: BoardTarget; onOpenNote: (noteId: string, find?: string) => void }) {
  const ws = useWorkspace()
  const access = useFolderAccess()
  const unlocked = access.unlockedIds.join(',')
  const noteId = 'noteId' in target ? target.noteId : null
  const folderId = 'folderId' in target ? target.folderId : null
  const note = noteId ? ws.allNotes.find((n) => n.id === noteId) : null
  // the project it belongs to decides the columns
  const project = useProjectOf(noteId ? note?.folderId : folderId)
  const cols = useMemo(() => projectColumns(project?.project), [project])
  // its folder was locked meanwhile
  const locked = access.lockedFolder(noteId ? note?.folderId : folderId)
  useEffect(() => void (locked && closeBoard()), [locked])
  const [editing, setEditing] = useState(false)
  const editingRef = useRef(editing)
  editingRef.current = editing
  const [data, setData] = useState<{ cards: Card[]; done: number } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [allDone, setAllDone] = useState(false)
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set())
  const [folded, setFolded] = useState(() => ({ done: true, ...safeLocalGet<Record<string, boolean>>(FOLDED_KEY, {}) }) as Record<string, boolean>)
  const fold = (column: BoardColumn, on: boolean) => {
    const next = { ...folded, [column]: on }
    setFolded(next)
    safeLocalSet(FOLDED_KEY, next)
  }
  const [drag, setDrag] = useState<{ card: Card; x: number; y: number; w: number; over: BoardColumn | null } | null>(null)
  const press = useRef<{ card: Card; x: number; y: number; dx: number; dy: number; w: number; id: number; moving: boolean } | null>(null)
  const dragged = useRef(false)
  const columns = useRef<HTMLDivElement>(null)
  const close = useRef<HTMLButtonElement>(null)
  /** a list asked for before the last move would put the card back for a moment */
  const turn = useRef(0)

  const query = `${noteId ? `note=${noteId}` : `folders=${folderId}`}&unlocked=${encodeURIComponent(unlocked)}`
  const load = useCallback(async () => {
    const mine = ++turn.current
    try {
      const r = await api<{ cards: Card[]; done: number }>('GET', `/api/board?${query}`)
      if (mine !== turn.current) return
      setData(r)
      setError(null)
    } catch (e) {
      if (mine === turn.current) setError(`Couldn’t get the board: ${(e as Error).message}`)
    }
  }, [query])
  useEffect(() => {
    setData(null)
    setAllDone(false)
    setEditing(false)
    void load()
    const again = () => !document.hidden && !press.current && void load()
    document.addEventListener('visibilitychange', again)
    const t = setInterval(again, 10_000)
    return () => (turn.current++, document.removeEventListener('visibilitychange', again), clearInterval(t))
  }, [load])

  useEffect(() => {
    close.current?.focus()
    const onKey = (e: KeyboardEvent) => {
      // (a menu or window open over it closes first)
      if (e.key !== 'Escape' || !topLayer()?.matches('.board')) return
      e.stopPropagation()
      if (editingRef.current) setEditing(false)
      else closeBoard()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])

  const move = async (card: Card, column: BoardColumn) => {
    if (card.ai || column === shownColumn(card.column, cols) || refuseIfReadOnly(card.noteId)) return
    turn.current++
    const repeats = column === 'done' && card.repeat && card.due
    setData((d) => d && { done: d.done + (column === 'done' && !repeats ? 1 : 0) - (card.column === 'done' ? 1 : 0), cards: d.cards.map((c) => (keyOf(c) === keyOf(card) ? { ...c, column: repeats ? 'todo' : column } : c)) })
    try {
      await api('POST', '/api/board/move', { noteId: card.noteId, i: card.i, text: card.text, column })
      if (repeats) showToast('Done – it moves to its next date')
    } catch (e) {
      showToast((e as Error).message)
    }
    void load()
  }

  const toggle = (key: string) => {
    if (dragged.current) return void (dragged.current = false)
    setOpened((was) => {
      const next = new Set(was)
      if (!next.delete(key)) next.add(key)
      return next
    })
  }
  const openInNote = (c: Card) => {
    closeBoard()
    if (c.id) void openItem(c.noteId, c.id, { open: onOpenNote })
    else onOpenNote(c.noteId, findTextFor(c.text))
  }

  // --- dragging: pointer events, so a finger works as well as a mouse ---
  const down = (e: React.PointerEvent<HTMLElement>, card: Card) => {
    dragged.current = false
    const el = e.target as HTMLElement
    if (card.ai || e.button !== 0 || el.closest('.bcard-menu, .bcard-details') || !e.currentTarget.contains(el)) return
    // a finger on the card scrolls; on its grip it drags
    if (e.pointerType !== 'mouse' && !el.closest('.bcard-grip')) return
    const r = e.currentTarget.getBoundingClientRect()
    press.current = { card, x: e.clientX, y: e.clientY, dx: e.clientX - r.left, dy: Math.min(e.clientY - r.top, 40) /* (the copy is two lines, an open card can be long) */, w: r.width, id: e.pointerId, moving: false }
  }
  useEffect(() => {
    const columnAt = (x: number, y: number) => {
      return document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-column]')?.dataset.column ?? null
    }
    // held at the edge of the board: what's past it comes into view (columns beside each other, or stacked on a phone)
    const edge = { left: 0, top: 0 }
    const side = (at: number, from: number, to: number) => (at < from + 36 ? -14 : at > to - 36 ? 14 : 0)
    const scroll = setInterval(() => (edge.left || edge.top) && columns.current?.scrollBy(edge), 16)
    const onMove = (e: PointerEvent) => {
      const p = press.current
      if (!p || e.pointerId !== p.id) return
      if (!p.moving && Math.hypot(e.clientX - p.x, e.clientY - p.y) < 6) return
      p.moving = true
      const b = columns.current?.getBoundingClientRect()
      const stacked = matchMedia(STACKED).matches
      edge.left = b && !stacked ? side(e.clientX, b.left, b.right) : 0
      edge.top = b && stacked ? side(e.clientY, b.top, b.bottom) : 0
      columns.current?.classList.toggle('dragging', true)
      setDrag({ card: p.card, x: e.clientX - p.dx, y: e.clientY - p.dy, w: p.w, over: columnAt(e.clientX, e.clientY) })
    }
    const end = (e: PointerEvent) => {
      const p = press.current
      if (!p || e.pointerId !== p.id) return
      press.current = null
      edge.left = edge.top = 0
      columns.current?.classList.toggle('dragging', false)
      setDrag(null)
      if (!p.moving) return
      dragged.current = true // the click that follows doesn't open it
      setTimeout(() => (dragged.current = false))
      const to = e.type === 'pointerup' ? columnAt(e.clientX, e.clientY) : null
      if (to) void moveRef.current(p.card, to)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', end)
    window.addEventListener('pointercancel', end)
    return () => {
      clearInterval(scroll)
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', end)
      window.removeEventListener('pointercancel', end)
    }
  }, [])
  const moveRef = useRef(move)
  moveRef.current = move

  const by = useMemo(() => {
    const out: Record<BoardColumn, Card[]> = Object.fromEntries(cols.map((c) => [c.id, []]))
    for (const c of data?.cards ?? []) out[shownColumn(c.column, cols)].push(c)
    // dated ones first, soonest on top (finished ones stay in their notes' order)
    for (const { id } of cols) if (id !== 'done') out[id].sort((a, b) => (a.due ?? '9').localeCompare(b.due ?? '9'))
    return out
  }, [data, cols])

  const keys = useMemo(() => lastingKeys(data?.cards ?? []), [data])
  const totalOf = (col: BoardColumn) => (col === 'done' ? (data?.done ?? 0) : by[col].length)
  /** from the counts on a phone: that column, open and in view */
  const goTo = (col: BoardColumn) => {
    if (folded[col]) fold(col, false)
    requestAnimationFrame(() => columns.current?.querySelector(`[data-column="${CSS.escape(col)}"]`)?.scrollIntoView({ block: 'start' }))
  }

  const folder = (id: string | null | undefined) => (id ? ws.folders.find((f) => f.id === id) : undefined)
  const here = folder(folderId)
  const name = noteId ? note?.title || 'Untitled' : (here?.name ?? 'Folder')
  // one step wider, within the project: a note's folder, a folder's parent
  const wider = folder(noteId ? note?.folderId : here?.parentId)
  // a card in a column only its own (inner) project has: under way here, with that column's name on it
  const elsewhere = (c: Card) => {
    if (cols.some((x) => x.id === c.column)) return null
    for (const p of projectsOf(ws.folders, ws.allNotes.find((n) => n.id === c.noteId)?.folderId)) {
      const own = projectColumns(p.project).find((x) => x.id === c.column)
      if (own) return own.name
    }
    return null
  }
  const up = wider && projectsOf(ws.folders, wider.id).length ? wider : null

  return (
    <div className="board" role="dialog" aria-modal="true" aria-label={`Board: ${name}`}>
      <header className="board-head">
        <SquareKanban size={20} aria-hidden />
        <h2>{name}</h2>
        {up && (
          <button className="board-up" onClick={() => openBoard({ folderId: up.id })} title={`The board of everything in “${up.name}”`}>
            All of {up.name}
          </button>
        )}
        {project && (
          <button className="icon" onClick={() => setEditing(!editing)} aria-expanded={editing} aria-label="Columns" title={`Name and add columns for “${project.name}”`}>
            <Settings2 size={19} />
          </button>
        )}
        <button ref={close} className="icon" onClick={closeBoard} aria-label="Close the board">
          <X size={20} />
        </button>
      </header>
      {editing && project && <BoardColumnsEditor key={project.id} project={project} onClose={() => setEditing(false)} />}
      {error && <p className="board-hint">{error}</p>}
      {data && !data.cards.length && <p className="board-hint">No to-dos here yet. Add one in {noteId ? 'the note' : 'a note'} (type [ ] and a space) and it shows up as a card. Encrypted notes aren’t on the board.</p>}
      {data && data.cards.length > 0 && (
        <nav className="board-counts" aria-label="Columns">
          {cols.map(({ id: col, name: label }) => (
            <button key={col} style={{ '--state': columnColor(col) } as React.CSSProperties} onClick={() => goTo(col)}>
              <span className="board-dot" aria-hidden />
              <span className="board-counts-name">{label}</span> <b>{totalOf(col)}</b>
            </button>
          ))}
        </nav>
      )}
      <div className="board-columns" ref={columns} data-scroll-x>
        {cols.map(({ id: col, name: label }) => {
          const cards = col === 'done' && !allDone ? by.done.slice(0, DONE_SHOWN) : by[col]
          const closed = Boolean(folded[col])
          return (
            <section
              key={col}
              data-column={col}
              className={`board-column${closed ? ' folded' : ''}${drag?.over === col && shownColumn(drag.card.column, cols) !== col ? ' over' : ''}`}
              style={{ '--state': columnColor(col) } as React.CSSProperties}
              aria-label={label}
            >
              <h3>
                <button onClick={() => fold(col, !closed)} aria-expanded={!closed} title={closed ? `Show “${label}”` : `Fold “${label}”`}>
                  <span className="board-dot" aria-hidden />
                  <span className="board-name">{label}</span>
                  {data && <span className="board-count">{totalOf(col)}</span>}
                  {closed ? <ChevronRight size={16} className="board-fold" aria-hidden /> : <ChevronDown size={16} className="board-fold" aria-hidden />}
                </button>
              </h3>
              {!closed && (
                <ul>
                  {cards.map((c) => {
                    const key = keys.get(c) ?? keyOf(c)
                    return (
                      <CardRow
                        key={key}
                        card={c}
                        column={col}
                        cols={cols}
                        own={elsewhere(c)}
                        where={!noteId}
                        open={opened.has(key)}
                        lifted={Boolean(drag && keyOf(drag.card) === keyOf(c))}
                        onPointerDown={(e) => down(e, c)}
                        onToggle={() => toggle(key)}
                        onOpenInNote={() => openInNote(c)}
                        onMove={(to) => void move(c, to)}
                      />
                    )
                  })}
                </ul>
              )}
              {!closed && col === 'done' && by.done.length > cards.length && (
                <button className="board-more" onClick={() => setAllDone(true)}>
                  Show {by.done.length - cards.length} more
                </button>
              )}
            </section>
          )
        })}
      </div>
      {drag && (
        <div className="bcard ghost" style={{ left: drag.x, top: drag.y, width: drag.w, '--state': cardColor(drag.card, shownColumn(drag.card.column, cols)) } as React.CSSProperties} aria-hidden>
          <span className="bcard-text">{drag.card.label ?? drag.card.text}</span>
        </div>
      )}
    </div>
  )
}

interface CardRowProps {
  card: Card
  column: BoardColumn
  cols: ProjectColumn[]
  own: string | null
  where: boolean
  open: boolean
  lifted: boolean
  onPointerDown: (e: React.PointerEvent<HTMLElement>) => void
  onToggle: () => void
  onOpenInNote: () => void
  onMove: (to: BoardColumn) => void
}

/** what an opened card's note from the AI is */
const SAYS: Partial<Record<string, string>> = { needs: 'For you', question: 'Question', working: 'Now', dropped: 'Why' }

function CardRow({ card: c, column, cols, own, where, open, lifted, onPointerDown, onToggle, onOpenInNote, onMove }: CardRowProps) {
  const btn = useRef<HTMLButtonElement>(null)
  const [menu, setMenu] = useState(false)
  const late = c.due && c.column !== 'done' && daysUntil(c.due) < 0
  const state = cardState(c)
  const place = [...c.folder, c.title || 'Untitled'].join(' › ')
  return (
    // (a tap anywhere on it opens it; the button in it is the same for the keyboard and screen readers)
    <li className={`bcard${c.ai ? ' ai' : ''}${open ? ' open' : ''}${lifted ? ' lifted' : ''}`} style={{ '--state': cardColor(c, column) } as React.CSSProperties} onPointerDown={onPointerDown} onClick={onToggle}>
      <div className="bcard-main">
        <button className="bcard-toggle" aria-expanded={open}>
          <ChevronRight size={16} className="bcard-arrow" aria-hidden />
          <span className="bcard-text">{c.label ?? c.text}</span>
        </button>
        {(state || c.due || where || own) && (
          <div className="bcard-meta">
            {state && (
              <span className={`bcard-state ${state}`} title={c.ai ? 'With AI: it moves by itself as the AI works on it' : undefined}>
                <span className="board-dot" aria-hidden />
                {c.ai && <Bot size={13} aria-label="With AI" />}
                {CARD_STATES[state].label}
              </span>
            )}
            {own && <span title="Its column in its own project">{own}</span>}
            {c.ai?.priority && c.column !== 'done' && <PriorityMark priority={c.ai.priority} size={13} />}
            {c.due && (
              <span className={late ? 'overdue' : ''}>
                {formatDue(c.due)}
                {c.repeat && <RepeatIcon size={11} className="due-repeat" aria-label="Repeats" />}
              </span>
            )}
            {where && !open && <span className="bcard-where">{c.title || 'Untitled'}</span>}
          </div>
        )}
        {open && (
          <div className="bcard-details" onClick={(e) => e.stopPropagation()}>
            {c.ai?.note && (
              <p className="bcard-says">
                <b>{(state && SAYS[state]) ?? 'Note'}:</b> {c.ai.note}
              </p>
            )}
            {Boolean(c.waits?.length) && (
              <div>
                <b>Waits for:</b>
                <ul>
                  {c.waits!.map((w, i) => (
                    <li key={i}>{w || 'A to-do in a locked note'}</li>
                  ))}
                </ul>
              </div>
            )}
            <p className="bcard-place">
              {place}
              {c.ai?.by && state !== 'ready' && state !== 'waits' && ` · ${c.ai.by}`}
            </p>
            <button className="bcard-open" onClick={onOpenInNote}>
              Open in note <ArrowUpRight size={15} aria-hidden />
            </button>
          </div>
        )}
      </div>
      {!c.ai && (
        <span className="bcard-menu" onClick={(e) => e.stopPropagation()}>
          <button ref={btn} className="icon" aria-label={`Move “${c.label ?? c.text}”`} title="Move to another column" aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu(!menu)}>
            <MoreHorizontal size={16} />
          </button>
          {menu && (
            <Popover anchorRef={btn} align="right" onClose={() => setMenu(false)}>
              <div className="menu-label">Move to</div>
              {cols.map((col) => (
                <button key={col.id} role="menuitemradio" aria-checked={col.id === column} onClick={() => onMove(col.id)}>
                  {col.name}
                  {col.id === column && <Check size={15} className="menu-tick" />}
                </button>
              ))}
            </Popover>
          )}
        </span>
      )}
      {!c.ai && (
        <span className="bcard-grip" aria-hidden onClick={(e) => e.stopPropagation()}>
          <GripVertical size={16} />
        </span>
      )}
    </li>
  )
}
