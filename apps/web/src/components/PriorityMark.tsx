import { levelOf, priorityName, prioritySvg } from '../lib/priority'

/** A priority's symbol (lib/priority.ts), named for screen readers and on hover. */
export function PriorityMark({ priority, size = 16, silent = false }: { priority: string | null; size?: number; /** its name is written beside it */ silent?: boolean }) {
  const name = `${priorityName(priority)} priority`
  return <span className="pri" {...(silent ? { 'aria-hidden': true } : { role: 'img', 'aria-label': name, title: name })} dangerouslySetInnerHTML={{ __html: prioritySvg(levelOf(priority), size) }} />
}
