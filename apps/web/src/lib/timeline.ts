import type { Card } from './boardCards'

/** Where things go on the timeline (components/Timeline.tsx). Days are whole numbers since 1970, so no clock change matters. */
export const dayOf = (iso: string): number => Math.round(Date.parse(`${iso}T00:00:00Z`) / 86_400_000)
export const isoOf = (day: number): string => new Date(day * 86_400_000).toISOString().slice(0, 10)

/** The first and last day of a bar; `open`: the end it has no date for (it's one day long then). */
export interface Span {
  from: number
  to: number
  open?: 'from' | 'to'
}

/** A to-do's bar, or null without dates. A due date moved to before the start counts, and the start doesn't. */
export function spanOf(c: Pick<Card, 'start' | 'due'>): Span | null {
  if (c.due) {
    const to = dayOf(c.due)
    return c.start ? { from: Math.min(dayOf(c.start), to), to } : { from: to, to, open: 'from' }
  }
  if (!c.start) return null
  const from = dayOf(c.start)
  return { from, to: from, open: 'to' }
}

export type DragMode = 'move' | 'from' | 'to'

/** With one date only, dragging the end that has it moves the bar; dragging the other end gives it that date. */
const modeFor = (s: Span, mode: DragMode): DragMode => (s.open && mode !== s.open ? 'move' : mode)

/** A bar dragged by some days, as a whole or by one end: its new span. An end stops at the other one. */
export function draggedSpan(s: Span, dragged: DragMode, days: number): Span {
  const mode = modeFor(s, dragged)
  if (mode === 'move') return { ...s, from: s.from + days, to: s.to + days }
  return mode === 'from' ? { from: Math.min(s.from + days, s.to), to: s.to } : { from: s.from, to: Math.max(s.to + days, s.from) }
}

/**
 * The dates that go with a dragged bar: an end it has no date for only gets one when that end was dragged. `start`: the
 * one it has; if that's past its due date (moved in the note), it becomes where the bar starts.
 */
export function draggedDates(s: Span, dragged: DragMode, days: number, start?: string): { start?: string; due?: string } {
  const mode = modeFor(s, dragged)
  const to = draggedSpan(s, mode, days)
  return {
    ...((mode === 'move' && s.open !== 'from') || mode === 'from' || (start && dayOf(start) > s.to) ? { start: isoOf(to.from) } : {}),
    ...((mode === 'move' && s.open !== 'to') || mode === 'to' ? { due: isoOf(to.to) } : {}),
  }
}

/** Starts before something it comes after is finished: the plan can't work as it is. */
export const tooEarly = (s: Span, before: Span, beforeDone: boolean): boolean => !beforeDone && s.from < before.to

/** The widest the chart gets: a date far away (a typo in the year) would make it endless. */
const MAX_WIDTH = 20_000

/** The days shown: all bars and today, with some room; at least `width` pixels, and no more than a browser can take. */
export function rangeOf(spans: Span[], today: number, px: number, width: number): { from: number; to: number } {
  const most = Math.floor(MAX_WIDTH / px)
  const room = Math.max(7, Math.ceil(80 / px))
  const from = Math.max(today - Math.floor(most / 3), Math.min(today, ...spans.map((s) => s.from)) - room)
  const to = Math.min(from + most, Math.max(today, ...spans.map((s) => s.to)) + room * 2)
  return { from, to: Math.max(to, from + Math.ceil(width / px)) }
}

/** The first of each month in the range (and its first day), with how many days of it are shown. */
export function monthsIn(from: number, to: number): { day: number; days: number; label: string }[] {
  const out: { day: number; days: number; label: string }[] = []
  for (let day = from; day <= to; ) {
    const d = new Date(day * 86_400_000)
    const next = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1) / 86_400_000
    out.push({ day, days: Math.min(next, to + 1) - day, label: d.toLocaleDateString(undefined, { month: 'short', year: 'numeric', timeZone: 'UTC' }) })
    day = next
  }
  return out
}

/** 0: Monday … 6: Sunday */
export const weekday = (day: number): number => (((day + 3) % 7) + 7) % 7

/** An arrow from the end of one bar to the start of another, with corners: straight on when there's room, else around. */
export function arrowPath(x1: number, y1: number, x2: number, y2: number, row: number): string {
  const out = x1 + 7
  if (x2 >= x1 + 14) return `M${x1} ${y1}H${out}V${y2}H${x2}`
  const between = y1 + (y2 > y1 ? row / 2 : -row / 2)
  return `M${x1} ${y1}H${out}V${between}H${x2 - 9}V${y2}H${x2}`
}
