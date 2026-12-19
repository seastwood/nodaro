import * as Y from 'yjs'
import { getContent } from './schema'

/**
 * To-dos for AI agents
 * ====================
 *
 * Any to-do item can be handed to an AI agent: mark it *Ready for AI* and an
 * AI app connected with a key that may work on tasks (Claude Code over MCP,
 * say) can claim it, work on it, and finish it – done, dropped, or with a
 * question back to you. The state lives on the item itself (attributes of
 * its taskItem), so it syncs, merges and shows wherever the note is open:
 *
 *   ready → working (who, until when) → done / dropped / question
 *
 * A claim is a lease: if the agent goes quiet past `aiLease`, the item is
 * free to be claimed again, so nothing is done twice or lost.
 */

export const AI_STATUSES = ['ready', 'working', 'done', 'dropped', 'question'] as const
export type AiStatus = (typeof AI_STATUSES)[number]

/** the taskItem attributes */
export const AI_ATTRS = {
  status: 'aiStatus',
  id: 'aiId',
  /** the agent (its key's name) working on it or that finished it */
  by: 'aiBy',
  /** the key's id, for the lease */
  key: 'aiKey',
  /** when the status last changed (ms) */
  at: 'aiAt',
  /** a claim holds until (ms) */
  lease: 'aiLease',
  /** the latest progress line from the agent */
  note: 'aiNote',
  /** who may take it: empty = any AI app; `your-ai` = only the AI on your own server */
  for: 'aiFor',
  /** the to-dos it waits for, space-separated: "aiId" in the same note, "noteId:aiId" in another (see taskRefs) */
  after: 'aiAfter',
  /** 'force', 'high' or 'low' (none: normal). Force: ahead of everything, and started right away */
  priority: 'aiPri',
  /** the to-do an agent was doing when it found this one ("noteId:aiId") */
  from: 'aiFrom',
  /** how many of your 💬 Message lines under it the agent working on it has been shown (see messagesFor) */
  seen: 'aiSeen',
  /** a question about it, not the work: the AI answers under it and it goes back to you undecided (see ASK_PREFIX) */
  ask: 'aiAsk',
  /** done, but the user has something to do now (test it, run a command, decide): what, in a line (see NEEDS_YOU_MARK) */
  needs: 'aiNeeds',
} as const

/**
 * Done, and over to you
 * ---------------------
 *
 * Many results end with something only the user can do: try it on the phone,
 * run `sudo nodaro-update`, fill in a key. That used to hide in the ✅ line,
 * so every finished to-do had to be read to find them. Now the agent says so
 * (complete_task's needs_you): `aiNeeds` holds it, a 👉 For you: line goes
 * under the ✅ line, the pill reads "For you", and the AI queue lists it under
 * "Waiting on you" until it's marked handled (or handed back to AI).
 */
export const NEEDS_YOU_MARK = '👉 For you:'

/**
 * A summary that still says the user has to do something, without needs_you: what, or null.
 * "Steps for you: …" (your AI's replies) or a "For you: …" / "You need to …" sentence.
 */
