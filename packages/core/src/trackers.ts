import * as Y from 'yjs'
import { newId } from './ids'
import { dayKey } from './putAway'

/**
 * Trackers (web: editor/tracker.tsx)
 * ==================================
 *
 * A tracker keeps a history of anything you log again and again: sets at the
 * gym (weight × reps), a run (time, miles, heart rate), hours of sleep, a ✓
 * for brushing teeth. You pick its fields.
 *
 * A tracker is stored once, in the workspace document (`trackers` map), so it
 * syncs and works offline like the folder list. A note only holds a `tracker`
 * block that shows it (its `trackerId`), so the same tracker can sit in
 * "Monday" and "Thursday" with one shared history. Removing the block from a
 * note never deletes the history; deleting is done in the tracker's menu
 * (and can be undone: it's only marked trashed).
 *
 * Each tracker is a Y.Map: plain fields (name, fields, graph…) plus two
 * nested maps, `sets` (set id → one logged line) and `done` (day → when it
 * was marked done). Every set is its own key, so sets added on two devices
 * merge instead of one list overwriting the other. A day's note ("assisted
 * today") is a key of the tracker itself, `note:<day>`: a nested map made
 * later, on two devices at once, would lose one of them.
 */

export type FieldKind = 'number' | 'time' | 'check' | 'text'

export interface TrackerField {
  id: string
  name: string
  /** lb, kg, mi, bpm… (shown after the value) */
  unit?: string
  kind: FieldKind
}

export type TrackerValue = number | string | boolean

export interface TrackerSet {
  id: string
  /** the day it was logged, local time: YYYY-MM-DD */
  day: string
  /** when it was added (ms): orders the sets of a day */
  t: number
  /** field id → value (time in seconds) */
  v: Record<string, TrackerValue>
}

/** How a session becomes one point of the graph. */
export type GraphHow = 'top' | 'total' | 'avg'

export interface TrackerGraph {
  field: string | null
  how: GraphHow
  /** a second field drawn beside it (reps beside weight); null: none */
  also: string | null
}

export interface TrackerData {
  id: string
  name: string
  /** what it's for, the goal ("3 sets of 8–10 reps"), how to do it… */
  description: string
  /** what sort it is (Legs, Cardio, Habits…), to find it among many; '' for none */
  category: string
  fields: TrackerField[]
  graph: TrackerGraph
  createdAt: number
  trashedAt: number | null
}

export interface Session {
  day: string
  sets: TrackerSet[]
  /** marked done that day */
  done: boolean
  /** what you wrote about that day ("assisted today"); '' for nothing */
  note: string
}

export const MAX_FIELDS = 8
const MAX_TEXT = 500
export const MAX_DESCRIPTION = 2000
export const MAX_DAY_NOTE = 1000
const MAX_CATEGORY = 40
const cleanCategory = (c: string) => c.replace(/\s+/g, ' ').trim().slice(0, MAX_CATEGORY).trim()

export function getTrackers(ws: Y.Doc): Y.Map<Y.Map<unknown>> {
  return ws.getMap<Y.Map<unknown>>('trackers')
}

const asKind = (k: unknown): FieldKind => (k === 'time' || k === 'check' || k === 'text' ? k : 'number')

export function readFields(raw: unknown): TrackerField[] {
  if (!Array.isArray(raw)) return []
  const out: TrackerField[] = []
  for (const f of raw) {
    if (!f || typeof f !== 'object') continue
    const o = f as Record<string, unknown>
    if (typeof o.id !== 'string' || !o.id) continue
    const field: TrackerField = { id: o.id, name: typeof o.name === 'string' ? o.name : '', kind: asKind(o.kind) }
    if (typeof o.unit === 'string' && o.unit) field.unit = o.unit
    out.push(field)
  }
  return out.slice(0, MAX_FIELDS)
}

export function readTracker(m: Y.Map<unknown>): TrackerData {
  const fields = readFields(m.get('fields'))
  const d = m.get('description')
  const c = m.get('category')
  return {
    id: m.get('id') as string,
    name: (m.get('name') as string) ?? '',
    description: typeof d === 'string' ? d : '',
    category: typeof c === 'string' ? c : '',
    fields,
    graph: readGraph(m.get('graph'), fields),
    createdAt: (m.get('createdAt') as number) ?? 0,
    trashedAt: (m.get('trashedAt') as number | null) ?? null,
  }
}

