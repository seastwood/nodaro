import { describe, expect, it } from 'vitest'
import { shapeInBox, strokeOutline, strokePath, type Stroke } from '../src'
import { exactOutline } from '../src/exactInk'

/** how often the polygon goes round a point: 0 is outside (the nonzero rule, as ink is filled) */
function winding(poly: number[][], x: number, y: number) {
  let n = 0
  for (let i = 0; i < poly.length; i++) {
    const [[x0, y0], [x1, y1]] = [poly[i], poly[(i + 1) % poly.length]]
    const left = (x1 - x0) * (y - y0) - (x - x0) * (y1 - y0)
    if (y0 <= y && y1 > y && left > 0) n++
    if (y0 > y && y1 <= y && left < 0) n--
  }
  return n
}
const fromSegment = ([x, y]: number[], a: number[], b: number[]) => {
  const [dx, dy] = [b[0] - a[0], b[1] - a[1]]
  const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy || 1)))
  return Math.hypot(a[0] + t * dx - x, a[1] + t * dy - y)
}
/** all of a round nib at each point is inked, and nothing further from the line than the nib reaches */
function fits(pts: number[][], slack = 0.05) {
  const poly = exactOutline(pts)
  for (const [x, y, r] of pts)
    for (let k = 0; k < 12; k++)
      for (const part of [0.13, 0.5, 0.9]) expect(winding(poly, x + r * part * Math.cos(k * 0.5236 + 0.1), y + r * part * Math.sin(k * 0.5236 + 0.1))).not.toBe(0)
  const most = Math.max(...pts.map((p) => p[2]))
  for (const p of poly) expect(Math.min(...pts.slice(1).map((q, i) => fromSegment(p, pts[i], q)))).toBeLessThan(most + slack)
}
const rand = () => {
  let seed = 11
  return () => (seed = (seed * 16807) % 2147483647) / 2147483647
}

describe('ink exactly as written', () => {
  it('covers a shaky, tightly turning line and nothing else', () => {
    const r = rand()
    let [x, y, a] = [0, 0, 0]
    const pts = Array.from({ length: 200 }, () => {
      a += (r() - 0.5) * 2.5
      x += Math.cos(a) * (0.4 + r())
      y += Math.sin(a) * (0.4 + r())
      return [x, y, 2]
    })
    fits(pts, 0.4)
  })

  it('covers the whole nib where the pressure jumps', () => {
    const r = rand()
    fits(Array.from({ length: 150 }, (_, i) => [i * 0.7, Math.sin(i / 4) * 5, 0.5 + r() * 3]), 0.4)
    fits([[0, 0, 4], [1, 0, 1], [20, 0, 1], [21, 0, 4]])
  })

  it('keeps the width of highlighter ink, and a light tap in sight', () => {
    const high = (s: Stroke) => strokeOutline(s).map(([, y]) => y).reduce((m, y) => Math.max(m, y))
    expect(high({ id: 's', tool: 'highlighter', color: '#ff0', size: 3, pr: 1, pts: [0, 0, 0.2, 50, 0, 0.4] })).toBeCloseTo(7.5, 1)
    expect(high({ id: 's', tool: 'pen', color: '#000', size: 3, pr: 1, pts: [0, 0, 0.1] })).toBeGreaterThan(1.8)
  })

  it('goes there and back, and round a corner', () => {
    fits([[0, 0, 2], [10, 0, 2], [0, 0, 2]])
    fits([[0, 0, 2], [10, 0, 2], [10, 10, 2], [2, 1, 2]])
  })

  it('keeps shakes, hooks and pressure', () => {
    const ink = (pts: number[][]): Stroke => ({ id: 's', tool: 'pen', color: '#000', size: 3, pr: 1, pts: pts.flat() })
    const shaky = Array.from({ length: 40 }, (_, i) => [i / 2, i % 2 ? 0.25 : -0.25, 0.3])
    const top = (s: Stroke) => Math.max(...strokeOutline(s).map(([, y]) => y))
    expect(top(ink(shaky))).toBeGreaterThan(0.2 + 3 * 0.62)
    expect(top({ ...ink(shaky), smooth: true })).toBeLessThan(top(ink(shaky)) - 0.1)
    const hook = [...Array.from({ length: 30 }, (_, i) => [i, 0, 0.3]), [28.5, 1.5, 0.3]]
    expect(winding(strokeOutline(ink(hook)), 28.2, 2.8)).not.toBe(0)
    const pressed = Array.from({ length: 30 }, (_, i) => [i, 0, i === 15 ? 0.9 : 0.1])
    expect(winding(strokeOutline(ink(pressed)), 15, 2.6)).not.toBe(0)
    expect(winding(strokeOutline(ink(pressed)), 10, 2.6)).toBe(0)
  })

  it('looks the same while it is drawn and after', () => {
    for (const n of [1, 2, 5, 30]) {
      const s: Stroke = { id: 's', tool: 'pen', color: '#000', size: 3, pr: 1, pts: Array.from({ length: n }, (_, i) => [i, 0, 0.3 + i / 50]).flat() }
      expect(strokePath(s, { live: true })).toBe(strokePath(s))
    }
  })

  it('bends a quick stroke through its points, and leaves shapes their corners', () => {
    const round = Array.from({ length: 13 }, (_, i) => [50 * Math.cos(i * 0.5236), 50 * Math.sin(i * 0.5236), 1])
    for (const [x, y] of exactOutline(round.slice(2, 11))) expect(Math.abs(Math.hypot(x, y) - 50)).toBeLessThan(2.4)
    fits(shapeInBox('rectangle', [0, 0], [40, 30]).map(([x, y]) => [x, y, 1]))
    fits(shapeInBox('arrow', [0, 0], [60, 20]).map(([x, y]) => [x, y, 1]))
  })

  it('draws dots, and points on one spot', () => {
    for (const pts of [[5, 5, 0.3], [5, 5, 0.3, 5, 5, 0.6], [5, 5, 0.3, 5.5, 5, 0.3]]) {
      const out = strokeOutline({ id: 's', tool: 'pen', color: '#000', size: 3, pr: 1, pts })
      expect(winding(out, 5, 5)).not.toBe(0)
      expect(out.flat().every(Number.isFinite)).toBe(true)
    }
    expect(strokePath({ id: 's', tool: 'pen', color: '#000', size: 3, pts: [] })).toBe('')
  })
})
