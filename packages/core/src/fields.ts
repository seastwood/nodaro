import type * as Y from 'yjs'
import { FIELDS_FIELD, type FieldDef, type NoteFieldKind, type FieldValue, type FieldValues } from './noteFields'
import { isDay } from './timeline'

/** What the fields of a folder's notes can hold, how it's written, sorted and filtered (see noteFields.ts). */

export const FIELD_KINDS: { kind: NoteFieldKind; label: string }[] = [
  { kind: 'text', label: 'Text' },
  { kind: 'number', label: 'Number' },
  { kind: 'date', label: 'Date' },
  { kind: 'choice', label: 'Choice' },
  { kind: 'check', label: 'Yes or no' },
  { kind: 'rating', label: 'Stars' },
  { kind: 'link', label: 'Link to a note' },
]
export const MAX_FIELDS = 40
export const MAX_CHOICES = 100
const MAX_TEXT = 2000

const isId = (v: unknown): v is string => typeof v === 'string' && /^[\w-]{1,64}$/.test(v) && v !== '__proto__'
const line = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '')

/** A folder's fields, checked and tidied: no empty names, no choice twice. */
export function readFieldDefs(raw: unknown): FieldDef[] {
  const out: FieldDef[] = []
  for (const r of Array.isArray(raw) ? (raw as Partial<FieldDef>[]) : []) {
    if (out.length >= MAX_FIELDS) break
    const name = line(r?.name, 60)
    if (!r || !isId(r.id) || !name || !FIELD_KINDS.some((k) => k.kind === r.kind) || out.some((d) => d.id === r.id)) continue
    const choices = [...new Set((Array.isArray(r.choices) ? r.choices : []).map((c) => line(c, 100)).filter(Boolean))].slice(0, MAX_CHOICES)
    const unit = line(r.unit, 12)
    out.push({ id: r.id, name, kind: r.kind!, ...(r.kind === 'choice' ? { choices } : {}), ...(r.kind === 'number' && unit ? { unit } : {}), ...(r.off === true ? { off: true } : {}) })
  }
  return out
}

/** The value, when it's one this field can have; else undefined (also for none). */
export function fieldValue(def: FieldDef, v: unknown): FieldValue | undefined {
  switch (def.kind) {
    case 'text':
    case 'choice':
      return typeof v === 'string' && v.trim() ? v.slice(0, MAX_TEXT) : undefined
    case 'number':
      return typeof v === 'number' && Number.isFinite(v) ? v : undefined
    case 'rating':
      return typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 5 ? v : undefined
    case 'date':
      return isDay(v) ? v : undefined
    case 'check':
      return typeof v === 'boolean' ? v : undefined
    case 'link': {
      const l = v as { note?: unknown; title?: unknown } | null | undefined
      return l && typeof l === 'object' && isId(l.note) ? { note: l.note, title: line(l.title, 200) } : undefined
    }
  }
}

/** Change one value in a note's document (null: none). */
export function setNoteField(doc: Y.Doc, def: FieldDef, value: FieldValue | null) {
  const m = doc.getMap<FieldValue>(FIELDS_FIELD)
  const v = fieldValue(def, value)
  if (v === undefined) {
    if (m.has(def.id)) m.delete(def.id)
  } else if (JSON.stringify(m.get(def.id)) !== JSON.stringify(v)) m.set(def.id, v)
}

/** A number as typed: "1,250.50", "$20", "12 kg", "3,5". Null when it isn't one. */
export function parseNumber(typed: string, unit = ''): number | null {
  let s = typed.trim()
  if (unit) s = s.replace(unit, '')
  s = s.replace(/[\s$€£¥]/g, '').replace('−', '-')
  // the last of , and . is the decimal sign; a comma alone before three digits is between thousands
  if (s.includes(',') && s.lastIndexOf(',') > s.lastIndexOf('.') && !/^-?\d{1,3}(,\d{3})+$/.test(s)) s = s.replace(/\./g, '').replace(',', '.')
  else s = s.replace(/,/g, '')
  return /^[+-]?(\d+\.?\d*|\.\d+)$/.test(s) ? Number(s) : null
}

