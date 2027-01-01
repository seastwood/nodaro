import type { PlanAsks } from '../../lib/aiQueue'
import { JobRow } from './JobRow'

/** Plans with questions for you, in Waiting on you (Jobs and Tasks › AI): a tap opens the plan at its questions. */
export function PlanAsksRows({ plans, onOpen }: { plans: PlanAsks[]; onOpen: (noteId: string, find?: string) => void }) {
  return plans.map((p) => (
    <JobRow
      key={`plan:${p.noteId}`}
      text={`${p.count} question${p.count === 1 ? '' : 's'} about what AI does next`}
      title="Open the plan at its questions"
      onOpen={() => onOpen(p.noteId, 'Questions for you')}
      pill={<span className="ai-pill question">Asks you</span>}
      meta={<span className="wjob-where">{p.title}</span>}
    />
  ))
}
