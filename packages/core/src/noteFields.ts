import type * as Y from 'yjs'
import type { FolderData } from './schema'

/**
 * Fields of a folder's notes
 * ==========================
 *
 * A folder can say what its notes have besides their text: a status, a price, a date (`FolderData.fields`). Its
 * subfolders' notes have them too. Each note's values are in its own document, in a map by field id, so they're
 * encrypted with it, and go along in backups, copies and versions. (Not attributes of a block: an app from before
 * fields would drop those.) The note list has a copy (`NoteData.fields`), so a table needn't open the notes.
 *
 * Only what the start of the app needs is here; the rest is in fields.ts ('@nodaro/core/fields').
 */
export const FIELDS_FIELD = 'fields'

/** `check`: yes or no; `link`: another note; `rating`: 1 to 5 stars */
export type NoteFieldKind = 'text' | 'number' | 'date' | 'choice' | 'check' | 'rating' | 'link'

export interface FieldDef {
  id: string
  name: string
  kind: NoteFieldKind
  /** what there is to choose from. A note has the words themselves, so they can be found and exported */
  choices?: string[]
  /** a number's: "$", "kg" */
  unit?: string
  /** removed: hidden, and what the notes have is kept for when it's brought back */
  off?: boolean
}

export type FieldValue = string | number | boolean | { note: string; title: string }
/** a note's values, by field id */
export type FieldValues = Record<string, FieldValue>

/** What a note's document has, always in the same order (it's compared as text, on every device). */
export function noteFields(doc: Y.Doc): FieldValues {
  if (!doc.share.has(FIELDS_FIELD)) return {}
  const m = doc.getMap<FieldValue>(FIELDS_FIELD)
  return Object.fromEntries([...m.keys()].sort().map((k) => [k, m.get(k)!]))
}

/** The fields a folder's notes have: those of the folders it's in first, then its own. */
export function fieldsFor(folders: FolderData[], folderId: string | null | undefined): FieldDef[] {
  const byId = new Map(folders.map((f) => [f.id, f]))
  const seen = new Set<string>()
  let out: FieldDef[] = []
  for (let f = folderId ? byId.get(folderId) : undefined; f && !seen.has(f.id); f = f.parentId ? byId.get(f.parentId) : undefined) {
    seen.add(f.id)
    const own = f.fields.filter((d) => !d.off)
    out = [...own, ...out.filter((d) => !own.some((o) => o.id === d.id))]
  }
  return out
}
