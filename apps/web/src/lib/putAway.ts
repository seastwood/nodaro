import * as Y from 'yjs'
import {
  AI_ATTRS,
  FINISHED_FOLDER,
  appendPutAway,
  dayKey,
  dayLabel,
  dayNote,
  dayNoteTitle,
  finishedAiTasks,
  finishedFolder,
  getContent,
  getNotes,
  listFolders,
  noteDocName,
  readNote,
  removePutAway,
  trashFolder,
  updateNote,
  type AiTask,
} from '@nodaro/core'
import { sync } from './sync'
import { workspaceDoc } from './workspace'
import { refuseIfReadOnly } from './readOnly'
import { showToast } from './toast'

/**
 * Put away a note's finished AI to-dos (core/putAway.ts): to a note per day in
 * "Finished AI prompts", leaving a "📦 Put away: …" line – with Undo.
 */

const ORIGIN = { putAway: true }

/** The open note's editor: shows the to-dos going, and keeps your place in the note (editor/holdPlace.ts). */
export interface PutAwayView {
  /** show these to-dos leaving, then `change` the note */
  leave: (ids: string[], change: () => void) => Promise<void>
  /** `change` the note, keeping your place */
  keep: (change: () => void) => void
}

/** How many finished AI to-dos (done or dropped) the note has. */
export function countFinished(doc: Y.Doc): number {
  return finishedAiTasks(doc).length
}

/**
 * Put away the note's finished AI to-dos (`ids`: just these; else all but those saved for later). Returns how many went.
 * Putting one away also marks its 👉 For you step handled (Undo brings it back).
 * They leave the note only once the notes they go to have loaded.
 */
export async function putAwayFinished(noteId: string, ids?: string[], view?: PutAwayView): Promise<number> {
  if (refuseIfReadOnly(noteId)) return 0
  const meta = getNotes(workspaceDoc).get(noteId)
  if (!meta) return 0
  const note = readNote(meta)
  const src = sync.open(noteDocName(noteId))
  const opened: (() => void)[] = [src.close]
  const undos: Y.UndoManager[] = []
  let closed = false
  const closeAll = () => {
    if (closed) return
    closed = true
    undos.forEach((u) => u.destroy())
    opened.forEach((c) => c())
  }
  try {
    await src.handle.loaded
    const tasks = finishedAiTasks(src.handle.doc, ids)
    if (!tasks.length) {
      closeAll()
      showToast('No finished AI to-dos to put away – they go once they’re done or dropped')
      return 0
    }
    const foldersBefore = new Set(listFolders(workspaceDoc).map((f) => f.id))
    const folderId = finishedFolder(workspaceDoc, note.folderId ?? null)
    if (!folderId) {
      closeAll()
      showToast(`This note is in “${FINISHED_FOLDER}” already`)
      return 0
    }
    const madeFolder = !foldersBefore.has(folderId)
    const doc = src.handle.doc
    undos.push(new Y.UndoManager(getContent(doc), { trackedOrigins: new Set([ORIGIN]), captureTimeout: 0 }))
    // a note per day: the day each was finished
    const now = Date.now()
    const dayOf = (t: AiTask) => dayKey(t.at ?? now)
    const days = new Map<string, { at: number; id: string; title: string; doc: Y.Doc }>()
    const made: string[] = []
    for (const t of tasks) {
      const at = t.at ?? now
      if (days.has(dayOf(t))) continue
      const title = dayNoteTitle(at)
      const { id, made: isNew } = dayNote(workspaceDoc, folderId, title)
      if (isNew) made.push(id)
      const day = sync.open(noteDocName(id))
      opened.push(day.close)
      await day.handle.loaded
      undos.push(new Y.UndoManager(getContent(day.handle.doc), { trackedOrigins: new Set([ORIGIN]), captureTimeout: 0 }))
      days.set(dayOf(t), { at, id, title, doc: day.handle.doc })
    }
    const undoNotes = () =>
      workspaceDoc.transact(() => {
        made.forEach((id) => updateNote(workspaceDoc, id, { trashedAt: Date.now() }))
        if (madeFolder) trashFolder(workspaceDoc, folderId)
      })

    const wanted = tasks.map((t) => t.id)
    let n = 0
    const move = () => {
      // as they are now: the note can have changed while the day notes loaded and the to-dos were shown leaving
      const going = finishedAiTasks(doc, wanted).filter((t) => days.has(dayOf(t)))
      n = going.length
      if (!n) return
      doc.transact(() => {
        // put away = handled: no "For you" left on it, here or in the day note
        for (const t of going) for (const a of [AI_ATTRS.needs, AI_ATTRS.later, AI_ATTRS.laterWhy]) if (t.el.getAttribute(a)) t.el.removeAttribute(a)
        const links: { noteId: string; title: string; label: string }[] = []
        for (const [key, day] of days) {
          const group = going.filter((t) => dayOf(t) === key)
          if (!group.length) continue
          day.doc.transact(() => appendPutAway(day.doc, day.title, { id: noteId, title: note.title }, group.map((t) => t.el)), ORIGIN)
          links.push({ noteId: day.id, title: day.title, label: dayLabel(day.at, new Date(day.at).getFullYear() !== new Date().getFullYear()) })
        }
        removePutAway(doc, going.map((t) => t.el), links)
      }, ORIGIN)
    }
    if (view) await view.leave(wanted, move)
    else move()
    // gone meanwhile (put away on another device, or handed back to AI)
    if (!n) {
      undoNotes()
      closeAll()
      return 0
    }

    let undone = false
    const timer = setTimeout(closeAll, 30_000)
    showToast(
      `Put away ${n === 1 ? '1 finished to-do' : `${n} finished to-dos`} in “${FINISHED_FOLDER}”`,
      () => {
        if (undone) return
        undone = true
        clearTimeout(timer)
        const back = () =>
          undos.forEach((u) => {
            while (u.canUndo()) u.undo()
          })
        if (view) view.keep(back)
        else back()
        undoNotes()
        // let the notes write their changes before they close
        setTimeout(closeAll, 2000)
      },
      8000,
    )
    return n
  } catch (e) {
    closeAll()
    showToast(`Couldn’t put them away: ${(e as Error).message}`)
    return 0
  }
}
