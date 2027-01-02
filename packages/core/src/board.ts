import * as Y from 'yjs'
import { getContent, type FolderData, type FolderProject } from './schema'
import { askable, plainOf, readAiTask, type AiStatus, type AiTask, type Priority } from './aiTasks'
import { extractTasks, type Repeat } from './due'
import { startOf } from './timeline'

/**
 * The board
 * =========
 *
 * A project's to-dos as cards in columns. A project is a folder you made one; its subfolders and notes belong to it.
 * The board is a view of the to-dos where they are, not a copy: a card is the item in its note.
 *
 * - Every project has To do, Doing, Waiting and Done (AI to-dos need them), under names of its own if you like, and
 *   can have more columns between To do and Done.
 *
 * - A to-do of yours: Done is its tick; the columns between are kept on the item (`board`), and none is To do.
 * - One that waits for your go-ahead before an AI does it: Waiting, until you move it (To do is then kept on the item too).
 * - One handed to AI: its column comes from its AI status, and the board never changes that – so moving cards
 *   can't start, stop or finish an AI's work.
 */
export const BOARD_COLUMNS = ['todo', 'doing', 'waiting', 'done'] as const
/** one of BOARD_COLUMNS, or the id of a column a project added */
export type BoardColumn = string
export const isBoardColumn = (v: unknown): boolean => (BOARD_COLUMNS as readonly unknown[]).includes(v)

/** the taskItem attribute: the column it's in, unless that's To do or Done */
export const BOARD_ATTR = 'board'

export interface ProjectColumn {
  id: BoardColumn
  name: string
}
const COLUMN_NAMES: Record<string, string> = { todo: 'To do', doing: 'Doing', waiting: 'Waiting', done: 'Done' }
export const MAX_COLUMNS = 10

/** A project's columns in order: To do first, Done last, Doing and Waiting always among them. */
export function projectColumns(project: FolderProject | null | undefined): ProjectColumn[] {
  const saved = new Map<string, string>()
  for (const c of Array.isArray(project?.columns) ? project.columns : []) {
    if (typeof c?.id === 'string' && typeof c.name === 'string' && !saved.has(c.id)) saved.set(c.id, c.name.trim().slice(0, 40))
  }
  const col = (id: string): ProjectColumn => ({ id, name: saved.get(id) || COLUMN_NAMES[id] || 'Column' })
  const between = [...saved.keys()].filter((id) => id !== 'todo' && id !== 'done')
  for (const id of ['doing', 'waiting']) if (!between.includes(id)) between.push(id)
  return ['todo', ...between, 'done'].map(col)
}

/** The projects a folder is in, the nearest first (itself, when it's one). */
export function projectsOf(folders: FolderData[], folderId: string | null | undefined): FolderData[] {
  const byId = new Map(folders.filter((f) => !f.trashedAt).map((f) => [f.id, f]))
  const out: FolderData[] = []
  const seen = new Set<string>()
  for (let f = folderId ? byId.get(folderId) : undefined; f && !seen.has(f.id); f = f.parentId ? byId.get(f.parentId) : undefined) {
    seen.add(f.id)
    if (f.project && !f.project.off) out.push(f)
  }
  return out
}

/** Where a card shows among `columns`: one in a column that isn't there (removed, or a subproject's) is under way. */
export const shownColumn = (column: BoardColumn, columns: ProjectColumn[]): BoardColumn => (columns.some((c) => c.id === column) ? column : 'doing')

export interface BoardCard {
  /** its place among the note's checklist items – with `text`, finds it again (as in extractTasks) */
  i: number
  text: string
  /** what the card shows, when that isn't `text`: your own lines, without the AI's replies under them */
  label?: string
  column: BoardColumn
  /** the day it starts (see timeline.ts) */
  start?: string
  due?: string
  repeat?: Repeat | null
  /** its id, when it has one (handed to AI, or linked to) */
  id?: string
  /** a step inside an AI's to-do: part of that one's work */
  step?: true
  /** In an AI Task List, without an AI assignment. Kept on ticked cards for undo. */
  aiDraft?: true
  /** an AI filed it, or it's a decision: it waits for your go-ahead (goAheadOf) */
  go?: true
  /** handed to AI: the board only shows it */
  ai?: {
    status: AiStatus
    by: string | null
    priority: Priority | null
    needs: boolean
    /** you saved it for later: still in Waiting, but nothing to do now */
    later?: boolean
    /** what to know about it now: what's left for you, the AI's question, or how the work is going */
    note?: string
  }
}

/** Every checklist item, in the order extractTasks counts them. */
function itemElements(doc: Y.Doc): Y.XmlElement[] {
  const out: Y.XmlElement[] = []
  const walk = (el: Y.XmlElement | Y.XmlFragment) => {
    for (const c of el.toArray()) {
      if (!(c instanceof Y.XmlElement)) continue
      if (c.nodeName === 'taskItem') out.push(c)
      walk(c)
    }
  }
  walk(getContent(doc))
  return out
}

function aiColumn(t: AiTask): BoardColumn {
  // finished, but you still have something to do for it
  if (t.status === 'done' && t.needs) return 'waiting'
  if (t.checked || t.status === 'done' || t.status === 'dropped') return 'done'
  if (t.status === 'question') return 'waiting'
  // (an agent that went quiet: free to be taken again)
  return t.status === 'working' && !t.stale ? 'doing' : 'todo'
}

