import * as Y from 'yjs'
import { getContent, type FolderData } from './schema'
import { AI_ATTRS, parseAfter, storedRef } from './aiTasks'
import { extractTasks } from './due'
import { newId } from './ids'
import { projectsOf } from './board'

/**
 * The timeline
 * ============
 *
 * A project's to-dos as bars, from their start to their due date, with arrows for what comes after what. Like the
 * board it's a view of the to-dos where they are. Off unless switched on for a project; its subfolders have it too.
 *
 * - The start is kept on the item (`start`). The end is its due date, the same chip as anywhere else.
 * - "After" is the link AI to-dos have (aiAfter, see "The task graph" in aiTasks.ts). A to-do gets an id when a link
 *   needs one; that never hands it to AI (that takes a status).
 */

/** the taskItem attribute: the day it starts, YYYY-MM-DD */
export const START_ATTR = 'start'

/** Does this folder have a timeline: is it in a project that's set to use one? */
export const hasTimeline = (folders: FolderData[], folderId: string | null | undefined): boolean => projectsOf(folders, folderId).some((p) => p.project?.timeline)

/** A real day as YYYY-MM-DD (not 2026-02-30). */
export function isDay(v: unknown): v is string {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false
  const t = Date.parse(`${v}T00:00:00Z`)
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === v
}

/** An item's start, if it has one. */
export const startOf = (el: Y.XmlElement): string | null => {
  const v = el.getAttribute(START_ATTR) as unknown
  return isDay(v) ? v : null
}

/** Checklist item `i` (counted as in extractTasks), if it's a to-do that still has this text. */
export function taskAt(doc: Y.Doc, i: number, text: string): Y.XmlElement | null {
  if (extractTasks(doc).find((t) => t.i === i)?.text !== text) return null
  let n = -1
  const find = (el: Y.XmlElement | Y.XmlFragment): Y.XmlElement | null => {
    for (const c of el.toArray()) {
      if (!(c instanceof Y.XmlElement)) continue
      if (c.nodeName === 'taskItem' && ++n === i) return c
      const inner = find(c)
      if (inner) return inner
    }
    return null
  }
  return find(getContent(doc))
}

/** The due date chip of the item itself (not of the items in it): the one extractTasks reads. */
function dueChip(el: Y.XmlElement): Y.XmlElement | null {
  for (const c of el.toArray()) {
    if (!(c instanceof Y.XmlElement) || /^(task|bullet|ordered)List$/.test(c.nodeName)) continue
    const hit = c.nodeName === 'dueDate' ? c : dueChip(c)
    if (hit) return hit
  }
  return null
}

/**
 * Set (or clear, with null) a to-do's start and due date; what's left out stays. 'changed': it isn't there any more
 * with this text; 'order': it would start after it's due.
 */
export function setTaskDates(doc: Y.Doc, i: number, text: string, dates: { start?: string | null; due?: string | null }): 'ok' | 'changed' | 'order' {
  const el = taskAt(doc, i, text)
  if (!el) return 'changed'
  const chip = dueChip(el)
  const start = dates.start === undefined ? startOf(el) : dates.start
  const due = dates.due === undefined ? ((chip?.getAttribute('date') as string | undefined) ?? null) : dates.due
  if (start && due && start > due) return 'order'
  doc.transact(() => {
    if (dates.start === null) el.removeAttribute(START_ATTR)
    else if (dates.start) el.setAttribute(START_ATTR, dates.start)
    if (dates.due === undefined) return
    if (chip) {
      if (dates.due) return void chip.setAttribute('date', dates.due)
      const parent = chip.parent as Y.XmlElement
      return void parent.delete(parent.toArray().indexOf(chip), 1)
    }
    if (!dates.due) return
    const line = el.toArray().find((c): c is Y.XmlElement => c instanceof Y.XmlElement && c.nodeName === 'paragraph')
    if (!line) return
    const made = new Y.XmlElement('dueDate')
    made.setAttribute('date', dates.due)
    made.setAttribute('id', newId())
    const last = line.length ? line.get(line.length - 1) : null
    // (a space before it, without the formatting of the words it follows)
    if (last instanceof Y.XmlText) last.insert(last.length, ' ', {})
    else line.push([new Y.XmlText(' ')])
    line.push([made])
  })
  return 'ok'
}

/** The item's id, given one if it has none (a link needs it). */
export function idOf(el: Y.XmlElement): string {
  const had = el.getAttribute(AI_ATTRS.id) as unknown
  if (typeof had === 'string' && had) return had
  const id = newId()
  el.setAttribute(AI_ATTRS.id, id)
  return id
}

/** Make an item in `noteId`'s note come after the to-do `ref` ("noteId:aiId"), or not any more. */
export function setAfter(el: Y.XmlElement, noteId: string, ref: string, on: boolean) {
  // (by its id alone: it may have moved to another note since)
  const id = ref.split(':').pop()
  const rest = parseAfter(el.getAttribute(AI_ATTRS.after)).filter((r) => r.split(':').pop() !== id)
  const next = on ? [...rest, storedRef(ref, noteId)] : rest
  if (next.length) el.setAttribute(AI_ATTRS.after, next.join(' '))
  else el.removeAttribute(AI_ATTRS.after)
}
