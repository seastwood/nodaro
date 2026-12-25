import type * as Y from 'yjs'
import { DRAWING_WIDTH, getCanvasData, getDrawingHeight, inkOrder, layerStrokes, listLayers, strokeBounds, strokeOpacity, strokePath, type Layer, type Rect, type Stroke } from '@nodaro/core'
import { parseColor, readableOn, type RGB } from '../lib/contrast'

/** Painting a canvas (a drawing with layers): on the screen, in the note and as a PNG. */

/** no bigger than this (pixels): iPad Safari shows nothing at all past about 16.7M, and a canvas has several */
const MAX_PIXELS = 8_000_000

/** how many canvas pixels per screen pixel, for something this big on screen */
export const pixelRatio = (w: number, h: number) => Math.min(window.devicePixelRatio || 1, Math.sqrt(MAX_PIXELS / Math.max(1, w * h)))

// (strokes never change once written: a changed one is a new object)
const paths = new WeakMap<Stroke, Path2D>()
const boxes = new WeakMap<Stroke, Rect>()
function pathOf(s: Stroke) {
  let p = paths.get(s)
  if (!p) paths.set(s, (p = new Path2D(strokePath(s))))
  return p
}
function boxOf(s: Stroke) {
  let b = boxes.get(s)
  if (!b) {
    b = strokeBounds(s)
    // a highlighter is much wider than its size says
    const extra = s.size * 5
    boxes.set(s, (b = { x: b.x - extra, y: b.y - extra, w: b.w + extra * 2, h: b.h + extra * 2 }))
  }
  return b
}

/** `bg`: ink too faint on it is made readable; null: colours just as chosen. `fresh`: a stroke still being drawn. */
export function paintStroke(ctx: CanvasRenderingContext2D, s: Stroke, bg: RGB | null, fresh = false) {
  ctx.globalAlpha = strokeOpacity(s)
  ctx.fillStyle = bg && s.tool !== 'highlighter' ? readableOn(s.color, bg, 3) : s.color
  ctx.fill(fresh ? new Path2D(strokePath(s)) : pathOf(s))
  ctx.globalAlpha = 1
}

export function paintStrokes(ctx: CanvasRenderingContext2D, strokes: Stroke[], bg: RGB | null, view?: Rect) {
  for (const s of inkOrder(strokes)) {
    if (view) {
      const b = boxOf(s)
      if (b.x > view.x + view.w || b.y > view.y + view.h || b.x + b.w < view.x || b.y + b.h < view.y) continue
    }
    paintStroke(ctx, s, bg)
  }
}

/** Layers on top of each other, each with its own opacity as a whole (where its lines cross isn't darker). */
export function paintLayers(ctx: CanvasRenderingContext2D, doc: Y.Doc, drawingId: string, layers: Layer[], bg: RGB | null, view?: Rect) {
  let spare: HTMLCanvasElement | null = null
  for (const l of layers) {
    if (l.hidden || l.opacity <= 0) continue
    const strokes = layerStrokes(doc, drawingId, l.id).toArray()
    if (!strokes.length) continue
    if (l.opacity >= 1) {
      paintStrokes(ctx, strokes, bg, view)
      continue
    }
    const { width, height } = ctx.canvas
    if (!spare) {
      spare = document.createElement('canvas')
      spare.width = width
      spare.height = height
    }
    const g = spare.getContext('2d')
    if (!g) continue
    g.setTransform(1, 0, 0, 1, 0, 0)
    g.clearRect(0, 0, width, height)
    g.setTransform(ctx.getTransform())
    paintStrokes(g, strokes, bg, view)
    ctx.save()
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.globalAlpha = l.opacity
    ctx.drawImage(spare, 0, 0)
    ctx.restore()
  }
  // (Safari keeps a canvas's memory until much later unless it's made small)
  if (spare) spare.width = spare.height = 0
}

/** The whole canvas as a PNG. Without a background of its own: on white, or see-through. */
export async function canvasPng(doc: Y.Doc, drawingId: string, clear: boolean): Promise<Blob | null> {
  const height = getDrawingHeight(doc, drawingId)
  const scale = Math.min(3, Math.sqrt(12_000_000 / (DRAWING_WIDTH * height)), 8000 / height)
  const c = document.createElement('canvas')
  c.width = Math.round(DRAWING_WIDTH * scale)
  c.height = Math.round(height * scale)
  const ctx = c.getContext('2d')
  if (!ctx) return null
  const own = getCanvasData(doc, drawingId).bg
  if (!clear) {
    ctx.fillStyle = own ?? '#ffffff'
    ctx.fillRect(0, 0, c.width, c.height)
  }
  ctx.setTransform(scale, 0, 0, scale, 0, 0)
  paintLayers(ctx, doc, drawingId, listLayers(doc, drawingId), own || clear ? null : [255, 255, 255])
  const blob = await new Promise<Blob | null>((resolve) => c.toBlob(resolve, 'image/png'))
  c.width = c.height = 0
  return blob
}

export const rgbOf = (color: string): RGB => parseColor(color)?.rgb ?? [255, 255, 255]
