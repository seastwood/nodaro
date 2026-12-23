import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Bot, Check, GripVertical, MoreHorizontal, Repeat as RepeatIcon, SquareKanban, X } from 'lucide-react'
import { AI_STATUS_LABELS, BOARD_COLUMNS, daysUntil, formatDue, type BoardCard, type BoardColumn } from '@nodaro/core'
import { api } from '../lib/api'
import { closeBoard, openBoard, type BoardTarget } from '../lib/board'
import { findTextFor } from '../lib/findText'
import { useFolderAccess } from '../lib/folderLock'
import { openItem } from '../lib/itemJump'
import { refuseIfReadOnly } from '../lib/readOnly'
import { showToast } from '../lib/toast'
import { useWorkspace } from '../lib/workspace'
import { Popover } from './Popover'
import { PriorityMark } from './PriorityMark'

interface Card extends BoardCard {
  noteId: string
  title: string
  folder: string[]
}

export const COLUMN_NAMES: Record<BoardColumn, string> = { todo: 'To do', doing: 'Doing', waiting: 'Waiting', done: 'Done' }
/** finished cards shown at first */
const DONE_SHOWN = 20
const keyOf = (c: Card) => `${c.noteId}:${c.i}:${c.text}`

/**
 * The board: to-dos as cards in To do, Doing, Waiting and Done (core/board.ts), read by the server from the notes.
 * Drag a card of yours to another column (with a finger: by its grip), or use its ⋯ menu; Done ticks it in its note.
 * Cards with the robot are with AI: they move by themselves as it works. Tap a card to open it in its note.
 */
