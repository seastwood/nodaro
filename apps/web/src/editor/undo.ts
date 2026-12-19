import { createContext, useContext, useEffect, useState } from 'react'
import * as Y from 'yjs'

/**
 * One undo history per note covering both typed text and ink, so the undo
 * button always reverts the last thing you did, whatever it was (made by
 * undoManager.ts, which needs the editor; this file stays light, since the
 * image viewer and the Pencil palette use it outside the editor).
 *
 * Only local changes are tracked: undo never reverts edits that arrived from
 * another device.
 */
export const DRAW_ORIGIN = { source: 'ink' }

export const UndoContext = createContext<Y.UndoManager | null>(null)
export const useUndoManager = () => useContext(UndoContext)

/** Re-render when undo/redo availability changes. */
export function useUndoState(um: Y.UndoManager | null) {
  const [state, setState] = useState({ canUndo: false, canRedo: false })
  useEffect(() => {
    if (!um) return
    const update = () => setState({ canUndo: um.undoStack.length > 0, canRedo: um.redoStack.length > 0 })
    update()
    um.on('stack-item-added', update)
    um.on('stack-item-popped', update)
    um.on('stack-cleared', update)
    return () => {
      um.off('stack-item-added', update)
      um.off('stack-item-popped', update)
      um.off('stack-cleared', update)
    }
  }, [um])
  return state
}
