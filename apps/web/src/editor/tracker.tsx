import { useContext, useEffect, useMemo, useRef, useState } from 'react'
import { Node, mergeAttributes, type Editor } from '@tiptap/core'
import { NodeViewWrapper, ReactNodeViewRenderer, type ReactNodeViewProps } from '@tiptap/react'
import { CalendarDays, Check, ChevronDown, ChevronRight, MoreHorizontal, NotebookPen, Pencil, Plus, RotateCcw, TrendingUp, X } from 'lucide-react'
import { addSet, deleteSet, trackerSets, formatValue, graphPoints, parseValue, sessionDayLabel, sessionSummary, setDone, setText, updateSet, updateTracker, wasLogged, type FieldKind, type Session, type TrackerField, type TrackerSet, type TrackerValue } from '@nodaro/core'
import { workspaceDoc, useWorkspace } from '../lib/workspace'
import { showToast } from '../lib/toast'
import { holdCaretScroll, keyboardNext, keyboardUp } from '../lib/keyboard'
import { NoteContext } from '../drawing/DrawingNode'
import { tap } from './nodes'
import { DragGrip, useDragFromHandle } from './nodeCommon'
import { copyBlock } from './blockClipboard'
import { deleteBlockAt, moveBelowTable, tableAt } from './removeBlock'
import { lineBeside } from './lineBetween'
import { Choose } from './trackerChoose'
import { Menu, Fields, About, DayNote } from './trackerEdit'
import { Spark, Graph } from './trackerGraph'
import { useTrackersVersion, type Live, readLive, useToday, type NoteTools, openState, PAGE, nearEnd } from './trackerState'

/**
 * A tracker in a note (core: trackers.ts)
 * =======================================
 *
 * The block only points at a tracker (`trackerId`); the tracker and its
 * history live in the workspace, so the same tracker can be in several notes
 * ("Monday", "Thursday") with one history. Copy and paste the block to show
 * it somewhere else too; cut and paste moves it. Removing the block keeps the
 * history.
 *
 * Collapsed, it shows the name, the last session and a small graph. Open:
 * today's sets on top (+ Set copies the last one, so you only change what's
 * different; the day is stamped by itself), then earlier sessions below in a
 * short scrolling area, and a bigger graph – one point per session logged.
 */

export const TrackerNode = Node.create({
  name: 'tracker',
  group: 'block',
  atom: true,
  draggable: true,
  addAttributes() {
    return {
      trackerId: { default: null },
      // its name, kept here too for search and Markdown (the tracker's own name wins)
      name: { default: '' },
    }
  },
  // pasted: the same tracker (that's how it shows in several notes)
  parseHTML() {
    return [
      {
        tag: 'div[data-tracker]',
        getAttrs: (el) => {
          const d = (el as HTMLElement).dataset
          return { trackerId: d.tracker || null, name: d.name ?? '' }
        },
      },
    ]
  },
  renderHTML({ HTMLAttributes: h }) {
    return ['div', mergeAttributes({ 'data-tracker': h.trackerId ?? '', 'data-name': h.name })]
  },
  addNodeView() {
    return ReactNodeViewRenderer(TrackerView, {
      stopEvent: ({ event }) => event.target instanceof Element && Boolean(event.target.closest('button, input, textarea, select, .tk-scroll')),
    })
  },
})

/** A tracker block where the cursor is: it asks for a new tracker or one you have. */
export function insertTracker(editor: Editor) {
  // no .focus(): the editor takes focus a frame later, which would pull the cursor out of the name box
  // (Choose's) and into the empty line below the tracker
  editor
    .chain()
    .insertContent([{ type: 'tracker', attrs: { trackerId: null, name: '' } }, { type: 'paragraph' }])
    .run()
}

/** The cursor at the start of the line just below the tracker at `pos` (one is added if a block that isn't text follows). */
function cursorBelow(editor: Editor, pos: number | undefined) {
  if (typeof pos !== 'number') return
  // after React has drawn the tracker and the name box has let go of the focus
  requestAnimationFrame(() => {
    const node = editor.state.doc.nodeAt(pos)
    if (!node || node.type.name !== 'tracker') return
    const after = pos + node.nodeSize
    const next = editor.state.doc.resolve(after).nodeAfter
    const chain = editor.chain()
    if (!next || !next.isTextblock) chain.insertContentAt(after, { type: 'paragraph' })
    chain.setTextSelection(after + 1).scrollIntoView().focus().run()
  })
}

