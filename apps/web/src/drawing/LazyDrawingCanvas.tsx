import { Suspense, lazy, type ComponentProps } from 'react'
import { DRAWING_WIDTH, getDrawingHeight } from '@nodaro/core'
import type { DrawingCanvas as Canvas } from './DrawingCanvas'

/**
 * The drawing canvas, loaded the first time a note with a drawing (or a marked-up picture) is shown,
 * so it isn't part of the app's start. Until then a blank box of the drawing's size holds its place,
 * so the note doesn't jump when it appears.
 */
const Loaded = lazy(() => import('./DrawingCanvas').then((m) => ({ default: m.DrawingCanvas })))

type Props = ComponentProps<typeof Canvas>

export function DrawingCanvas(props: Props) {
  return (
    <Suspense fallback={<Placeholder {...props} />}>
      <Loaded {...props} />
    </Suspense>
  )
}

function Placeholder({ doc, drawingId, overlay }: Props) {
  if (overlay) return null
  const height = getDrawingHeight(doc, drawingId) || 200
  return <div className="drawing-canvas" style={{ aspectRatio: `${DRAWING_WIDTH} / ${height}` }} />
}

