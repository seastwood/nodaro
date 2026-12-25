import { useEffect, useRef, useState } from 'react'
import type * as Y from 'yjs'
import { DRAWING_WIDTH, getCanvasData, getCanvasMap, getDrawingHeight, getDrawingMeta, isCanvas, layerStrokes, listLayers } from '@nodaro/core'
import { backgroundBehind } from '../lib/contrast'
import { paintLayers, pixelRatio } from './canvasPaint'

/** Calls back when anything of a canvas changes: its layers, their ink, its size; with what changed. Returns how to stop. */
export function watchCanvas(doc: Y.Doc, drawingId: string, changed: (types: unknown[]) => void): () => void {
  const own = `ink:${drawingId}`
  const after = (tr: Y.Transaction) => {
    const parts = new Set<unknown>([getCanvasMap(doc), getDrawingMeta(doc)])
    for (const [name, type] of doc.share) if (name === own || name.startsWith(`${own}/`)) parts.add(type)
    const types = [...tr.changed.keys()].filter((t) => parts.has(t))
    if (types.length) changed(types)
  }
  doc.on('afterTransaction', after)
  return () => doc.off('afterTransaction', after)
}

/** Is this drawing a canvas (with layers…)? Follows changes. */
export function useIsCanvas(doc: Y.Doc | undefined, drawingId: string): boolean {
  const [is, setIs] = useState(() => Boolean(doc && isCanvas(doc, drawingId)))
  useEffect(() => {
    if (!doc) return
    const map = getCanvasMap(doc)
    const update = () => setIs(isCanvas(doc, drawingId))
    update()
    map.observe(update)
    return () => map.unobserve(update)
  }, [doc, drawingId])
  return is
}

/** A canvas as the note shows it: a picture of all its layers. */
export function CanvasPicture({ doc, drawingId, paused, onOpen }: { doc: Y.Doc; drawingId: string; /** it's open full screen, over this */ paused: boolean; onOpen: () => void }) {
  const wrap = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const [width, setWidth] = useState(0)
  const [near, setNear] = useState(false)
  const [, redraw] = useState(0)
  const height = getDrawingHeight(doc, drawingId)
  const bg = getCanvasData(doc, drawingId).bg

  useEffect(() => {
    const el = wrap.current!
    const c = canvas.current!
    const ro = new ResizeObserver(() => setWidth(el.clientWidth))
    ro.observe(el)
    setWidth(el.clientWidth)
    // only painted near the screen: a note can hold many
    const io = new IntersectionObserver((seen) => setNear(seen[seen.length - 1].isIntersecting), { rootMargin: '100%' })
    io.observe(el)
    return () => {
      ro.disconnect()
      io.disconnect()
      c.width = c.height = 0 // (Safari frees its memory late otherwise)
    }
  }, [])
  useEffect(() => {
    let frame = 0
    const later = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => redraw((n) => n + 1))
    }
    const stop = watchCanvas(doc, drawingId, later)
    const mo = new MutationObserver(later)
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-palette', 'style', 'class'] })
    return () => (stop(), mo.disconnect(), cancelAnimationFrame(frame))
  }, [doc, drawingId])

  useEffect(() => {
    const c = canvas.current
    if (!c || paused) return
    if (!near || !width) {
      c.width = c.height = 0
      return
    }
    const k = width / DRAWING_WIDTH
    const dpr = pixelRatio(width, height * k)
    c.width = Math.round(width * dpr)
    c.height = Math.round(height * k * dpr)
    const ctx = c.getContext('2d')
    if (!ctx) return
    ctx.setTransform(dpr * k, 0, 0, dpr * k, 0, 0)
    paintLayers(ctx, doc, drawingId, listLayers(doc, drawingId), bg ? null : backgroundBehind(wrap.current))
  })

  const empty = listLayers(doc, drawingId).every((l) => !layerStrokes(doc, drawingId, l.id).length)
  return (
    <div
      ref={wrap}
      className="canvas-picture"
      style={{ aspectRatio: `${DRAWING_WIDTH} / ${height}`, background: bg }}
      role="button"
      tabIndex={0}
      aria-label="Canvas – open it"
      onClick={onOpen}
      onKeyDown={(e) => {
        if (e.key !== 'Enter' && e.key !== ' ') return
        e.preventDefault()
        onOpen()
      }}
    >
      <canvas ref={canvas} />
      {empty && <span className="canvas-empty">Empty canvas – tap to draw</span>}
    </div>
  )
}
