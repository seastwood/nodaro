import type * as Y from 'yjs'
import { Store } from './store'

/** The picture open full screen (components/ImageViewer.tsx, which loads when the first one is opened). */
export interface ViewerTarget {
  attachmentId: string
  url: string
  alt: string
  doc: Y.Doc
  undoManager: Y.UndoManager | null
  /** the picture's ink layer, if it has one yet */
  drawingId: string | null
  /** make the ink layer (first mark-up) and return its id */
  ensureDrawing: () => string
  editable: boolean
}

export const imageViewer = new Store<{ target: ViewerTarget | null }>({ target: null })
export const openImageViewer = (target: ViewerTarget) => imageViewer.set({ target })
export const closeImageViewer = () => imageViewer.set({ target: null })
