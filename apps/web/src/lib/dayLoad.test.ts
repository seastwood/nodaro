import { describe, expect, it } from 'vitest'
import { dayLoad, minutesText, taskMinutes } from './dayLoad'

describe('how long a to-do takes', () => {
  it('is read from the end of its text', () => {
    expect(taskMinutes('Call the accountant, 30 min')).toBe(30)
    expect(taskMinutes('Call the accountant 45min ')).toBe(45)
    expect(taskMinutes('Mow the lawn 1h 30m')).toBe(90)
    expect(taskMinutes('Mow the lawn 1h30')).toBe(90)
    expect(taskMinutes('Taxes (1.5 hours)')).toBe(90)
    expect(taskMinutes('Taxes 2 h')).toBe(120)
    expect(taskMinutes('Emails ~20m')).toBe(20)
    for (const t of ['Write 1 hour and 30 minutes', 'Write 1h, 30 min', 'Write 1 hr. 30 min', 'Write 1 hour 30']) expect(taskMinutes(t), t).toBe(90)
    expect(taskMinutes('Drive ~9h')).toBe(540)
  })
  it('leaves other numbers alone', () => {
    for (const t of ['Swim 100m', 'Boil eggs 10 min then peel', 'Buy 3', 'Room B2h', 'Shop that is open 24 hours', 'Rest 0 min', '', 'Read chapter 12']) expect(taskMinutes(t), t).toBeNull()
  })
  it('doesn’t take a time of day or a range for a length', () => {
    for (const t of ['Dentist 15h', 'Dentist at 14h30', 'Dentist at 8h', 'Meeting 14-15h', 'Meeting 2h - 3h', 'Walk 10–15 min']) expect(taskMinutes(t), t).toBeNull()
  })
  it('adds up a day', () => {
    expect(dayLoad([{ text: 'A 1h' }, { text: 'B 45 min' }, { text: 'C' }])).toEqual({ minutes: 105, unknown: 1 })
    expect(dayLoad([{ text: 'C' }])).toBeNull()
    expect([30, 60, 105].map(minutesText)).toEqual(['30 min', '1 h', '1 h 45 min'])
  })
})
