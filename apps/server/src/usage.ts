import { isoDate } from '@nodaro/core'
import type { ClaudeLimits } from './claudeLimits'
import type { CodexLimits } from './codexLimits'
import type { Store } from './store'
import type { UsageCap, UsageCaps } from './usageCaps'

/**
 * What your automations use: tokens and money
 * ===========================================
 *
 * The run history keeps only the last runs, so each run is also counted here when it ends, per day (in your time
 * zone), automation, model and who pays. The Workspace's Auto tab shows it, and AI apps can read it (mcp.ts, the tool
 * "usage"): numbers only, never a key.
 *
 * Tokens on your Claude or ChatGPT sign-in cost nothing extra as far as Nodaro knows, so only runs on a Claude API key
 * or another provider count as money spent.
 */

/** who pays: your Claude or ChatGPT (or OpenAI key) sign-in, a Claude API key of yours, another provider, or nobody (your own model) */
export type Payer = 'claude' | 'codex' | 'api' | 'provider' | 'own'

export interface UsageRow {
  /** the automation's id, or "github" (judging new issues) */
  automationId: string
  projectId: string
  name: string
  project: string
  model: string | null
  payer: Payer
  runs: number
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
  /** about what was charged (US$): 0 on a plan or your own model */
  spentUsd: number
  /** runs that cost money, but not known how much */
  unpriced: number
}
export type UsageTotal = Pick<UsageRow, 'runs' | 'input' | 'output' | 'cacheRead' | 'cacheWrite' | 'spentUsd' | 'unpriced'>
export interface UsagePeriod extends UsageTotal {
  /** by automation, model and payer, the most tokens first */
  rows: UsageRow[]
}
export interface UsageSummary {
  /** counted since then (ms) */
  since: number
  today: UsagePeriod
  /** today and the 6 days before */
  week: UsagePeriod
  /** this calendar month */
  month: UsagePeriod
}
/** a Claude API key automations may run on: what it cost this month (everything it was used for) and may cost */
export interface ApiSpend {
  id: string
  name: string
  spentUsd: number
  limitUsd: number
}

const SETTING = 'automationUsage'
interface Saved {
  since: number
  days: Record<string, UsageRow[]>
}
/** days kept: this month and the one before are always whole */
const KEEP_DAYS = 100

const NOTHING: UsageTotal = { runs: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, spentUsd: 0, unpriced: 0 }
const plus = <T extends UsageTotal>(a: T, b: UsageTotal): T => ({
  ...a,
  runs: a.runs + b.runs,
  input: a.input + b.input,
  output: a.output + b.output,
  cacheRead: a.cacheRead + b.cacheRead,
  cacheWrite: a.cacheWrite + b.cacheWrite,
  spentUsd: a.spentUsd + b.spentUsd,
  unpriced: a.unpriced + b.unpriced,
})
const same = (a: UsageRow, b: UsageRow) => a.automationId === b.automationId && a.projectId === b.projectId && a.model === b.model && a.payer === b.payer
/** fresh tokens in and out (what's read again from the cache counts for far less) */
export const freshTokens = (u: Pick<UsageTotal, 'input' | 'output' | 'cacheWrite'>) => u.input + u.cacheWrite + u.output

function merge(rows: UsageRow[]): UsageRow[] {
  const out: UsageRow[] = []
  for (const r of rows) {
    const i = out.findIndex((x) => same(x, r))
    // (renamed since: its newest name)
    if (i < 0) out.push(r)
    else out[i] = { ...plus(out[i], r), name: r.name, project: r.project }
  }
  return out
}

const dayBefore = (now: number, days: number) => {
  const d = new Date(now)
  return isoDate(new Date(d.getFullYear(), d.getMonth(), d.getDate() - days))
}

export class UsageLog {
  constructor(private store: Pick<Store, 'getSetting' | 'setSetting'>) {}

  private saved(): Saved | null {
    return this.store.getSetting<Saved>(SETTING)
  }

  /** The first time: what the kept run history still tells. */
  seed(rows: { at: number; row: UsageRow }[], now = Date.now()) {
    if (this.saved()) return
    this.store.setSetting(SETTING, { since: Math.min(now, ...rows.map((r) => r.at)), days: {} } satisfies Saved)
    for (const { at, row } of [...rows].sort((a, b) => a.at - b.at)) this.add(row, at, now)
  }

  add(row: UsageRow, at = Date.now(), now = at) {
    const was = this.saved() ?? { since: at, days: {} }
    const day = isoDate(new Date(at))
    const from = dayBefore(now, KEEP_DAYS)
    const days = Object.fromEntries(Object.entries(was.days).filter(([d]) => d >= from))
    this.store.setSetting(SETTING, { ...was, days: { ...days, [day]: merge([...(days[day] ?? []), row]) } } satisfies Saved)
  }

  /** Of these projects (none given: all of them). */
  summary(projects?: string[], now = Date.now()): UsageSummary {
    const s = this.saved()
    const days = Object.entries(s?.days ?? {}).sort(([a], [b]) => (a < b ? -1 : 1))
    const period = (from: string): UsagePeriod => {
      const rows = merge(days.filter(([d]) => d >= from).flatMap(([, r]) => r)).filter((r) => !projects || projects.includes(r.projectId))
      return { ...rows.reduce<UsageTotal>((n, r) => plus(n, r), NOTHING), rows: rows.sort((a, b) => freshTokens(b) - freshTokens(a)) }
    }
    const today = isoDate(new Date(now))
    return { since: s?.since ?? now, today: period(today), week: period(dayBefore(now, 6)), month: period(`${today.slice(0, 7)}-01`) }
  }
}

