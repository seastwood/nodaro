import { createRoot } from 'react-dom/client'
import { api } from '../../lib/api'
import type { AutomationRun } from './AutomationsPanel'

export function showTaskStats(task: string) {
  const dialog = document.createElement('dialog')
  dialog.className = 'task-stats-dialog'
  const close = document.createElement('button')
  close.textContent = 'Close'
  close.onclick = () => dialog.close()
  const heading = document.createElement('strong')
  heading.textContent = 'Token usage'
  const body = document.createElement('div')
  dialog.append(close, heading, body)
  document.body.append(dialog)
  const root = createRoot(body)
  const controller = new AbortController()
  dialog.onclose = () => {
    controller.abort()
    root.unmount()
    dialog.remove()
  }
  dialog.showModal()
  root.render(<p>Loading…</p>)
  void api<{ runs: AutomationRun[] }>('GET', '/api/automations', undefined, controller.signal).then(
    data => { if (dialog.open) root.render(<TaskStats runs={data.runs} task={task} />) },
    () => { if (dialog.open) root.render(<p>Couldn’t load usage. Check your connection and try again.</p>) },
  )
}

/** Keep shared work visible without charging the whole group to every participant. */
export function TaskStats({ runs, task }: { runs: AutomationRun[]; task: string }) {
  // Moving a to-do changes its note id but preserves its item id.
  const item = task.split(':').pop()
  const matches = (ref: string) => ref.split(':').pop() === item
  const related = runs.filter(r => r.tasks?.some(t => matches(t.ref)) || r.planRefs?.some(matches))
  if (!related.length) return <p>No saved automation runs for this to-do. Nodaro keeps the last 60 runs across projects.</p>
  const count = (r: AutomationRun) => r.planRefs?.length || r.tasks?.length || 0
  const report = (r: AutomationRun) => {
    const u = r.allTokens ?? r.usage
    return u && [u.input, u.cacheWrite, u.cacheRead, u.output].every(n => Number.isFinite(n) && n >= 0) ? u : undefined
  }
  const tokens = (u: NonNullable<AutomationRun['allTokens']>) => u.input + u.cacheWrite + u.cacheRead + u.output
  const measured = related.filter(r => count(r) === 1 && report(r))
  const total = measured.reduce((sum, r) => {
    const u = r.allTokens ?? r.usage!
    return sum + tokens(u)
  }, 0)
  return <div className="ws-task-stats">
    <strong>{measured.length ? total.toLocaleString() + ' tokens including cache reads' : 'No individual total yet'}</strong>
    <div>Includes retries and follow-ups in the last 60 runs across projects. Shared runs and missing reports are excluded from the total.</div>
    {related.map(r => {
      const u = report(r)
      const size = count(r)
      const extra = u && r.usage ? tokens(u) - tokens(r.usage) : 0
      const entries = Object.entries(r.activity ?? {}).filter(([, n]) => Number.isFinite(n) && n > 0).sort((a, b) => b[1] - a[1])
      return <section key={r.id}>
        <strong>{r.planRefs ? 'Planning' : 'Work'}{size > 1 ? ' · shared by ' + size + ' to-dos' : ''}</strong>
        <div>{new Date(r.at).toLocaleString()} · {r.agent || r.usage?.model || 'AI'} · {r.ok === null ? 'Running' : r.ok ? 'Finished' : 'Interrupted'}</div>
        {u ? <div>{u.input.toLocaleString()} input · {u.cacheWrite.toLocaleString()} cache writes · {u.cacheRead.toLocaleString()} cache reads · {u.output.toLocaleString()} output</div>
          : <div>{r.ok === null ? 'Waiting for token counts' : 'No token counts reported'}</div>}
        {!!r.skills?.length && <div>{size > 1 ? 'Skills used by the whole run' : 'Skills used'}: {r.skills.join(', ')}</div>}
        {extra > 0 && <div>Includes {extra.toLocaleString()} tokens beyond the main session, such as subagent work.</div>}
        {entries.length > 0 && <>
          <b>Estimated tokens in prompts and tools</b>
          {entries.map(([label, n]) => <div key={label}>{label} <span>~{Math.ceil(n / 4).toLocaleString()}</span></div>)}
        </>}
      </section>
    })}
    Estimates use four characters per token and count visible tool requests and results once. Startup context is estimated before launch. Commands can mix activities. Codex file changes omit the patch size. Repeated context, internal planning, coding and review work can’t be split reliably. Estimates won’t add up to the reported counts.
  </div>
}
