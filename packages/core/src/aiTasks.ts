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
  /** what an agent made it from: the to-do it was doing, or splitting into steps ("noteId:aiId"), or a note like a plan ("noteId") */
  from: 'aiFrom',
  /** how many of your 💬 Message lines under it the agent working on it has been shown (see messagesFor) */
  seen: 'aiSeen',
  /** a question about it, not the work: the AI answers under it and it goes back to you undecided (see ASK_PREFIX) */
  ask: 'aiAsk',
  /** done, but the user has something to do now (test it, run a command, decide): what, in a line (see NEEDS_YOU_MARK) */
  needs: 'aiNeeds',
  /** saved for later: something of yours to do (a question, or what's in `needs`) that can't be done yet; when, in ms (see savedForLater) */
  later: 'aiLater',
  /** …and why, in your words ("needs a paid Gemini account") */
  laterWhy: 'aiLaterWhy',
  /** where you put it in the queue (dragged in the Workspace's Jobs): a number, lower first, within its priority (see compareQueue) */
  order: 'aiOrd',
  /** a pause point: automations stop before this one until you continue (see QUEUE ORDER) */
  pause: 'aiPause',
  /** the model you chose for it ('fable', 'opus', 'sonnet', 'haiku', or one on its automation's own list; none: Auto) */
  model: 'aiModel',
  /** the model an AI suggested for it (the planning session): used on Auto, when its automation lets Claude choose */
  pick: 'aiPick',
  /** the kind of job you said it is: the id of a line in the project's "Who does what" list, which says the AI and model */
  kind: 'aiKind',
} as const

/** On each line written under a to-do (a reply, your answer or message) and a result note's last line: when, in ms. Not shown as text. */
export const REPLY_AT = 'replyAt'
/** On a 🧩 line under a to-do: the id of the skill an AI suggested there, while you haven't said yes or no (server: skillIdeas.ts). */
export const SKILL_IDEA = 'skillIdea'
export const SKILL_IDEA_MARK = '🧩'

/**
 * The right model for each to-do
 * ------------------------------
 *
 * A small, clear to-do doesn't need the model a hard one does. `aiModel` is your own choice and always counts.
 * Without one it's on Auto: the automation's model, or – when the automation lets Claude choose – `aiPick`, set by
 * the planning session that reads the queued to-dos anyway (link_tasks). The two are kept apart so an AI can never
 * change what you chose.
 */
export const AI_MODELS = ['fable', 'opus', 'sonnet', 'haiku'] as const
export type AiModel = (typeof AI_MODELS)[number]
export const readAiModel = (v: unknown): AiModel | null => ((AI_MODELS as readonly unknown[]).includes(v) ? (v as AiModel) : null)
/** The model to try once when a smaller one didn't finish a to-do (Opus is as far as it goes by itself). */
export const strongerModel = (m: unknown): AiModel | null => (m === 'haiku' ? 'sonnet' : m === 'sonnet' ? 'opus' : null)
/** A model an AI picked, without those you switched off for that: the next smaller one, or else the next stronger (AI_MODELS goes from strong to small). */
export function allowedPick(pick: AiModel, skip: readonly AiModel[]): AiModel {
  const i = AI_MODELS.indexOf(pick)
  return [...AI_MODELS.slice(i), ...AI_MODELS.slice(0, i).reverse()].find((m) => !skip.includes(m)) ?? pick
}

/**
 * Models of another provider
 * --------------------------
 *
 * An automation on OpenRouter, LM Studio, vLLM… has a short list of the provider's models it may use, each marked by
 * size. A to-do then holds that model's own name (`aiModel`, `aiPick`). One that isn't on the list of the automation
 * that takes it (chosen for another, or removed since) counts as none: Auto.
 */
