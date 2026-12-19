import * as Y from 'yjs'
import { getFolders, getNotes, getSettings, readFolder, readNote, type NoteData } from './schema'
import { createFolder, createNote, updateNote } from './workspace'
import { occurrences } from './due'

/**
 * Daily notes
 * ===========
 *
 * One tap opens today's note: one note per day, in a "Daily notes" folder,
 * made the first time it's asked for. A daily note is an ordinary note
 * marked with its day (`daily: "YYYY-MM-DD"` in its entry), so renaming it
 * or moving it elsewhere doesn't make a second one. The folder is
 * remembered in the library's settings (`dailyFolderId`), so it can be
 * renamed too.
 *
 * Dated to-dos aren't copied into it: the note shows them live at its top
 * (dailyAgenda), so ticking one there ticks it in its own note.
 */

export const DAILY_FOLDER_NAME = 'Daily notes'
const SETTING = 'dailyFolderId'

/** "Saturday, December 19, 2026" – a daily note's title. */
export function dailyTitle(date: string, locale?: string): string {
  const [y, m, d] = date.split('-').map(Number)
  return new Date(y, m - 1, d).toLocaleDateString(locale, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })
}

/** The daily note for `date` (the first made, if two devices made one at once), or null. */
export function findDailyNote(doc: Y.Doc, date: string): string | null {
  let best: NoteData | null = null
  getNotes(doc).forEach((m) => {
    if (m.get('daily') !== date) return
    const n = readNote(m)
    if (!n.trashedAt && (!best || n.createdAt < best.createdAt)) best = n
  })
  return (best as NoteData | null)?.id ?? null
}

/** The folder daily notes go in: the remembered one, else a "Daily notes" folder at the top level (made if needed). */
export function dailyFolder(doc: Y.Doc): string {
  const settings = getSettings(doc)
  const folders = getFolders(doc)
  const saved = settings.get(SETTING) as string | undefined
  const live = (id: string | undefined) => {
    const m = id ? folders.get(id) : undefined
    return m && !readFolder(m).trashedAt ? id! : null
  }
  if (live(saved)) return saved!
  let found: string | null = null
  folders.forEach((m, id) => {
    const f = readFolder(m)
    if (!found && !f.trashedAt && !f.parentId && f.name === DAILY_FOLDER_NAME) found = id
  })
  const id = found ?? createFolder(doc, { name: DAILY_FOLDER_NAME })
  settings.set(SETTING, id)
  return id
}

/** Today's (or `date`'s) daily note: the one there is, or a new one. `created` says which. */
export function ensureDailyNote(doc: Y.Doc, date: string, locale?: string): { id: string; created: boolean } {
  const have = findDailyNote(doc, date)
  if (have) return { id: have, created: false }
  let id = ''
  doc.transact(() => {
    id = createNote(doc, { folderId: dailyFolder(doc), title: dailyTitle(date, locale) })
    updateNote(doc, id, { daily: date })
  })
  return { id, created: true }
}

/** One due item shown at the top of a daily note. */
export interface AgendaItem {
  noteId: string
  noteTitle: string
  /** the dueDate node's id */
  id: string
  date: string
  text: string
  time?: string | null
  repeat?: NoteData['due'][number]['repeat']
  /** due before the daily note's day (only on today's note) */
  overdue: boolean
}

/**
 * What a daily note rolls in: the open to-dos due on its day from every
 * other note (a repeating one on each day it comes up) and, on today's
 * note, the overdue ones. Overdue first, then by time of day.
 */
export function dailyAgenda(notes: NoteData[], date: string, today: string, selfId?: string): AgendaItem[] {
  const out: AgendaItem[] = []
  for (const n of notes) {
    if (n.trashedAt || n.template || n.id === selfId) continue
    for (const d of n.due) {
      if (d.done) continue
      const overdue = date === today && d.date < today
      if (!overdue && !occurrences(d.date, d.repeat, date, date).length) continue
      out.push({ noteId: n.id, noteTitle: n.title || 'Untitled', id: d.id, date: d.date, text: d.text, overdue, ...(d.time ? { time: d.time } : {}), ...(d.repeat ? { repeat: d.repeat } : {}) })
    }
  }
  return out.sort((a, b) => Number(b.overdue) - Number(a.overdue) || (a.overdue ? a.date.localeCompare(b.date) : 0) || (a.time ?? '99').localeCompare(b.time ?? '99'))
}
