import type * as Y from 'yjs'
import { DRAWING_WIDTH, getGrid, gridHeight, pixelRuns, pixelSide, type Grid, frameAtTick, getCanvasData, canvasHeight, getFps, inkOrder, layerStrokes, listFrames, listLayers, strokeBounds, strokeOpacity, strokePath, type Frame, type Layer, type Rect, type Stroke } from '@nodaro/core'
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
/** where a stroke's ink is */
export function boxOf(s: Stroke) {
  let b = boxes.get(s)
  if (!b) {
    b = strokeBounds(s)
    // a highlighter is much wider than its size says
    const extra = s.size * 5
    boxes.set(s, (b = { x: b.x - extra, y: b.y - extra, w: b.w + extra * 2, h: b.h + extra * 2 }))
  }
  return b
}

const colorOn = (s: Stroke, bg: RGB | null) => (bg && s.tool !== 'highlighter' && s.tool !== 'pixel' ? readableOn(s.color, bg, 3) : s.color)

/** `bg`: ink too faint on it is made readable; null: colours just as chosen. */
export function paintStroke(ctx: CanvasRenderingContext2D, s: Stroke, bg: RGB | null) {
  ctx.globalAlpha = strokeOpacity(s)
  ctx.fillStyle = colorOn(s, bg)
  ctx.fill(pathOf(s))
  ctx.globalAlpha = 1
}

/** Points of a long stroke painted for good while it's drawn, and how many are always painted anew. */
const PIECE = 300
/** how far pieces overlap: more than what the ink's smoothing looks at */
const OVERLAP = 60

/**
 * A stroke while it's drawn. Working out a long one again for every frame gets slower and slower, so what
 * lies further back stays on a canvas of its own (`done`, made ready when it's needed). Painted without
 * its opacity, which the two canvases have together: where pieces overlap it isn't darker.
 */
