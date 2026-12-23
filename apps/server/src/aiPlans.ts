import { WORKSPACE_DOC, createFolder, createNote, getContent, getFolders, noteDocName, readFolder } from '@nodaro/core'
import type { SyncEngine } from './sync'
import { refreshMeta } from './aiTaskWrite'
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
 * Plans are kept apart from results: results stay under their to-dos and in
 * result notes; plans go in their own folder, one note per planning session.
 */

export const PLANS_FOLDER = 'AI Plans'
/** the last plan per automation (which to-dos it covered, and its note) */
export const PLANS_SETTING = 'automationPlans'

export interface PlanRecord {
  at: number
  noteId: string
  title: string
  /** the to-dos ("noteId:itemId") it was written for */
  refs: string[]
}

export interface PlanTask {
  ref: string
  text: string
}

/**
 * Is a new plan due? Two or more to-dos are ready, and two or more of them aren't in the last plan.
 * One newly marked to-do among planned ones doesn't start another planning session (that would cost
 * a session per to-do); its run still reads the last plan.
 */
export function planDue(ready: string[], last: PlanRecord | null): boolean {
  if (ready.length < 2) return false
  const known = new Set(last?.refs ?? [])
  return ready.filter((r) => !known.has(r)).length >= 2
}

/** "Plan · Wed 23 Dec 2026, 14:05" (the server's time zone) */
export function planTitle(at: number): string {
  const d = new Date(at)
  const day = d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })
  const time = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
  return `Plan · ${day.replace(/,/g, '')}, ${time}`
}

/** The prompt for the planning session. */
export function planPrompt(tasks: PlanTask[], plan: { noteId: string; title: string }): string {
  const list = tasks.map((t, i) => `${i + 1}. to-do "${t.ref}": ${t.text.replace(/\s+/g, ' ').slice(0, 400)}`).join('\n')
  return [
    `Plan, don't build. ${tasks.length} to-dos are Ready for AI in this project's Nodaro notes (below, in the order they'd be taken). Each will be done later in a session of its own. Before any is started, look at them together so earlier work fits what later to-dos need, and no to-do undoes or clashes with another.`,
    '',
    list,
    '',
    'Steps:',
    `1. Read each to-do in full: read_note on its note (images: false) and find the item (the text above is cut short). Look through the code and notes they touch, enough to plan, not to build.`,
    `2. Work out: which to-dos overlap or touch the same code or screens; which would conflict, and how to avoid it; shared groundwork that serves several (build it once, in the first to-do that needs it); the best order; risks; and decisions only the user can make.`,
    `3. Write the plan into the note "${plan.title}" (id: ${plan.noteId}) with append_to_note, under these headings: "## Order" (each to-do as [[noteId:itemId]], with a line or two on the approach and the main files), "## Overlaps and conflicts", "## Shared groundwork", "## Watch out for", "## Questions for you" (leave out a heading with nothing under it). Be short and concrete: each later session reads this before its to-do.`,
    `4. Where one to-do must wait for another, order them with link_tasks (after). Set a priority only when the order clearly needs it.`,
    '',
    `Don't claim_task, complete_task, ask_user or drop_task on any of them, and don't change any files or commit: this session only plans. Stop once the plan is written.`,
  ].join('\n')
}

/** Said to a to-do's run when a plan covers it. */
export function planLine(plan: PlanRecord): string {
  return `\n\nBefore starting, read the plan "${plan.title}" (read_note "${plan.noteId}", images: false): it was written after looking at all the queued to-dos together. Follow its approach and order for this to-do. If you do it differently, or find something that changes later to-dos, add a line about it to that plan with append_to_note under "## Changes along the way".`
}

/** The "AI Plans" folder inside the project's folder (made the first time), and a new plan note in it. */
export async function makePlanNote(sync: SyncEngine, parentId: string | null, at: number, tasks: PlanTask[]): Promise<{ noteId: string; title: string }> {
  const title = planTitle(at)
  let noteId = ''
  await sync.change(WORKSPACE_DOC, (ws) => {
    let folderId: string | null = null
    getFolders(ws).forEach((m) => {
      const f = readFolder(m)
      if (!folderId && !f.trashedAt && f.name === PLANS_FOLDER && (f.parentId ?? null) === parentId) folderId = f.id
    })
    folderId ??= createFolder(ws, { name: PLANS_FOLDER, parentId })
    noteId = createNote(ws, { title, folderId })
  })
  const md = `# ${title}\n\n*Claude's plan for ${tasks.length} to-dos Ready for AI, written before any was started, by reading them all together. Each to-do's session reads it first. (Results stay under the to-dos.)*\n`
  await sync.change(noteDocName(noteId), (doc) => getContent(doc).insert(0, markdownToNodes(md, { attach: () => null, noteFor: () => null })))
  await refreshMeta({ sync }, noteId, true)
  return { noteId, title }
}