export function needsYouIn(text: string): string | null {
  const t = text.replace(/\s+/g, ' ').trim()
  const m =
    /(?:^|[.!?:]\s|\*\s?)(?:steps for you|for you|to do for you|your turn|next for you)\s*[:–—-]\s*(.+)/i.exec(t) ??
    /(?:^|[.!?]\s)((?:you(?:’|')ll need to|you need to|you have to|you must|please)\s+(?:run|restart|test|try|check|install|update|deploy|reload|merge|push|commit|set|add|fill|answer|decide|approve|confirm|enter|type|open|sign|log|turn)\b.+)/i.exec(t)
  if (!m) return null
  const what = m[1].replace(/^\*+|\*+$/g, '').trim()
  return what ? (what.length > 300 ? `${what.slice(0, 299).trimEnd()}…` : what) : null
}

/**
 * Asking about a to-do before deciding
 * ------------------------------------
 *
 * A to-do an AI filed for you ("Decide: should…") has a box to ask about it. Your question goes under it as a
 * ❔ Question line and it's Ready for AI with `aiAsk` set: the agent that claims it answers (complete_task),
 * the answer goes under it as a 💡 line, and it's back with you – not ticked, not handed to AI – to ask more,
 * hand to AI, or do yourself.
 */
export const ASK_PREFIX = '❔ Question:'
export const ANSWER_MARK = '💡'

/**
 * Something typed in the "Ask about this" box that is a go-ahead, not a question ("Yeah do it", "ok go ahead",
 * "yes please"): it should hand the to-do to AI to do, not ask about it. Only when it starts that way and has no
 * question mark in its first sentence ("yes, but why…?" is still a question).
 */
export function isGoAhead(text: string): boolean {
  const t = text.trim().toLowerCase().replace(/[’']/g, "'")
  const first = t.split(/(?<=[.!\n])\s*/)[0].trim()
  if (!first || first.includes('?')) return false
  // "yeah", "ok, sure" first (any number), then a go-ahead: a strong one may go on ("do it but in red"), a plain yes must end there
  const lead = /^(?:(?:yes|yeah|yep|yup|ya|sure|ok|okay|alright|absolutely|definitely|please|cool|great|perfect|agreed)\b[\s,!.-]*)*/.exec(first)![0]
  const rest = first.slice(lead.length)
  if (/^(?:do it|do that|do this|go ahead|go for it|build it|make it|ship it|let's do (?:it|this|that)|lets do (?:it|this|that)|please do|implement it|proceed|approved?|sounds good|looks good|lgtm)\b/.test(rest)) return true
  return lead.trim() !== '' && /^[\s,.!]*$/.test(rest)
}

/** The line a message to the agent starts with, written under its to-do from the box in the note. */
export const MESSAGE_PREFIX = '💬 Message:'

/**
 * Following up on a finished to-do: your follow-up goes under the same item as a 💬 Follow-up line, and it's Ready
 * for AI again – one to-do, one thread (prompt → ✅ result → 💬 follow-up → ✅ …), instead of a new item quoting it.
 */
export const FOLLOW_UP_PREFIX = '💬 Follow-up:'
const DONE_MARK = /^(✅|🚫)/

/** The latest 💬 Follow-up under a to-do, when it came after the AI's last ✅/🚫 there (so it's still to do), else null. */
export function followUpOf(el: Y.XmlElement): string | null {
  let out: string | null = null
  for (const c of el.toArray()) {
    if (!(c instanceof Y.XmlElement) || c.nodeName !== 'paragraph') continue
    const t = plainOf(c).trim()
    if (t.startsWith(FOLLOW_UP_PREFIX)) out = t.slice(FOLLOW_UP_PREFIX.length).trim() || '(see the pictures under it)'
    else if (DONE_MARK.test(t)) out = null
  }
  return out
}

/** Your messages under a to-do (its own 💬 Message lines, not those of the items inside it), in order. */
export function messagesOf(el: Y.XmlElement): string[] {
  const out: string[] = []
  for (const c of el.toArray()) {
    if (!(c instanceof Y.XmlElement) || c.nodeName !== 'paragraph') continue
    const t = plainOf(c).trim()
    if (t.startsWith(MESSAGE_PREFIX)) out.push(t.slice(MESSAGE_PREFIX.length).trim())
  }
  return out
}

/** The messages the agent working on it hasn't been shown yet; they count as shown from now on. */
export function takeNewMessages(el: Y.XmlElement): string[] {
  const all = messagesOf(el)
  const seen = Number(el.getAttribute(AI_ATTRS.seen) ?? 0) || 0
  if (all.length !== seen) el.setAttribute(AI_ATTRS.seen, all.length as unknown as string)
  return all.slice(seen)
}

/**
 * The task graph
 * --------------
 *
 * Like an issue tracker for agents: a to-do can wait for others (`after`):
 * it isn't offered to an agent until each of those is ticked or done by AI.
 * Nesting is the parent-child link. A blocker needs an `aiId` but not a status, so
 * any to-do can be one (the user's own, too). The links live on the items, so they
 * sync and merge like the rest of the note.
 */
export const PRIORITIES = ['force', 'high', 'low'] as const
export type Priority = (typeof PRIORITIES)[number]
/** force first, then high, normal, low */
export const priorityRank = (p: Priority | null) => (p === 'force' ? -1 : p === 'high' ? 0 : p === 'low' ? 2 : 1)

/** "aiId" or "noteId:aiId" → "noteId:aiId" (a bare id is in `noteId`'s note). */
export function fullRef(ref: string, noteId: string): string {
  return ref.includes(':') ? ref : `${noteId}:${ref}`
}
/** "noteId:aiId" as stored on an item in `noteId`'s note: bare when it's in the same note. */
export function storedRef(ref: string, noteId: string): string {
  return ref.startsWith(`${noteId}:`) ? ref.slice(noteId.length + 1) : ref
}
const REF = /^(?:[a-z0-9]{8,64}:)?[a-z0-9]{6,64}$/
/** The `after` attribute as a list of refs (as stored). */
export function parseAfter(v: unknown): string[] {
  return typeof v === 'string' ? [...new Set(v.split(/[\s,]+/).filter((r) => REF.test(r)))] : []
}

/** A to-do with an id (handed to AI, or linked to): what the graph needs of it. */
export interface TaskNode {
  el: Y.XmlElement
  id: string
  text: string
  /** ticked, or done by AI */
  done: boolean
  status: AiStatus | null
  after: string[]
  priority: Priority | null
  from: string | null
}

/** Every to-do in the note with an id, in order. */
export function taskNodes(doc: Y.Doc): TaskNode[] {
  const out: TaskNode[] = []
  const walk = (el: Y.XmlElement | Y.XmlFragment) => {
    for (const c of el.toArray()) {
      if (!(c instanceof Y.XmlElement)) continue
      if (c.nodeName === 'taskItem') {
        const id = c.getAttribute(AI_ATTRS.id) as unknown
        if (typeof id === 'string' && id) {
          const status = c.getAttribute(AI_ATTRS.status) as unknown
          const checked = c.getAttribute('checked') as unknown
          const first = c.toArray().find((x): x is Y.XmlElement => x instanceof Y.XmlElement)
          out.push({
            el: c,
            id,
            text: first ? plainOf(first).trim() : '',
            done: checked === true || checked === 'true' || status === 'done',
            status: isStatus(status) ? status : null,
            after: parseAfter(c.getAttribute(AI_ATTRS.after)),
            priority: readPriority(c.getAttribute(AI_ATTRS.priority)),
            from: (c.getAttribute(AI_ATTRS.from) as string | undefined) || null,
          })
        }
      }
      walk(c)
    }
  }
  walk(getContent(doc))
  return out
}

const readPriority = (v: unknown): Priority | null => ((PRIORITIES as readonly unknown[]).includes(v) ? (v as Priority) : null)

/** `aiFor` for a to-do meant for the AI models on your own Nodaro server */
export const YOUR_AI = 'your-ai'
/** the name it works under (in the note's tag) */
export const YOUR_AI_NAME = 'Your AI'

export const AI_STATUS_LABELS: Record<AiStatus, string> = {
  ready: 'Ready for AI',
  working: 'AI working',
  done: 'Done by AI',
  dropped: 'Dropped by AI',
  question: 'AI has a question',
}

export interface AiTask {
  el: Y.XmlElement
  id: string
  status: AiStatus
  /** working, but its lease ran out: free to claim */
  stale: boolean
  by: string | null
  key: string | null
  at: number | null
  lease: number | null
  note: string | null
  /** who may take it (YOUR_AI), or null for any AI app */
  for: string | null
  checked: boolean
  /** the item's own line */
  text: string
  /** what's nested under it (sub-items, notes), as plain lines */
  details: string[]
  /** the to-dos it waits for (refs as stored: see fullRef) */
  after: string[]
  priority: Priority | null
  /** found while doing this one ("noteId:aiId") */
  from: string | null
  /** only a question about it: answer, don't do it (see ASK_PREFIX) */
  ask: boolean
  /** done before; the user's latest 💬 Follow-up under it is what's to do now (see FOLLOW_UP_PREFIX) */
  followUp: string | null
  /** done, and the user has this to do now (see NEEDS_YOU_MARK) */
  needs: string | null
}

const isStatus = (s: unknown): s is AiStatus => typeof s === 'string' && (AI_STATUSES as readonly string[]).includes(s)
const num = (v: unknown) => (typeof v === 'number' ? v : typeof v === 'string' && v ? Number(v) : null)

/** The text of a block, without formatting. */
export function plainOf(el: Y.XmlElement | Y.XmlText): string {
  if (el instanceof Y.XmlText) return (el.toDelta() as { insert: unknown }[]).map((d) => (typeof d.insert === 'string' ? d.insert : '')).join('')
  if (el.nodeName === 'dueDate') return `!${el.getAttribute('date') ?? ''}`
  if (el.nodeName === 'noteLink') return `[[${el.getAttribute('title') ?? 'note'}]]`
  if (el.nodeName === 'hardBreak') return '\n'
  return el
    .toArray()
    .map((c) => (c instanceof Y.XmlElement || c instanceof Y.XmlText ? plainOf(c) : ''))
    .join('')
}

/** Is this taskItem in a to-do list (not a checklist you tick through)? */
export const isTodoItem = (el: Y.XmlElement) => el.nodeName === 'taskItem' && (el.parent as Y.XmlElement | null)?.getAttribute?.('kind') !== 'list'

export function readAiTask(el: Y.XmlElement, now = Date.now()): AiTask | null {
  const status = el.getAttribute(AI_ATTRS.status) as unknown
  const id = el.getAttribute(AI_ATTRS.id) as unknown
  if (!isStatus(status) || typeof id !== 'string' || !id) return null
  const lease = num(el.getAttribute(AI_ATTRS.lease))
  const kids = el.toArray().filter((c): c is Y.XmlElement => c instanceof Y.XmlElement)
  const details: string[] = []
  const walk = (e: Y.XmlElement, depth: number) => {
    if (e.nodeName === 'paragraph' || e.nodeName === 'heading' || e.nodeName === 'codeBlock') {
      const t = plainOf(e).trim()
      if (t) details.push(`${'  '.repeat(depth)}${t}`)
      return
    }
    if (e.nodeName === 'taskItem') {
      const c = e.getAttribute('checked') as unknown
      const [first, ...rest] = e.toArray().filter((x): x is Y.XmlElement => x instanceof Y.XmlElement)
      details.push(`${'  '.repeat(depth)}- [${c === true || c === 'true' ? 'x' : ' '}] ${first ? plainOf(first).trim() : ''}`)
      rest.forEach((r) => walk(r, depth + 1))
      return
    }
    if (e.nodeName === 'listItem') {
      const [first, ...rest] = e.toArray().filter((x): x is Y.XmlElement => x instanceof Y.XmlElement)
      details.push(`${'  '.repeat(depth)}- ${first ? plainOf(first).trim() : ''}`)
      rest.forEach((r) => walk(r, depth + 1))
      return
    }
    for (const c of e.toArray()) if (c instanceof Y.XmlElement) walk(c, depth)
  }
  kids.slice(1).forEach((k) => walk(k, 0))
  const checked = el.getAttribute('checked') as unknown
  return {
    el,
    id,
    status,
    stale: status === 'working' && lease !== null && lease < now,
    by: (el.getAttribute(AI_ATTRS.by) as string | undefined) ?? null,
    key: (el.getAttribute(AI_ATTRS.key) as string | undefined) ?? null,
    at: num(el.getAttribute(AI_ATTRS.at)),
    lease,
    note: (el.getAttribute(AI_ATTRS.note) as string | undefined) ?? null,
    for: (el.getAttribute(AI_ATTRS.for) as string | undefined) || null,
    checked: checked === true || checked === 'true',
    text: kids[0] ? plainOf(kids[0]).trim() : '',
    details,
    after: parseAfter(el.getAttribute(AI_ATTRS.after)),
    priority: readPriority(el.getAttribute(AI_ATTRS.priority)),
    from: (el.getAttribute(AI_ATTRS.from) as string | undefined) || null,
    ask: Boolean(el.getAttribute(AI_ATTRS.ask)),
    followUp: followUpOf(el),
    needs: (el.getAttribute(AI_ATTRS.needs) as string | undefined) || null,
  }
}

/** Every item in the note handed to AI, in order. */
export function findAiTasks(doc: Y.Doc, now = Date.now()): AiTask[] {
  const out: AiTask[] = []
  const walk = (el: Y.XmlElement | Y.XmlFragment) => {
    for (const c of el.toArray()) {
      if (!(c instanceof Y.XmlElement)) continue
      if (c.nodeName === 'taskItem') {
        const t = readAiTask(c, now)
        if (t) out.push(t)
      }
      walk(c)
    }
  }
  walk(getContent(doc))
  return out
}

/** Set (or clear, with null) task attributes on an item. */
export function setAiAttrs(el: Y.XmlElement, patch: Partial<Record<keyof typeof AI_ATTRS, string | number | null>>) {
  for (const [k, v] of Object.entries(patch) as [keyof typeof AI_ATTRS, string | number | null][]) {
    if (v === null || v === undefined) el.removeAttribute(AI_ATTRS[k])
    else el.setAttribute(AI_ATTRS[k], v as unknown as string)
  }
}