/**
 * `tap` for a button that folds or reshapes the tracker (Done, fold, pick a day…). On a phone the
 * browser follows a touch with a mouse click. `tap` acts on pointerup, before that; once the card has
 * shrunk, the click lands on the note's text now under the finger and focuses it: up comes the
 * keyboard. So this acts on the touch's end instead, and cancels the click there (while the button
 * is still on the page to cancel it). A box still being typed in is left first, so it saves.
 */
let calmTouchAt = 0
export function calm(action: () => void) {
  const go = () => {
    const a = document.activeElement
    if (a instanceof HTMLElement && (a.isContentEditable || a.closest('.tk-card'))) a.blur()
    action()
  }
  return {
    onPointerDown: (e: React.PointerEvent) => e.stopPropagation(),
    onMouseDown: (e: React.MouseEvent) => e.preventDefault(),
    onTouchEnd: (e: React.TouchEvent) => {
      if (!e.cancelable || e.defaultPrevented) return // a scroll, or it was dragged
      e.preventDefault()
      const t = e.changedTouches[0]
      const r = e.currentTarget.getBoundingClientRect()
      if (!t || t.clientX < r.left || t.clientX > r.right || t.clientY < r.top || t.clientY > r.bottom) return
      calmTouchAt = Date.now()
      go()
    },
    onClick: (e: React.MouseEvent) => {
      e.stopPropagation()
      if (Date.now() - calmTouchAt < 800) return
      go()
    },
  }
}

/**
 * Taps on an open tracker that miss its buttons and boxes. Left alone, they reach the note, which
 * puts its cursor there and brings up the letters keyboard. A near miss of a box goes to that box;
 * anywhere else puts the keyboard away. (Scrolls and long presses, to select text, are left alone.)
 */
const NEAR = 10
function useStrayTaps() {
  const start = useRef<{ x: number; y: number; at: number } | null>(null)
  return {
    onTouchStart: (e: React.TouchEvent) => {
      const t = e.touches[0]
      start.current = e.touches.length === 1 ? { x: t.clientX, y: t.clientY, at: Date.now() } : null
    },
    onTouchEnd: (e: React.TouchEvent) => {
      const s = start.current
      const t = e.changedTouches[0]
      start.current = null
      if (!s || !t || !e.cancelable || e.defaultPrevented || Date.now() - s.at > 450 || Math.hypot(t.clientX - s.x, t.clientY - s.y) > 10) return
      if (e.target instanceof Element && e.target.closest('button, input, textarea, select, label, a')) return
      e.preventDefault()
      let near: HTMLInputElement | null = null
      let best = NEAR
      for (const el of e.currentTarget.querySelectorAll<HTMLInputElement>('input.tk-cell')) {
        const r = el.getBoundingClientRect()
        const d = Math.hypot(Math.max(r.left - t.clientX, 0, t.clientX - r.right), Math.max(r.top - t.clientY, 0, t.clientY - r.bottom))
        if (d <= best) (near = el), (best = d)
      }
      if (near) return near.focus({ preventScroll: true })
      const a = document.activeElement
      if (a instanceof HTMLElement && (a.isContentEditable || a.closest('.tk-card'))) a.blur()
    },
  }
}

// --- the block -----------------------------------------------------------------