export const MODEL_SIZES = ['strong', 'medium', 'small'] as const
export type ModelSize = (typeof MODEL_SIZES)[number]
export interface ListedModel {
  id: string
  size: ModelSize
}
/** A model's name as a to-do holds it: one of Claude's four, or a provider's ("qwen/qwen3-coder:free"). */
export const readModelName = (v: unknown): string | null => (typeof v === 'string' && /^[\w~@][\w.:/@+~\[\]-]{0,199}$/.test(v) ? v : null)
/** The next stronger model on a list, by its marks: the first one of the next larger size there is. */
export function strongerListed(id: string, list: readonly ListedModel[]): string | null {
  const at = list.find((m) => m.id === id)
  if (!at) return null
  for (let i = MODEL_SIZES.indexOf(at.size) - 1; i >= 0; i--) {
    const next = list.find((m) => m.size === MODEL_SIZES[i])
    if (next) return next.id
  }
  return null
}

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
 * Saved for later
 * ---------------
 *
 * Some of what's over to you can't be done yet (it waits for a paid account, say). Such a to-do – a question too – can be
 * saved for later, with a reason: it's listed apart and no longer counts as waiting on you, until you bring it back.
 * It's an extra on the item and not a status, so an app that doesn't know it still shows the to-do as For you. It only
 * counts while there is something of yours to put off: once handled, answered or handed back, it means nothing.
 */
export const canSaveForLater = (status: unknown, needs: unknown): boolean => status === 'question' || (status === 'done' && Boolean(needs))
export const savedForLater = (status: unknown, needs: unknown, later: unknown): boolean => Boolean(later) && canSaveForLater(status, needs)
/** The most characters a reason keeps. */
export const MAX_LATER_WHY = 200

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
    if (t.startsWith(FOLLOW_UP_PREFIX)) out = t.slice(FOLLOW_UP_PREFIX.length).trim() || '(see the pictures or videos under it)'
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

/**
 * Queue order
 * -----------
 *
 * One order for the to-dos Ready for AI, used wherever it matters: the runs (what an automation takes next), the
 * Workspace's Jobs list, the AI queue and MCP's list_tasks. Priority first (force, high, normal, low); within a
 * priority, the ones you put in place by dragging (`aiOrd`, lowest first), then the rest by when they were marked
 * ready (oldest first). A drag writes only the moved to-do (a number between its new neighbours), unless some of
 * the ones around it have no place yet: then they get one too, in the order shown (see reorderQueue).
 *
 * A pause point (`aiPause`) holds the queue before that to-do: a run that's going finishes, but no new one starts
 * for it or anything after it, until you continue (which clears it).
 */
export interface QueueKey {
  priority: Priority | null
  order?: number | null
  at?: number | null
}

export function compareQueue(a: QueueKey, b: QueueKey): number {
  const pa = a.order ?? null
  const pb = b.order ?? null
  return (
    priorityRank(a.priority) - priorityRank(b.priority) ||
    (pa !== null && pb !== null ? pa - pb : pa !== null ? -1 : pb !== null ? 1 : 0) ||
    (a.at ?? 0) - (b.at ?? 0)
  )
}

/** A list in queue order (stable: ties keep the order they came in). */
export function inQueueOrder<T extends QueueKey>(list: T[]): T[] {
  return list
    .map((t, i) => ({ t, i }))
    .sort((a, b) => compareQueue(a.t, b.t) || a.i - b.i)
    .map((x) => x.t)
}

/** The ready ones that may start now: those before the first pause point (the list in queue order). */
export function beforePause<T extends { pause?: boolean }>(list: T[]): T[] {
  const i = list.findIndex((t) => t.pause)
  return i < 0 ? list : list.slice(0, i)
}

/**
 * Moving a to-do in the queue: the list as it is now (in queue order) and where the moved one goes (its index once
 * it's taken out). Returns what to write: each to-do's new priority (it takes on its new neighbours' priority, so
 * the order holds; never "force") and order number. Only the moved one, when its neighbours have numbers already.
 */
