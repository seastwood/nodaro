import * as Y from 'yjs'
import { AI_ATTRS, getContent, noteDocName, plainOf } from '@nodaro/core'
import type { SyncEngine } from './sync'

/**
 * Finding one to-do by its id
 * ===========================
 *
 * A link to a single to-do ("[[noteId:aiId]]" in what an AI writes, a note
 * link with an `item`) names the note it was in. A to-do keeps its id when
 * it's moved (to a Backlog note, put away in "Finished AI prompts"), so if
 * it isn't there any more, every other note the caller may read is looked
 * through for it.
 */

export interface FoundItem {
  noteId: string
  title: string
  text: string
}

/** The text of the to-do with this id in the note (its first line), or null if it isn't there. */
function itemIn(doc: Y.Doc, aiId: string): string | null {
  let found: string | null = null
  const walk = (e: Y.XmlElement | Y.XmlFragment) => {
    for (const c of e.toArray()) {
      if (found !== null || !(c instanceof Y.XmlElement)) continue
      if (c.nodeName === 'taskItem' && c.getAttribute(AI_ATTRS.id) === (aiId as unknown)) {
        const first = c.toArray().find((x): x is Y.XmlElement => x instanceof Y.XmlElement && x.nodeName === 'paragraph')
        found = (first ? plainOf(first) : '').replace(/\s+/g, ' ').trim()
        return
      }
      walk(c)
    }
  }
  walk(getContent(doc))
  return found
}

/** Where the to-do with this id is: in `hint` (the note a link names) if it's still there, else wherever it went. */
export function findItem(sync: SyncEngine, aiId: string, allowed: (noteId: string) => boolean, hint?: string): FoundItem | null {
  const meta = sync.noteMeta()
  const look = (noteId: string): FoundItem | null => {
    const m = meta.get(noteId)
    if (!m || m.trashedAt || !allowed(noteId)) return null
    const doc = sync.getDoc(noteDocName(noteId))
    const text = doc ? itemIn(doc, aiId) : null
    return text === null ? null : { noteId, title: m.title || 'Untitled', text }
  }
  if (hint) {
    const here = look(hint)
    if (here) return here
  }
  for (const id of meta.keys()) {
    if (id === hint) continue
    const there = look(id)
    if (there) return there
  }
  return null
}
