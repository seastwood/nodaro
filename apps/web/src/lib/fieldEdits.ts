import * as Y from 'yjs'
import { descendantFolderIds, updateFolder, type FieldDef, type FieldValue } from '@nodaro/core'
import { readFieldDefs, setNoteField } from '@nodaro/core/fields'
import { fillNewNote, placeFor } from './newItem'
import { readOnlyNote } from './readOnly'
import { loadNoteDoc } from './templates'
import { showToast } from './toast'
import { getWorkspace, workspaceDoc } from './workspace'

/** Change one value of a note that may not be open. False (and says why) when it can't be. */
export async function saveField(noteId: string, def: FieldDef, value: FieldValue | null): Promise<boolean> {
  const fixed = readOnlyNote(noteId)
  if (fixed) {
    showToast(`“${fixed.title || 'This note'}” is read only. Open it and make it editable (⋯) to change this.`)
    return false
  }
  const { handle, close } = await loadNoteDoc(noteId)
  try {
    if (handle.mode.kind === 'sealed' && !handle.sealed) {
      showToast('That note is in a locked folder. Unlock it first.')
      return false
    }
    setNoteField(handle.doc, def, value)
    return true
  } finally {
    close()
  }
}

/** A note with this title, in the folder. */
export const addTitled = (folderId: string, title: string): Promise<string> =>
  fillNewNote({ folderId, title, place: placeFor(folderId) }, (content) => {
    const heading = new Y.XmlElement('heading')
    heading.setAttribute('level', 1 as unknown as string)
    heading.insert(0, [new Y.XmlText(title)])
    content.insert(0, [heading, new Y.XmlElement('paragraph')])
  })

/** The notes that have this folder's fields: in it and its subfolders, also archived and deleted ones (they may come back). */
export function notesWith(folderId: string, fieldId: string) {
  const ws = getWorkspace()
  const inside = descendantFolderIds(ws.folders, folderId)
  return ws.openNotes.filter((n) => n.folderId && inside.has(n.folderId) && n.fields[fieldId] !== undefined)
}

/** Save a folder's fields. `renamed`: choices with a new name (by field id, old → new), which the notes that have them get too. */
export async function saveFields(folderId: string, fields: FieldDef[], renamed: Map<string, Map<string, string>>) {
  const defs = readFieldDefs(fields)
  updateFolder(workspaceDoc, folderId, { fields: defs })
  let left = 0
  for (const def of defs)
    for (const n of renamed.get(def.id)?.size ? notesWith(folderId, def.id) : []) {
      const to = renamed.get(def.id)!.get(String(n.fields[def.id]))
      if (!to) continue
      const { handle, close } = await loadNoteDoc(n.id)
      try {
        if (handle.mode.kind === 'sealed' && !handle.sealed) left++
        else setNoteField(handle.doc, def, to)
      } catch {
        left++
      } finally {
        close()
      }
    }
  if (left) showToast(`${left} note${left === 1 ? ' keeps' : 's keep'} the old name of a choice: ${left === 1 ? 'it' : 'they'} couldn’t be opened.`)
}
