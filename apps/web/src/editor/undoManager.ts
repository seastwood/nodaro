import * as Y from 'yjs'
import { ySyncPluginKey } from '@tiptap/y-tiptap'
import { BOOK_INK, CANVAS_FIELD, getCanvasMap, getContent } from '@nodaro/core'
import { DRAW_ORIGIN } from './undo'

/** A note's undo history: typed text (y-tiptap's changes) and ink, local changes only (see undo.ts). */
export function createUndoManager(doc: Y.Doc): Y.UndoManager {
  const um = new Y.UndoManager([getContent(doc)], {
    trackedOrigins: new Set<unknown>([ySyncPluginKey, DRAW_ORIGIN]),
    captureTransaction: (tr) => tr.meta.get('addToHistory') !== false,
    captureTimeout: 400,
  })
  // (ink in a book has a history of its own, in the reader: this one would change ink you can't see from the note)
  doc.share.forEach((_type, key) => {
    if (key.startsWith('ink:') && !key.startsWith(`ink:${BOOK_INK}`)) um.addToScope(doc.getArray(key))
  })
  if (doc.share.has(CANVAS_FIELD)) um.addToScope(getCanvasMap(doc))
  return um
}
