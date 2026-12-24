import { describe, expect, it } from 'vitest'
import { arrowPath, dayOf, draggedDates, isoOf, monthsIn, rangeOf, spanOf, tooEarly, weekday } from './timeline'

const d = dayOf('2026-03-02') // a Monday

describe('timeline', () => {
  it('makes bars from the dates there are', () => {
    expect(isoOf(d)).toBe('2026-03-02')
    expect(weekday(d)).toBe(0)
    expect(spanOf({})).toBeNull()
    expect(spanOf({ start: '2026-03-02', due: '2026-03-04' })).toEqual({ from: d, to: d + 2 })
    expect(spanOf({ start: '2026-03-02', due: '2026-03-01' })).toEqual({ from: d - 1, to: d - 1 })
    expect(spanOf({ due: '2026-03-02' })).toEqual({ from: d, to: d, open: 'from' })
    expect(spanOf({ start: '2026-03-02' })).toEqual({ from: d, to: d, open: 'to' })
  })

  it('drags a bar, or one end as far as the other', () => {
    const s = { from: d, to: d + 2 }
    expect(draggedDates(s, 'move', 7)).toEqual({ start: '2026-03-09', due: '2026-03-11' })
    expect(draggedDates(s, 'from', 9)).toEqual({ start: '2026-03-04' })
    expect(draggedDates(s, 'to', 1)).toEqual({ due: '2026-03-05' })
    // its due date was moved to before its start
    expect(draggedDates({ from: d, to: d }, 'to', 2, '2026-03-10')).toEqual({ start: '2026-03-02', due: '2026-03-04' })
    const due = { from: d, to: d, open: 'from' as const }
    expect(draggedDates(due, 'move', 1)).toEqual({ due: '2026-03-03' })
    expect(draggedDates(due, 'to', 1)).toEqual({ due: '2026-03-03' })
    expect(draggedDates(due, 'from', -1)).toEqual({ start: '2026-03-01' })
  })

  it('sees what starts before the one it waits for is finished', () => {
    const before = { from: d, to: d + 4 }
    expect(tooEarly({ from: d + 3, to: d + 9 }, before, false)).toBe(true)
    expect(tooEarly({ from: d + 4, to: d + 9 }, before, false)).toBe(false)
    expect(tooEarly({ from: d, to: d + 9 }, before, true)).toBe(false)
  })

  it('fills the window, and stays drawable with a date far away', () => {
    const r = rangeOf([], d, 14, 1400)
    expect((r.to - r.from) * 14).toBeGreaterThanOrEqual(1400)
    const far = rangeOf([{ from: d, to: dayOf('2926-01-01') }], d, 34, 1000)
    expect((far.to - far.from) * 34).toBeLessThanOrEqual(20_000)
    expect(monthsIn(d, d + 40).map((m) => m.days)).toEqual([30, 11])
    expect(arrowPath(0, 10, 100, 50, 40)).toBe('M0 10H7V50H100')
    expect(arrowPath(100, 10, 50, 50, 40)).toBe('M100 10H107V30H41V50H50')
  })
})