function TrackerView({ node, updateAttributes, editor, getPos }: ReactNodeViewProps) {
  const ctx = useContext(NoteContext)
  const a = node.attrs as { trackerId: string | null; name: string }
  const editable = editor.isEditable
  const ver = useTrackersVersion()
  const { loaded } = useWorkspace()
  const live = useMemo(() => (a.trackerId ? readLive(a.trackerId) : null), [a.trackerId, ver])
  const today = useToday()
  const wrapRef = useDragFromHandle<HTMLDivElement>({ editor, getPos })

  /** out of this note; its history stays (deleteNode does nothing when it's alone in a table cell) */
  const remove = () => {
    const pos = getPos()
    if (typeof pos === 'number') editor.view.dispatch(deleteBlockAt(editor.state.tr, pos))
  }
  const removeAndSay = () => {
    remove()
    showToast(`Removed “${live?.t.name || 'tracker'}” from this note – its history is kept. Add it again with Insert › Tracker.`)
  }
  const inTable = editable && tableAt(editor.state, getPos()) !== null

  // the name in the note follows the tracker's (for search and Markdown)
  useEffect(() => {
    if (editable && live && live.t.name !== a.name) updateAttributes({ name: live.t.name })
  }, [editable, live?.t.name])

  if (!a.trackerId)
    return (
      <NodeViewWrapper ref={wrapRef} className="tk-block" data-drag-handle="">
        <div className="tk-card">
          {editable ? (
            <Choose
              pick={(id, name, byKey) => {
                updateAttributes({ trackerId: id, name })
                // Enter in the name box: keep typing on the line below the tracker (a tap leaves the keyboard down)
                if (byKey) cursorBelow(editor, getPos())
              }}
              cancel={remove}
            />
          ) : (
            <p className="tk-muted">An empty tracker.</p>
          )}
        </div>
      </NodeViewWrapper>
    )

  if (!live)
    return (
      <NodeViewWrapper ref={wrapRef} className="tk-block" data-drag-handle="">
        <div className="tk-card tk-gone">
          <TrendingUp size={16} />
          <span className="tk-muted">
            {loaded ? `Tracker “${a.name || 'Untitled'}” isn’t on this device yet – it shows once your notes have synced.` : 'Loading tracker…'}
          </span>
          {editable && loaded && (
            <button className="tk-icon" title="Remove from this note" aria-label="Remove from this note" {...calm(remove)}>
              <X size={14} />
            </button>
          )}
        </div>
      </NodeViewWrapper>
    )

  if (live.t.trashedAt)
    return (
      <NodeViewWrapper ref={wrapRef} className="tk-block" data-drag-handle="">
        <div className="tk-card tk-gone">
          <TrendingUp size={16} />
          <span className="tk-muted">Tracker “{live.t.name || 'Untitled'}” was deleted.</span>
          <button {...tap(() => updateTracker(workspaceDoc, live.t.id, { trashedAt: null }))}>
            <RotateCcw size={14} /> Restore
          </button>
          {editable && (
            <button className="tk-icon" title="Remove from this note" aria-label="Remove from this note" {...calm(remove)}>
              <X size={14} />
            </button>
          )}
        </div>
      </NodeViewWrapper>
    )

  const move = (dir: -1 | 1) => {
    const pos = getPos()
    if (typeof pos !== 'number') return
    const $pos = editor.state.doc.resolve(pos)
    const parent = $pos.parent
    const index = $pos.index()
    const other = index + dir
    if (other < 0 || other >= parent.childCount) return
    const me = parent.child(index)
    const sib = parent.child(other)
    const tr = editor.state.tr
    if (dir === -1) {
      const start = pos - sib.nodeSize
      tr.delete(pos, pos + me.nodeSize).insert(start, me)
    } else {
      tr.delete(pos, pos + me.nodeSize).insert(pos + sib.nodeSize, me)
    }
    editor.view.dispatch(tr.scrollIntoView())
  }

  return (
    <NodeViewWrapper ref={wrapRef} className="tk-block" data-drag-handle="">
      <Tracker
        live={live}
        today={today}
        editable={editable}
        noteTools={
          editable
            ? {
                up: () => move(-1),
                down: () => move(1),
                line: (side) => lineBeside(editor, side, getPos()),
                add: (side) => {
                  const pos = getPos()
                  if (typeof pos !== 'number') return
                  const at = side === 'above' ? pos : pos + node.nodeSize
                  editor.view.dispatch(editor.state.tr.insert(at, node.type.create()))
                  // once it's drawn (below a long open tracker, it can be off the screen)
                  requestAnimationFrame(() => {
                    const dom = editor.isDestroyed ? null : editor.view.nodeDOM(at)
                    if (dom instanceof HTMLElement) dom.scrollIntoView({ block: 'nearest' })
                  })
                },
                copy: ctx ? () => void copyBlock(editor, getPos(), ctx.doc) : null,
                cut: ctx ? () => void copyBlock(editor, getPos(), ctx.doc, true) : null,
                remove: removeAndSay,
                outOfTable: inTable
                  ? () => {
                      const tr = moveBelowTable(editor.state, getPos()!)
                      if (tr) editor.view.dispatch(tr.scrollIntoView())
                    }
                  : null,
              }
            : null
        }
      />
    </NodeViewWrapper>
  )
}