/** The field a new tracker graphs: the first number (or time) field. */
export function defaultGraphField(fields: TrackerField[]): string | null {
  return (fields.find((f) => f.kind === 'number') ?? fields.find((f) => f.kind === 'time'))?.id ?? null
}

/** The field drawn beside it unless chosen otherwise: the next number or time field (reps, beside weight). */
export function defaultAlsoField(fields: TrackerField[], field: string | null): string | null {
  return fields.find((f) => f.id !== field && (f.kind === 'number' || f.kind === 'time'))?.id ?? null
}

/** A tracker's graph settings, checked against its fields (`also` missing: the default; '' or gone: none). */
export function readGraph(raw: unknown, fields: TrackerField[]): TrackerGraph {
  const g = (raw ?? {}) as { field?: unknown; how?: unknown; also?: unknown }
  const field = typeof g.field === 'string' && fields.some((f) => f.id === g.field) ? g.field : defaultGraphField(fields)
  const ok = (id: unknown) => typeof id === 'string' && id !== field && fields.some((f) => f.id === id && (f.kind === 'number' || f.kind === 'time'))
  return {
    field,
    how: g.how === 'total' || g.how === 'avg' ? g.how : 'top',
    also: g.also === undefined ? defaultAlsoField(fields, field) : ok(g.also) ? (g.also as string) : null,
  }
}

/** For storing: `also` as chosen ('' for "none", so the default doesn't come back). */
export const graphToStore = (g: TrackerGraph) => ({ field: g.field, how: g.how, also: g.also ?? '' })

export function listTrackers(ws: Y.Doc): TrackerData[] {
  const out: TrackerData[] = []
  getTrackers(ws).forEach((m) => out.push(readTracker(m)))
  return out
}

/** The categories in use, A–Z, with how many trackers each has ("legs" and "Legs" are one). */
export function trackerCategories(list: TrackerData[]): { name: string; count: number }[] {
  const by = new Map<string, { name: string; count: number }>()
  for (const { category } of list) {
    if (!category) continue
    const c = by.get(category.toLowerCase())
    if (c) c.count++
    else by.set(category.toLowerCase(), { name: category, count: 1 })
  }
  return [...by.values()].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }))
}

/** Offered besides your own, until you have some. */
export const CATEGORY_IDEAS = ['Chest', 'Back', 'Shoulders', 'Arms', 'Legs', 'Core', 'Cardio', 'Habits']

/** Does a tracker match what was typed? Every word has to be in its name or category, in any order. */
export function trackerMatches(t: Pick<TrackerData, 'name' | 'category'>, q: string): boolean {
  const text = `${t.name} ${t.category}`.toLowerCase()
  return q.toLowerCase().split(/\s+/).every((w) => text.includes(w))
}

/** Ready-made sets of fields to start a tracker with. */
export const PRESETS: { key: string; label: string; fields: Omit<TrackerField, 'id'>[] }[] = [
  { key: 'lift', label: 'Weight × reps', fields: [{ name: 'Weight', unit: 'lb', kind: 'number' }, { name: 'Reps', kind: 'number' }] },
  { key: 'cardio', label: 'Time, distance, heart rate', fields: [{ name: 'Time', kind: 'time' }, { name: 'Distance', unit: 'mi', kind: 'number' }, { name: 'Heart rate', unit: 'bpm', kind: 'number' }] },
  { key: 'amount', label: 'An amount (hours, pages…)', fields: [{ name: 'Amount', kind: 'number' }] },
  { key: 'habit', label: 'Done ✓', fields: [{ name: 'Done', kind: 'check' }] },
]

/** Fields you can add with one tap. */
export const FIELD_CHOICES: Omit<TrackerField, 'id'>[] = [
  { name: 'Weight', unit: 'lb', kind: 'number' },
  { name: 'Reps', kind: 'number' },
  { name: 'Time', kind: 'time' },
  { name: 'Distance', unit: 'mi', kind: 'number' },
  { name: 'Heart rate', unit: 'bpm', kind: 'number' },
  { name: 'Intensity', kind: 'number' },
  { name: 'Hours', kind: 'number' },
  { name: 'Done', kind: 'check' },
  { name: 'Note', kind: 'text' },
]

export const withIds = (fields: Omit<TrackerField, 'id'>[]): TrackerField[] => fields.map((f) => ({ ...f, id: newId() }))

