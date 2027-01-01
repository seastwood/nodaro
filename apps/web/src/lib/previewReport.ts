/**
 * What the Preview tab can hand to AI: the errors its page told of, and the end of what the run said.
 * All of it is untrusted text: kept short, and shown to the user before anything is sent.
 */

/** said by the script in the page (server: previewErrors.ts) */
const PAGE = 'nodaro-preview:page'
const ERROR = 'nodaro-preview:error'

export interface PageErrors {
  /** the page as it was opened: its path, without what's after "?" */
  path: string
  /** `path`: where it was by then (an app goes on to other pages without loading one) */
  list: { text: string; path: string; times: number }[]
}
export const NO_ERRORS: PageErrors = { path: '', list: [] }

const MAX_ERRORS = 20
const MAX_TEXT = 2000
/** server: MAX_REPORT_CHARS, MAX_REPORT_LINES */
const MAX_CHARS = 8000
const MAX_LINES = 60
const LOG_LINES = 20
const STACK_LINES = 5

/** The errors after a message from the page (the same object when it changes nothing). */
export function heard(now: PageErrors, data: unknown): PageErrors {
  if (!data || typeof data !== 'object') return now
  const { type, path, text } = data as { type?: unknown; path?: unknown; text?: unknown }
  const at = typeof path === 'string' ? path.replace(/[\p{Cc}\s]+/gu, ' ').slice(0, 200) : ''
  // another page, or this one again: what was wrong before may be fixed
  if (type === PAGE) return now.path === at && !now.list.length ? now : { path: at, list: [] }
  if (type !== ERROR || typeof text !== 'string' || !text.trim()) return now
  const said = text.slice(0, MAX_TEXT).trim()
  const i = now.list.findIndex((e) => e.text === said && e.path === at)
  if (i >= 0) return { ...now, list: now.list.map((e, j) => (j === i ? { ...e, times: e.times + 1 } : e)) }
  if (now.list.length >= MAX_ERRORS) return now
  return { path: now.path || at, list: [...now.list, { text: said, path: at, times: 1 }] }
}

/** Lets through so many a second: a page may say things without end. */
export function atMost(perSecond: number, now: () => number = Date.now): () => boolean {
  let [since, n] = [0, 0]
  return () => {
    if (now() - since >= 1000) [since, n] = [now(), 0]
    return ++n <= perSecond
  }
}

const cut = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 1)}…` : s)

/** The text to send, for the user to look at first. '' : there's nothing. */
export function reportText(o: { state: string; command: string; errors: PageErrors; log: string; address: string }): string {
  const lines = (s: string) => s.split(/\r?\n/).map((l) => cut(l.trimEnd(), 300)).filter((l) => l.trim())
  const log = lines(o.log).slice(-LOG_LINES)
  if (!o.errors.list.length && !log.length) return ''
  const out = [cut(`${o.state}${o.command ? `. Command: ${o.command}` : ''}`, 400)]
  const end = log.length ? ['The end of its output:', ...log] : []
  if (o.errors.list.length) out.push(`Errors in the page ${o.errors.path || '/'}:`)
  // (100: "and … more")
  let room = MAX_CHARS - 100 - out.join('\n').length - end.join('\n').length
  let left = MAX_LINES - 1 - out.length - end.length
  let shown = 0
  for (const e of o.errors.list) {
    const [first, ...stack] = lines(o.address ? e.text.replaceAll(o.address, '') : e.text)
    if (!first) continue
    const add = [`- ${first}${e.path && e.path !== o.errors.path ? ` (on ${e.path})` : ''}${e.times > 1 ? ` (${e.times} times)` : ''}`, ...stack.slice(0, STACK_LINES).map((l) => `  ${l.trimStart()}`)]
    const size = add.join('\n').length + 1
    if (add.length > left || size > room) break
    out.push(...add)
    left -= add.length
    room -= size
    shown++
  }
  if (shown < o.errors.list.length) out.push(`(and ${o.errors.list.length - shown} more)`)
  return [...out, ...end].join('\n')
}
