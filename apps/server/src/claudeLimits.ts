/**
 * Your Claude plan's limits (5 hours, a week, …), as Claude Code tells them, and until when they hold automations back.
 * One sign-in, one plan: they're kept per computer (automations.ts), as another one may be signed in to another account.
 */

/** How much of your Claude plan is used (Claude Code's rate_limit_event), as last seen. */
export interface ClaudeLimits {
  at: number
  status: string | null
  /** resetsAt: in seconds */
  windows: LimitWindow[]
  /** paid extra usage carries on past the limits: nothing is cut off */
  extra?: true
}
export interface LimitWindow {
  name: string
  utilization: number | null
  resetsAt: number | null
  status: string | null
}

/** Claude Code's rate_limit_info, kept short: each window (5-hour, 7-day, …) with how much is used and when it resets. */
export function limitsFrom(info: unknown, at: number): ClaudeLimits | null {
  if (!info || typeof info !== 'object') return null
  const i = info as {
    status?: string
    rateLimitType?: string
    resetsAt?: number
    utilization?: number
    overageStatus?: string
    isUsingOverage?: boolean
    unifiedWindows?: Record<string, { utilization?: number; resetsAt?: number; status?: string }>
  }
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null)
  const windows: LimitWindow[] = Object.entries(i.unifiedWindows ?? {}).map(([name, w]) => ({ name, utilization: num(w?.utilization), resetsAt: num(w?.resetsAt), status: w?.status ?? null }))
  // the one the event is about: when a request is refused, only this part is new (the windows are from the answer before it)
  if (i.rateLimitType && (!i.unifiedWindows || i.status === 'rejected')) {
    const old = windows.find((w) => w.name === i.rateLimitType)
    const w = { name: i.rateLimitType, utilization: num(i.utilization) ?? old?.utilization ?? null, resetsAt: num(i.resetsAt) ?? old?.resetsAt ?? null, status: i.status ?? null }
    if (old) Object.assign(old, w)
    else windows.push(w)
  }
  // the plan reads "rejected" when it's used up, also while paid extra usage (usage credits) covers you: only the
  // overage's own status says whether that carries on
  const extra = i.isUsingOverage === true || /^allowed/.test(i.overageStatus ?? '')
  return { at, status: i.status ?? null, windows, ...(extra ? { extra: true as const } : {}) }
}

/** started this long after a reset, so a clock a little off doesn't start a run that's refused again */
const AFTER_RESET = 30_000

/**
 * Until when (ms) a run on this model would be refused: the latest reset still ahead of a window that's used up.
 * Null: nothing holds it back, as far as was seen (a window whose reset has passed says nothing any more).
 */
export function blockedUntil(l: ClaudeLimits | null, model = '', now = Date.now()): number | null {
  if (!l || l.extra) return null
  let until: number | null = null
  for (const w of l.windows) {
    if (w.resetsAt === null) continue
    const t = w.resetsAt * 1000 + AFTER_RESET
    if (t <= now) continue
    const refused = w.status === 'rejected'
    const full = refused || (w.utilization ?? 0) >= 1
    const only = /^seven_day_(fable|opus|sonnet|haiku)$/.exec(w.name)?.[1]
    // one model's own limit holds back only that model (Claude Code's default: only once it was refused);
    // any other kind only counts once it refused something
    const holds = only ? (model ? only === model && full : refused) : w.name === 'five_hour' || w.name === 'seven_day' ? full : refused
    if (holds && (until === null || t > until)) until = t
  }
  return until
}

/** Low-priority to-dos run in the last hour of the 5-hour window… */
const SPARE_BEFORE = 60 * 60_000
/** …while less than this of it is used (a run still fits, and some is left for you) */
const SPARE_USED = 0.75
/** a week's limit: kept for your own work above this, except in its last day (then up to SPARE_WEEK_LAST) */
const SPARE_WEEK = 0.8
const SPARE_WEEK_LAST = 0.95
const DAY = 24 * 60 * 60_000
/** what was seen longer ago may be out of date: your own Claude use since then isn't in it */
const SPARE_FRESH = 10 * 60_000

/**
 * May low-priority work use what's left of your Claude plan now? `now`: yes. `wait`: not yet (from: when it's worth
 * looking again, as far as is known). `look`: what was last seen is too old to say, so ask Claude Code first.
 */