export class LiveStroke {
  private from = 0
  /** the view changed: everything again */
  reset() {
    this.from = 0
  }
  paint(ctx: CanvasRenderingContext2D, done: () => CanvasRenderingContext2D | null, s: Stroke, bg: RGB | null, ahead: number[] = []) {
    // (a finger's or the mouse's pressure is made up from the whole line)
    const pieces = s.pr !== undefined && s.pts[2] !== 0.5
    while (pieces && s.pts.length / 3 - this.from > PIECE * 2) {
      const to = done()
      if (!to) break
      this.fill(to, { ...s, pts: s.pts.slice(this.back(s) * 3, (this.from + PIECE) * 3) }, bg)
      this.from += PIECE
    }
    const start = this.from ? this.back(s) * 3 : 0
    this.fill(ctx, { ...s, pts: [...s.pts.slice(start), ...ahead] }, bg)
  }
  private back({ pts, size }: Stroke) {
    let i = this.from
    let way = 0
    while (i > 0 && (this.from - i < OVERLAP || way < size * 4)) {
      way += Math.hypot(pts[i * 3] - pts[i * 3 - 3], pts[i * 3 + 1] - pts[i * 3 - 2])
      i--
    }
    return i
  }
  private fill(ctx: CanvasRenderingContext2D, s: Stroke, bg: RGB | null) {
    ctx.fillStyle = colorOn(s, bg)
    ctx.fill(new Path2D(strokePath(s, { live: true })))
  }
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

let small: HTMLCanvasElement | null = null
/**
 * Paint a sprite's strokes: at its real size first, then enlarged with sharp edges. Its colours are always
 * just as chosen. `edit`: changes to the small picture, a unit being a pixel.
 */
export function paintPixels(ctx: CanvasRenderingContext2D, strokes: Stroke[], grid: Grid, edit?: (g: CanvasRenderingContext2D) => void) {
  small ??= document.createElement('canvas')
  // (setting its size empties it)
  small.width = grid.w
  small.height = grid.h
  const g = small.getContext('2d')
  if (!g) return
  for (const s of inkOrder(strokes)) {
    if (s.tool === 'pixel') {
      g.fillStyle = s.color
      for (const { x, y, n } of pixelRuns(s)) g.fillRect(Math.floor(x / s.size), Math.floor(y / s.size), n, 1)
    } else {
      // (drawn by an app version that knows no pixels)
      g.save()
      g.scale(1 / pixelSide(grid), 1 / pixelSide(grid))
      paintStroke(g, s, null)
      g.restore()
    }
  }
  edit?.(g)
  ctx.save()
  ctx.imageSmoothingEnabled = false
  ctx.drawImage(small, 0, 0, DRAWING_WIDTH, gridHeight(grid))
  ctx.restore()
}

/** Layers on top of each other, each with its own opacity as a whole (where its lines cross isn't darker). `frame` unset: the first one. */
export function paintLayers(ctx: CanvasRenderingContext2D, doc: Y.Doc, drawingId: string, layers: Layer[], bg: RGB | null, view?: Rect, frame = listFrames(doc, drawingId)[0].id) {
  let spare: HTMLCanvasElement | null = null
  const grid = getGrid(doc, drawingId)
  for (const l of layers) {
    if (l.hidden || l.opacity <= 0) continue
    const strokes = layerStrokes(doc, drawingId, l.id, frame).toArray()
    if (!strokes.length) continue
    if (grid) {
      ctx.save()
      ctx.globalAlpha = l.opacity
      paintPixels(ctx, strokes, grid)
      ctx.restore()
      continue
    }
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

const [BEFORE, AFTER] = ['#ff3b30', '#0a84ff']
/** The frames before and after the one drawn on, shown faintly through it: red for before, blue for after. Not the layers that are the same in every frame. */
export function paintOnion(ctx: CanvasRenderingContext2D, doc: Y.Doc, drawingId: string, layers: Layer[], frames: Frame[], frame: string, view?: Rect) {
  const at = frames.findIndex((f) => f.id === frame)
  const own = layers.filter((l) => !l.still)
  const { width, height } = ctx.canvas
  const spare = document.createElement('canvas')
  for (const [f, tint] of [[frames[at - 1], BEFORE], [frames[at + 1], AFTER]] as const) {
    if (!f || !own.some((l) => layerStrokes(doc, drawingId, l.id, f.id).length)) continue
    // (setting its size empties it)
    spare.width = width
    spare.height = height
    const g = spare.getContext('2d')
    if (!g) break
    g.setTransform(ctx.getTransform())
    paintLayers(g, doc, drawingId, own, null, view, f.id)
    g.setTransform(1, 0, 0, 1, 0, 0)
    g.globalCompositeOperation = 'source-atop'
    g.globalAlpha = 0.75
    g.fillStyle = tint
    g.fillRect(0, 0, width, height)
    ctx.save()
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.globalAlpha = 0.3
    ctx.drawImage(spare, 0, 0)
    ctx.restore()
  }
  spare.width = spare.height = 0
}

/** One frame (unset: the first) filling this whole canvas, whatever its size. Without a background of its own: on white, or (`clear`) see-through, then also without its own. */
export function paintFrame(ctx: CanvasRenderingContext2D, doc: Y.Doc, drawingId: string, opts: { frame?: string; clear?: boolean } = {}) {
  const { width, height } = ctx.canvas
  const own = getCanvasData(doc, drawingId).bg
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.clearRect(0, 0, width, height)
  if (!opts.clear) {
    ctx.fillStyle = own ?? '#ffffff'
    ctx.fillRect(0, 0, width, height)
  }
  ctx.setTransform(width / DRAWING_WIDTH, 0, 0, height / canvasHeight(doc, drawingId), 0, 0)
  paintLayers(ctx, doc, drawingId, listLayers(doc, drawingId), own || opts.clear ? null : [255, 255, 255], undefined, opts.frame)
}

export const toPng = (c: HTMLCanvasElement) => new Promise<Blob | null>((resolve) => c.toBlob(resolve, 'image/png'))

/** A sprite as a PNG, each pixel so many times as big. */
export async function spritePng(doc: Y.Doc, drawingId: string, times: number, clear: boolean, frame?: string): Promise<Blob | null> {
  const grid = getGrid(doc, drawingId)
  if (!grid) return null
  const c = document.createElement('canvas')
  c.width = grid.w * times
  c.height = grid.h * times
  const ctx = c.getContext('2d')
  if (!ctx) return null
  paintFrame(ctx, doc, drawingId, { frame, clear })
  const blob = await toPng(c)
  c.width = c.height = 0
  return blob
}

/** The whole canvas as a PNG (one frame of it; unset: the first). */
export async function canvasPng(doc: Y.Doc, drawingId: string, clear: boolean, frame?: string): Promise<Blob | null> {
  const height = canvasHeight(doc, drawingId)
  const scale = Math.min(3, Math.sqrt(12_000_000 / (DRAWING_WIDTH * height)), 8000 / height)
  const c = document.createElement('canvas')
  c.width = Math.round(DRAWING_WIDTH * scale)
  c.height = Math.round(height * scale)
  const ctx = c.getContext('2d')
  if (!ctx) return null
  paintFrame(ctx, doc, drawingId, { frame, clear })
  const blob = await toPng(c)
  c.width = c.height = 0
  return blob
}

/** Handwriting as a PNG on white, just the writing with a margin around it (to paste in a message, say). */
export async function writingPng(doc: Y.Doc, drawingId: string): Promise<Blob | null> {
  const boxes = listLayers(doc, drawingId)
    .filter((l) => !l.hidden)
    .flatMap((l) => layerStrokes(doc, drawingId, l.id).toArray())
    .map(strokeBounds)
  if (!boxes.length) return null
  const margin = 30
  // (loops, not Math.min(...): a page can have many thousands of strokes)
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity]
  for (const b of boxes) {
    x0 = Math.min(x0, b.x)
    y0 = Math.min(y0, b.y)
    x1 = Math.max(x1, b.x + b.w)
    y1 = Math.max(y1, b.y + b.h)
  }
  const w = x1 - x0 + 2 * margin
  const h = y1 - y0 + 2 * margin
  const scale = Math.min(3, Math.sqrt(12_000_000 / (w * h)), 8000 / Math.max(w, h))
  const c = document.createElement('canvas')
  c.width = Math.max(1, Math.round(w * scale))
  c.height = Math.max(1, Math.round(h * scale))
  const ctx = c.getContext('2d')
  if (!ctx) return null
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, c.width, c.height)
  ctx.setTransform(scale, 0, 0, scale, (margin - x0) * scale, (margin - y0) * scale)
  paintLayers(ctx, doc, drawingId, listLayers(doc, drawingId), [255, 255, 255])
  const blob = await toPng(c)
  c.width = c.height = 0
  return blob
}

/**
 * Play an animation, going round, from this frame on. `show` is called for every picture on the screen,
 * with the frame to show and whether it's another one than before. Returns how to stop.
 */
export function playFrames(doc: Y.Doc, drawingId: string, from: string | undefined, show: (frame: string, another: boolean) => void): () => void {
  const first = listFrames(doc, drawingId)
  let tick = 0
  for (const f of first) {
    if (f.id === from) break
    tick += f.hold
  }
  if (!first.some((f) => f.id === from)) tick = 0
  let before = 0
  let shown = ''
  let raf = 0
  const step = (now: number) => {
    // (after a pause, as when the app was away, it goes on where it was)
    if (before) tick += (Math.min(250, now - before) * getFps(doc, drawingId)) / 1000
    before = now
    const frames = listFrames(doc, drawingId)
    const { id } = frames[frameAtTick(frames, tick)]
    const another = id !== shown
    shown = id
    raf = requestAnimationFrame(step)
    show(id, another)
  }
  raf = requestAnimationFrame(step)
  return () => cancelAnimationFrame(raf)
}

export const rgbOf = (color: string): RGB => parseColor(color)?.rgb ?? [255, 255, 255]
