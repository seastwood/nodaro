import * as Y from 'yjs'
import { deleteNoteForever, ensureDailyNote, getContent, isoDate, listNotes, noteDocName } from '@nodaro/core'
import { sync } from './sync'
import { copyContent } from './templates'
import { showToast } from './toast'
import { workspaceDoc } from './workspace'

/**
 * "Today": open today's daily note (see core daily.ts), making it the first
 * time. A new one starts as a copy of your template called "Daily note" (or
 * "Daily"), with {{date}} and {{weekday}} filled in, if you have one; else
 * with the day as its heading.
 */

/** A template whose title is "Daily note" or "Daily" (any case). */
function dailyTemplate(): string | null {
  return listNotes(workspaceDoc).find((n) => n.template && !n.trashedAt && /^daily( note)?$/i.test(n.title.trim()))?.id ?? null
}

/** Today's daily note's id (made now if there isn't one yet). */
export function openToday(now = new Date()): Promise<string> {
  return openDay(isoDate(now))
}

/** The daily note for a day ("YYYY-MM-DD"), any day – past or future – made now if there isn't one yet. */
export async function openDay(date: string): Promise<string> {
  const { id, created } = ensureDailyNote(workspaceDoc, date)
  if (!created) return id
  const template = dailyTemplate()
  if (template) {
    const [y, m, d] = date.split('-').map(Number)
    try {
      await copyContent(template, id, true, new Date(y, m - 1, d))
    } catch (e) {
      // (no room left for its pictures, say) not left behind empty: the next try starts it afresh
      deleteNoteForever(workspaceDoc, id)
      showToast(`The daily note couldn’t be made: ${(e as Error).message}`)
      throw e
    }
    return id
  }
  const { handle, close } = sync.open(noteDocName(id))
  try {
    await handle.loaded
    const content = getContent(handle.doc)
    if (content.length) return id // filled on another device meanwhile
    const title = listNotes(workspaceDoc).find((n) => n.id === id)?.title ?? ''
    const heading = new Y.XmlElement('heading')
    heading.setAttribute('level', 1 as unknown as string)
    heading.insert(0, [new Y.XmlText(title)])
    handle.doc.transact(() => content.insert(0, [heading, new Y.XmlElement('paragraph')]))
  } finally {
    // let the new content reach the server before letting go
    setTimeout(close, 3000)
  }
  return id
}
