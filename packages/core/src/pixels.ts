import type * as Y from 'yjs'
import { newId } from './ids'
import { DRAWING_WIDTH, type Stroke } from './schema'

/**
 * Pixels: what a sprite is drawn with
 * ===================================
 *
 * A sprite is a canvas with a grid (`CanvasData.grid`): so many square pixels across and down. Its pixels
 * are kept as strokes in the same lists as ink, so layers, frames, undo, copies and backups work the same.
 *
 * A `pixel` stroke has one colour. Its points come in pairs: the middle of the first and of the last pixel
 * of a run on one line. `size` is a pixel's side. All in drawing units, so an app version that knows no
 * pixels shows thick lines in about the right place. Of two strokes on one pixel the later shows; painting
 * takes the pixels it covers out of the older ones, so nothing piles up under them.
 */
export interface Grid {
  /** pixels across */
  w: number
  /** pixels down */
  h: number
}
export const MAX_GRID = 256
export const DEFAULT_GRID: Grid = { w: 32, h: 32 }

/** A grid that can be used, whatever was kept or typed; null: it's none. */
export function cleanGrid(g: unknown): Grid | null {
  const side = (n: unknown) => Math.min(MAX_GRID, Math.max(0, Math.floor(Number(n)) || 0))
  const { w, h } = (g ?? {}) as Partial<Grid>
  return side(w) && side(h) ? { w: side(w), h: side(h) } : null
}
/** a pixel's side, in drawing units */
export const pixelSide = (grid: Grid) => DRAWING_WIDTH / grid.w
/** how high a drawing with this grid is, in drawing units */
export const gridHeight = (grid: Grid) => grid.h * pixelSide(grid)

/** The runs of pixels in a stroke: the middle of the first one, and how many. */
export function pixelRuns(s: Stroke): { x: number; y: number; n: number }[] {
  const out: { x: number; y: number; n: number }[] = []
  for (let i = 0; i + 5 < s.pts.length; i += 6) {
    out.push({ x: Math.min(s.pts[i], s.pts[i + 3]), y: s.pts[i + 1], n: Math.max(1, Math.round(Math.abs(s.pts[i + 3] - s.pts[i]) / s.size) + 1) })
  }
  return out
}
const point = (x: number, y: number, n: number, size: number) => [x, y, 0.5, x + (n - 1) * size, y, 0.5]

/** SVG path data for a pixel stroke, wherever it is: a box for each run. */
export function pixelPath(s: Stroke): string {
  const f = (n: number) => String(Math.round(n * 1000) / 1000)
  return pixelRuns(s)
    .map(({ x, y, n }) => `M${f(x - s.size / 2)},${f(y - s.size / 2)}h${f(n * s.size)}v${f(s.size)}h${f(-n * s.size)}Z`)
    .join('')
}

/** The runs left without the pixels whose middle is that near to a place (as eraseFromStroke has it); null: untouched. */
export function eraseFromPixels(s: Stroke, x: number, y: number, r: number): number[][] | null {
  const left: number[] = []
  let touched = false
  for (const run of pixelRuns(s)) {
    let from = 0
    for (let i = 0; i <= run.n; i++) {
      const hit = i < run.n && Math.hypot(run.x + i * s.size - x, run.y - y) <= r + s.size / 2
      touched ||= hit
      if (!hit && i < run.n) continue
      if (i > from) left.push(...point(run.x + from * s.size, run.y, i - from, s.size))
      from = i + 1
    }
  }
  return touched ? (left.length ? [left] : []) : null
}

// --- on a grid: a pixel is its place, counted line by line --------------------

/** The pixels of a stroke that are on the grid. (Of a sprite with other pixels: as many from the edge.) */
export function pixelsOf(s: Stroke, grid: Grid): number[] {
  const out: number[] = []
  if (s.tool !== 'pixel' || !(s.size > 0)) return out
  for (const { x, y, n } of pixelRuns(s)) {
    const [column, row] = [Math.floor(x / s.size), Math.floor(y / s.size)]
    if (row < 0 || row >= grid.h) continue
    for (let c = Math.max(0, column); c < Math.min(grid.w, column + n); c++) out.push(row * grid.w + c)
  }
  return out
}

/** A stroke of these pixels. */
export function pixelStroke(pixels: Iterable<number>, color: string, grid: Grid, id = newId()): Stroke {
  const size = pixelSide(grid)
  const all = [...new Set(pixels)].sort((a, b) => a - b)
  const pts: number[] = []
  for (let i = 0, from = 0; i < all.length; i++) {
    // (a run ends where the line does)
    if (all[i + 1] === all[i] + 1 && all[i + 1] % grid.w) continue
    pts.push(...point(((all[from] % grid.w) + 0.5) * size, (Math.floor(all[from] / grid.w) + 0.5) * size, i - from + 1, size))
    from = i + 1
  }
  return { id, tool: 'pixel', color, size, pts }
}

