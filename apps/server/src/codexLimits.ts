import type { ClaudeLimits, LimitWindow } from './claudeLimits'
import type { ExecResult } from './userSsh'

/**
 * Your ChatGPT plan's limits for Codex, and its credits
 * =====================================================
 *
 * `codex exec` doesn't tell them, but Codex's app server does (`account/rateLimits/read`, what its own /status shows).
 * Asking costs no tokens: nothing is sent to a model. They're kept in the same shape as Claude's (claudeLimits.ts).
 */
export interface CodexLimits extends ClaudeLimits {
  /** who is signed in there */
  account: string | null
  /** "plus", "pro"… */
  plan: string | null
  /** paid credits, which carry on past the plan's limits */
  credits: { has: boolean; unlimited: boolean; balance: string | null } | null
}

const ask = (id: number | null, method: string, params?: unknown) => JSON.stringify({ jsonrpc: '2.0', ...(id === null ? {} : { id }), method, ...(params ? { params } : {}) })
const ASK = [
  ask(1, 'initialize', { clientInfo: { name: 'nodaro', title: 'Nodaro', version: '1' }, capabilities: null }),
  ask(null, 'initialized'),
  ask(2, 'account/read', {}),
  ask(3, 'account/rateLimits/read', { excludeResetCreditDetails: true }),
]

/** Asks it; prints its two answers. (It ends when its input does, so that stays open until they're there: 20 seconds at most.) */
export const CODEX_LIMITS_COMMAND = [
  'command -v codex >/dev/null 2>&1 || { echo NO-CODEX; exit 0; }',
  't=$(mktemp) || exit 1',
  `{ printf '%s\\n' ${ASK.map((l) => `'${l}'`).join(' ')}; i=0; while [ $i -lt 40 ] && ! { grep -q '"id":2[,}]' "$t" && grep -q '"id":3[,}]' "$t"; }; do sleep 0.5; i=$((i+1)); done; } | RUST_LOG=off codex app-server >"$t" 2>/dev/null`,
  `grep -E '"id":[23][,}]' "$t"; rm -f "$t"`,
].join('\n')

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const str = (v: unknown) => (typeof v === 'string' && v ? v.slice(0, 200) : null)

function windowOf(w: unknown): LimitWindow | null {
  if (!w || typeof w !== 'object') return null
  const { usedPercent, windowDurationMins, resetsAt } = w as Record<string, unknown>
  const used = num(usedPercent)
  if (used === null) return null
  const mins = num(windowDurationMins) ?? 0
  const name = mins === 300 ? 'five_hour' : mins === 10_080 ? 'seven_day' : mins >= 1440 ? `${Math.round(mins / 1440)}_days` : mins ? `${Math.max(1, Math.round(mins / 60))}_hours` : 'limit'
  return { name, utilization: used / 100, resetsAt: num(resetsAt), status: used >= 100 ? 'rejected' : 'allowed' }
}

/**
 * What it answered. Null: no plan whose limits could be known (not installed, not signed in, or on an API key).
 * Throws when it couldn't be told.
 */
export function readCodexLimits(r: Pick<ExecResult, 'stdout' | 'stderr'>, at: number): CodexLimits | null {
  if (/^NO-CODEX$/m.test(r.stdout)) return null
  const answers = new Map<number, { result?: Record<string, unknown>; error?: { message?: string } }>()
  for (const l of r.stdout.split('\n')) {
    try {
      const m = JSON.parse(l) as { id?: unknown; result?: Record<string, unknown>; error?: { message?: string } }
      if (typeof m?.id === 'number') answers.set(m.id, m)
    } catch {
      /* not one of its answers */
    }
  }
  const a = answers.get(3)
  // (a sign-in that's no longer taken too: the run then says so, and the app asks to sign in again)
  if (/authentication required|\b401\b|unauthorized|token (?:could not be refreshed|has expired|is expired|was revoked)|(?:log|sign) ?in again/i.test(a?.error?.message ?? '')) return null
  const s = a?.result?.rateLimits as Record<string, unknown> | null | undefined
  if (!s || typeof s !== 'object') throw new Error(a?.error?.message?.slice(0, 200) || 'Codex didn’t answer (an older version? Update it there with: codex update)')
  const account = answers.get(2)?.result?.account as Record<string, unknown> | null | undefined
  const c = s.credits as Record<string, unknown> | null | undefined
  const credits = c ? { has: c.hasCredits === true, unlimited: c.unlimited === true, balance: str(c.balance) } : null
  // (with credits left, nothing is cut off at the plan's limit)
  const extra = Boolean(credits && (credits.unlimited || (credits.has && !(Number(credits.balance) <= 0))))
  return {
    at,
    status: str(s.rateLimitReachedType),
    windows: [windowOf(s.primary), windowOf(s.secondary)].filter((w): w is LimitWindow => w !== null),
    ...(extra ? { extra: true as const } : {}),
    account: str(account?.email),
    plan: str(s.planType) ?? str(account?.planType),
    credits,
  }
}