const PAYERS: Record<Payer, string> = { claude: 'Claude account', codex: 'Codex sign-in', api: 'Claude API key (paid)', provider: 'other provider (paid)', own: 'own model (free)' }
const WINDOWS: Record<string, string> = { five_hour: '5 hours', seven_day: 'week' }
const n = (v: number) => (v >= 1e6 ? `${(v / 1e6).toFixed(1)}M` : v >= 1000 ? `${Math.round(v / 1000)}k` : String(v))
const usd = (v: number) => (v > 0 && v < 0.01 ? 'under $0.01' : `$${v.toFixed(2)}`)
const cell = (s: string) => s.replace(/[|\r\n]+/g, ' ')
const local = (t: number) => `${isoDate(new Date(t))} ${new Date(t).toTimeString().slice(0, 5)}`
const spent = (u: UsageTotal) => `${usd(u.spentUsd)}${u.unpriced ? ` (+ ${u.unpriced} run${u.unpriced > 1 ? 's' : ''} at an unknown cost)` : ''}`

const creditsText = (c: NonNullable<CodexLimits['credits']>) => (c.unlimited ? 'unlimited' : c.has ? `${c.balance ?? 'some'} left` : 'none')

/** The same as Markdown, for an AI to read or put in a note. */
export function usageText(o: { of: string; usage: UsageSummary; plans: { computer: string; limits: ClaudeLimits | null; codex?: CodexLimits | null }[]; caps?: UsageCaps; api: ApiSpend[] }, now = Date.now()): string {
  const { usage } = o
  const out = [`# What automations used: ${o.of}`, '', `As of ${local(now)}. Counted since ${isoDate(new Date(usage.since))}, each run when it ends (one still going isn’t in it).`, '']
  out.push('| Period | Runs | Tokens in | Tokens out | Read from cache | Money spent |', '|---|---|---|---|---|---|')
  for (const [name, p] of [['Today', usage.today], ['Last 7 days', usage.week], ['This month', usage.month]] as const)
    out.push(`| ${name} | ${p.runs} | ${n(p.input + p.cacheWrite)} | ${n(p.output)} | ${n(p.cacheRead)} | ${spent(p)} |`)
  if (usage.month.rows.length) {
    out.push('', '## This month, by automation', '', '| Automation | Project | Model | Paid by | Runs | Tokens in | Tokens out | Money spent |', '|---|---|---|---|---|---|---|---|')
    for (const r of usage.month.rows.slice(0, 40))
      out.push(`| ${cell(r.name)} | ${cell(r.project)} | ${cell(r.model ?? 'not told')} | ${PAYERS[r.payer]} | ${r.runs} | ${n(r.input + r.cacheWrite)} | ${n(r.output)} | ${spent(r)} |`)
  }
  const windows = (limits: ClaudeLimits) => {
    for (const w of limits.windows) {
      const over = w.resetsAt !== null && w.resetsAt * 1000 <= now
      out.push(`- ${WINDOWS[w.name] ?? w.name.replace(/^seven_day_/, 'week, ').replace(/_/g, ' ')}: ${over ? 'has reset since it was last seen' : `${w.utilization === null ? 'not told how much is' : `${Math.round(w.utilization * 100)}%`} used${w.resetsAt ? `, resets ${local(w.resetsAt * 1000)}` : ''}`}`)
    }
  }
  const cap = (c: UsageCap | undefined) => {
    const of = [c?.fiveHour ? `${c.fiveHour}% of the 5 hours` : '', c?.week ? `${c.week}% of the week` : ''].filter(Boolean)
    if (of.length) out.push(`- The user’s cap: automations start nothing by themselves past ${of.join(' or ')}`)
  }
  for (const { computer, limits, codex } of o.plans) {
    if (codex) {
      out.push('', `## ChatGPT plan’s limits for Codex (${cell(computer)})`, '')
      windows(codex)
      if (codex.credits) out.push(`- Credits past the limits: ${creditsText(codex.credits)}`)
      cap(o.caps?.codex)
      out.push(`- Last seen ${local(codex.at)}`)
    }
    out.push('', `## Claude plan’s limits (${cell(computer)})`, '')
    if (!limits) {
      out.push('Not seen yet: Claude Code tells them at each run.')
      continue
    }
    windows(limits)
    cap(o.caps?.claude)
    out.push(`- Usage credits past the limits: ${limits.extra ? 'on (that work is charged; how much isn’t told here)' : 'not on, as far as Claude Code said'}`, `- Last seen ${local(limits.at)}`)
  }
  if (o.api.length) {
    out.push('', '## Claude API keys, this month (all uses in Nodaro)', '')
    for (const a of o.api) out.push(`- ${cell(a.name)}: about ${usd(a.spentUsd)} of ${a.limitUsd ? `its ${usd(a.limitUsd)} limit` : 'no limit (automations need one)'}`)
  }
  out.push('', 'Money is an estimate from list prices. Work on a Claude or ChatGPT plan isn’t counted as money.')
  return out.join('\n')
}
