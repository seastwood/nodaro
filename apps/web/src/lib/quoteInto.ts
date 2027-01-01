import { getNotes, readNote, type NoteData } from '@nodaro/core'
import { writeTextClipboard } from '../editor/blockClipboard'
import { quoteBlocks, quoteHtml, type Quote } from '../reader/highlights'
import { addToOpenNote, noteBeside } from './itemJump'
import { encryptedFolder } from './newItem'
import { getWorkspace, workspaceDoc } from './workspace'

/** Words picked in a book or a PDF, put in a note or on the clipboard with a link back to their place. */

const noteOf = (id: string): NoteData | null => {
  const m = getNotes(workspaceDoc).get(id)
  return m ? readNote(m) : null
}
const locked = (id: string) => getWorkspace().lockedNoteIds.has(id)

/** Where a quote goes: the note open beside the one the book or file is in, else that one itself (`name`: ''). */
export function quoteTarget(noteId: string): { id: string; own: boolean; name: string } {
  const id = noteBeside(noteId) ?? noteId
  return { id, own: id === noteId, name: id === noteId ? '' : (noteOf(id)?.title || 'Untitled').replace(/\s+/g, ' ') }
}

/**
 * Adds it there; false when you said no, or it can't be changed (`refused` is told why). `make(hidden)`: the quote –
 * hidden: it goes where the folder it's from doesn't protect it, so the link mustn't name the book or file.
 */
export function addQuote(noteId: string, what: 'book' | 'file', make: (own: boolean, hidden: boolean) => Quote, show: boolean, refused: (why: string) => void): boolean {
  const { id: target, own, name } = quoteTarget(noteId)
  // out of a locked folder; or out of an encrypted one, into one your server can read
  const sealed = (id: string) => encryptedFolder(noteOf(id)?.folderId ?? null) !== null
  const from = sealed(noteId) && !sealed(target) ? 'an encrypted' : locked(noteId) && !locked(target) ? 'a locked' : null
  if (from && !window.confirm(`This ${what} is in ${from} folder, and “${name}” isn’t. The passage will be readable there. Add it anyway?`)) return false
  const hidden = locked(noteId) && !own && noteOf(target)?.folderId !== noteOf(noteId)?.folderId
  if (addToOpenNote(target, quoteBlocks(make(own, hidden)), show)) return true
  refused(own ? 'This note is read only' : `“${name}” is read only`)
  return false
}

const textHtml = (text: string) => {
  const box = document.createElement('div')
  for (const l of text.split('\n')) box.appendChild(document.createElement('p')).textContent = l
  return box.innerHTML
}

/** From a locked folder: only the words you chose to copy, nothing about where they're from. */
export const copyQuote = (q: Quote): Promise<boolean> => writeTextClipboard(locked(q.noteId) ? textHtml(q.text) : quoteHtml(q), q.text)
