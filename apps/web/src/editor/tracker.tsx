import { useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { Node, mergeAttributes, type Editor } from '@tiptap/core'
import { NodeViewWrapper, ReactNodeViewRenderer, type ReactNodeViewProps } from '@tiptap/react'
import { ArrowDown, ArrowUp, Check, ChevronDown, ChevronRight, Copy, MoreHorizontal, Pencil, Plus, RotateCcw, Scissors, Search, Trash2, TrendingUp, X } from 'lucide-react'
import {
  FIELD_CHOICES,
  PRESETS,
  addSet,
  createTracker,
  dayKey,
  deleteSet,
  formatValue,
  getTrackers,
  listTrackers,
  newId,
  parseValue,
  readTracker,
  series,
  sessionDayLabel,
  sessionSummary,
  sessions,
  setDone,
  setText,
  trackerDone,
  trackerSets,
  updateSet,
  updateTracker,
  withIds,
  type FieldKind,
  type GraphHow,
  type Session,
  type TrackerData,
  type TrackerField,
  type TrackerSet,
  type TrackerValue,
} from '@reconnotes/core'
import { workspaceDoc, useWorkspace } from '../lib/workspace'
import { showToast } from '../lib/toast'
import { NoteContext } from '../drawing/DrawingNode'
import { tap } from './nodes'
import { copyBlock } from './blockClipboard'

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
  editor
    .chain()
    .focus()
    .insertContent([{ type: 'tracker', attrs: { trackerId: null, name: '' } }, { type: 'paragraph' }])
    .run()
}

// --- the workspace's trackers, for React ---------------------------------------

let version = 0
const listeners = new Set<() => void>()
getTrackers(workspaceDoc).observeDeep(() => {
  version++
  listeners.forEach((l) => l())
})
function useTrackersVersion() {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => version,
  )
}

interface Live {
  t: TrackerData
  all: Session[]
  lastT: number
}
function readLive(id: string): Live | null {
  const m = getTrackers(workspaceDoc).get(id)
  if (!m) return null
  const sets = trackerSets(workspaceDoc, id)
  return { t: readTracker(m), all: sessions(sets, trackerDone(workspaceDoc, id)), lastT: sets.reduce((a, s) => Math.max(a, s.t), 0) }
}

/** The day, kept current (a note left open overnight starts a new session in the morning). */
function useToday() {
  const [today, setToday] = useState(() => dayKey(Date.now()))
  useEffect(() => {
    const check = () => setToday(dayKey(Date.now()))
    const t = setInterval(check, 60_000)
    document.addEventListener('visibilitychange', check)
    return () => (clearInterval(t), document.removeEventListener('visibilitychange', check))
  }, [])
  return today
}

const numeric = (f: TrackerField) => f.kind === 'number' || f.kind === 'time'
const HOW_LABEL: Record<GraphHow, string> = { top: 'Best', total: 'Total', avg: 'Average' }

// --- the block -----------------------------------------------------------------

