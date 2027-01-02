import * as Y from 'yjs'
import { MAX_CHOICES, PLAN_QUESTIONS, PLAN_TITLE, WORKSPACE_DOC, createFolder, createNote, getContent, listFolders, noteDocName, plainOf, updateFolder, updateNote, type AiModel, type ListedModel, type ModelSize } from '@nodaro/core'
import type { Store } from './store'
import type { SyncEngine } from './sync'
import { binOnce, dayBinder, refreshMeta } from './aiTaskWrite'
import { markdownToNodes } from './importNotes'

/**
 * Plan first: one session reads all the queued to-dos before any is started
 * ==========================================================================
 *
 * With "Plan first" on, an automation that finds two or more to-dos Ready for AI
 * that no plan covers yet starts a planning session before doing any of them. It
 * reads them all (and the code they touch), and writes one "Plan · …" note in an
 * "AI Plans" folder: the order, the to-dos that overlap or would clash, shared
 * groundwork, risks and questions. It may order them (link_tasks), but it claims
 * nothing and changes no files. Each to-do then gets its own fresh session as
 * before (that keeps sessions small), told to read the plan first, so an earlier
 * to-do is built the way a later one will need it.
 *
 * Few and short plans: new to-dos wait a few minutes for the ones marked right after them, only those no
 * plan covers are planned (building on the earlier plans), and a to-do keeps its plan when a newer one is
 * written for others.
 *
 * Plans are kept apart from results: results stay under their to-dos and in
 * result notes; plans go in their own folder, a binder per day, one note per planning session.
 */

export const PLANS_FOLDER = 'AI Plans'
/** the plans per automation, newest first (which to-dos each covers, and its note); before: only the last one, not in a list */
export const PLANS_SETTING = 'automationPlans'

export interface PlanRecord {
  at: number
  /** '': the session wrote none (its to-dos start without one, and aren't planned again) */
  noteId: string
  title: string
  /** the to-dos ("noteId:itemId") it was written for */
  refs: string[]
}

export interface PlanTask {
  ref: string
  text: string
}

/** the to-do's own id: it stays the same when the to-do moves to another note */
const itemId = (ref: string) => ref.slice(ref.indexOf(':') + 1)

/** The newest plan written for this to-do, if any. */
export function planFor(ref: string, plans: PlanRecord[]): PlanRecord | null {
  let best: PlanRecord | null = null
  for (const p of plans) if ((!best || p.at > best.at) && p.refs.some((r) => itemId(r) === itemId(ref))) best = p
  return best
}

/** Plans kept per automation: enough for to-dos that wait a while (for others, or for your answer). */
export const MAX_PLANS = 40
/** New to-dos wait until none was marked for this long, so the ones you mark one after another get one plan… */
export const PLAN_QUIET = 3 * 60_000
/** …but no longer than this after the first of them */
export const PLAN_WAIT_MAX = 15 * 60_000

export interface QueuedTask extends PlanTask {
  /** when it was marked Ready for AI */
  at?: number | null
  /** to be started right away: it waits for no plan */
  force?: boolean
  /** the model you chose for it, and the one an AI suggested (automations.ts, modelFor) */
  model?: string | null
  pick?: string | null
  /** the kind of job you said it is (jobKinds.ts) */
  kind?: string | null
  /** low priority: it may wait for spare limit (automations.ts, startable) */
  low?: boolean
}

/**
 * What to do about the to-dos that would start now: `plan` these together first (two or more that no plan
 * covers), or hold them (`wait`) as more may be on their way. Neither: just start. One on its own needs no
 * plan. `now` null: you asked to start now, so nothing waits.
 */
export function planStep<T extends QueuedTask>(fresh: T[], plans: PlanRecord[], now: number | null): { plan: T[]; wait: T[] } {
  const none = { plan: [], wait: [] }
  if (fresh[0]?.force) return none
  const isNew = fresh.filter((t) => !planFor(t.ref, plans))
  if (!isNew.length) return none
  if (now !== null) {
    const marked = isNew.map((t) => t.at ?? 0)
    if (now - Math.max(...marked) < PLAN_QUIET && now - Math.min(...marked) < PLAN_WAIT_MAX) return { plan: [], wait: isNew }
  }
  return isNew.length >= 2 ? { plan: isNew, wait: [] } : none
}

/** "Plan · Wed 23 Dec 2026, 14:05" (in your time zone, once the app has said which: timeZone.ts) */
export function planTitle(at: number): string {
  const d = new Date(at)
  const day = d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })
  const time = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
  return `${PLAN_TITLE}${day.replace(/,/g, '')}, ${time}`
}

/** The earlier plans a new one builds on, and the to-dos still queued that they cover. */
export interface EarlierPlans {
  plans: PlanRecord[]
  queued: PlanTask[]
}

