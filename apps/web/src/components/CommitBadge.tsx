import { FileDiff, GitCommitHorizontal } from 'lucide-react'
import type { QueueCommit, QueueItem } from '../lib/aiQueue'
import { reviewChanges } from '../lib/review'

/** Where a finished to-do's changes went, as small badges: one for each repository it changed. */
export function CommitBadge({ t, mode }: { t: QueueItem; mode?: string | null }) {
  if (t.state !== 'done' && t.state !== 'needs') return null
  const all = t.commits?.length ? t.commits : t.commit ? [t.commit] : []
  if (!all.length) {
    // servers from before this don't say (undefined): nothing shown
    if (t.commit === undefined) return null
    return (
      <span className="job-commit none" title={mode === 'off' ? 'This project doesn’t commit AI work (Edit project › When an AI to-do is done)' : 'No commit: it changed no files, or it wasn’t run by an automation here'}>
        No commit
      </span>
    )
  }
  return (
    <>
      {all.map((c) => (
        <OneCommit key={`${c.repo ?? ''}/${c.hash}`} c={c} />
      ))}
      <button className="job-commit review" title="See what it changed in the code, and say what should be different" onClick={(e) => (e.stopPropagation(), reviewChanges(t.noteId, t.aiId))}>
        <FileDiff size={12} /> Review{all.some((c) => !c.pushed && !c.pr) ? ' and push' : ''}
      </button>
    </>
  )
}

function OneCommit({ c }: { c: QueueCommit }) {
  const short = c.hash.slice(0, 7)
  const inRepo = c.repo ? ` in ${c.repo}` : ''
  const label = `${c.repo ? `${c.repo}: ` : ''}${c.pr ? `Pull request · ${c.branch}` : c.pushed ? `Pushed · ${short}` : `Committed, not pushed · ${short}`}`
  const cls = c.pr || !c.pushed ? 'local' : 'pushed'
  const title = c.pr ? `Committed ${short}${inRepo} on ${c.branch}, with a pull request to merge` : c.pushed ? `Committed ${short}${inRepo} and pushed to ${c.branch}` : `Committed ${short}${inRepo} on ${c.branch}, but not pushed: push it from Git`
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