export function reorderQueue<T extends QueueKey & { ref: string }>(list: T[], ref: string, to: number): Map<string, { priority: Priority | null; order: number }> {
  const from = list.findIndex((t) => t.ref === ref)
  const out = new Map<string, { priority: Priority | null; order: number }>()
  if (from < 0) return out
  const rest = list.filter((_, i) => i !== from)
  const at = Math.max(0, Math.min(rest.length, to))
  const above = rest[at - 1]
  const below = rest[at]
  // the priority it lands in: the one above it (or below, at the top); force stays force only if it was
  const near = above ?? below
  let priority: Priority | null = near ? near.priority : list[from].priority
  if (priority === 'force' && list[from].priority !== 'force') priority = below && below.priority !== 'force' ? below.priority : 'high'
  const moved = { ...list[from], priority }
  const next = [...rest.slice(0, at), moved, ...rest.slice(at)]
  const group = next.filter((t) => t.priority === priority)
  const i = group.findIndex((t) => t.ref === ref)
  const prev = group[i - 1]
  const after = group[i + 1]
  const num = (t: QueueKey | undefined) => (t && typeof t.order === 'number' && Number.isFinite(t.order) ? t.order : null)
  const lo = prev ? num(prev) : null
  const hi = after ? num(after) : null
  // its neighbours have places: only it moves (between them, or a step past the end)
  if ((prev ? lo !== null : true) && (after ? hi !== null : true) && (lo === null || hi === null || hi - lo > 1e-9)) {
    const order = lo !== null && hi !== null ? (lo + hi) / 2 : lo !== null ? lo + 1024 : hi !== null ? hi - 1024 : 0
    out.set(ref, { priority, order })
    return out
  }
  // else the whole priority group gets places, in the order shown
  group.forEach((t, k) => {
    const order = (k + 1) * 1024
    if (t.ref === ref || num(t) !== order) out.set(t.ref, { priority: t.priority, order })
  })
  return out
}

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
  /** its place in the queue, when you put it there (aiOrd) */
  order: number | null
  /** a pause point before it (aiPause) */
  pause: boolean
  /** when its status last changed */
  at: number | null
  /** working: the claim holds until (ms) */
  lease: number | null
  /** finished before, and Ready for AI again because of your follow-up */
  again: boolean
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
            order: finite(c.getAttribute(AI_ATTRS.order)),
            pause: Boolean(c.getAttribute(AI_ATTRS.pause)),
            at: num(c.getAttribute(AI_ATTRS.at)),
            lease: num(c.getAttribute(AI_ATTRS.lease)),
            again: (status === 'ready' || status === 'working') && followUpOf(c) !== null,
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
  /** made from this to-do ("noteId:aiId") or note ("noteId") */
  from: string | null
  /** only a question about it: answer, don't do it (see ASK_PREFIX) */
  ask: boolean
  /** done before; the user's latest 💬 Follow-up under it is what's to do now (see FOLLOW_UP_PREFIX) */
  followUp: string | null
  /** done, and the user has this to do now (see NEEDS_YOU_MARK) */
  needs: string | null
  /** you saved it for later (see savedForLater) */
  later: boolean
  /** why, when you said so */
  laterWhy: string | null
  /** its place in the queue, when you put it there (see compareQueue) */
  order: number | null
  /** a pause point before it: automations don't start it (or what comes after it) until you continue */
  pause: boolean
  /** the model you chose for it (null: Auto): one of Claude's (readAiModel), or a name on its automation's list */
  model: string | null
  /** the model an AI suggested for it (see AI_ATTRS.pick) */
  pick: string | null
  /** the kind of job you said it is (AI_ATTRS.kind; null: everything else) */
  kind: string | null
}

const isStatus = (s: unknown): s is AiStatus => typeof s === 'string' && (AI_STATUSES as readonly string[]).includes(s)
const num = (v: unknown) => (typeof v === 'number' ? v : typeof v === 'string' && v ? Number(v) : null)
const finite = (v: unknown) => {
  const n = num(v)
  return n !== null && Number.isFinite(n) ? n : null
}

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

/** A to-do you can hand to AI with one tap, or ask about first: one an AI filed for you, or a "Decide: …" one, not handed to AI or ticked. */
export const askable = (a: Record<string, unknown>, text: string): boolean => !a.aiStatus && Boolean(a.aiId) && !a.checked && (Boolean(a.aiFrom) || isDecision(text))
export const isDecision = (text: string): boolean => /^decide\b/i.test(text.trim())

/**
 * Does it wait for your go-ahead? Worked out, never stored: an askable one you haven't taken on yourself, by putting it in a
 * column of the board other than Waiting ("I'll do it" puts it in To do). `inAi`: it's a step inside an AI's to-do, so part
 * of that one's work, unless it's a decision for you.
 */