export function Tracker({ live, today, editable, noteTools }: { live: Live; today: string; editable: boolean; noteTools: NoteTools | null }) {
  const { t, all } = live
  const ws = workspaceDoc
  const todays = all.find((s) => s.day === today) ?? null
  // the day being logged: today, or an earlier one you forgot to log (picked under the graph)
  const [picked, setPicked] = useState<string | null>(null)
  const day = picked && picked < today ? picked : today
  const current = all.find((s) => s.day === day) ?? null
  const earlier = all.filter((s) => s.day !== day)
  // the session before the day being logged: its sets are the hints and what + Set copies
  const last = all.find((s) => s.day < day && wasLogged(s)) ?? null
  const latest = all.find((s) => s.day !== today) ?? null
  const [open, setOpenState] = useState(() => openState.get(t.id) ?? Boolean(todays && todays.sets.length && !todays.done))
  const setOpen = (v: boolean) => (openState.set(t.id, v), setOpenState(v), v || setPicked(null))
  const [panel, setPanel] = useState<'menu' | 'fields' | 'about' | null>(t.fields.length ? null : 'fields')
  const graphField = t.fields.find((f) => f.id === t.graph.field) ?? null
  const points = graphField ? graphPoints(all, t.fields, t.graph) : []
  const head = todays ?? latest
  // the day whose note is being written
  const [noting, setNoting] = useState<string | null>(null)
  const cardRef = useRef<HTMLDivElement>(null)
  const strayTaps = useStrayTaps()

  if (!open) {
    const card = (
      <button className="tk-card tk-closed" {...calm(() => setOpen(true))} aria-expanded={false}>
        <ChevronRight size={16} className="tk-chev" />
        <span className="tk-closed-text">
          <span className="tk-name">
            {t.name || 'Untitled tracker'}
            {todays?.done && <Check size={14} className="tk-done-mark" aria-label="Done today" />}
          </span>
          {t.description.trim() && <span className="tk-goal-line">{t.description.trim().split('\n')[0]}</span>}
          <span className="tk-last">{head ? `${sessionDayLabel(head.day, today)} · ${sessionSummary(head, t.fields, t.graph.field) || 'no sets'}` : 'Not logged yet – tap to start'}</span>
          {head?.note && <span className="tk-last">{head.note.split('\n')[0]}</span>}
        </span>
        {points.length > 1 && <Spark points={points} />}
      </button>
    )
    if (!noteTools?.outOfTable) return card
    // in a table cell there's little room for the menu: it can be taken out without opening it
    return (
      <div className="tk-in-cell">
        {card}
        <span className="tk-card tk-cell-remove">
          <button className="tk-icon" aria-label={`Remove ${t.name || 'tracker'} from this note`} title="Remove from this note (its history is kept)" {...calm(noteTools.remove)}>
            <X size={14} />
          </button>
        </span>
      </div>
    )
  }

  // an earlier day: logged in the top section (with + Set), which is scrolled into view
  const pickDay = (d: string | null) => {
    setPicked(d && d < today ? d : null)
    if (!d) return
    holdCaretScroll()
    requestAnimationFrame(() => cardRef.current?.querySelector('.tk-today')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }))
  }

  const newSet = () => {
    // read afresh: a box being typed in was saved just now, by leaving it
    const all = readLive(t.id)?.all ?? []
    const current = all.find((s) => s.day === day) ?? null
    // a copy of the last set today, or of the matching set last time (so only what changed needs typing)
    const from = current?.sets.at(-1) ?? last?.sets[current?.sets.length ?? 0] ?? last?.sets.at(-1)
    const v: Record<string, TrackerValue> = {}
    if (from) for (const f of t.fields) if (f.kind !== 'check' && f.kind !== 'text' && from.v[f.id] !== undefined) v[f.id] = from.v[f.id]
    // an earlier day: after that day's other sets (t orders the sets of a day), not before them
    const now = day === today ? Date.now() : Math.max(Date.now(), (current?.sets.at(-1)?.t ?? 0) + 1)
    addSet(ws, t.id, v, { day, now })
    if (current?.done) setDone(ws, t.id, day, false)
  }
  const markDone = () => {
    setDone(ws, t.id, day, true)
    if (day === today) setOpen(false)
    else setPicked(null)
  }

  return (
    // open, it's dragged by its grip only, so its goal and other text can be selected
    <div className="tk-card tk-open no-drag" ref={cardRef} {...strayTaps}>
      <div className="tk-head">
        {noteTools && <DragGrip what="tracker" />}
        <button className="tk-icon" aria-label="Fold" title="Fold" {...calm(() => setOpen(false))}>
          <ChevronDown size={16} />
        </button>
        <NameInput value={t.name} onSave={(name) => updateTracker(ws, t.id, { name })} />
        <button className={`tk-icon${panel ? ' on' : ''}`} aria-label="Tracker menu" title="Fields, graph, move…" {...calm(() => setPanel((p) => (p ? null : 'menu')))}>
          <MoreHorizontal size={16} />
        </button>
      </div>

      {panel === 'menu' && <Menu t={t} noteTools={noteTools} editFields={() => setPanel('fields')} editAbout={() => setPanel('about')} close={() => setPanel(null)} />}
      {panel === 'fields' && <Fields t={t} done={() => setPanel(null)} />}
      {(panel === 'about' || (t.description.trim() && panel !== 'fields')) && <About t={t} start={panel === 'about'} done={() => setPanel(null)} />}

      {graphField && points.length > 0 && <Graph t={t} field={graphField} points={points} />}

      {t.fields.length > 0 && (
        <>
          <div className="tk-today">
            <div className="tk-day">
              <span>
                <strong>{day === today ? 'Today' : sessionDayLabel(day, today)}</strong>
                {current?.done && <span className="tk-muted"> · done ✓</span>}
              </span>
              <span className="tk-day-tools">
                {day !== today && (
                  <button className="tk-link" {...calm(() => pickDay(null))}>
                    Back to today
                  </button>
                )}
                {/* the phone's own date picker, laid invisibly over the button (opens on a tap everywhere) */}
                <label className="tk-daypick" title="Log a day you forgot">
                  <CalendarDays size={14} aria-hidden /> {day === today ? 'Earlier day' : 'Other day'}
                  <input type="date" aria-label="Log an earlier day" value={day} max={today} onChange={(e) => pickDay(/^\d{4}-\d{2}-\d{2}$/.test(e.target.value) ? e.target.value : null)} />
                </label>
              </span>
            </div>
            {last && (
              <span className="tk-muted tk-lasttime">
                {day === today ? 'Last time' : 'Before that'} ({sessionDayLabel(last.day, today)}): {sessionSummary(last, t.fields, t.graph.field) || 'done'}
                {last.note && ` · “${last.note}”`}
              </span>
            )}
            {current && current.sets.length > 0 && <SetGrid fields={t.fields} sets={current.sets} hints={last?.sets ?? []} trackerId={t.id} />}
            {(current?.note || noting === day) && <DayNote key={day} trackerId={t.id} day={day} note={current?.note ?? ''} start={noting === day} done={() => setNoting(null)} />}
            <div className="tk-tools">
              <button className="tk-primary" {...calm(newSet)}>
                <Plus size={15} /> Set
              </button>
              {current && current.sets.length > 0 && !current.done && (
                <button {...calm(markDone)}>
                  <Check size={15} /> {day === today ? 'Done' : 'Done with this day'}
                </button>
              )}
              {!current?.note && noting !== day && (
                <button title="Write something about this day" {...calm(() => setNoting(day))}>
                  <NotebookPen size={15} /> Note
                </button>
              )}
            </div>
          </div>
          {earlier.length > 0 && <History fields={t.fields} earlier={earlier} today={today} graphField={t.graph.field} pick={pickDay} />}
        </>
      )}
      {!editable && noteTools === null && <span className="tk-muted tk-readonly">This note is read only; logging still works (the history isn’t part of the note).</span>}
    </div>
  )
}