export function Board({ target, onOpenNote }: { target: BoardTarget; onOpenNote: (noteId: string, find?: string) => void }) {
  const ws = useWorkspace()
  const unlocked = useFolderAccess().unlockedIds.join(',')
  const noteId = 'noteId' in target ? target.noteId : null
  const folderId = 'folderId' in target ? target.folderId : null
  const [data, setData] = useState<{ cards: Card[]; done: number } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [allDone, setAllDone] = useState(false)
  const [drag, setDrag] = useState<{ card: Card; x: number; y: number; w: number; over: BoardColumn | null } | null>(null)
  const press = useRef<{ card: Card; x: number; y: number; dx: number; dy: number; w: number; id: number; moving: boolean } | null>(null)
  const dragged = useRef(false)
  const columns = useRef<HTMLDivElement>(null)
  const close = useRef<HTMLButtonElement>(null)
  /** a list asked for before the last move would put the card back for a moment */
  const turn = useRef(0)

  const query = `${noteId ? `note=${noteId}&` : folderId ? `folders=${folderId}&` : ''}unlocked=${encodeURIComponent(unlocked)}`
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
    void load()
    const again = () => !document.hidden && !press.current && void load()
    document.addEventListener('visibilitychange', again)
    const t = setInterval(again, 10_000)
    return () => (turn.current++, document.removeEventListener('visibilitychange', again), clearInterval(t))
  }, [load])

  useEffect(() => {
    close.current?.focus()
    const onKey = (e: KeyboardEvent) => {
      // (an open menu closes first)
      if (e.key !== 'Escape' || document.querySelector('.menu.floating')) return
      e.stopPropagation()
      closeBoard()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])

  const move = async (card: Card, column: BoardColumn) => {
    if (card.ai || column === card.column || refuseIfReadOnly(card.noteId)) return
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

  const open = (c: Card) => {
    if (dragged.current) return void (dragged.current = false)
    closeBoard()
    if (c.id) void openItem(c.noteId, c.id, { open: onOpenNote })
    else onOpenNote(c.noteId, findTextFor(c.text))
  }

  // --- dragging: pointer events, so a finger works as well as a mouse ---
  const down = (e: React.PointerEvent<HTMLElement>, card: Card) => {
    dragged.current = false
    const el = e.target as HTMLElement
    if (card.ai || e.button !== 0 || el.closest('.bcard-menu') || !e.currentTarget.contains(el)) return
    // a finger on the card scrolls; on its grip it drags
    if (e.pointerType !== 'mouse' && !el.closest('.bcard-grip')) return
    const r = e.currentTarget.getBoundingClientRect()
    press.current = { card, x: e.clientX, y: e.clientY, dx: e.clientX - r.left, dy: e.clientY - r.top, w: r.width, id: e.pointerId, moving: false }
  }
  useEffect(() => {
    const columnAt = (x: number, y: number) => {
      const c = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-column]')?.dataset.column
      return (BOARD_COLUMNS as readonly string[]).includes(c ?? '') ? (c as BoardColumn) : null
    }
    // held at the side of the board (a phone shows one column and a bit): the next one comes into view
    let edge = 0
    const scroll = setInterval(() => edge && columns.current?.scrollBy({ left: edge * 14 }), 16)
    const onMove = (e: PointerEvent) => {
      const p = press.current
      if (!p || e.pointerId !== p.id) return
      if (!p.moving && Math.hypot(e.clientX - p.x, e.clientY - p.y) < 6) return
      p.moving = true
      const b = columns.current?.getBoundingClientRect()
      edge = !b ? 0 : e.clientX < b.left + 36 ? -1 : e.clientX > b.right - 36 ? 1 : 0
      columns.current?.classList.toggle('dragging', true)
      setDrag({ card: p.card, x: e.clientX - p.dx, y: e.clientY - p.dy, w: p.w, over: columnAt(e.clientX, e.clientY) })
    }
    const end = (e: PointerEvent) => {
      const p = press.current
      if (!p || e.pointerId !== p.id) return
      press.current = null
      edge = 0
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
    const out: Record<BoardColumn, Card[]> = { todo: [], doing: [], waiting: [], done: [] }
    for (const c of data?.cards ?? []) out[c.column].push(c)
    // dated ones first, soonest on top (finished ones stay in their notes' order)
    for (const k of ['todo', 'doing', 'waiting'] as const) out[k].sort((a, b) => (a.due ?? '9').localeCompare(b.due ?? '9'))
    return out
  }, [data])

  const note = noteId ? ws.allNotes.find((n) => n.id === noteId) : null
  const folder = (id: string | null | undefined) => (id ? ws.folders.find((f) => f.id === id) : undefined)
  const here = folder(folderId)
  const name = noteId ? note?.title || 'Untitled' : folderId ? (here?.name ?? 'Folder') : 'All notes'
  // one step wider: a note's folder, a folder's parent, then every note
  const up = noteId ? folder(note?.folderId) : folderId ? folder(here?.parentId) : undefined

  return (
    <div className="board" role="dialog" aria-modal="true" aria-label={`Board: ${name}`}>
      <header className="board-head">
        <SquareKanban size={20} aria-hidden />
        <h2>{name}</h2>
        {!('all' in target) && (
          <button className="board-up" onClick={() => openBoard(up ? { folderId: up.id } : { all: true })} title={up ? `The board of everything in “${up.name}”` : 'The board of every note'}>
            {up ? `All of ${up.name}` : 'All notes'}
          </button>
        )}
        <button ref={close} className="icon" onClick={closeBoard} aria-label="Close the board">
          <X size={20} />
        </button>
      </header>
      {error && <p className="board-hint">{error}</p>}
      {data && !data.cards.length && <p className="board-hint">No to-dos here yet. Add one in {noteId ? 'the note' : 'a note'} (type [ ] and a space) and it shows up as a card. Encrypted notes aren’t on the board.</p>}
      <div className="board-columns" ref={columns} data-scroll-x>
        {BOARD_COLUMNS.map((col) => {
          const cards = col === 'done' && !allDone ? by.done.slice(0, DONE_SHOWN) : by[col]
          const total = col === 'done' ? (data?.done ?? 0) : by[col].length
          return (
            <section key={col} data-column={col} className={`board-column${drag?.over === col && drag.card.column !== col ? ' over' : ''}`} aria-label={COLUMN_NAMES[col]}>
              <h3>
                {COLUMN_NAMES[col]} {data && <span className="board-count">{total}</span>}
              </h3>
              <ul>
                {cards.map((c) => (
                  <CardRow key={keyOf(c)} card={c} where={!noteId} lifted={Boolean(drag && keyOf(drag.card) === keyOf(c))} onPointerDown={(e) => down(e, c)} onOpen={() => open(c)} onMove={(to) => void move(c, to)} />
                ))}
              </ul>
              {col === 'done' && by.done.length > cards.length && (
                <button className="board-more" onClick={() => setAllDone(true)}>
                  Show {by.done.length - cards.length} more
                </button>
              )}
            </section>
          )
        })}
      </div>
      {drag && (
        <div className="bcard ghost" style={{ left: drag.x, top: drag.y, width: drag.w }} aria-hidden>
          <span className="bcard-text">{drag.card.text}</span>
        </div>
      )}
    </div>
  )
}

function CardRow({ card: c, where, lifted, onPointerDown, onOpen, onMove }: { card: Card; where: boolean; lifted: boolean; onPointerDown: (e: React.PointerEvent<HTMLElement>) => void; onOpen: () => void; onMove: (to: BoardColumn) => void }) {
  const btn = useRef<HTMLButtonElement>(null)
  const [menu, setMenu] = useState(false)
  const late = c.due && c.column !== 'done' && daysUntil(c.due) < 0
  return (
    <li className={`bcard${c.ai ? ' ai' : ''}${lifted ? ' lifted' : ''}`} onPointerDown={onPointerDown} onClick={onOpen}>
      <div className="bcard-main">
        <button className="bcard-text" title="Open it in its note" onClick={(e) => (e.stopPropagation(), onOpen())}>
          {c.text}
        </button>
        {(c.ai || c.due || where) && (
          <div className="bcard-meta">
            {c.ai && (
              <span className="bcard-ai" title="With AI: it moves by itself as the AI works on it">
                <Bot size={13} aria-hidden /> {c.ai.needs && c.column === 'waiting' ? 'For you' : AI_STATUS_LABELS[c.ai.status]}
              </span>
            )}
            {c.ai?.priority && c.column !== 'done' && <PriorityMark priority={c.ai.priority} size={13} />}
            {c.due && (
              <span className={late ? 'overdue' : ''}>
                {formatDue(c.due)}
                {c.repeat && <RepeatIcon size={11} className="due-repeat" aria-label="Repeats" />}
              </span>
            )}
            {where && <span className="bcard-where">{c.title || 'Untitled'}</span>}
          </div>
        )}
      </div>
      {!c.ai && (
        <span className="bcard-menu" onClick={(e) => e.stopPropagation()}>
          <button ref={btn} className="icon" aria-label={`Move “${c.text}”`} title="Move to another column" aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu(!menu)}>
            <MoreHorizontal size={16} />
          </button>
          {menu && (
            <Popover anchorRef={btn} align="right" onClose={() => setMenu(false)}>
              <div className="menu-label">Move to</div>
              {BOARD_COLUMNS.map((col) => (
                <button key={col} role="menuitemradio" aria-checked={col === c.column} onClick={() => onMove(col)}>
                  {COLUMN_NAMES[col]}
                  {col === c.column && <Check size={15} className="menu-tick" />}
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
