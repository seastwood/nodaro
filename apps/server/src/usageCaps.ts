import type { ClaudeLimits } from './claudeLimits'

/**
 * How much of a plan automations may use
 * ======================================
 *
 * A cap per AI, for its 5-hour and its weekly limit: once that much of the limit is used (by anyone on that account,
 * as only the total is told), no new run starts by itself until it resets. So some is left for you, or for whoever
 * shares the plan. A run that's going isn't stopped, so it can end a little above.
 */
export type CappedAgent = 'claude' | 'codex'
/** percent of the limit; null: no cap */
export interface UsageCap {
  fiveHour: number | null
  week: number | null
}
export type UsageCaps = Record<CappedAgent, UsageCap>

/** Codex's sign-in is often somebody's ChatGPT plan that's used for chats too: half is left unless you choose otherwise. */
export const DEFAULT_CAPS: UsageCaps = { claude: { fiveHour: null, week: null }, codex: { fiveHour: 50, week: 50 } }

/** started this long after a reset (as in claudeLimits.ts) */
const AFTER_RESET = 30_000

/** Which cap a window falls under (null: one model's own limit, which has none). */
function capOf(name: string, cap: UsageCap): number | null {
  // (how long it is wasn't told: the lower of the two)
  if (name === 'limit') return cap.fiveHour === null || cap.week === null ? (cap.fiveHour ?? cap.week) : Math.min(cap.fiveHour, cap.week)
  if (name === 'five_hour' || /_hours$/.test(name)) return cap.fiveHour
  return name === 'seven_day' || /_days$/.test(name) ? cap.week : null
}

/** Until when (ms) the cap holds automations back: the latest reset of a window used that far. Null: it doesn't. */
export function capUntil(l: ClaudeLimits | null, cap: UsageCap, now = Date.now()): number | null {
  let until: number | null = null
  for (const w of l?.windows ?? []) {
    const max = capOf(w.name, cap)
    if (max === null) continue
    // (when it resets wasn't told: looked at again in an hour)
    const t = w.resetsAt === null ? l!.at + 3_600_000 : w.resetsAt * 1000 + AFTER_RESET
    const used = w.status === 'rejected' ? 100 : (w.utilization ?? 0) * 100
    if (t > now && used >= max && (until === null || t > until)) until = t
  }
  return until
}

/** A cap as it was sent: whole percents from 1 to 99, or none. Null: not a cap. */
export function readCap(v: unknown): UsageCap | null {
  if (!v || typeof v !== 'object') return null
  const { fiveHour, week } = v as Record<string, unknown>
  const ok = (x: unknown): x is number | null => x === null || (Number.isInteger(x) && (x as number) >= 1 && (x as number) <= 99)
  return ok(fiveHour) && ok(week) ? { fiveHour, week } : null
}
