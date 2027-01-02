/**
 * Set times: "every day at 7:00", "weekdays at 18:30"
 * ===================================================
 *
 * Shared by what runs at a time you choose (automations, the newspaper). Times are the server's local ones, which
 * are yours (timeZone.ts). Missed (the server was off, or something else was running): it still runs, once, later
 * that day; yesterday's doesn't.
 */

export interface Schedule {
  /** 0 = Sunday … 6 = Saturday */
  days: number[]
  /** "07:00", 24 hours */
  time: string
}

const HOUR = 3_600_000
/** one set for late in the evening has at least this long, also past midnight */
const LATE = 3 * HOUR

/** What an app sent, tidied; null: not a schedule (no day, or no real time). */
export function readSchedule(v: unknown): Schedule | null {
  const { days, time } = (v ?? {}) as { days?: unknown; time?: unknown }
  const t = typeof time === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(time) ? time : null
  const d = Array.isArray(days) ? [0, 1, 2, 3, 4, 5, 6].filter((x) => days.includes(x)) : []
  return t && d.length ? { days: d, time: t } : null
}

/** The last time it was due, at or before `now`; null when no day is chosen. */
export function lastDue(s: Schedule, now: number): number | null {
  const [hour, minute] = s.time.split(':').map(Number)
  for (let back = 0; back <= 7; back++) {
    const d = new Date(now)
    const at = new Date(d.getFullYear(), d.getMonth(), d.getDate() - back, hour, minute)
    if (at.getTime() <= now && s.days.includes(at.getDay())) return at.getTime()
  }
  return null
}

/** The time it should run for now: due, not done yet (`done`: when it last ran for one), and not too long ago. */
export function dueNow(s: Schedule, done: number, now: number): number | null {
  const at = lastDue(s, now)
  if (at === null || at <= done) return null
  return new Date(at).toDateString() === new Date(now).toDateString() || now - at < LATE ? at : null
}