/** A value in words, '' for none. */
export function fieldText(def: FieldDef, value: unknown): string {
  const v = fieldValue(def, value)
  if (v === undefined) return ''
  if (typeof v === 'object') return v.title || 'A note'
  if (typeof v === 'boolean') return v ? 'Yes' : 'No'
  if (def.kind === 'rating') return `${v} of 5`
  if (typeof v === 'number') {
    const money = /^\p{Sc}$/u.test(def.unit ?? '')
    const n = v.toLocaleString('en-US', { minimumFractionDigits: money && !Number.isInteger(v) ? 2 : 0, maximumFractionDigits: 10 })
    return !def.unit ? n : money ? `${v < 0 ? '-' : ''}${def.unit}${n.replace('-', '')}` : `${n} ${def.unit}`
  }
  return v
}

/** The ones that are filled in, as "Price: $20". */
export const fieldLines = (defs: FieldDef[], values: FieldValues): string[] =>
  defs.flatMap((d) => {
    const t = fieldText(d, values[d.id])
    return t ? [`${d.name}: ${t.replace(/\s+/g, ' ')}`] : []
  })

/** At the top of a note's Markdown file, as Obsidian and others read it; '' when nothing is filled in. */
export function frontMatter(defs: FieldDef[], values: FieldValues): string {
  const used = new Set<string>()
  const lines = defs.flatMap((d) => {
    const v = fieldValue(d, values[d.id])
    if (v === undefined) return []
    // (a folder and one it's in may each have a "Status")
    let name = d.name
    for (let i = 2; used.has(name.toLowerCase()); i++) name = `${d.name} ${i}`
    used.add(name.toLowerCase())
    const key = /^\p{L}[\p{L}\p{N} _-]*$/u.test(name) && !/^(true|false|yes|no|on|off|null|y|n)$/i.test(name) ? name : JSON.stringify(name)
    return [`${key}: ${typeof v === 'object' ? JSON.stringify(`[[${v.title || 'note'}]]`) : typeof v === 'string' && d.kind !== 'date' ? JSON.stringify(v) : v}`]
  })
  return lines.length ? `---\n${lines.join('\n')}\n---\n\n` : ''
}

// --- the table ---------------------------------------------------------------------

/** What a column shows: words in it, a choice, yes or no, or from–to. Unset parts don't matter. */
export interface FieldFilter {
  has?: string
  /** exactly this choice; '' is: none chosen */
  is?: string
  from?: string
  to?: string
}
export const filterOn = (f: FieldFilter | undefined) => Boolean(f && (f.has?.trim() || f.is !== undefined || f.from || f.to))

export function fieldMatches(def: FieldDef, value: unknown, f: FieldFilter | undefined): boolean {
  if (!f || !filterOn(f)) return true
  const v = fieldValue(def, value)
  if (f.is !== undefined && (def.kind === 'check' ? (v === true ? 'yes' : 'no') : v === undefined ? '' : String(v)) !== f.is) return false
  if (f.has?.trim() && !fieldText(def, v).toLocaleLowerCase().includes(f.has.trim().toLocaleLowerCase())) return false
  for (const [end, sign] of [[f.from, 1], [f.to, -1]] as const) {
    if (!end) continue
    const at = def.kind === 'date' ? end : parseNumber(end, def.unit)
    // (half typed: not a limit yet)
    if (at === null) continue
    if (v === undefined || (sign > 0 ? v < at : v > at)) return false
  }
  return true
}

/** Two values in order; a choice by its place among the choices. Notes without one come last, either way round. */
export function compareFields(def: FieldDef, a: unknown, b: unknown, reverse = false): number {
  const [x, y] = [fieldValue(def, a), fieldValue(def, b)]
  if (x === undefined || y === undefined) return Number(x === undefined) - Number(y === undefined)
  const dir = reverse ? -1 : 1
  if (typeof x === 'number' && typeof y === 'number') return dir * (x - y)
  if (typeof x === 'boolean' && typeof y === 'boolean') return dir * (Number(y) - Number(x))
  if (def.kind === 'choice') {
    const at = (v: unknown) => ((i) => (i < 0 ? Infinity : i))((def.choices ?? []).indexOf(String(v)))
    const [i, j] = [at(x), at(y)]
    if (i !== j) return dir * (i < j ? -1 : 1)
  }
  return dir * fieldText(def, x).localeCompare(fieldText(def, y), undefined, { numeric: true, sensitivity: 'base' })
}