/** The plans covering what's still queued, and the last one (its "Changes along the way" are news); newest first, at most 3. */
export function earlierPlans(queued: PlanTask[], plans: PlanRecord[]): EarlierPlans {
  const real = plans.filter((p) => p.noteId).sort((a, b) => b.at - a.at)
  const covered = queued.filter((t) => planFor(t.ref, real))
  const use = new Set(covered.map((t) => planFor(t.ref, real)))
  return { plans: real.filter((p, i) => i === 0 || use.has(p)).slice(0, 3), queued: covered }
}

const short = (s: string, max: number) => s.replace(/\s+/g, ' ').slice(0, max)

/** What each model is for, as the planning session is told. */
const MODEL_GUIDE: [AiModel, string][] = [
  ['sonnet', 'small and clear, in a few files, with an approach your plan settles'],
  ['haiku', 'only trivial edits (a text, a label, a colour)'],
  ['opus', 'anything else that needs judgement, touches many files, or where a mistake is costly (data, sync, security, migrations)'],
  ['fable', 'only the few that are exceptionally hard'],
]

/** The same for another provider's models, by how strong you marked them. */
const SIZE_GUIDE: Record<ModelSize, string> = {
  strong: 'anything that needs judgement, touches many files, or where a mistake is costly (data, sync, security, migrations)',
  medium: 'small and clear, in a few files, with an approach your plan settles',
  small: 'only trivial edits (a text, a label, a colour)',
}

/** The prompt for the planning session (skipModels: those it may not choose; models: another provider's, instead of Claude's). */
export function planPrompt(tasks: PlanTask[], plan: { noteId: string; title: string }, earlier: EarlierPlans = { plans: [], queued: [] }, pickModels = false, skipModels: readonly AiModel[] = [], models?: readonly ListedModel[]): string {
  const list = tasks.map((t, i) => `${i + 1}. to-do "${t.ref}": ${short(t.text, 400)}`).join('\n')
  const before = earlier.plans.length
    ? [
        '',
        `Planned before: ${earlier.plans.map((p) => `"${p.title}" (id: ${p.noteId})`).join(', ')}. Read ${earlier.plans.length > 1 ? 'them' : 'it'} first (read_note, images: false) and build on ${earlier.plans.length > 1 ? 'them' : 'it'}: what's worked out there needn't be worked out or written again.`,
        ...(earlier.queued.length
          ? [
              `Still queued from ${earlier.plans.length > 1 ? 'those plans' : 'that plan'} (don't plan these again, only say how the new ones fit with them):`,
              ...earlier.queued.slice(0, 30).map((t) => `- to-do "${t.ref}": ${short(t.text, 120)}`),
              `If a new to-do changes how one of these should be done, add a line about it to its own plan with append_to_note, under "## Changes along the way" (or with that heading, if it isn't there yet): that's the plan its session reads.`,
            ]
          : []),
      ]
    : []
  const which = models
    ? `Choose the model for each to-do above, with link_tasks (model: its exact name). Only these: ${models.map((m) => `"${m.id}" (${m.size})`).join(', ')}. The aim is the best result first, and less cost where that costs no quality. ${(['strong', 'medium', 'small'] as const).filter((x) => models.some((m) => m.size === x)).map((x) => `${x}: ${SIZE_GUIDE[x]}.`).join(' ')}`
    : `Choose the Claude model for each to-do above, with link_tasks (model). The aim is the best result first, and fewer tokens where that costs no quality. ${MODEL_GUIDE.filter(([m]) => !skipModels.includes(m)).map(([m, what]) => `${m}: ${what}.`).join(' ')}${skipModels.length ? ` The user switched off ${skipModels.join(' and ')} for this: never choose ${skipModels.length > 1 ? 'those' : 'it'}, take the closest of the others.` : ''}`
  return [
    `Plan, don't build. ${tasks.length} to-dos are Ready for AI in this project's Nodaro notes (below, in the order they'd be taken). Each will be done later in a session of its own. Before any is started, look at them together so earlier work fits what later to-dos need, and no to-do undoes or clashes with another.`,
    '',
    list,
    ...before,
    '',
    'Steps:',
    `1. Read each to-do in full: read_note on its note (images: false) and find the item (the text above is cut short). Look through the code and notes they touch, enough to plan, not to build.`,
    `2. Work out: which to-dos overlap or touch the same code or screens; which would conflict, and how to avoid it; shared groundwork that serves several (build it once, in the first to-do that needs it); the best order; risks; and decisions only the user can make.`,
    `3. Write the plan into the note "${plan.title}" (id: ${plan.noteId}) with append_to_note, under these headings: "## Order" (each to-do as [[noteId:itemId]], with a line or two on the approach and the main files), "## Overlaps and conflicts", "## Shared groundwork", "## Watch out for", "## ${PLAN_QUESTIONS}" (leave out a heading with nothing under it). Be short and concrete: each later session reads all of it before its to-do. Aim for about 80 words per to-do in all, and don't say a thing twice. To-dos that have nothing to do with the others need only their line under "## Order".`,
    `   Under "## ${PLAN_QUESTIONS}", the user answers each question in the app by tapping one of its choices or writing their own. So: one list item per question, starting with the to-do it's about ([[noteId:itemId]]), in plain words with what they need to know to decide; and nested in it a list of 2 to ${MAX_CHOICES} short choices, the one you'd pick ending with "(suggested)". That one is used if they don't answer. Only questions whose answer changes the work.`,
    `4. Where one to-do must wait for another, order them with link_tasks (after). Set a priority only when the order clearly needs it.`,
    ...(pickModels
      ? [
          `5. ${which} When in doubt, take the stronger one: a failed try costs more than it saves. A model the user chose themselves is used instead of yours. Don't list the models in the plan.`,
        ]
      : []),
    '',
    `Don't claim_task, complete_task, ask_user or drop_task on any of them, and don't change any files or commit: this session only plans. If something is missing that needs a to-do of its own, file it with create_task (made_from: "${plan.noteId}", note: the note of the to-dos it goes with, ready: false: the user decides whether it’s done), so the user can see it came from this plan. Stop once the plan is written.`,
  ].join('\n')
}

