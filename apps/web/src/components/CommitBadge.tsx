import { GitCommitHorizontal } from 'lucide-react'
import type { QueueItem } from '../lib/aiQueue'

/** Where a finished to-do's changes went, as a small badge. */
export function CommitBadge({ t, mode }: { t: QueueItem; mode?: string | null }) {
  if (t.state !== 'done' && t.state !== 'needs') return null
  const c = t.commit
  if (!c) {
    // servers from before this don't say (undefined): nothing shown
    if (t.commit === undefined) return null
    return (
      <span className="job-commit none" title={mode === 'off' ? 'This project doesn’t commit AI work (Edit project › When an AI to-do is done)' : 'No commit: it changed no files, or it wasn’t run by an automation here'}>
        No commit
      </span>
    )
  }
  const short = c.hash.slice(0, 7)
  const label = c.pr ? `Pull request · ${c.branch}` : c.pushed ? `Pushed · ${short}` : `Committed, not pushed · ${short}`
  const cls = c.pr || !c.pushed ? 'local' : 'pushed'
  const title = c.pr ? `Committed ${short} on ${c.branch}, with a pull request to merge` : c.pushed ? `Committed ${short} and pushed to ${c.branch}` : `Committed ${short} on ${c.branch}, but not pushed: push it from Git`
  const body = (
    <>
      <GitCommitHorizontal size={12} /> {label}
    </>
  )
  return c.url ? (
    <a className={`job-commit ${cls}`} href={c.url} target="_blank" rel="noopener noreferrer" title={title} onClick={(e) => e.stopPropagation()}>
      {body}
    </a>
  ) : (
    <span className={`job-commit ${cls}`} title={title}>
      {body}
    </span>
  )
}