export function createTracker(ws: Y.Doc, opts: { name: string; fields: TrackerField[]; description?: string; category?: string; id?: string; now?: number }): string {
  const id = opts.id ?? newId()
  ws.transact(() => {
    const m = new Y.Map<unknown>()
    m.set('id', id)
    m.set('name', opts.name.trim().slice(0, 120))
    if (opts.description?.trim()) m.set('description', opts.description.trim().slice(0, MAX_DESCRIPTION))
    if (cleanCategory(opts.category ?? '')) m.set('category', cleanCategory(opts.category!))
    m.set('fields', opts.fields.slice(0, MAX_FIELDS))
    m.set('graph', { field: defaultGraphField(opts.fields), how: 'top' })
    m.set('createdAt', opts.now ?? Date.now())
    m.set('trashedAt', null)
    m.set('sets', new Y.Map())
    m.set('done', new Y.Map())
    getTrackers(ws).set(id, m)
  })
  return id
}

export function updateTracker(ws: Y.Doc, id: string, patch: Partial<Pick<TrackerData, 'name' | 'description' | 'category' | 'fields' | 'graph' | 'trashedAt'>>) {
  const m = getTrackers(ws).get(id)
  if (!m) return
  ws.transact(() => {
    if (patch.name !== undefined) m.set('name', patch.name.slice(0, 120))
    if (patch.description !== undefined) m.set('description', patch.description.trim().slice(0, MAX_DESCRIPTION))
    if (patch.category !== undefined) m.set('category', cleanCategory(patch.category))
    if (patch.fields !== undefined) m.set('fields', patch.fields.slice(0, MAX_FIELDS))
    if (patch.graph !== undefined) m.set('graph', graphToStore(patch.graph))
    if (patch.trashedAt !== undefined) m.set('trashedAt', patch.trashedAt)
  })
}

/** A nested map of a tracker, made if a (very old or broken) tracker lacks it. */
function nested(m: Y.Map<unknown>, key: 'sets' | 'done'): Y.Map<unknown> {
  let n = m.get(key)
  if (!(n instanceof Y.Map)) m.set(key, (n = new Y.Map()))
  return n as Y.Map<unknown>
}

function readSet(raw: unknown, id: string): TrackerSet | null {
  if (!raw || typeof raw !== 'object') return null
  const o = raw as Record<string, unknown>
  if (typeof o.day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.day)) return null
  const v: Record<string, TrackerValue> = {}
  if (o.v && typeof o.v === 'object') {
    for (const [k, x] of Object.entries(o.v as Record<string, unknown>)) {
      if (typeof x === 'number' && Number.isFinite(x)) v[k] = x
      else if (typeof x === 'boolean' || typeof x === 'string') v[k] = x
    }
  }
  return { id, day: o.day, t: typeof o.t === 'number' ? o.t : 0, v }
}

/** Every set of a tracker, oldest first. */
export function trackerSets(ws: Y.Doc, id: string): TrackerSet[] {
  const m = getTrackers(ws).get(id)
  if (!m) return []
  const out: TrackerSet[] = []
  const sets = m.get('sets')
  if (sets instanceof Y.Map) sets.forEach((raw, sid) => {
    const s = readSet(raw, sid)
    if (s) out.push(s)
  })
  return out.sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : a.t - b.t || (a.id < b.id ? -1 : 1)))
}

/** The days a tracker was marked done. */
export function trackerDone(ws: Y.Doc, id: string): Set<string> {
  const m = getTrackers(ws).get(id)
  const done = m?.get('done')
  const out = new Set<string>()
  if (done instanceof Y.Map) done.forEach((_, day) => out.add(day))
  return out
}

/** Add a set (today, unless `day` says otherwise); returns its id. */
export function addSet(ws: Y.Doc, id: string, v: Record<string, TrackerValue>, opts: { day?: string; now?: number } = {}): string | null {
  const m = getTrackers(ws).get(id)
  if (!m) return null
  const sid = newId()
  const now = opts.now ?? Date.now()
  ws.transact(() => nested(m, 'sets').set(sid, { day: opts.day ?? dayKey(now), t: now, v: clean(v) }))
  return sid
}

export function updateSet(ws: Y.Doc, id: string, setId: string, v: Record<string, TrackerValue>) {
  const sets = getTrackers(ws).get(id)?.get('sets')
  if (!(sets instanceof Y.Map)) return
  const cur = readSet(sets.get(setId), setId)
  if (!cur) return
  ws.transact(() => sets.set(setId, { day: cur.day, t: cur.t, v: clean(v) }))
}

export function deleteSet(ws: Y.Doc, id: string, setId: string) {
  const sets = getTrackers(ws).get(id)?.get('sets')
  if (sets instanceof Y.Map) ws.transact(() => sets.delete(setId))
}

