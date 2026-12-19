import * as Y from 'yjs'
import { ySyncPluginKey } from '@tiptap/y-tiptap'
import { getContent } from '@nodaro/core'
import { DRAW_ORIGIN } from './undo'

/** A note's undo history: typed text (y-tiptap's changes) and ink, local changes only (see undo.ts). */
export function createUndoManager(doc: Y.Doc): Y.UndoManager {
  const um = new Y.UndoManager([getContent(doc)], {
    trackedOrigins: new Set<unknown>([ySyncPluginKey, DRAW_ORIGIN]),
    captureTransaction: (tr) => tr.meta.get('addToHistory') !== false,
    captureTimeout: 400,
  })
  doc.share.forEach((_type, key) => {
    if (key.startsWith('ink:')) um.addToScope(doc.getArray(key))
  })
  return um
}
