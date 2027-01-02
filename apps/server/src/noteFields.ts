import { WORKSPACE_DOC, fieldsFor, getNotes, listFolders, noteDocName, noteFields } from '@nodaro/core'
import { fieldLines, frontMatter } from '@nodaro/core/fields'
import type { SyncEngine } from './sync'

/**
 * A note's values for its folder's fields (core/noteFields.ts), for AI and exports. An encrypted note has none
 * here: they're sealed in it.
 */
export function fieldReader(sync: SyncEngine) {
  const ws = sync.getDoc(WORKSPACE_DOC)
  const folders = ws ? listFolders(ws) : []
  const any = folders.some((f) => f.fields.length)
  const read = (noteId: string) => {
    const doc = any ? sync.getDoc(noteDocName(noteId)) : null
    return { defs: doc ? fieldsFor(folders, getNotes(ws!).get(noteId)?.get('folderId') as string | null) : [], values: doc ? noteFields(doc) : {} }
  }
  return {
    /** "Status: Ordered", one each */
    lines: (noteId: string): string[] => {
      const { defs, values } = read(noteId)
      return fieldLines(defs, values)
    },
    /** the same, before a note's text ('' when it has none) */
    above: (noteId: string): string => {
      const { defs, values } = read(noteId)
      const lines = fieldLines(defs, values)
      return lines.length ? `${lines.join('\n')}\n\n` : ''
    },
    /** at the top of its Markdown file */
    frontMatter: (noteId: string): string => {
      const { defs, values } = read(noteId)
      return frontMatter(defs, values)
    },
  }
}
