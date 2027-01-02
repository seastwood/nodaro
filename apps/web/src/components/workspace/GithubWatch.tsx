import { useState } from 'react'
import { RotateCw } from 'lucide-react'
import { wapi } from '../../lib/workspaceApi'

/** What the server watches on a project's GitHub (server: githubWatch.ts). */
export interface GithubWatchView {
  issues: boolean
  runs: boolean
  autoIssues: boolean
  autoRuns: boolean
  checkedAt: number | null
  error: string | null
  /** the "GitHub" note its to-dos go in, once there is one */
  noteId: string | null
}
type Setting = 'issues' | 'runs' | 'autoIssues' | 'autoRuns'

/** The Auto tab's GitHub box: new issues and failed workflow runs become to-dos. `works`: an automation takes the project's to-dos. */
export function GithubWatch({ project, ai, watch, works, onChanged, onOpenNote }: { project: string; /** the AI the project works with */ ai?: 'claude' | 'codex'; watch: GithubWatchView; works: boolean; onChanged: () => void; onOpenNote: (id: string) => void }) {
  const [busy, setBusy] = useState<Setting | 'look' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const act = (what: Setting | 'look', p: Promise<unknown>) => {
    setBusy(what)
    setError(null)
    p.then(onChanged, (e: Error) => setError(e.message)).finally(() => setBusy(null))
  }
  const box = (k: Setting, label: string, hint: string) => (
    <label className="ws-check">
      <input type="checkbox" checked={watch[k]} disabled={busy !== null} onChange={(e) => act(k, wapi('PATCH', `/api/projects/${project}/github-watch`, { [k]: e.target.checked }))} />
      <span>
        {label}
        <small> – {busy === k ? 'one moment, asking GitHub…' : hint}</small>
      </span>
    </label>
  )
  const on = watch.issues || watch.runs
  return (
    <div className="ws-auto-item ws-github">
      <div className="ws-auto-head">
        <strong>GitHub</strong>
        {on && (
          <button className="icon" disabled={busy !== null} onClick={() => act('look', wapi('POST', `/api/projects/${project}/github-watch/look`))} title="Look at GitHub now" aria-label="Look at GitHub now">
            <RotateCw size={14} />
          </button>
        )}
      </div>
      {box('issues', 'Watch for new issues', ai === 'codex' ? 'Codex checks each against the code, then asks you whether to start. Uses a little of your ChatGPT plan per issue. It can only read the project’s files for this; on a computer where that can’t be made sure, Claude does it.' : 'Claude checks each against the code, then asks you whether to start. Uses a little of your Claude limit per issue.')}
      {watch.issues && box('autoIssues', 'Start on valid ones from people who can push', 'without asking. Issues by anyone else always ask.')}
      {box('runs', 'Watch for failed workflow runs', 'on the main branch. Each becomes a to-do with the end of its log.')}
      {watch.runs && box('autoRuns', 'Fix them without asking', 'GitHub runs the failed jobs again first, in case it was chance. After two tries that didn’t help, it asks you.')}
      {on && !works && <p>No automation here takes Ready for AI to-dos, so nothing starts by itself yet: add one under Automations.</p>}
      {on && (
        <p>
          {watch.checkedAt ? `Last looked ${new Date(watch.checkedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}. ` : ''}
          {watch.noteId && (
            <button className="ws-auto-note" onClick={() => onOpenNote(watch.noteId!)}>
              Open its note
            </button>
          )}
        </p>
      )}
      {on && watch.error && <p>⚠ {watch.error}</p>}
      {error && <p role="alert">❌ {error}</p>}
    </div>
  )
}
