import { useEffect, useRef, useState } from 'react'
import type * as Y from 'yjs'
import { Pause, Play } from 'lucide-react'
import { DRAWING_WIDTH, getCanvasData, getGrid, getCanvasMap, canvasHeight, getDrawingMeta, isCanvas, layerStrokes, listFrames, listLayers } from '@nodaro/core'
import { backgroundBehind } from '../lib/contrast'
import { checkered } from './PixelTools'
import { paintLayers, pixelRatio, playFrames } from './canvasPaint'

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

/** A canvas as the note shows it: a picture of all its layers. An animation shows its first frame, with a button to play it. */
export function CanvasPicture({ doc, drawingId, paused, onOpen }: { doc: Y.Doc; drawingId: string; /** it's open full screen, over this */ paused: boolean; onOpen: () => void }) {
  const wrap = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const [width, setWidth] = useState(0)
  const [near, setNear] = useState(false)
  const [, redraw] = useState(0)
  const [playing, setPlaying] = useState(false)
  const height = canvasHeight(doc, drawingId)
  const bg = getCanvasData(doc, drawingId).bg
  const grid = getGrid(doc, drawingId)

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

  const paint = (frame?: string) => {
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
    paintLayers(ctx, doc, drawingId, listLayers(doc, drawingId), bg ? null : backgroundBehind(wrap.current), undefined, frame)
  }
  const painter = useRef(paint)
  painter.current = paint
  const frames = listFrames(doc, drawingId).length
  const plays = playing && frames > 1 && near && !paused
  useEffect(() => {
    if (!plays) paint()
  })
  useEffect(() => (plays ? playFrames(doc, drawingId, undefined, (frame, another) => another && painter.current(frame)) : undefined), [plays, doc, drawingId])
  // out of sight or open full screen, it stops for good
  useEffect(() => {
    if (!plays) setPlaying(false)
  }, [plays])

  const empty = frames === 1 && listLayers(doc, drawingId).every((l) => !layerStrokes(doc, drawingId, l.id).length)
  return (
    <div className="canvas-shown">
      <div
        ref={wrap}
        className="canvas-picture"
        // (a sprite is small: it isn't blown up to the width of the note)
        style={{ aspectRatio: `${DRAWING_WIDTH} / ${height}`, ...(grid ? { maxWidth: 320 * Math.min(1, grid.w / grid.h) } : {}), ...(grid && !bg ? checkered(grid) : { background: bg }) }}
        role="button"
        tabIndex={0}
        aria-label={frames > 1 ? `Animation, ${frames} frames – open it` : grid ? `Sprite, ${grid.w} × ${grid.h} pixels – open it` : 'Canvas – open it'}
        onClick={onOpen}
        onKeyDown={(e) => {
          if (e.key !== 'Enter' && e.key !== ' ') return
          e.preventDefault()
          onOpen()
        }}
      >
        <canvas ref={canvas} />
        {empty && <span className="canvas-empty">{grid ? 'Empty sprite – tap to draw' : 'Empty canvas – tap to draw'}</span>}
      </div>
      {frames > 1 && (
        <button className="canvas-play-here" onClick={() => setPlaying(!plays)} aria-label={plays ? 'Pause' : 'Play the animation'}>
          {plays ? <Pause size={15} /> : <Play size={15} />} {frames} frames
        </button>
      )}
    </div>
  )
}