function NameInput({ value, onSave }: { value: string; onSave: (v: string) => void }) {
  const [v, setV] = useState(value)
  useEffect(() => setV(value), [value])
  return (
    <input
      className="tk-title"
      value={v}
      placeholder="Name (e.g. Bench press)"
      aria-label="Tracker name"
      onChange={(e) => setV(e.target.value)}
      onBlur={() => v.trim() !== value && onSave(v.trim())}
      onKeyDown={(e) => e.key === 'Enter' && (e.currentTarget as HTMLInputElement).blur()}
    />
  )
}

// --- sets ------------------------------------------------------------------------

/** The sets of one session as a grid you type in (`hints`: last time's sets, shown faintly). */
function SetGrid({ fields, sets, hints, trackerId }: { fields: TrackerField[]; sets: TrackerSet[]; hints: TrackerSet[]; trackerId: string }) {
  const cols = `1.6em repeat(${fields.length}, minmax(0, 1fr)) 2em`
  const gridRef = useRef<HTMLDivElement>(null)
  // Enter: the next box (the same box of the next set, after the last box of a row)
  const next = (el: HTMLElement) => {
    const boxes = [...(gridRef.current?.querySelectorAll<HTMLElement>('input.tk-cell') ?? [])]
    const i = boxes.indexOf(el)
    if (i >= 0 && i + 1 < boxes.length) boxes[i + 1].focus()
    else el.blur()
  }
  return (
    <div className="tk-grid" ref={gridRef} style={{ gridTemplateColumns: cols }}>
      <span />
      {fields.map((f) => (
        <span key={f.id} className="tk-col">
          {f.name}
          {f.unit && <small> {f.unit}</small>}
        </span>
      ))}
      <span />
      {sets.map((s, i) => (
        <SetRow key={s.id} n={i + 1} set={s} hint={hints[i]} fields={fields} trackerId={trackerId} next={next} />
      ))}
    </div>
  )
}