export function setDone(ws: Y.Doc, id: string, day: string, done: boolean, now = Date.now()) {
  const m = getTrackers(ws).get(id)
  if (!m) return
  ws.transact(() => (done ? nested(m, 'done').set(day, now) : nested(m, 'done').delete(day)))
}

const DAY_NOTE = /^note:(\d{4}-\d{2}-\d{2})$/

/** What was written about each day of a tracker (day → note). */
export function trackerNotes(ws: Y.Doc, id: string): Map<string, string> {
  const out = new Map<string, string>()
  getTrackers(ws).get(id)?.forEach((text, key) => {
    const day = DAY_NOTE.exec(key)?.[1]
    if (day && typeof text === 'string' && text.trim()) out.set(day, text)
  })
  return out
}

/** Write about a day of a tracker (nothing: its note goes). */
export function setDayNote(ws: Y.Doc, id: string, day: string, text: string) {
  const m = getTrackers(ws).get(id)
  const key = `note:${day}`
  if (!m || !DAY_NOTE.test(key)) return
  const note = text.trim().slice(0, MAX_DAY_NOTE).trim()
  ws.transact(() => (note ? m.set(key, note) : m.delete(key)))
}

/** Values without the empty ones, text cut to size. */
function clean(v: Record<string, TrackerValue>): Record<string, TrackerValue> {
  const out: Record<string, TrackerValue> = {}
  for (const [k, x] of Object.entries(v)) {
    if (typeof x === 'number' && Number.isFinite(x)) out[k] = x
    else if (x === true) out[k] = true
    else if (typeof x === 'string' && x.trim()) out[k] = x.trim().slice(0, MAX_TEXT)
  }
  return out
}

/** Was anything logged that day? (Not when it only has a note.) */
export const wasLogged = (s: Session) => s.sets.length > 0 || s.done

/** A tracker's history, newest day first. */
export const trackerSessions = (ws: Y.Doc, id: string): Session[] => sessions(trackerSets(ws, id), trackerDone(ws, id), trackerNotes(ws, id))

/** Sets grouped by day, newest day first (a day marked done or with a note, but no sets, is there too). */
export function sessions(sets: TrackerSet[], done: Set<string> = new Set(), notes: Map<string, string> = new Map()): Session[] {
  const by = new Map<string, TrackerSet[]>()
  for (const s of sets) (by.get(s.day) ?? by.set(s.day, []).get(s.day)!).push(s)
  for (const d of [...done, ...notes.keys()]) if (!by.has(d)) by.set(d, [])
  return [...by.entries()]
    .sort((a, b) => (a[0] < b[0] ? 1 : a[0] > b[0] ? -1 : 0))
    .map(([day, ss]) => ({ day, sets: [...ss].sort((a, b) => a.t - b.t), done: done.has(day), note: notes.get(day) ?? '' }))
}

/** One number for a session: its top, total or average value of a field (null: none logged). */
export function sessionValue(s: Session, field: TrackerField, how: GraphHow): number | null {
  if (field.kind === 'check') {
    const n = s.sets.filter((x) => x.v[field.id] === true).length
    return n || (s.done && !s.sets.length ? 1 : null)
  }
  if (field.kind === 'text') return s.sets.length || null
  const xs = s.sets.map((x) => x.v[field.id]).filter((x): x is number => typeof x === 'number')
  if (!xs.length) return null
  if (how === 'total') return xs.reduce((a, b) => a + b, 0)
  if (how === 'avg') return xs.reduce((a, b) => a + b, 0) / xs.length
  return Math.max(...xs)
}

/** The graph: one point per session that logged the field, oldest first (days without one aren't points). */
export function series(all: Session[], field: TrackerField, how: GraphHow): { day: string; value: number }[] {
  const out: { day: string; value: number }[] = []
  for (let i = all.length - 1; i >= 0; i--) {
    const v = sessionValue(all[i], field, how)
    if (v !== null) out.push({ day: all[i].day, value: v })
  }
  return out
}

export interface GraphPoint {
  day: string
  value: number
  /** the second field's value that session (`also`): with "best", from the same set as the best value */
  also: number | null
}