function TrackerView({ node, updateAttributes, editor, getPos, deleteNode }: ReactNodeViewProps) {
  const ctx = useContext(NoteContext)
  const a = node.attrs as { trackerId: string | null; name: string }
  const editable = editor.isEditable
  const ver = useTrackersVersion()
  const { loaded } = useWorkspace()
  const live = useMemo(() => (a.trackerId ? readLive(a.trackerId) : null), [a.trackerId, ver])
  const today = useToday()

  // the name in the note follows the tracker's (for search and Markdown)
  useEffect(() => {
    if (editable && live && live.t.name !== a.name) updateAttributes({ name: live.t.name })
  }, [editable, live?.t.name])

  if (!a.trackerId)
    return (
      <NodeViewWrapper className="tk-block" data-drag-handle="">
        <div className="tk-card">
          {editable ? (
            <Choose
              pick={(id, name) => updateAttributes({ trackerId: id, name })}
              cancel={() => deleteNode()}
            />
          ) : (
            <p className="tk-muted">An empty tracker.</p>
          )}
        </div>
      </NodeViewWrapper>
    )

  if (!live)
    return (
      <NodeViewWrapper className="tk-block" data-drag-handle="">
        <div className="tk-card tk-gone">
          <TrendingUp size={16} />
          <span className="tk-muted">
            {loaded ? `Tracker “${a.name || 'Untitled'}” isn’t on this device yet – it shows once your notes have synced.` : 'Loading tracker…'}
          </span>
          {editable && loaded && (
            <button className="tk-icon" title="Remove from this note" aria-label="Remove from this note" {...tap(() => deleteNode())}>
              <X size={14} />
            </button>
          )}
        </div>
      </NodeViewWrapper>
    )

  if (live.t.trashedAt)
    return (
      <NodeViewWrapper className="tk-block" data-drag-handle="">
        <div className="tk-card tk-gone">
          <TrendingUp size={16} />
          <span className="tk-muted">Tracker “{live.t.name || 'Untitled'}” was deleted.</span>
          <button {...tap(() => updateTracker(workspaceDoc, live.t.id, { trashedAt: null }))}>
            <RotateCcw size={14} /> Restore
          </button>
          {editable && (
            <button className="tk-icon" title="Remove from this note" aria-label="Remove from this note" {...tap(() => deleteNode())}>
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
    <NodeViewWrapper className="tk-block" data-drag-handle="">
      <Tracker
        live={live}
        today={today}
        editable={editable}
        noteTools={
          editable
            ? {
                up: () => move(-1),
                down: () => move(1),
                copy: ctx ? () => void copyBlock(editor, getPos(), ctx.doc) : null,
                cut: ctx ? () => void copyBlock(editor, getPos(), ctx.doc, true) : null,
                remove: () => {
                  deleteNode()
                  showToast(`Removed “${live.t.name || 'tracker'}” from this note – its history is kept. Add it again with Insert › Tracker.`)
                },
              }
            : null
        }
      />
    </NodeViewWrapper>
  )
}

interface NoteTools {
  up: () => void
  down: () => void
  copy: (() => void) | null
  cut: (() => void) | null
  remove: () => void
}

// open or not, per tracker on this device for this visit (so a note re-rendering doesn't fold it)
const openState = new Map<string, boolean>()

function Tracker({ live, today, editable, noteTools }: { live: Live; today: string; editable: boolean; noteTools: NoteTools | null }) {
  const { t, all } = live
  const ws = workspaceDoc
  const todays = all.find((s) => s.day === today) ?? null
  // the day being logged: today, or an earlier one you forgot to log (picked under the graph)
  const [picked, setPicked] = useState<string | null>(null)
  const day = picked && picked < today ? picked : today
  const current = all.find((s) => s.day === day) ?? null
  const earlier = all.filter((s) => s.day !== day)
  // the session before the day being logged: its sets are the hints and what + Set copies
  const last = all.find((s) => s.day < day) ?? null
  const latest = all.find((s) => s.day !== today) ?? null
  const [open, setOpenState] = useState(() => openState.get(t.id) ?? Boolean(todays && todays.sets.length && !todays.done))
  const setOpen = (v: boolean) => (openState.set(t.id, v), setOpenState(v), v || setPicked(null))
  const [panel, setPanel] = useState<'menu' | 'fields' | null>(t.fields.length ? null : 'fields')
  const graphField = t.fields.find((f) => f.id === t.graph.field) ?? null
  const points = graphField ? series(all, graphField, t.graph.how) : []
  const head = todays && (todays.sets.length || todays.done) ? todays : latest

  if (!open)
    return (
      <button className="tk-card tk-closed" {...tap(() => setOpen(true))} aria-expanded={false}>
        <ChevronRight size={16} className="tk-chev" />
        <span className="tk-closed-text">
          <span className="tk-name">
            {t.name || 'Untitled tracker'}
            {todays?.done && <Check size={14} className="tk-done-mark" aria-label="Done today" />}
          </span>
          <span className="tk-last">{head ? `${sessionDayLabel(head.day, today)} · ${sessionSummary(head, t.fields, t.graph.field) || 'no sets'}` : 'Not logged yet – tap to start'}</span>
        </span>
        {points.length > 1 && <Spark points={points} />}
      </button>
    )

  const newSet = () => {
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
    <div className="tk-card tk-open">
      <div className="tk-head">
        <button className="tk-icon" aria-label="Fold" title="Fold" {...tap(() => setOpen(false))}>
          <ChevronDown size={16} />
        </button>
        <NameInput value={t.name} onSave={(name) => updateTracker(ws, t.id, { name })} />
        <button className={`tk-icon${panel ? ' on' : ''}`} aria-label="Tracker menu" title="Fields, graph, move…" {...tap(() => setPanel((p) => (p ? null : 'menu')))}>
          <MoreHorizontal size={16} />
        </button>
      </div>

      {panel === 'menu' && <Menu t={t} noteTools={noteTools} editFields={() => setPanel('fields')} close={() => setPanel(null)} />}
      {panel === 'fields' && <Fields t={t} done={() => setPanel(null)} />}

      {graphField && points.length > 0 && <Graph t={t} field={graphField} points={points} />}

      {t.fields.length > 0 && (
        <>
          <div className="tk-today">
            <div className="tk-day">
              <span>
                <label className="tk-daypick" title="Log another day (one you forgot)">
                  <strong>{sessionDayLabel(day, today)}</strong>
                  <ChevronDown size={13} aria-hidden />
                  <input
                    type="date"
                    aria-label="Day to log"
                    value={day}
                    max={today}
                    onChange={(e) => setPicked(/^\d{4}-\d{2}-\d{2}$/.test(e.target.value) && e.target.value < today ? e.target.value : null)}
                  />
                </label>
                {current?.done && <span className="tk-muted"> · done ✓</span>}
              </span>
              {day !== today && (
                <button className="tk-link" {...tap(() => setPicked(null))}>
                  Back to today
                </button>
              )}
            </div>
            {current && current.sets.length > 0 && <SetGrid fields={t.fields} sets={current.sets} hints={last?.sets ?? []} trackerId={t.id} />}
            <div className="tk-tools">
              <button className="tk-primary" {...tap(newSet)}>
                <Plus size={15} /> Set
              </button>
              {current && current.sets.length > 0 && !current.done && (
                <button {...tap(markDone)}>
                  <Check size={15} /> Done
                </button>
              )}
              {!current?.sets.length && !current?.done && last && <span className="tk-muted tk-lasttime">{day === today ? 'Last time' : 'Before that'}: {sessionSummary(last, t.fields, t.graph.field)}</span>}
            </div>
          </div>
          {earlier.length > 0 && <History fields={t.fields} earlier={earlier} today={today} trackerId={t.id} graphField={t.graph.field} />}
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
    const v = { ...set.v }
    if (value === null || value === false) delete v[fid]
    else v[fid] = value
    updateSet(workspaceDoc, trackerId, set.id, v)
  }
  return (
    <>
      <span className="tk-n">{n}</span>
      {fields.map((f) =>
        f.kind === 'check' ? (
          <button key={f.id} className={`tk-check${set.v[f.id] === true ? ' on' : ''}`} aria-label={`${f.name}, set ${n}`} aria-pressed={set.v[f.id] === true} {...tap(() => save(f.id, set.v[f.id] !== true))}>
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
        {...tap(() => {
          deleteSet(workspaceDoc, trackerId, set.id)
          showToast(`Set ${n} deleted`, () => addSet(workspaceDoc, trackerId, set.v, { day: set.day, now: set.t }))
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
  return (
    <input
      className="tk-cell"
      value={v}
      inputMode={kind === 'number' ? 'decimal' : 'text'}
      enterKeyHint="next"
      placeholder={hint !== undefined ? formatValue(kind, hint) : kind === 'time' ? 'm:ss' : ''}
      aria-label={label}
      onFocus={(e) => e.currentTarget.select()}
      onChange={(e) => setV(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.preventDefault(), commit(), next(e.currentTarget))
        if (e.key === 'Escape') (setV(shown), e.currentTarget.blur())
      }}
    />
  )
}

/** Earlier sessions, newest first, in a short scrolling area; tap one to change it. */
function History({ fields, earlier, today, trackerId, graphField }: { fields: TrackerField[]; earlier: Session[]; today: string; trackerId: string; graphField: string | null }) {
  const [editing, setEditing] = useState<string | null>(null)
  return (
    <div className="tk-scroll" aria-label="Earlier sessions">
      {earlier.map((s, i) => (
        <div key={s.day} className="tk-session">
          <div className="tk-day">
            <span>
              <strong>{sessionDayLabel(s.day, today)}</strong>
              <span className="tk-muted"> · {sessionSummary(s, fields, graphField) || 'no sets'}</span>
            </span>
            <button className={`tk-icon${editing === s.day ? ' on' : ''}`} aria-label={editing === s.day ? 'Stop changing' : `Change ${s.day}`} title={editing === s.day ? 'Done' : 'Change these sets'} {...tap(() => setEditing((d) => (d === s.day ? null : s.day)))}>
              {editing === s.day ? <Check size={14} /> : <Pencil size={14} />}
            </button>
          </div>
          {editing === s.day ? (
            <SetGrid fields={fields} sets={s.sets} hints={earlier[i + 1]?.sets ?? []} trackerId={trackerId} />
          ) : (
            s.sets.length > 0 && (
              <div className="tk-chips">
                {s.sets.map((x) => (
                  <span key={x.id} className="tk-chip">
                    {setText(x, fields) || '–'}
                  </span>
                ))}
              </div>
            )
          )}
        </div>
      ))}
    </div>
  )
}

// --- graphs ------------------------------------------------------------------------

function path(points: { value: number }[], w: number, h: number, pad: number) {
  const vs = points.map((p) => p.value)
  const lo = Math.min(...vs)
  const hi = Math.max(...vs)
  const span = hi - lo || 1
  const x = (i: number) => pad + (points.length === 1 ? (w - 2 * pad) / 2 : (i * (w - 2 * pad)) / (points.length - 1))
  const y = (v: number) => (hi === lo ? h / 2 : pad + (1 - (v - lo) / span) * (h - 2 * pad))
  return { d: points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.value).toFixed(1)}`).join(''), x, y, lo, hi }
}

/** The small graph on a folded tracker: the last 20 sessions. */
function Spark({ points }: { points: { value: number }[] }) {
  const pts = points.slice(-20)
  const { d, x, y } = path(pts, 72, 24, 3)
  const up = pts.at(-1)!.value >= pts[0].value
  return (
    <svg className={`tk-spark${up ? ' up' : ' down'}`} width="72" height="24" viewBox="0 0 72 24" aria-hidden="true">
      <path d={d} fill="none" strokeWidth="1.6" strokeLinejoin="round" strokeLinecap="round" />
      <circle cx={x(pts.length - 1)} cy={y(pts.at(-1)!.value)} r="2.2" />
    </svg>
  )
}

function Graph({ t, field, points }: { t: TrackerData; field: TrackerField; points: { day: string; value: number }[] }) {
  const [sel, setSel] = useState<number | null>(null)
  const pts = points.slice(-40)
  const W = 320
  const H = 84
  const { d, x, y, lo, hi } = path(pts, W, H, 8)
  const fmt = (v: number) => (field.kind === 'time' ? formatValue('time', v) : formatValue('number', v)) + (field.unit && field.kind !== 'time' ? ` ${field.unit}` : '')
  const shown = sel !== null ? pts[sel] : pts.at(-1)!
  const graphable = t.fields.filter((f) => numeric(f) || f.kind === 'check')
  const hows: GraphHow[] = field.kind === 'check' ? [] : ['top', 'total', 'avg']
  return (
    <div className="tk-graph">
      <div className="tk-graph-head">
        <select value={field.id} aria-label="Graph which field" onChange={(e) => updateTracker(workspaceDoc, t.id, { graph: { ...t.graph, field: e.target.value } })}>
          {graphable.map((f) => (
            <option key={f.id} value={f.id}>
              {f.name || 'Field'}
            </option>
          ))}
        </select>
        {hows.length > 0 && (
          <select value={t.graph.how} aria-label="Per session" onChange={(e) => updateTracker(workspaceDoc, t.id, { graph: { ...t.graph, how: e.target.value as GraphHow } })}>
            {hows.map((h) => (
              <option key={h} value={h}>
                {HOW_LABEL[h]} per session
              </option>
            ))}
          </select>
        )}
        <span className="tk-graph-val">
          {fmt(shown.value)} <small>{sessionDayLabel(shown.day)}</small>
        </span>
      </div>
      <svg className="tk-chart" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" onPointerLeave={() => setSel(null)}>
        {pts.length > 1 && <path d={d} fill="none" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />}
        {pts.map((p, i) => (
          <circle key={p.day} cx={x(i)} cy={y(p.value)} r={i === sel ? 4.5 : 3} className={i === sel ? 'sel' : ''} onPointerEnter={() => setSel(i)} onPointerDown={() => setSel(i)} />
        ))}
      </svg>
      <div className="tk-graph-foot tk-muted">
        <span>{sessionDayLabel(pts[0].day)}</span>
        <span>
          {fmt(lo)} – {fmt(hi)} · {points.length} session{points.length === 1 ? '' : 's'}
        </span>
      </div>
    </div>
  )
}

// --- menu and fields -----------------------------------------------------------------

function Menu({ t, noteTools, editFields, close }: { t: TrackerData; noteTools: NoteTools | null; editFields: () => void; close: () => void }) {
  const run = (f: () => void) => () => (f(), close())
  return (
    <div className="tk-menu">
      <button {...tap(editFields)}>
        <Pencil size={14} /> Fields
      </button>
      {noteTools && (
        <>
          <button title="Move up in the note" {...tap(noteTools.up)}>
            <ArrowUp size={14} /> Up
          </button>
          <button title="Move down in the note" {...tap(noteTools.down)}>
            <ArrowDown size={14} /> Down
          </button>
          {noteTools.copy && (
            <button title="Paste it in another note: the same tracker shows there too" {...tap(run(noteTools.copy))}>
              <Copy size={14} /> Copy
            </button>
          )}
          {noteTools.cut && (
            <button title="To move it to another note" {...tap(run(noteTools.cut))}>
              <Scissors size={14} /> Cut
            </button>
          )}
          <button title="Take it out of this note (its history is kept)" {...tap(noteTools.remove)}>
            <X size={14} /> Remove from note
          </button>
        </>
      )}
      <button
        className="tk-danger"
        title="Delete the tracker and its history from every note"
        {...tap(() => {
          if (!window.confirm(`Delete the tracker “${t.name || 'Untitled'}” and its history? It disappears from every note it's in (you can restore it from any of them).`)) return
          updateTracker(workspaceDoc, t.id, { trashedAt: Date.now() })
        })}
      >
        <Trash2 size={14} /> Delete tracker
      </button>
    </div>
  )
}

const KINDS: [FieldKind, string][] = [
  ['number', 'Number'],
  ['time', 'Time'],
  ['check', '✓'],
  ['text', 'Text'],
]

function Fields({ t, done }: { t: TrackerData; done: () => void }) {
  const save = (fields: TrackerField[]) => updateTracker(workspaceDoc, t.id, { fields })
  const change = (id: string, patch: Partial<TrackerField>) => save(t.fields.map((f) => (f.id === id ? { ...f, ...patch } : f)))
  const have = new Set(t.fields.map((f) => f.name.toLowerCase()))
  return (
    <div className="tk-fields">
      <p className="tk-muted">What each set records. Removing a field hides it; what was logged in it is kept.</p>
      {t.fields.map((f) => (
        <div key={f.id} className="tk-field">
          <FieldText value={f.name} placeholder="Name" label="Field name" onSave={(name) => change(f.id, { name })} />
          <FieldText value={f.unit ?? ''} placeholder="Unit" label="Unit" small onSave={(unit) => change(f.id, { unit: unit || undefined })} />
          <select value={f.kind} aria-label="Kind" onChange={(e) => change(f.id, { kind: e.target.value as FieldKind })}>
            {KINDS.map(([k, l]) => (
              <option key={k} value={k}>
                {l}
              </option>
            ))}
          </select>
          <button className="tk-icon" aria-label={`Remove ${f.name}`} title="Remove field" {...tap(() => save(t.fields.filter((x) => x.id !== f.id)))}>
            <Trash2 size={14} />
          </button>
        </div>
      ))}
      {t.fields.length < 8 && (
        <div className="tk-chips">
          {FIELD_CHOICES.filter((c) => !have.has(c.name.toLowerCase())).map((c) => (
            <button key={c.name} className="tk-add" {...tap(() => save([...t.fields, { ...c, id: newId() }]))}>
              <Plus size={13} /> {c.name}
            </button>
          ))}
          <button className="tk-add" {...tap(() => save([...t.fields, { id: newId(), name: '', kind: 'number' }]))}>
            <Plus size={13} /> Other
          </button>
        </div>
      )}
      {t.fields.length > 0 && (
        <div className="tk-tools">
          <button className="tk-primary" {...tap(done)}>
            <Check size={14} /> Done
          </button>
        </div>
      )}
    </div>
  )
}

function FieldText({ value, placeholder, label, small, onSave }: { value: string; placeholder: string; label: string; small?: boolean; onSave: (v: string) => void }) {
  const [v, setV] = useState(value)
  useEffect(() => setV(value), [value])
  return <input className={small ? 'tk-unit' : ''} value={v} placeholder={placeholder} aria-label={label} onChange={(e) => setV(e.target.value)} onBlur={() => v.trim() !== value && onSave(v.trim())} />
}

// --- new or existing ---------------------------------------------------------------

/** A new tracker (name and kind of fields) or one you already have (searched by name). */
function Choose({ pick, cancel }: { pick: (id: string, name: string) => void; cancel: () => void }) {
  const ver = useTrackersVersion()
  const [q, setQ] = useState('')
  const [preset, setPreset] = useState(PRESETS[0].key)
  const mine = useMemo(() => {
    const out = listTrackers(workspaceDoc)
      .filter((t) => !t.trashedAt)
      .map((t) => ({ t, live: readLive(t.id)! }))
    return out.sort((a, b) => b.live.lastT - a.live.lastT || a.t.name.localeCompare(b.t.name))
  }, [ver])
  const found = q.trim() ? mine.filter(({ t }) => t.name.toLowerCase().includes(q.trim().toLowerCase())) : mine
  const exact = mine.find(({ t }) => t.name.trim().toLowerCase() === q.trim().toLowerCase())
  const make = () => {
    const name = q.trim()
    if (!name) return
    const fields = withIds(PRESETS.find((p) => p.key === preset)!.fields)
    const id = createTracker(workspaceDoc, { name, fields })
    openState.set(id, true)
    pick(id, name)
  }
  return (
    <div className="tk-choose">
      <div className="tk-head">
        <TrendingUp size={16} />
        <strong>Tracker</strong>
        <span className="tk-muted">– sets, runs, sleep, habits…</span>
        <span style={{ flex: 1 }} />
        <button className="tk-icon" aria-label="Cancel" title="Cancel" {...tap(cancel)}>
          <X size={14} />
        </button>
      </div>
      <div className="tk-search">
        <Search size={15} />
        <input
          autoFocus
          value={q}
          placeholder={mine.length ? 'Find one, or name a new one' : 'Name it (e.g. Bench press, Sleep, Reading)'}
          aria-label="Tracker name"
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== 'Enter') return
            e.preventDefault()
            if (exact) pick(exact.t.id, exact.t.name)
            else make()
          }}
        />
      </div>
      {q.trim() && !exact && (
        <div className="tk-new">
          <span className="tk-muted">New “{q.trim()}”, recording:</span>
          <div className="tk-chips" role="radiogroup" aria-label="What it records">
            {PRESETS.map((p) => (
              <button key={p.key} role="radio" aria-checked={preset === p.key} className={`tk-add${preset === p.key ? ' on' : ''}`} {...tap(() => setPreset(p.key))}>
                {p.label}
              </button>
            ))}
          </div>
          <span className="tk-muted">You can change the fields any time.</span>
          <div className="tk-tools">
            <button className="tk-primary" {...tap(make)}>
              <Plus size={14} /> Make “{q.trim()}”
            </button>
          </div>
        </div>
      )}
      {found.length > 0 && (
        <div className="tk-list">
          {!q.trim() && <span className="tk-muted">Your trackers – the same one can be in several notes, with one history:</span>}
          {found.slice(0, 30).map(({ t, live }) => {
            const last = live.all[0]
            return (
              <button key={t.id} className="tk-pick" {...tap(() => pick(t.id, t.name))}>
                <span className="tk-name">{t.name || 'Untitled'}</span>
                <span className="tk-muted">{last ? `${sessionDayLabel(last.day)} · ${sessionSummary(last, t.fields, t.graph.field) || 'done'}` : 'not logged yet'}</span>
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}