function SetRow({ n, set, hint, fields, trackerId, next }: { n: number; set: TrackerSet; hint?: TrackerSet; fields: TrackerField[]; trackerId: string; next: (el: HTMLElement) => void }) {
  const save = (fid: string, value: TrackerValue | null) => {
    // read afresh: leaving another box of this set may have saved it just now
    const v = { ...(trackerSets(workspaceDoc, trackerId).find((s) => s.id === set.id) ?? set).v }
    if (value === null || value === false) delete v[fid]
    else v[fid] = value
    updateSet(workspaceDoc, trackerId, set.id, v)
  }
  return (
    <>
      <span className="tk-n">{n}</span>
      {fields.map((f) =>
        f.kind === 'check' ? (
          <button key={f.id} className={`tk-check${set.v[f.id] === true ? ' on' : ''}`} aria-label={`${f.name}, set ${n}`} aria-pressed={set.v[f.id] === true} {...calm(() => save(f.id, set.v[f.id] !== true))}>
            <Check size={16} />
          </button>
        ) : (
          <Cell key={f.id} kind={f.kind} value={set.v[f.id]} hint={hint?.v[f.id]} label={`${f.name}, set ${n}`} save={(v) => save(f.id, v)} next={next} />
        ),
      )}
      <button
        className="tk-icon"
        aria-label={`Delete set ${n}`}
        title="Delete set"
        {...calm(() => {
          const was = trackerSets(workspaceDoc, trackerId).find((s) => s.id === set.id) ?? set
          deleteSet(workspaceDoc, trackerId, set.id)
          showToast(`Set ${n} deleted`, () => addSet(workspaceDoc, trackerId, was.v, { day: set.day, now: set.t }))
        })}
      >
        <X size={14} />
      </button>
    </>
  )
}