/** The graph with its second line: one point per session that logged the main field, oldest first. */
export function graphPoints(all: Session[], fields: TrackerField[], graph: TrackerGraph): GraphPoint[] {
  const field = fields.find((f) => f.id === graph.field)
  if (!field) return []
  const also = fields.find((f) => f.id === graph.also) ?? null
  const out: GraphPoint[] = []
  for (let i = all.length - 1; i >= 0; i--) {
    const s = all[i]
    const value = sessionValue(s, field, graph.how)
    if (value === null) continue
    let a: number | null = null
    if (also) {
      if (graph.how === 'top' && (field.kind === 'number' || field.kind === 'time')) {
        // the best set's own reps (130 lb × 5), the most of them when the best weight was lifted more than once
        for (const x of s.sets)
          if (x.v[field.id] === value && typeof x.v[also.id] === 'number' && (a === null || (x.v[also.id] as number) > a)) a = x.v[also.id] as number
      } else a = sessionValue(s, also, graph.how)
    }
    out.push({ day: s.day, value, also: a })
  }
  return out
}

/**
 * What was typed in a box, as a value: numbers ("135", "7.5", "1,5"), times
 * ("1:30" is 1 min 30 s, "1:02:03", "45" alone is 45 minutes, "90s", "1h 20m")
 * in seconds. null: nothing (or nothing that makes sense).
 */
export function parseValue(kind: FieldKind, text: string): TrackerValue | null {
  const s = text.trim()
  if (!s) return null
  if (kind === 'text') return s.slice(0, MAX_TEXT)
  if (kind === 'check') return /^(1|y|yes|true|x|✓|✔)$/i.test(s) ? true : null
  if (kind === 'time') {
    const colon = /^(\d+):(\d{1,2})(?::(\d{1,2}))?$/.exec(s)
    if (colon) {
      const [a, b, c] = [Number(colon[1]), Number(colon[2]), colon[3] === undefined ? null : Number(colon[3])]
      return c === null ? a * 60 + b : a * 3600 + b * 60 + c
    }
    const units = /^(?:(\d+(?:[.,]\d+)?)\s*h(?:ours?|rs?)?)?\s*(?:(\d+(?:[.,]\d+)?)\s*m(?:in(?:utes?|s)?)?)?\s*(?:(\d+(?:[.,]\d+)?)\s*s(?:ec(?:onds?|s)?)?)?$/i.exec(s)
    if (units && (units[1] || units[2] || units[3])) {
      const n = (x?: string) => (x ? Number(x.replace(',', '.')) : 0)
      return Math.round(n(units[1]) * 3600 + n(units[2]) * 60 + n(units[3]))
    }
    const mins = Number(s.replace(',', '.'))
    return Number.isFinite(mins) && mins >= 0 ? Math.round(mins * 60) : null
  }
  const n = Number(s.replace(',', '.'))
  return Number.isFinite(n) ? n : null
}

