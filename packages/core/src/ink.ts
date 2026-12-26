import { eraseFromPixels, pixelRuns } from './pixels'
import type { Stroke } from './schema'
import { angleAt, isShaded, sideOf, sideWidth } from './tilt'

/** Geometry helpers for ink strokes (eraser, lasso, bounds). */

export interface Rect {
  x: number
  y: number
  w: number
  h: number
}

/** how far a stroke's ink is from its points, about: a pencil on its side draws much wider than its size */
function reachOf(s: Stroke): number {
  if (!isShaded(s)) return s.size
  let hard = 0.3
  for (let i = 2; i < s.pts.length; i += 3) hard = Math.max(hard, s.pts[i])
  // (as wide as a pencil gets at this pressure: render.ts's pressureWidth)
  const wide = 0.5 * Math.min(2.2, 1 + 1.84 * (s.pr ?? 1) * (Math.sqrt(Math.min(1, hard)) - 0.5477))
  return s.size * Math.max(1, wide * sideWidth(sideOf(s.tilt!.reduce((a, b) => Math.max(a, b)))))
}

/** Half the width of its line at a point, about: what an eraser has to touch. */
const halfAt = (s: Stroke, shaded: boolean, i: number) => (s.size / 2) * (shaded ? sideWidth(sideOf(angleAt(s.tilt, i))) : 1)

export function strokeBounds(s: Stroke): Rect {
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (let i = 0; i < s.pts.length; i += 3) {
    const x = s.pts[i]
    const y = s.pts[i + 1]
    if (x < minX) minX = x
    if (y < minY) minY = y
    if (x > maxX) maxX = x
    if (y > maxY) maxY = y
  }
  const pad = reachOf(s)
  return { x: minX - pad, y: minY - pad, w: maxX - minX + pad * 2, h: maxY - minY + pad * 2 }
}

export function unionBounds(strokes: Stroke[]): Rect | null {
  if (!strokes.length) return null
  let r = strokeBounds(strokes[0])
  for (const s of strokes.slice(1)) {
    const b = strokeBounds(s)
    const x = Math.min(r.x, b.x)
    const y = Math.min(r.y, b.y)
    r = { x, y, w: Math.max(r.x + r.w, b.x + b.w) - x, h: Math.max(r.y + r.h, b.y + b.h) - y }
  }
  return r
}

function distToSegmentSq(px: number, py: number, ax: number, ay: number, bx: number, by: number) {
  const dx = bx - ax
  const dy = by - ay
  const len = dx * dx + dy * dy
  let t = len === 0 ? 0 : ((px - ax) * dx + (py - ay) * dy) / len
  t = Math.max(0, Math.min(1, t))
  const cx = ax + t * dx - px
  const cy = ay + t * dy - py
  return cx * cx + cy * cy
}

/** Does a circle at (x, y) with radius r touch the stroke? (object eraser) */
export function strokeHit(s: Stroke, x: number, y: number, r: number): boolean {
  const shaded = isShaded(s)
  const near = (i: number) => (r + halfAt(s, shaded, i)) ** 2
  const rr = near(0)
  const p = s.pts
  if (s.tool === 'pixel') return pixelRuns(s).some((q) => distToSegmentSq(x, y, q.x, q.y, q.x + (q.n - 1) * s.size, q.y) <= rr)
  if (p.length === 3) return (p[0] - x) ** 2 + (p[1] - y) ** 2 <= rr
  for (let i = 0; i + 5 < p.length; i += 3) {
    if (distToSegmentSq(x, y, p[i], p[i + 1], p[i + 3], p[i + 4]) <= (shaded ? near(i / 3) : rr)) return true
  }
  return false
}

/**
 * Pixel eraser: remove the parts of a stroke within radius r of (x, y).
 * Returns null when the stroke is untouched, otherwise the list of point runs
 * that remain (possibly empty) — each becomes a new stroke.
 */
