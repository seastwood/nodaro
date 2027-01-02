import { formatDue, getContent, isoDate, nextDue, noteDocName, type Repeat } from '@nodaro/core'
import * as Y from 'yjs'
import { unblock } from './aiQueue'
import { sync } from './sync'
import { showToast } from './toast'

/**
 * "Mark done" on a to-do others wait for (Held up by you, a waiting to-do's menu). The server checks it off; a repeating
 * one moves on to its next date instead, and the message says so. `how` 'done': an AI's to-do, in whatever state.
 */
export async function markDone(t: { noteId: string; aiId: string }, how: 'tick' | 'done' = 'tick') {
  // (looked at first: once the server has moved it, the date is the next one already)
  const next = await nextDate(t.noteId, t.aiId).catch(() => null)
  await unblock(t, how)
  showToast(next ? `Marked done – it repeats, next: ${formatDue(next)}` : 'Marked done')
}

/** Where a repeating to-do goes once done (null: it doesn't repeat). */
async function nextDate(noteId: string, aiId: string): Promise<string | null> {
  const { handle, close } = sync.open(noteDocName(noteId))
  try {
    await handle.loaded
    const item = findItem(getContent(handle.doc), aiId)
    const due = item && repeatingDate(item)
    return due ? nextDue(due.date, due.repeat, isoDate(new Date())) : null
  } finally {
    close()
  }
}

const elements = (el: Y.XmlElement | Y.XmlFragment) => el.toArray().filter((c): c is Y.XmlElement => c instanceof Y.XmlElement)

function findItem(el: Y.XmlElement | Y.XmlFragment, aiId: string): Y.XmlElement | null {
  for (const c of elements(el)) {
    if (c.nodeName === 'taskItem' && c.getAttribute('aiId') === aiId) return c
    const inner = findItem(c, aiId)
    if (inner) return inner
  }
  return null
}

/** The item's own repeating date (not one of the items inside it), as the server reads it. */
function repeatingDate(el: Y.XmlElement): { date: string; repeat: Repeat } | null {
  for (const c of elements(el)) {
    if (['taskList', 'bulletList', 'orderedList'].includes(c.nodeName)) continue
    const repeat = c.nodeName === 'dueDate' ? (c.getAttribute('repeat') as Repeat | undefined) : undefined
    if (repeat) return { date: c.getAttribute('date') as string, repeat }
    const inner = repeatingDate(c)
    if (inner) return inner
  }
  return null
}
