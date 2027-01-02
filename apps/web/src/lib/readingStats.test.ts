import { afterEach, expect, it, vi } from 'vitest'
import * as Y from 'yjs'
import { PageClock, addTime, emptyTime, recordTime, remaining, statsMap } from './readingStats'

afterEach(() => {
  vi.useRealTimers()
})

it('counts settled turns, excluding jumps, idle pages and time spent listening', () => {
  vi.useFakeTimers({ now: 0 })
  const save = vi.fn()
  const clock = new PageClock(save)
  clock.move(0, false)
  vi.advanceTimersByTime(4999)
  clock.move(0.1, true)
  vi.advanceTimersByTime(5000)
  clock.move(0.2, true)
  vi.advanceTimersByTime(120001)
  clock.move(0.3, true)
  vi.advanceTimersByTime(8000)
  clock.move(0.9, false)
  clock.speech(true)
  vi.advanceTimersByTime(6000)
  clock.move(1, false)
  clock.speech(false)
  expect(save.mock.calls).toEqual([
    [4999, 9999, false, 0.1],
    [138000, 144000, true, expect.any(Number)],
  ])
})

it('splits at local midnight and combines devices without counting back turns toward pace', () => {
  const doc = new Y.Doc()
  const t = new Date(2026, 11, 31, 23, 59, 55).getTime()
  recordTime(doc, 'n', 'b', 'a', t, t + 10000, false, 0.1)
  recordTime(doc, 'n', 'b', 'a', t + 10000, t + 20000, false, -0.1)
  recordTime(doc, 'n', 'b', 'b', t + 20000, t + 30000, true, 0)
  const map = statsMap(doc)
  expect(map.size).toBe(3)
  expect(map.get('n b a 2026-12-31')?.read).toBe(5000)
  const total = Array.from(map.values()).reduce(addTime, emptyTime())
  expect(total).toEqual({ read: 20000, aloud: 10000, distance: 0.1, paced: 10000 })
  expect(remaining(total, 0.5)).toBe(50000)
})
