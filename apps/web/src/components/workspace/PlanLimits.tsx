import { useEffect, useRef, useState } from 'react'
import { wapi } from '../../lib/workspaceApi'
import { ago, type AutomationRun } from './AutomationsPanel'
import { tokens } from './Usage'

/**
 * How much of your Claude or ChatGPT plan is used, and how much of it automations may use (server: claudeLimits.ts,
 * codexLimits.ts, usageCaps.ts). Claude Code tells its limits only along with an answer; Codex tells them for free.
 */
export interface ClaudeLimits {
  at: number
  status: string | null
  windows: { name: string; utilization: number | null; resetsAt: number | null; status: string | null }[]
}
export interface CodexLimits extends ClaudeLimits {
  account: string | null
  plan: string | null
  credits: { has: boolean; unlimited: boolean; balance: string | null } | null
}
/** percent of the limit automations may use; null: all of it */
export interface UsageCap {
  fiveHour: number | null
  week: number | null
}
export type UsageCaps = Record<'claude' | 'codex', UsageCap>

const WINDOW_NAMES: Record<string, string> = { five_hour: '5 hours', seven_day: 'Week', seven_day_fable: 'Week (Fable)', seven_day_opus: 'Week (Opus)', seven_day_sonnet: 'Week (Sonnet)' }
const CHOICES = [10, 25, 40, 50, 60, 75, 90]
/** Codex's are looked at again by themselves when older than this */
const OLD = 5 * 60_000

export const resets = (t: number) => {
  const d = new Date(t * 1000)
  const soon = d.getTime() - Date.now() < 86_400_000
  return d.toLocaleString(undefined, soon ? { hour: 'numeric', minute: '2-digit' } : { weekday: 'short', hour: 'numeric', minute: '2-digit' })
}

const creditsText = (c: NonNullable<CodexLimits['credits']>) => (c.unlimited ? 'unlimited' : c.has ? (c.balance ? `${c.balance} left` : 'some left') : 'none')

export function PlanLimits({ agent, project, limits, runs, cap, readOnly, onChecked }: { agent: 'claude' | 'codex'; project: string; limits: ClaudeLimits | CodexLimits | null | undefined; runs: AutomationRun[]; cap?: UsageCap; /** the caps are only shown (as marks on the bars), not changed */ readOnly?: boolean; onChecked: () => void }) {
  const codex = agent === 'codex'
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const week = runs.filter((r) => r.usage && r.at > Date.now() - 7 * 86_400_000)
  const sum = week.reduce((n, r) => n + r.usage!.input + r.usage!.cacheWrite + r.usage!.output, 0)
  const act = (p: Promise<unknown>) => {
    setBusy(true)
    setError(null)
    void p.then(onChecked, (e: Error) => setError(e.message)).finally(() => setBusy(false))
  }
  const look = () => act(wapi('POST', `/api/automations/limits?project=${encodeURIComponent(project)}${codex ? '&agent=codex' : ''}`))
  const looked = useRef(false)
  useEffect(() => {
    if (!codex || looked.current || (limits && Date.now() - limits.at < OLD)) return
    looked.current = true
    look()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [codex, limits])
  const plan = codex ? (limits as CodexLimits | null | undefined) : null
  const choose = (key: keyof UsageCap, label: string) => (
    <label>
      {label}{' '}
      <select value={cap![key] ?? ''} disabled={busy} onChange={(e) => act(wapi('POST', '/api/automations/caps', { agent, cap: { ...cap, [key]: e.target.value ? Number(e.target.value) : null } }))}>
        <option value="">no cap</option>
        {[...new Set([...CHOICES, ...(cap![key] ? [cap![key]!] : [])])]
          .sort((a, b) => a - b)
          .map((n) => (
            <option key={n} value={n}>
              {n}%
            </option>
          ))}
      </select>
    </label>
  )
  return (
    <div className="ws-limits">
      <div className="ws-limits-head">
        <strong>{codex ? 'ChatGPT plan (Codex)' : 'Your Claude plan'}</strong>
        <button className="text" disabled={busy} title={codex ? 'Asks Codex, which costs nothing' : 'Asks Claude Code (Haiku, one word): it tells the limits only along with an answer, so this uses a sliver of them'} onClick={look}>
          {busy ? 'Looking…' : 'Look now'}
        </button>
      </div>
      {plan?.account && (
        <p className="ws-limits-account">
          Signed in as {plan.account}
          {plan.plan ? ` (${plan.plan})` : ''}
        </p>
      )}
      {limits?.windows.length ? (
        limits.windows.map((w) => {
          const pct = w.utilization === null ? null : Math.round(w.utilization * 100)
          const max = w.name === 'five_hour' ? cap?.fiveHour : w.name === 'seven_day' ? cap?.week : null
          return (
            <div key={w.name} className={`ws-limit${pct !== null && pct >= (max ?? 80) ? ' high' : ''}`} title={w.status ?? ''}>
              <span>{WINDOW_NAMES[w.name] ?? w.name.replace(/_/g, ' ')}</span>
              <span className="ws-limit-bar">
                <span style={{ width: `${Math.min(100, pct ?? 0)}%` }} />
                {max ? <i style={{ left: `${max}%` }} title={`Your cap: ${max}%`} /> : null}
              </span>
              <span>
                {pct === null ? '?' : `${pct}%`}
                {w.resetsAt ? <small> · resets {resets(w.resetsAt)}</small> : null}
              </span>
            </div>
          )
        })
      ) : (
        <p className="ws-tree-note">{codex ? (limits ? 'Codex told no limits for this account.' : 'Not seen yet: tap Look now.') : 'Not seen yet: Claude Code tells it at each run, or look now.'}</p>
      )}
      {plan?.credits && <small>Credits for use past the limits: {creditsText(plan.credits)}. </small>}
      {limits && <small>As of {ago(limits.at)}.</small>}
      {week.length > 0 && (
        <small>
          {' '}
          Automations this week: {week.length} run{week.length > 1 ? 's' : ''}, {tokens(sum)} tokens.
        </small>
      )}
      {cap && !readOnly && (
        <div className="ws-limits-cap">
          <span>Automations stop at</span>
          {choose('fiveHour', '5 hours:')}
          {choose('week', 'Week:')}
          <small>Counts all use of this account, so the rest stays free for you or whoever shares it. A run that’s already going finishes, so it can end a little above.</small>
        </div>
      )}
      {error && <p className="ws-tree-note">❌ {error}</p>}
    </div>
  )
}