export function spareLimit(l: ClaudeLimits | null, model = '', now = Date.now()): { state: 'now' | 'wait' | 'look'; from: number | null } {
  if (!l) return { state: 'look', from: null }
  const used = (w: LimitWindow) => (w.status === 'rejected' ? 1 : (w.utilization ?? 0))
  // the week first: with little of it left, there's nothing to ask about until it resets
  let week: number | null = null
  for (const w of l.windows) {
    if (!w.name.startsWith('seven_day') || w.resetsAt === null || w.resetsAt * 1000 <= now) continue
    const only = /^seven_day_(fable|opus|sonnet|haiku)$/.exec(w.name)?.[1]
    if (only && model && only !== model) continue
    const reset = w.resetsAt * 1000
    if (used(w) < (reset - now <= DAY ? SPARE_WEEK_LAST : SPARE_WEEK)) continue
    week = Math.max(week ?? 0, used(w) < SPARE_WEEK_LAST ? reset - DAY : reset + AFTER_RESET)
  }
  if (week !== null) return { state: 'wait', from: week }
  const old = now - l.at > SPARE_FRESH
  const five = l.windows.find((w) => w.name === 'five_hour')
  // a sign-in without a 5-hour limit has nothing to wait for
  if (!five || five.resetsAt === null) return { state: old ? 'look' : 'now', from: null }
  const reset = five.resetsAt * 1000
  if (reset <= now) return { state: 'look', from: null }
  if (now < reset - SPARE_BEFORE) return { state: 'wait', from: reset - SPARE_BEFORE }
  // (used only goes up until the reset: a full one needn't be asked about again)
  if (used(five) >= SPARE_USED) return { state: 'wait', from: reset + AFTER_RESET }
  return { state: old ? 'look' : 'now', from: null }
}

/** The line Claude Code ends with when it's cut off: "You've hit your 5-hour limit · resets 10:10pm (UTC) · …". Not a monthly spending limit: that has no reset to wait for. */
export function limitLine(output: string): string | null {
  const all = [...output.matchAll(/^(?:✗ )?(You['’]ve hit your (?:(?!monthly|spend)[\w-]+ ){0,3}limit\b.*)$/gm)]
  return all.at(-1)?.[1] ?? null
}

/**
 * Did Claude Code refuse the model because it needs paid usage credits, and yours are used up ("You're out of usage
 * credits. Switch to another model, …")? Not a limit: there's no reset to wait for, and other models still work.
 * Only its own closing words count, not a to-do or file that mentions them; what follows the first sentence may differ.
 */
export function needsCredits(output: string): boolean {
  const closing = [...output.matchAll(/^[✓✗] .*$/gm)].at(-1)?.[0]
  return /^(?:✗ )?You['’]re out of usage credits\b/.test(closing ?? output.trim().split('\n').at(-1) ?? '')
}

/** The window such a line is about, used up until the time it names (none that can be read: an hour from now). */
export function windowFromLine(line: string, now = Date.now()): LimitWindow {
  const model = /hit your (?:weekly )?(fable|opus|sonnet|haiku)/i.exec(line)?.[1]?.toLowerCase()
  const name = model ? `seven_day_${model}` : /weekly/i.test(line) ? 'seven_day' : 'five_hour'
  return { name, utilization: 1, resetsAt: Math.round((resetTime(line, now) ?? now + 3_600_000) / 1000), status: 'rejected' }
}

/** "resets Dec 24, 3am (UTC)" or "resets 10:10pm (Europe/Paris)": the next time (ms) that clock shows it. */
function resetTime(line: string, now: number): number | null {
  const m = /resets (?:at )?(?:([a-z]{3}) (\d{1,2}),? (?:at )?)?(\d{1,2})(?::(\d\d))?\s*(am|pm)(?: \(([^)]+)\))?/i.exec(line)
  if (!m) return null
  const [, month, day, h, min, half, zone] = m
  const hour = (Number(h) % 12) + (half.toLowerCase() === 'pm' ? 12 : 0)
  try {
    const f = new Intl.DateTimeFormat('en-US', { timeZone: zone, month: 'short', day: 'numeric', hour: 'numeric', minute: 'numeric', hourCycle: 'h23' })
    // minute by minute over the coming 8 days (a week's limit is the longest): right in any time zone, also when its clocks change
    const from = Math.ceil(now / 60_000)
    for (let i = from; i < from + 8 * 1440; i++) {
      const p = Object.fromEntries(f.formatToParts(i * 60_000).map((x) => [x.type, x.value]))
      if (Number(p.hour) === hour && Number(p.minute) === Number(min ?? 0) && (!month || (p.month.toLowerCase() === month.toLowerCase() && Number(p.day) === Number(day)))) return i * 60_000
    }
  } catch {
    // a time zone this server doesn't know
  }
  return null
}

/** "about 2 h 10 min", for a notification (the server doesn't know your time zone). */
export function waitText(ms: number): string {
  const m = Math.max(1, Math.round(ms / 60_000))
  if (m < 60) return `${m} min`
  const h = Math.floor(m / 60)
  return h < 48 ? `${h} h${m % 60 ? ` ${m % 60} min` : ''}` : `${Math.round(h / 24)} days`
}
