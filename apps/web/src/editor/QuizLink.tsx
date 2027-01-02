import { useState } from 'react'
import { copyText, refreshShares } from '../lib/shares'
import { api } from '../lib/api'
import { errorText } from '../lib/jobs'

type Result = { id: string; name: string; at: number; answers: { question: string; said: string[]; mark: number | null }[] }
type Link = { url?: string; revision?: string; days?: number; paused?: boolean; results: Result[] }
const score = (r: Result) => r.answers.reduce((sum, a) => sum + (a.mark ?? 0), 0)

function csv(results: Result[]) {
  const cell = (s: string) => '"' + (/^[\s\u0000-\u001f]*[=+@-]/.test(s) ? "'" : '') + s.replaceAll('"', '""') + '"'
  const rows = [['Name', 'Submitted (UTC)', 'Points', 'Out of', 'Question', 'Answer', 'Mark']]
  for (const r of results) {
    for (const a of r.answers) rows.push([r.name, new Date(r.at).toISOString(), String(score(r)), String(r.answers.length), a.question, a.said.join(', '), String(a.mark ?? 'Needs review')])
  }
  const file = new Blob(['\ufeff', rows.map(row => row.map(cell).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' })
  const anchor = document.createElement('a')
  anchor.href = URL.createObjectURL(file)
  anchor.download = 'quiz-results.csv'
  anchor.click()
  setTimeout(() => URL.revokeObjectURL(anchor.href), 30000)
}

export default function QuizLink({ note, deck }: { note: string; deck: string }) {
  const [link, setLink] = useState<Link>()
  const [days, setDays] = useState('90')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  async function run(action?: string, extra = {}) {
    setBusy(true)
    setMessage('')
    try {
      const data = await api<Link>('POST', `/api/notes/${note}/quiz-links/${deck}`, { action, revision: link?.revision, days: Number(days), ...extra })
      if (action === 'stop' || action === 'publish') void refreshShares()
      setLink(data)
      setDays(String(data.days ?? 90))
    } catch (e) {
      setMessage(errorText(e) ?? 'Could not reach the quiz. Try again.')
    } finally {
      setBusy(false)
    }
  }
  const keep = <label>Keep results for <input type="number" style={{ width: '6em' }} min="1" max="3650" value={days} onChange={e => setDays(e.target.value)} /> days</label>
  return <section onPointerDown={e => e.stopPropagation()} aria-label="Class quiz" style={{ overflowWrap: 'anywhere' }}>
    <div className="fc-tools">
      <button disabled={busy} onClick={() => link ? setLink(undefined) : void run()}>{link ? 'Hide class results' : 'Quiz link and class results'}</button>
    </div>
    <div role="status">{busy ? 'Loading…' : message}</div>
    {link && <fieldset disabled={busy} style={{ minWidth: 0, border: 0, padding: 0 }}>
      {!link.url ? <>
        <p>Anyone with the link can take the synced quiz using a name of their choice. Only the quiz title, questions and choices are shared.</p>
        <div className="fc-tools">{keep}<button onClick={() => void run('publish')}>Create quiz link</button></div>
      </> : <>
        <div className="fc-tools">
          <input readOnly aria-label="Student link" value={link.url} onFocus={e => e.target.select()} />
          <button onClick={() => void copyText(link.url!)}>Copy link</button>
          <button onClick={() => void run()}>Refresh results</button>
        </div>
        {link.paused && <p>The quiz changed or is unavailable. The link is paused. <button onClick={() => void run('publish')}>Share updated quiz</button></p>}
        <div className="fc-tools">{keep}
          <button disabled={Number(days) === link.days} onClick={() => {
            if (Number(days) >= link.days! || confirm('Delete results older than the new limit?')) void run('days')
          }}>Save days</button>
          <button onClick={() => { if (confirm('Disable the link and permanently delete all class results?')) void run('stop') }}>Stop and delete all results</button>
        </div>
        <p role="status">{link.results.length} submissions</p>
        {!!link.results.length && <div className="fc-tools"><button onClick={() => csv(link.results)}>Download CSV</button></div>}
        {link.results.map(r => <details key={r.id}>
          <summary style={{ cursor: 'pointer', padding: '8px 0' }}>{r.name} · {score(r)}/{r.answers.length} {r.answers.some(a => a.mark === null) && '· Needs review'} · {new Date(r.at).toLocaleString()}</summary>
          <ol>{r.answers.map((a, index) => <li key={index}>
            <strong>{a.question}</strong><p>{a.said.join(', ') || 'No answer'}</p>
            <label>Mark <select value={a.mark ?? ''} onChange={e => void run('mark', { result: r.id, index, mark: Number(e.target.value) })}>
              <option disabled value="">Needs review</option>
              {[0, 0.5, 1].map(m => <option key={m}>{m}</option>)}
            </select></label>
          </li>)}</ol>
          <div className="fc-tools"><button onClick={() => { if (confirm('Delete this submission?')) void run('delete', { result: r.id }) }}>Delete submission</button></div>
        </details>)}
      </>}
    </fieldset>}
  </section>
}
