import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import * as Y from 'yjs'
import { getStrokes } from '@nodaro/core'
import { DrawingCanvas } from '../drawing/LazyDrawingCanvas'
import { inkUi } from '../drawing/toolState'
import { DRAW_ORIGIN, useUndoManager } from '../editor/undo'
import { hasInk } from '../lib/books'
import { settings } from '../lib/settings'
import type { View } from './foliate/view.js'

/**
 * Drawing in a book, with the notes' own canvas and tools:
 *
 * - text that flows: a small drawing about a passage, in the highlight's box (the words move when the
 *   text size changes, so ink over them would end up in the wrong place);
 * - fixed pages (comics, laid-out books): ink over the page. It lies in the page's own slot
 *   (foliate/fixed-layout.js), so it scrolls and scales with it.
 *
 * The strokes are in the note's document (lib/books.ts).
 */

/** The reader's own undo history: only ink, and only what was drawn here. */
export function useInkHistory(doc: Y.Doc): Y.UndoManager | null {
  const [um, setUm] = useState<Y.UndoManager | null>(null)
  useEffect(() => {
    // (each canvas adds its ink)
    const mine = new Y.UndoManager([], { doc, trackedOrigins: new Set<unknown>([DRAW_ORIGIN]), captureTimeout: 400 })
    setUm(mine)
    return () => mine.destroy()
  }, [doc])
  return um
}

export const samePages = (a: number[], b: number[]) => a.length === b.length && a.every((n, i) => n === b[i])

/** A tap on the ink over a page counts as one on the page itself: its links, its highlights, or a page turn. */
export function tapInPage(view: View, x: number, y: number) {
  for (const { doc } of view.renderer.getContents()) {
    const frame = doc?.defaultView?.frameElement as HTMLElement | null
    const box = frame?.getBoundingClientRect()
    if (!frame || !box?.width || x < box.left || x > box.right || y < box.top || y > box.bottom) continue
    const by = box.width / (frame.offsetWidth || box.width)
    const at = { clientX: (x - box.left) / by, clientY: (y - box.top) / by, bubbles: true, cancelable: true }
    const on = doc.elementFromPoint(at.clientX, at.clientY) ?? doc.documentElement
    on.dispatchEvent(new PointerEvent('pointerdown', { ...at, pointerType: 'touch' }))
    on.dispatchEvent(new MouseEvent('click', at))
    return
  }
}

/** The small drawing in a highlight's box. */
export function PassageInk({ doc, drawingId, editable }: { doc: Y.Doc; drawingId: string; editable: boolean }) {
  const um = useUndoManager()
  return (
    // (the Pencil and the mouse draw at once; a finger opens it with a tap, so it can also scroll past)
    <div className="book-draw" onClick={() => editable && inkUi.get().activeDrawing !== drawingId && inkUi.set({ activeDrawing: drawingId, palette: null })}>
      <DrawingCanvas doc={doc} drawingId={drawingId} undoManager={um} editable={editable} convert={false} />
    </div>
  )
}

/** A finger moving further than this (pixels), or staying longer (ms), isn't a tap. */
const TAP = { move: 10, ms: 500 }

/** The ink over a fixed page. While it's drawn on (`on`), a finger still taps, scrolls and pinches the page. */
export function PageInk({
  view,
  page,
  doc,
  drawingId,
  on,
  editable,
  palm,
  onTap,
  onWheel,
}: {
  view: View
  page: number
  doc: Y.Doc
  drawingId: string
  on: boolean
  editable: boolean
  /** the hand holding the Pencil, not a finger */
  palm: () => boolean
  onTap: (x: number, y: number) => void
  onWheel: (e: WheelEvent) => void
}) {
  const um = useUndoManager()
  const layer = useRef<HTMLDivElement>(null)
  const [aspect, setAspect] = useState<number | null>(null)
  const [some, setSome] = useState(() => hasInk(doc, drawingId))
  useEffect(() => {
    const strokes = getStrokes(doc, drawingId)
    const see = () => setSome(strokes.length > 0)
    see()
    strokes.observe(see)
    return () => strokes.unobserve(see)
  }, [doc, drawingId])
  useEffect(() => {
    const el = layer.current!
    const see = () => {
      if (!el.clientWidth || !el.clientHeight) return
      const now = el.clientHeight / el.clientWidth
      // (zooming rounds the page's size)
      setAspect((was) => (was && Math.abs(was / now - 1) < 0.005 ? was : now))
    }
    const o = new ResizeObserver(see)
    o.observe(el)
    see()
    return () => o.disconnect()
  }, [])

  // two fingers move a zoomed page (they also pinch it: the reader listens for that)
  useEffect(() => {
    const el = layer.current!
    let mid: { x: number; y: number } | null = null
    const move = (e: TouchEvent) => {
      if (e.touches.length !== 2 || palm()) return void (mid = null)
      const [a, b] = [e.touches[0], e.touches[1]]
      const now = { x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2 }
      if (mid) view.renderer.scrollBy(mid.x - now.x, mid.y - now.y)
      mid = now
    }
    const end = () => void (mid = null)
    el.addEventListener('touchmove', move, { passive: true })
    el.addEventListener('touchend', end)
    el.addEventListener('touchcancel', end)
    return () => {
      el.removeEventListener('touchmove', move)
      el.removeEventListener('touchend', end)
      el.removeEventListener('touchcancel', end)
    }
  }, [view, palm])

  const finger = useRef<{ x: number; y: number; at: number } | null>(null)
  return createPortal(
    <div
      ref={layer}
      slot={`page-${page}`}
      className={`book-ink${on ? ' on' : ''}`}
      onPointerDownCapture={(e) => {
        // two pages side by side, and fingers draw: the first touch on the other one opens it
        if (on && e.pointerType === 'touch' && settings.get().fingerDrawing && inkUi.get().activeDrawing !== drawingId) inkUi.set({ activeDrawing: drawingId })
        finger.current = e.pointerType === 'touch' && e.isPrimary && !palm() && Math.max(e.width, e.height) <= 90 ? { x: e.clientX, y: e.clientY, at: Date.now() } : null
      }}
      onClick={(e) => {
        const from = finger.current
        finger.current = null
        if (!on || !from || e.defaultPrevented || settings.get().fingerDrawing || palm()) return
        if (Date.now() - from.at < TAP.ms && Math.hypot(e.clientX - from.x, e.clientY - from.y) < TAP.move) onTap(e.clientX, e.clientY)
      }}
      onWheel={(e) => onWheel(e.nativeEvent)}
    >
      {aspect && (on || some) && <DrawingCanvas doc={doc} drawingId={drawingId} undoManager={um} editable={editable} overlay={{ aspect, pan: true }} />}
    </div>,
    view,
  )
}