/** Its own blocks (not the lists in it), as text. */
const linesOf = (el: Y.XmlElement): string[] =>
  el.toArray().flatMap((c) => (c instanceof Y.XmlElement && !/^(task|bullet|ordered)List$/.test(c.nodeName) ? [plainOf(c).trim()] : []))

/** the lines a to-do gets once an AI is involved: its replies, and your questions and messages to it */
const THREAD = /^(✅|🚫|💡|❓|👉|❔|💬|🧩)/

/** Your own lines of a to-do, one under the other: note links as their words, no due date (the card has it apart). */
function labelOf(el: Y.XmlElement, withAi: boolean): string {
  const lines = linesOf(el)
  const end = withAi ? lines.findIndex((l, i) => i > 0 && THREAD.test(l)) : -1
  return (end < 0 ? lines : lines.slice(0, end))
    .map((l) => l.replace(/\[\[([^\]]*)\]\]/g, '$1').replace(/(^|\s)!\d{4}-\d{2}-\d{2}(?=[\s.,;:)]|$)/g, '$1').replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join('\n')
}

/** What its opened card says, while it's still current (a finished one's last progress line isn't). */
function aiSays(t: AiTask): string | null {
  if (t.status === 'done') return t.needs
  if (t.checked) return null
  if (t.status === 'working') return t.stale ? null : t.note
  if (t.status !== 'question' && t.status !== 'dropped') return null
  // the words are in its last ❓ or 🚫 line ("❓ Claude: Red or blue?")
  const mark = t.status === 'question' ? '❓' : '🚫'
  const line = linesOf(t.el).reverse().find((l) => l.startsWith(mark))
  if (!line) return t.note
  let words = line.slice(mark.length).trim().replace(/^Dropped:\s*/, '')
  if (t.by && words.startsWith(`${t.by}:`)) words = words.slice(t.by.length + 1).trim()
  return words.length > 400 ? `${words.slice(0, 399).trimEnd()}…` : words
}

/** A note's to-dos as cards, in order. What's nested under a to-do for AI is part of it, not a card (unless `steps`: then it's one marked `step`). */
export function boardCards(doc: Y.Doc, now = Date.now(), steps = false): BoardCard[] {
  const els = itemElements(doc)
  const out: BoardCard[] = []
  for (const t of extractTasks(doc)) {
    const el = els[t.i]
    if (!t.text || !el) continue
    const ai = readAiTask(el, now)
    const step = !ai && t.ai === 'handed'
    if (step && !steps) continue
    const own = el.getAttribute(BOARD_ATTR) as unknown
    const id = el.getAttribute('aiId') as unknown
    const column = ai ? aiColumn(ai) : t.done ? 'done' : typeof own === 'string' && own ? own : t.go ? 'waiting' : 'todo'
    // (a question you saved and then ticked is done)
    const later = Boolean(ai?.later) && column === 'waiting'
    const says = ai && [later && ai.laterWhy, aiSays(ai)].filter(Boolean).join(' · ')
    const label = labelOf(el, Boolean(id))
    const start = startOf(el)
    out.push({
      i: t.i,
      text: t.text,
      ...(label && label !== t.text ? { label } : {}),
      column,
      ...(t.go ? { go: true as const } : {}),
      ...(!ai && !t.go && t.ai && el.parent instanceof Y.XmlElement && el.parent.getAttribute('kind') === 'ai' ? { aiDraft: true as const } : {}),
      ...(start ? { start } : {}),
      ...(t.due ? { due: t.due } : {}),
      ...(t.repeat ? { repeat: t.repeat } : {}),
      ...(typeof id === 'string' && id ? { id } : {}),
      ...(step ? { step: true as const } : {}),
      ...(ai ? { ai: { status: ai.status, by: ai.by, priority: ai.priority, needs: Boolean(ai.needs), ...(later ? { later: true } : {}), ...(says ? { note: says } : {}) } } : {}),
    })
  }
  return out
}

/**
 * Put a to-do of yours in a column. 'changed': it isn't there any more with this text; 'ai': it's an AI's, or
 * inside one, so it stays where its status puts it. (Done only ticks it: a repeating one's next date is up to the caller.)
 */
export function setBoardColumn(doc: Y.Doc, i: number, text: string, column: BoardColumn): 'ok' | 'changed' | 'ai' {
  const t = extractTasks(doc).find((x) => x.i === i)
  const el = itemElements(doc)[i]
  if (!t || !el || t.text !== text) return 'changed'
  if (t.ai === 'handed') return 'ai'
  doc.transact(() => {
    // (To do is said for one that would wait for your go-ahead: it's yours now)
    const first = el.toArray().find((c): c is Y.XmlElement => c instanceof Y.XmlElement)
    const asks = askable({ aiId: el.getAttribute('aiId'), aiStatus: el.getAttribute('aiStatus'), aiFrom: el.getAttribute('aiFrom') }, first ? plainOf(first) : '')
    if (column !== 'done' && (column !== 'todo' || asks)) el.setAttribute(BOARD_ATTR, column)
    else el.removeAttribute(BOARD_ATTR)
    if (t.done !== (column === 'done')) el.setAttribute('checked', (column === 'done') as unknown as string)
  })
  return 'ok'
}
