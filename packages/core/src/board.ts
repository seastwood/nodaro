import * as Y from 'yjs'
import { getContent, type FolderData, type FolderProject } from './schema'
import { readAiTask, type AiStatus, type AiTask, type Priority } from './aiTasks'
import { extractTasks, type Repeat } from './due'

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
  column: BoardColumn
  due?: string
  repeat?: Repeat | null
  /** its id, when it has one (handed to AI, or linked to) */
  id?: string
  /** handed to AI: the board only shows it */
  ai?: { status: AiStatus; by: string | null; priority: Priority | null; needs: boolean }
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

/** A note's to-dos as cards, in order. What's nested under a to-do for AI is part of it, not a card. */
export function boardCards(doc: Y.Doc, now = Date.now()): BoardCard[] {
  const els = itemElements(doc)
  const out: BoardCard[] = []
  for (const t of extractTasks(doc)) {
    const el = els[t.i]
    if (!t.text || !el) continue
    const ai = readAiTask(el, now)
    if (!ai && t.ai === 'handed') continue
    const own = el.getAttribute(BOARD_ATTR) as unknown
    const id = el.getAttribute('aiId') as unknown
    out.push({
      i: t.i,
      text: t.text,
      column: ai ? aiColumn(ai) : t.done ? 'done' : typeof own === 'string' && own ? own : 'todo',
      ...(t.due ? { due: t.due } : {}),
      ...(t.repeat ? { repeat: t.repeat } : {}),
      ...(typeof id === 'string' && id ? { id } : {}),
      ...(ai ? { ai: { status: ai.status, by: ai.by, priority: ai.priority, needs: Boolean(ai.needs) } } : {}),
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
    if (column !== 'todo' && column !== 'done') el.setAttribute(BOARD_ATTR, column)
    else el.removeAttribute(BOARD_ATTR)
    if (t.done !== (column === 'done')) el.setAttribute('checked', (column === 'done') as unknown as string)
  })
  return 'ok'
}
