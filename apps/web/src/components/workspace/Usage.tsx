import { useState } from 'react'
import { safeLocalGet, safeLocalSet } from '../../lib/store'

/** What the automations used (server: usage.ts): tokens and money, by day, week and month. */
export type Payer = 'claude' | 'codex' | 'api' | 'provider' | 'own'
export interface UsageTotal {
  runs: number
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
  /** about what was charged (US$) */
  spentUsd: number
  /** runs that cost money, but not known how much */
  unpriced: number
}
export interface UsageRow extends UsageTotal {
  automationId: string
  projectId: string
  name: string
  project: string
  model: string | null
  payer: Payer
}
export interface UsagePeriod extends UsageTotal {
  rows: UsageRow[]
}
export interface Usage {
  /** counted since then (ms) */
  since: number
  today: UsagePeriod
  week: UsagePeriod
  month: UsagePeriod
  /** Claude API keys: what each cost this month (all uses), and may cost (0: no limit) */
  api: { id: string; name: string; spentUsd: number; limitUsd: number }[]
}

export const tokens = (n: number) => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : n >= 1000 ? `${Math.round(n / 1000)}k` : String(n))
const usd = (v: number) => (v > 0 && v < 0.01 ? 'under $0.01' : `$${v.toFixed(2)}`)
const PERIODS = { today: 'Today', week: '7 days', month: 'This month' } as const
type Period = keyof typeof PERIODS
const PAYERS: Record<Payer, string> = { claude: 'your Claude account', codex: 'your Codex sign-in', api: 'Claude API key', provider: 'another provider', own: 'your own AI, free' }
const PERIOD_KEY = 'nodaro.usagePeriod'

const add = (rows: UsageRow[]): UsageTotal =>
  rows.reduce<UsageTotal>(
    (n, r) => ({ runs: n.runs + r.runs, input: n.input + r.input, output: n.output + r.output, cacheRead: n.cacheRead + r.cacheRead, cacheWrite: n.cacheWrite + r.cacheWrite, spentUsd: n.spentUsd + r.spentUsd, unpriced: n.unpriced + r.unpriced }),
    { runs: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, spentUsd: 0, unpriced: 0 },
  )
const runs = (n: number) => `${n} run${n === 1 ? '' : 's'}`
const paid = (u: UsageTotal) => (u.spentUsd || u.unpriced ? `${u.spentUsd ? `about ${usd(u.spentUsd)}` : ''}${u.unpriced ? `${u.spentUsd ? ' + ' : ''}${runs(u.unpriced)} at an unknown cost` : ''}` : '')

export function UsageCard({ project, usage }: { project: string; usage: Usage }) {
  const [period, setPeriod] = useState<Period>(() => {
    const p = safeLocalGet<Period>(PERIOD_KEY, 'week')
    return p in PERIODS ? p : 'week'
  })
  const [all, setAll] = useState(false)
  const rows = usage[period].rows.filter((r) => all || r.projectId === project)
  const sum = add(rows)
  return (
    <div className="ws-limits ws-usage">
      <div className="ws-limits-head">
        <strong>What automations used</strong>
        <button className="text" onClick={() => setAll(!all)} aria-pressed={all} title={all ? 'Show only this project' : 'Show every project'}>
          {all ? 'All projects' : 'This project'}
        </button>
      </div>
      <div className="ws-usage-periods" role="group" aria-label="Period">
        {(Object.keys(PERIODS) as Period[]).map((p) => (
          <button key={p} aria-pressed={p === period} onClick={() => (setPeriod(p), safeLocalSet(PERIOD_KEY, p))}>
            {PERIODS[p]}
          </button>
        ))}
      </div>
      {rows.length ? (
        <>
          <p className="ws-usage-sum">
            <strong>{tokens(sum.input + sum.cacheWrite)}</strong> tokens in · <strong>{tokens(sum.output)}</strong> out · {runs(sum.runs)}
            {paid(sum) && <> · {paid(sum)}</>}
          </p>
          <ul>
            {rows.map((r) => (
              <li key={`${r.projectId} ${r.automationId} ${r.model} ${r.payer}`}>
                <span>
                  {r.name}
                  {all && ` (${r.project})`}
                </span>
                <small>
                  {r.model ? `${r.model.replace(/^claude-/, '')} · ` : ''}
                  {PAYERS[r.payer]} · {runs(r.runs)} · {tokens(r.input + r.cacheWrite)} in · {tokens(r.output)} out{r.cacheRead ? ` · ${tokens(r.cacheRead)} cached` : ''}
                  {paid(r) && ` · ${paid(r)}`}
                </small>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p className="ws-tree-note">Nothing {period === 'today' ? 'today' : period === 'week' ? 'in the last 7 days' : 'this month'}.</p>
      )}
      {usage.api.map((k) => {
        const pct = k.limitUsd ? Math.round((k.spentUsd / k.limitUsd) * 100) : null
        return (
          <div key={k.id} className="ws-usage-key" title="Everything this API key was used for in Nodaro this month, not only automations">
            <span>
              {k.name}, API key this month: about {usd(k.spentUsd)}
              {k.limitUsd ? ` of ${usd(k.limitUsd)}` : ' (no monthly limit)'}
            </span>
            {pct !== null && (
              <span className={`ws-limit${pct >= 80 ? ' high' : ''}`}>
                <span className="ws-limit-bar">
                  <span style={{ width: `${Math.min(100, pct)}%` }} />
                </span>
              </span>
            )}
          </div>
        )
      })}
      <small>
        Counted since {new Date(usage.since).toLocaleDateString()}, when a run ends. Money is an estimate; work on a Claude or ChatGPT plan isn’t counted as money.
      </small>
    </div>
  )
}