export const awaitsGo = (a: Record<string, unknown>, text: string, inAi: boolean): boolean => askable(a, text) && (!a.board || a.board === 'waiting') && (!inAi || isDecision(text))

/** One of those you took on yourself: an ordinary to-do of yours, also in an AI Task List. */
export const takenOn = (a: Record<string, unknown>, text: string, inAi: boolean): boolean => askable({ ...a, checked: false }, text) && Boolean(a.board) && a.board !== 'waiting' && (!inAi || isDecision(text))

/** The same for an item in a note, with its id and first line: 'go' waits for your go-ahead, 'mine' you took on. Null: neither. */
export function goAheadOf(el: Y.XmlElement): { id: string; text: string; state: 'go' | 'mine' } | null {
  const id = el.getAttribute(AI_ATTRS.id) as unknown
  if (typeof id !== 'string' || !id || el.getAttribute(AI_ATTRS.status)) return null
  const first = el.toArray().find((c): c is Y.XmlElement => c instanceof Y.XmlElement)
  const text = first ? plainOf(first).trim() : ''
  if (!text) return null
  const checked = el.getAttribute('checked') as unknown
  const a = { aiId: id, aiFrom: el.getAttribute(AI_ATTRS.from), board: el.getAttribute('board'), checked: checked === true || checked === 'true' }
  let inAi = false
  for (let p = el.parent; p instanceof Y.XmlElement && !inAi; p = p.parent) inAi = p.nodeName === 'taskItem' && Boolean(p.getAttribute(AI_ATTRS.status))
  return awaitsGo(a, text, inAi) ? { id, text, state: 'go' } : takenOn(a, text, inAi) ? { id, text, state: 'mine' } : null
}

/** A to-do's first line as a link to it shows it: note links as their words, no due date, not too long. */
export function itemLabel(text: string): string {
  const t = text
    .replace(/\[\[([^\]]*)\]\]/g, '$1')
    .replace(/(^|\s)!\d{4}-\d{2}-\d{2}(@\d{1,2}:\d{2})?(?=[\s.,;:)]|$)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
  return (t.length > 60 ? `${t.slice(0, 59)}…` : t) || 'a to-do'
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
  const needs = (el.getAttribute(AI_ATTRS.needs) as string | undefined) || null
  const later = savedForLater(status, needs, el.getAttribute(AI_ATTRS.later))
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
    needs,
    later,
    laterWhy: later ? (el.getAttribute(AI_ATTRS.laterWhy) as string | undefined) || null : null,
    order: finite(el.getAttribute(AI_ATTRS.order)),
    pause: Boolean(el.getAttribute(AI_ATTRS.pause)),
    model: readModelName(el.getAttribute(AI_ATTRS.model)),
    pick: readModelName(el.getAttribute(AI_ATTRS.pick)),
    kind: (el.getAttribute(AI_ATTRS.kind) as string | undefined) || null,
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

/** `aiBy` of one you marked done yourself: its pill reads "Done · you". */
export const DONE_BY_YOU = 'you'

/**
 * "Mark as done" on an AI to-do in any state: nothing more is asked of you or of AI. It's ticked as well (a repeating one
 * moves on to its next date instead, and loses its AI state), and what was said under it stays.
 */
export const doneByYou = (at = Date.now()) =>
  ({ status: 'done', by: DONE_BY_YOU, at, lease: null, key: null, note: null, ask: null, needs: null, later: null, laterWhy: null }) satisfies Partial<Record<keyof typeof AI_ATTRS, string | number | null>>

/** Set (or clear, with null) task attributes on an item. */
export function setAiAttrs(el: Y.XmlElement, patch: Partial<Record<keyof typeof AI_ATTRS, string | number | null>>) {
  for (const [k, v] of Object.entries(patch) as [keyof typeof AI_ATTRS, string | number | null][]) {
    if (v === null || v === undefined) el.removeAttribute(AI_ATTRS[k])
    else el.setAttribute(AI_ATTRS[k], v as unknown as string)
  }
}