export function eraseFromStroke(s: Stroke, x: number, y: number, r: number): number[][] | null {
  if (s.tool === 'pixel') return eraseFromPixels(s, x, y, r)
  return runsLeft(s, x, y, r)?.map(([from, to]) => s.pts.slice(from * 3, to * 3)) ?? null
}

/** The strokes left of one after the pixel eraser, each point with the angles it was drawn at; null: untouched. */
export function eraseParts(s: Stroke, x: number, y: number, r: number, newId: () => string): Stroke[] | null {
  if (s.tool === 'pixel') return eraseFromPixels(s, x, y, r)?.map((pts) => ({ ...s, id: newId(), pts })) ?? null
  const cut = (angles: number[] | undefined, from: number, to: number) => Array.from({ length: to - from }, (_, i) => angleAt(angles, from + i))
  return (
    runsLeft(s, x, y, r)?.map(([from, to]) => ({
      ...s,
      id: newId(),
      pts: s.pts.slice(from * 3, to * 3),
      ...(s.tilt ? { tilt: cut(s.tilt, from, to) } : {}),
      ...(s.roll ? { roll: cut(s.roll, from, to) } : {}),
    })) ?? null
  )
}

/** The stretches of points (from, up to) outside the circle; null: none are in it. */
function runsLeft(s: Stroke, x: number, y: number, r: number): [number, number][] | null {
  // (as wide as it is there: else the round ends of what's left would fill the gap again)
  const shaded = isShaded(s)
  const p = s.pts
  const n = p.length / 3
  const runs: [number, number][] = []
  let from = 0
  let touched = false
  for (let i = 0; i < n; i++) {
    if ((p[i * 3] - x) ** 2 + (p[i * 3 + 1] - y) ** 2 > (r + halfAt(s, shaded, i)) ** 2) continue
    touched = true
    runs.push([from, i])
    from = i + 1
  }
  runs.push([from, n])
  return touched ? runs.filter(([a, b]) => b - a >= 2) : null
}

/** Even-odd point in polygon test; poly is a flat [x0, y0, x1, y1, ...] list. */
export function pointInPolygon(x: number, y: number, poly: number[]): boolean {
  let inside = false
  for (let i = 0, j = poly.length - 2; i < poly.length; j = i, i += 2) {
    const xi = poly[i]
    const yi = poly[i + 1]
    const xj = poly[j]
    const yj = poly[j + 1]
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside
  }
  return inside
}

/** A stroke is lasso-selected when most of its points are inside the lasso. */
export function strokeInLasso(s: Stroke, poly: number[]): boolean {
  let inside = 0
  let total = 0
  for (let i = 0; i < s.pts.length; i += 3) {
    total++
    if (pointInPolygon(s.pts[i], s.pts[i + 1], poly)) inside++
  }
  return total > 0 && inside / total >= 0.5
}

export function translateStroke(s: Stroke, dx: number, dy: number, id: string): Stroke {
  const pts = s.pts.slice()
  for (let i = 0; i < pts.length; i += 3) {
    pts[i] = round2(pts[i] + dx)
    pts[i + 1] = round2(pts[i + 1] + dy)
  }
  return { ...s, id, pts }
}

/** Make a stroke bigger or smaller (k = 2 is twice the size) around the point ox, oy; its line scales too. */
export function scaleStroke(s: Stroke, ox: number, oy: number, k: number, id: string): Stroke {
  const pts = s.pts.slice()
  for (let i = 0; i < pts.length; i += 3) {
    pts[i] = round2(ox + (pts[i] - ox) * k)
    pts[i + 1] = round2(oy + (pts[i + 1] - oy) * k)
  }
  return { ...s, id, pts, size: Math.max(0.5, Math.round(s.size * k * 10) / 10) }
}

export const round1 = (n: number) => Math.round(n * 10) / 10
export const round2 = (n: number) => Math.round(n * 100) / 100