export type Pixels = Map<number, string>
/** What these strokes show: each pixel's colour. */
export function readPixels(strokes: Stroke[], grid: Grid): Pixels {
  const out: Pixels = new Map()
  for (const s of strokes) for (const p of pixelsOf(s, grid)) out.set(p, s.color)
  return out
}

/** These pixels as strokes, one for each colour. */
export function pixelStrokes(pixels: Pixels, grid: Grid): Stroke[] {
  const byColor = new Map<string, number[]>()
  for (const [p, color] of pixels) byColor.set(color, [...(byColor.get(color) ?? []), p])
  return [...byColor].map(([color, all]) => pixelStroke(all, color, grid))
}

/** Give pixels a colour, or none (null). What was there goes. */
export function putPixels(ink: Y.Array<Stroke>, pixels: Map<number, string | null>, grid: Grid) {
  const all = ink.toArray()
  for (let i = all.length - 1; i >= 0; i--) {
    if (all[i].tool !== 'pixel') continue
    const has = pixelsOf(all[i], grid)
    const left = has.filter((p) => !pixels.has(p))
    if (left.length === has.length) continue
    ink.delete(i, 1)
    if (left.length) ink.insert(i, [pixelStroke(left, all[i].color, grid)])
  }
  const put = pixelStrokes(new Map([...pixels].filter((p): p is [number, string] => p[1] !== null)), grid)
  if (put.length) ink.push(put)
}

export interface Place {
  c: number
  r: number
}
export const placeOf = (pixel: number, grid: Grid): Place => ({ c: pixel % grid.w, r: Math.floor(pixel / grid.w) })
/** the pixel there; -1: off the grid */
export const pixelAt = ({ c, r }: Place, grid: Grid) => (c >= 0 && r >= 0 && c < grid.w && r < grid.h ? r * grid.w + c : -1)

/** The pixels a square brush covers on its way from one place to another. */
export function brushPixels(from: Place, to: Place, brush: number, grid: Grid): number[] {
  const out = new Set<number>()
  const steps = Math.max(Math.abs(to.c - from.c), Math.abs(to.r - from.r))
  const back = Math.floor((brush - 1) / 2)
  for (let i = 0; i <= steps; i++) {
    const k = steps ? i / steps : 0
    const [c, r] = [Math.round(from.c + (to.c - from.c) * k) - back, Math.round(from.r + (to.r - from.r) * k) - back]
    for (let y = r; y < r + brush; y++) for (let x = c; x < c + brush; x++) out.add(pixelAt({ c: x, r: y }, grid))
  }
  out.delete(-1)
  return [...out]
}

/** The pixels of one colour (or none) that hang together with this one, side by side. */
export function floodPixels(pixels: Pixels, start: number, grid: Grid): number[] {
  const color = pixels.get(start)
  const seen = new Set([start])
  // (a Set goes on with what's added to it meanwhile)
  for (const p of seen) {
    const { c, r } = placeOf(p, grid)
    for (const next of [{ c: c - 1, r }, { c: c + 1, r }, { c, r: r - 1 }, { c, r: r + 1 }]) {
      const n = pixelAt(next, grid)
      if (n >= 0 && pixels.get(n) === color) seen.add(n)
    }
  }
  return [...seen]
}

/** Pixels moved by so many; `to`: onto another grid. What ends up off it is gone. */
export function shiftPixels(pixels: Pixels, dc: number, dr: number, grid: Grid, to = grid): Pixels {
  const out: Pixels = new Map()
  for (const [p, color] of pixels) {
    const { c, r } = placeOf(p, grid)
    const at = pixelAt({ c: c + dc, r: r + dr }, to)
    if (at >= 0) out.set(at, color)
  }
  return out
}

/** The box round some pixels, both ends included; null: there are none. */
export function pixelBox(pixels: Iterable<number>, grid: Grid): { from: Place; to: Place } | null {
  let box: { from: Place; to: Place } | null = null
  for (const p of pixels) {
    const { c, r } = placeOf(p, grid)
    if (!box) box = { from: { c, r }, to: { c, r } }
    else box = { from: { c: Math.min(box.from.c, c), r: Math.min(box.from.r, r) }, to: { c: Math.max(box.to.c, c), r: Math.max(box.to.r, r) } }
  }
  return box
}