/** A value as it's shown and edited: times as m:ss or h:mm:ss, numbers without trailing zeros. */
export function formatValue(kind: FieldKind, v: TrackerValue | undefined): string {
  if (v === undefined || v === null || v === false) return ''
  if (kind === 'check') return v === true ? '✓' : ''
  if (typeof v !== 'number') return String(v)
  if (kind === 'time') {
    const t = Math.round(v)
    const h = Math.floor(t / 3600)
    const m = Math.floor((t % 3600) / 60)
    const sec = String(t % 60).padStart(2, '0')
    return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`
  }
  return String(Math.round(v * 100) / 100)
}

/** One set in a few characters: "135 lb × 10", "32:10 · 3.1 mi". */
export function setText(s: TrackerSet, fields: TrackerField[]): string {
  const nums = fields.filter((f) => f.kind === 'number' || f.kind === 'time')
  const parts = nums.filter((f) => s.v[f.id] !== undefined).map((f) => formatValue(f.kind, s.v[f.id]) + (f.unit ? ` ${f.unit}` : ''))
  const lift = nums.length === 2 && nums[0].unit && !nums[1].unit && nums[1].kind === 'number'
  const checks = fields.filter((f) => f.kind === 'check' && s.v[f.id] === true).map((f) => `✓ ${f.name}`)
  const text = fields.filter((f) => f.kind === 'text' && s.v[f.id]).map((f) => String(s.v[f.id]))
  return [parts.join(lift ? ' × ' : ' · '), ...checks, ...text].filter(Boolean).join(' · ')
}

/**
 * The best of some sets (at least one): the highest in the graph's field. Sets that tie there (0 lb
 * × 20 and 0 lb × 13) are told apart by the other numbers, in the order of the tracker's fields: more
 * is better, except the time over the same distance.
 */
export function bestSet(sets: TrackerSet[], fields: TrackerField[], graphField: string | null): TrackerSet {
  const nums = fields.filter((f) => f.kind === 'number' || f.kind === 'time')
  const order = [...nums.filter((f) => f.id === graphField), ...nums.filter((f) => f.id !== graphField)]
  const distance = /^(?:mi|miles?|km|kms|kilomet(?:er|re)s?|m|met(?:er|re)s?|yds?|yards?|ft|feet)$/i.test(order[0]?.unit?.trim() ?? '')
  const value = (s: TrackerSet, f: TrackerField) => {
    const v = s.v[f.id]
    if (typeof v !== 'number') return -Infinity
    return distance && f.kind === 'time' ? -v : v
  }
  return sets.reduce((best, s) => {
    const f = order.find((x) => value(s, x) !== value(best, x))
    return f && value(s, f) > value(best, f) ? s : best
  })
}

/** A session in one line: "3 sets · best 135 lb × 10". */
export function sessionSummary(s: Session, fields: TrackerField[], graphField: string | null): string {
  if (!s.sets.length) return s.done ? 'Done' : ''
  const one = setText(bestSet(s.sets, fields, graphField), fields)
  if (s.sets.length === 1) return one
  return `${s.sets.length} sets${one ? ` · best ${one}` : ''}`
}

const oneLine = (text: string) => text.trim().replace(/\s*\n\s*/g, ' / ')

/** All of a session in one line, for Markdown and AI: "135 lb × 10; 135 lb × 8 (note: felt easy)" (its note cut to `noteChars`). */
export function sessionLine(s: Session, fields: TrackerField[], noteChars = MAX_DAY_NOTE * 2): string {
  const sets = s.sets.map((x) => setText(x, fields)).filter(Boolean).join('; ') || (wasLogged(s) ? 'done' : '')
  return [sets, s.note && `(note: ${oneLine(s.note).slice(0, noteChars)})`].filter(Boolean).join(' ')
}

/** "Today", "Yesterday", "Mon 12 Dec", or with the year when it isn't this year. */
export function sessionDayLabel(day: string, today = dayKey(Date.now())): string {
  if (day === today) return 'Today'
  const [y, m, d] = day.split('-').map(Number)
  const date = new Date(y, m - 1, d)
  const t = today.split('-').map(Number)
  const yest = new Date(t[0], t[1] - 1, t[2] - 1)
  if (dayKey(yest.getTime()) === day) return 'Yesterday'
  const opts: Intl.DateTimeFormatOptions = { weekday: 'short', day: 'numeric', month: 'short' }
  if (y !== t[0]) opts.year = 'numeric'
  return date.toLocaleDateString(undefined, opts)
}

/** A tracker as Markdown lines (for search, AI and exports): its newest sessions first. */
export function trackerMarkdown(t: TrackerData, all: Session[], maxSessions = 20): string[] {
  const out = [`📈 **Tracker: ${t.name || 'Untitled'}** (${t.fields.map((f) => f.name + (f.unit ? ` (${f.unit})` : '')).join(', ')})`]
  if (t.category) out.push(`- Category: ${t.category}`)
  if (t.description.trim()) out.push(`- Goal / notes: ${oneLine(t.description)}`)
  // days with only a note come along, but don't take a session's place
  let logged = 0
  let noted = 0
  for (const s of all) {
    if (wasLogged(s) ? ++logged > maxSessions : ++noted > maxSessions) {
      if (wasLogged(s)) break
      continue
    }
    out.push(`- ${s.day}${s.done ? ' ✓' : ''}: ${sessionLine(s, t.fields)}`)
  }
  const earlier = all.filter(wasLogged).length - maxSessions
  if (earlier > 0) out.push(`- … ${earlier} earlier sessions`)
  return out
}

/** Reps above this say little about a one-rep max. */
const MAX_REPS_FOR_1RM = 12

/** The weight and reps fields of a tracker that logs lifts (null: it logs something else). */
function liftFields(fields: TrackerField[]): { weight: TrackerField; reps: TrackerField } | null {
  const weight = fields.find((f) => f.kind === 'number' && /^(?:lbs?|kgs?|pounds?|kilos?)$/i.test(f.unit?.trim() ?? ''))
  const reps = fields.find((f) => f.kind === 'number' && /\breps?\b/i.test(f.name))
  return weight && reps && weight !== reps ? { weight, reps } : null
}

/** The heaviest single lift a tracker's sets point to (Epley: weight × (1 + reps / 30)), and the set it's from. */
export function oneRepMax(sets: TrackerSet[], fields: TrackerField[]): { value: number; unit: string; set: TrackerSet } | null {
  const lift = liftFields(fields)
  if (!lift) return null
  let best: { value: number; unit: string; set: TrackerSet } | null = null
  for (const set of sets) {
    const w = set.v[lift.weight.id]
    const r = set.v[lift.reps.id]
    if (typeof w !== 'number' || typeof r !== 'number' || w <= 0 || r < 1 || r > MAX_REPS_FOR_1RM) continue
    const value = r === 1 ? w : w * (1 + r / 30)
    if (!best || value > best.value) best = { value, unit: lift.weight.unit!, set }
  }
  return best
}

/**
 * A tracker in one line, for an AI with little room: what it is, its latest session, its highest
 * value, how that went over the last sessions, an estimated one-rep max for a lift, and the latest
 * notes about a day. The figures
 * are worked out here, so a small model doesn't have to.
 */
export function trackerSummary(t: TrackerData, days: Session[]): string {
  const all = days.filter(wasLogged)
  const notes = days.filter((s) => s.note).slice(0, 3).map((s) => `${s.day}: ${oneLine(s.note).slice(0, 120)}`)
  const noted = notes.length ? ` | my notes: ${notes.join('; ')}` : ''
  const about = [t.category, t.description.replace(/\s+/g, ' ').trim().slice(0, 100)].filter(Boolean).join('; ')
  const head = `📈 ${t.name || 'Untitled'}${about ? ` (${about})` : ''}`
  if (!all.length) return `${head} – nothing logged yet${noted}`
  const last = all[0]
  const lastSets = last.sets.map((s) => setText(s, t.fields)).filter(Boolean)
  const parts = [
    `${all.length} session${all.length === 1 ? '' : 's'} since ${all[all.length - 1].day}`,
    `latest ${last.day}: ${lastSets.slice(0, 8).join('; ') || 'done'}${lastSets.length > 8 ? '; …' : ''}`,
  ]
  const sets = all.flatMap((s) => s.sets)
  const numeric = (f: TrackerField | undefined): f is TrackerField => Boolean(f && (f.kind === 'number' || f.kind === 'time'))
  const top = (f: TrackerField) => sets.reduce<TrackerSet | null>((a, s) => (typeof s.v[f.id] === 'number' && (!a || (s.v[f.id] as number) > (a.v[f.id] as number)) ? s : a), null)
  let field = t.fields.find((f) => f.id === t.graph.field)
  // a lift without added weight (0 lb × 12): its reps are what changes
  const also = t.fields.find((f) => f.id === t.graph.also)
  if (numeric(field) && numeric(also) && !((top(field)?.v[field.id] as number | undefined) ?? 0)) field = also
  if (numeric(field)) {
    const f = field
    const show = (v: number) => formatValue(f.kind, v) + (f.unit ? ` ${f.unit}` : '')
    // of the sets with that value, the one with the most of the second field (135 lb × 9, not × 7)
    const high = top(f)
    const highest = high && sets.filter((s) => s.v[f.id] === high.v[f.id]).reduce((a, s) => (numeric(also) && Number(s.v[also.id] ?? 0) > Number(a.v[also.id] ?? 0) ? s : a), high)
    if (highest) parts.push(`highest ${f.name.toLowerCase() || 'value'} ${setText(highest, t.fields).slice(0, 120)} on ${highest.day}`)
    const points = series(all, f, t.graph.how).slice(-6)
    const how = t.graph.how === 'total' ? 'total' : t.graph.how === 'avg' ? 'average' : 'highest'
    if (points.length > 1) parts.push(`${how} ${f.name.toLowerCase()} per session, oldest to newest: ${points.map((p) => show(p.value)).join(', ')}`)
  }
  const max = oneRepMax(sets, t.fields)
  if (max) parts.push(`estimated one-rep max ${Math.round(max.value)} ${max.unit} (from ${setText(max.set, t.fields).slice(0, 80)} on ${max.set.day})`)
  return `${head} – ${parts.join(' | ')}${noted}`
}

/** For noteToMarkdown's `trackerLines`: a tracker's history from the workspace (null: not there). */
export function trackerLinesFor(ws: Y.Doc | null | undefined, maxSessions = 20): (id: string) => string[] | null {
  return (id) => {
    const m = ws ? getTrackers(ws).get(id) : undefined
    if (!ws || !m) return null
    const t = readTracker(m)
    const lines = trackerMarkdown(t, trackerSessions(ws, id), maxSessions)
    if (t.trashedAt) lines[0] += ' (deleted)'
    return lines
  }
}

/*
 * Trackers in a backup
 * ====================
 *
 * A tracker's history lives in the workspace, not in its notes, so "Export everything" also writes
 * TRACKERS_FILE (every tracker, every set) and marks each tracker block in the Markdown with
 * `<!-- nodaro:tracker ID -->`. Importing the zip restores the trackers (merged: sets already
 * there are kept, missing ones added) and turns each marked section back into a tracker block.
 */
export const TRACKERS_FILE = '_nodaro/trackers.json'

export interface TrackerExport extends TrackerData {
  sets: TrackerSet[]
  done: string[]
  /** day → what was written about it */
  notes: Record<string, string>
}

export function exportTrackers(ws: Y.Doc): TrackerExport[] {
  return listTrackers(ws).map((t) => ({ ...t, sets: trackerSets(ws, t.id), done: [...trackerDone(ws, t.id)].sort(), notes: Object.fromEntries(trackerNotes(ws, t.id)) }))
}

/** Restores trackers from a backup; returns how many were new or got sets back. */
export function importTrackers(ws: Y.Doc, raw: unknown): number {
  if (!Array.isArray(raw)) return 0
  let changed = 0
  ws.transact(() => {
    for (const x of raw) {
      if (!x || typeof x !== 'object') continue
      const o = x as Record<string, unknown>
      if (typeof o.id !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(o.id)) continue
      let m = getTrackers(ws).get(o.id)
      let touched = false
      if (!m) {
        const fields = readFields(o.fields)
        createTracker(ws, {
          id: o.id,
          name: typeof o.name === 'string' ? o.name : 'Tracker',
          description: typeof o.description === 'string' ? o.description : '',
          category: typeof o.category === 'string' ? o.category : '',
          fields,
          now: typeof o.createdAt === 'number' ? o.createdAt : Date.now(),
        })
        m = getTrackers(ws).get(o.id)!
        if (o.graph && typeof o.graph === 'object') m.set('graph', graphToStore(readGraph(o.graph, fields)))
        if (typeof o.trashedAt === 'number') m.set('trashedAt', o.trashedAt)
        touched = true
      }
      const sets = nested(m, 'sets')
      if (Array.isArray(o.sets))
        for (const s of o.sets) {
          const id = s && typeof s === 'object' ? (s as { id?: unknown }).id : null
          if (typeof id !== 'string' || !id || sets.has(id)) continue
          const set = readSet(s, id)
          if (!set) continue
          sets.set(id, { day: set.day, t: set.t, v: clean(set.v) })
          touched = true
        }
      const done = nested(m, 'done')
      if (Array.isArray(o.done))
        for (const d of o.done)
          if (typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) && !done.has(d)) {
            done.set(d, Date.now())
            touched = true
          }
      if (o.notes && typeof o.notes === 'object')
        for (const [d, text] of Object.entries(o.notes))
          if (typeof text === 'string' && text.trim() && DAY_NOTE.test(`note:${d}`) && !m.has(`note:${d}`)) {
            setDayNote(ws, o.id, d, text)
            touched = true
          }
      if (touched) changed++
    }
  })
  return changed
}

/** For an export's noteToMarkdown: every session, marked so an import can make the block again. */
export function trackerLinesForExport(ws: Y.Doc): (id: string) => string[] | null {
  const lines = trackerLinesFor(ws, Infinity)
  return (id) => {
    const l = lines(id)
    return l ? [`<!-- nodaro:tracker ${id} -->`, ...l] : null
  }
}

/**
 * In an imported note's Markdown: each marked tracker section (the marker, its "📈 Tracker" line and
 * its history lines) → `⟦B<n>⟧`, with a tracker block pushed onto `blocks` (only for trackers there now).
 */
export function trackerBlocksFromMarkdown(md: string, has: (id: string) => string | null, blocks: { type: string; attrs?: Record<string, unknown> }[]): string {
  return md.replace(/^[ \t]*<!-- nodaro:tracker ([A-Za-z0-9_-]{1,64}) -->[ \t]*\r?\n(?:[ \t]*📈[^\n]*(?:\r?\n|$))?(?:[ \t]*- [^\n]*(?:\r?\n|$))*/gm, (all, id: string) => {
    const name = has(id)
    if (name === null) return all
    blocks.push({ type: 'tracker', attrs: { trackerId: id, name } })
    return `\n⟦B${blocks.length - 1}⟧\n\n`
  })
}