/** One box: written here, saved when you leave it or press Enter. */
function Cell({ kind, value, hint, label, save, next }: { kind: FieldKind; value: TrackerValue | undefined; hint: TrackerValue | undefined; label: string; save: (v: TrackerValue | null) => void; next: (el: HTMLElement) => void }) {
  const shown = formatValue(kind, value)
  const [v, setV] = useState(shown)
  useEffect(() => setV(shown), [shown])
  const commit = () => {
    if (v.trim() === shown) return
    const parsed = parseValue(kind, v)
    if (parsed === null && v.trim()) return setV(shown) // not a value: back to what it was
    save(parsed)
  }
  const ref = useRef<HTMLInputElement>(null)
  const down = useRef<{ x: number; y: number } | null>(null)
  // gone while typed in (its set deleted): no Next button left behind
  useEffect(() => () => (keyboardNext.get().from === ref.current ? keyboardNext.set({ from: null, next: null }) : undefined), [])
  return (
    <input
      ref={ref}
      className="tk-cell"
      value={v}
      inputMode={kind === 'number' ? 'decimal' : 'text'}
      enterKeyHint="next"
      placeholder={hint !== undefined ? formatValue(kind, hint) : kind === 'time' ? 'm:ss' : ''}
      aria-label={label}
      // a tap opens the keyboard as the finger lifts: inside a note, iOS doesn't always do it by itself
      onTouchStart={(e) => (down.current = e.touches.length === 1 ? { x: e.touches[0].clientX, y: e.touches[0].clientY } : null)}
      onTouchEnd={(e) => {
        const [s, t, el] = [down.current, e.changedTouches[0], e.currentTarget]
        down.current = null
        if (!s || !t || !e.cancelable || Math.hypot(t.clientX - s.x, t.clientY - s.y) > 10) return // a scroll
        const focused = document.activeElement === el
        if (focused && keyboardUp()) return // already typing: the tap places the cursor
        e.preventDefault()
        if (focused) el.blur() // the keyboard was put away but the box kept the focus: focusing it again brings it back
        el.focus({ preventScroll: true })
      }}
      onFocus={(e) => {
        const el = e.currentTarget
        el.select()
        // the number pad has no Enter: a Next button shows above it (HideKeyboardButton)
        keyboardNext.set({ from: el, next: () => next(el) })
      }}
      onChange={(e) => setV(e.target.value)}
      onBlur={(e) => {
        if (keyboardNext.get().from === e.currentTarget) keyboardNext.set({ from: null, next: null })
        commit()
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.preventDefault(), commit(), next(e.currentTarget))
        if (e.key === 'Escape') (setV(shown), e.currentTarget.blur())
      }}
    />
  )
}

/** Earlier sessions, newest first, in a short scrolling area; tap one to change it or add sets to it (up top). */
export function History({ fields, earlier, today, graphField, pick }: { fields: TrackerField[]; earlier: Session[]; today: string; graphField: string | null; pick: (day: string) => void }) {
  const [shown, setShown] = useState(PAGE)
  return (
    <div className="tk-scroll" aria-label="Earlier sessions" onScroll={(e) => nearEnd(e.currentTarget) && shown < earlier.length && setShown((n) => n + PAGE)}>
      {earlier.slice(0, shown).map((s) => (
        <button key={s.day} className="tk-session" title="Change these sets or add one" {...calm(() => pick(s.day))}>
          <span className="tk-day">
            <span>
              <strong>{sessionDayLabel(s.day, today)}</strong>
              <span className="tk-muted"> · {sessionSummary(s, fields, graphField) || 'no sets'}</span>
            </span>
            {s.day < today && <Pencil size={14} className="tk-muted" aria-label={`Change ${s.day}`} />}
          </span>
          {s.sets.length > 1 && (
            <span className="tk-chips">
              {s.sets.map((x) => (
                <span key={x.id} className="tk-chip">
                  {setText(x, fields) || '–'}
                </span>
              ))}
            </span>
          )}
          {s.note && <span className="tk-muted tk-day-note">{s.note}</span>}
        </button>
      ))}
    </div>
  )
}