/** Said to a to-do's run when a plan covers it. */
export function planLine(plan: PlanRecord): string {
  return `\n\nBefore starting, read the plan "${plan.title}" (read_note "${plan.noteId}", images: false): it was written after looking at all the queued to-dos together. Follow its approach and order for this to-do. If you do it differently, or find something that changes later to-dos, add a line about it to that plan with append_to_note under "## Changes along the way": two sentences at most, and only what a later to-do has to know, as every later session reads it (what you did goes in your summary). A 💬 Answer line under a question there is the user's decision: follow it. A question without one: go with what's suggested.`
}

/** The "AI Plans" folder inside the project's folder, made the first time. */
function plansFolder(ws: Y.Doc, parentId: string | null): string {
  const found = listFolders(ws).find((f) => !f.trashedAt && !f.archivedAt && f.kind !== 'binder' && f.name === PLANS_FOLDER && (f.parentId ?? null) === parentId)
  if (found) return found.id
  const id = createFolder(ws, { name: PLANS_FOLDER, parentId })
  // its day binders, newest first
  updateFolder(ws, id, { sort: 'created' })
  return id
}

/** Once per server: the plans written before day binders, into them (they're moved, so links to them keep working). */
export const binOldPlans = (ctx: { sync: SyncEngine; store: Store }) =>
  binOnce(ctx, { setting: 'plansBinned', folder: PLANS_FOLDER, what: 'AI plan', which: (n) => n.title.startsWith(PLAN_TITLE) })

/** The blocks a plan's note starts with: its title, and the line saying what it is. */
const HEAD_BLOCKS = 2

/** A new plan note, in the day's binder in the project's "AI Plans" folder. */
export async function makePlanNote(sync: SyncEngine, parentId: string | null, at: number, tasks: PlanTask[], earlier: PlanRecord[] = [], author?: string | null): Promise<{ noteId: string; title: string }> {
  const title = planTitle(at)
  let noteId = ''
  await sync.change(WORKSPACE_DOC, (ws) => {
    noteId = createNote(ws, { title, folderId: dayBinder(ws, plansFolder(ws, parentId), at) })
  })
  const on = earlier.length ? ` Builds on ${earlier.map((p) => `[[${p.title}]]`).join(', ')}.` : ''
  const md = `# ${title}\n\n*The plan for ${tasks.length} to-dos Ready for AI, written before any of them was started, by reading them together. Each to-do's session reads it first. (Results stay under the to-dos.)*${on}\n`
  await sync.change(noteDocName(noteId), (doc) => {
    const blocks = markdownToNodes(md, { attach: () => null, noteFor: (t) => earlier.find((p) => p.title === t)?.noteId ?? null })
    getContent(doc).insert(0, blocks)
    if (author) blocks[1].push([new Y.XmlText(` Written by ${author}.`)])
  })
  await refreshMeta({ sync }, noteId, true)
  return { noteId, title }
}

/** Did the session write its plan? A note left with nothing but its heading goes to Recently deleted. */
export async function keepPlanNote(sync: SyncEngine, noteId: string): Promise<boolean> {
  const doc = sync.getDoc(noteDocName(noteId))
  if (!doc) return false
  const blocks = getContent(doc)
    .toArray()
    .filter((b) => b instanceof Y.XmlElement && (b.nodeName !== 'paragraph' || plainOf(b).trim()))
  if (blocks.length > HEAD_BLOCKS) return true
  await sync.change(WORKSPACE_DOC, (ws) => updateNote(ws, noteId, { trashedAt: Date.now() }))
  return false
}
