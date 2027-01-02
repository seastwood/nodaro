import { expect, it } from 'vitest'
import { dueNow, lastDue, readSchedule } from '../src/schedule'

const at = (day: number, h: number, m = 0) => new Date(2027, 0, day, h, m).getTime()
// (4 January 2027 is a Monday)

it('reads days and a time, and nothing else', () => {
  expect(readSchedule({ days: [5, 1, 1, 8, 'x'], time: '18:30' })).toEqual({ days: [1, 5], time: '18:30' })
  for (const v of [null, {}, { days: [1] }, { days: 'all', time: '07:00' }, { days: [1], time: '7:00' }, { days: [1], time: '07:60' }]) expect(readSchedule(v)).toBeNull()
})

it('finds the last time it was due', () => {
  const s = { days: [1], time: '07:30' }
  expect(lastDue(s, at(4, 7, 30))).toBe(at(4, 7, 30))
  expect(lastDue(s, at(11, 7, 29))).toBe(at(4, 7, 30))
})

it('runs late the same day; late in the evening also a little past midnight', () => {
  const morning = { days: [1], time: '07:00' }
  expect(dueNow(morning, 0, at(4, 23, 59))).toBe(at(4, 7))
  expect(dueNow(morning, 0, at(5, 0, 1))).toBeNull()
  expect(dueNow(morning, at(4, 7), at(4, 8))).toBeNull()
  const night = { days: [1], time: '23:59' }
  expect(dueNow(night, 0, at(5, 0, 1))).toBe(at(4, 23, 59))
  expect(dueNow(night, 0, at(5, 3))).toBeNull()
})
