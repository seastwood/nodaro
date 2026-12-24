import { describe, expect, it } from 'vitest'
import { shapeInBox, strokeOutline, type Stroke } from '../src'
import { steadyInk } from '../src/smoothInk'

// the same "shaking hand" every time
const shaker = () => {
  let seed = 7
  return () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 0.8
}
const mean = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length

describe('steadier ink', () => {
  it('evens out shakes in a line and in its pressure', () => {
    const shake = shaker()
    const pts = Array.from({ length: 80 }, (_, i) => [i * 0.8, shake(), 0.3 + shake() / 5])
    const out = steadyInk(pts, 3)
    const wobble = (p: number[][], c: number, mid: number) => mean(p.map((q) => Math.abs(q[c] - mid)))
    expect(wobble(out, 1, 0)).toBeLessThan(wobble(pts, 1, 0) / 2)
    expect(wobble(out, 2, 0.3)).toBeLessThan(wobble(pts, 2, 0.3) / 2)
  })

  it('leaves the saved points alone', () => {
    const pts = Array.from({ length: 20 }, (_, i) => [i, i % 2, 0.5 - (i % 3) / 10])
    const before = JSON.stringify(pts)
    steadyInk(pts, 3)
    expect(JSON.stringify(pts)).toBe(before)
  })

  it('keeps corners, and the length of a stroke', () => {
    const pts = [...Array.from({ length: 20 }, (_, i) => [i, 0, 0.3]), ...Array.from({ length: 21 }, (_, i) => [20, i, 0.3])]
    const out = steadyInk(pts, 3)
    expect(Math.min(...out.map(([x, y]) => Math.hypot(x - 20, y)))).toBeLessThan(0.3)
    expect(out[0][0]).toBeCloseTo(0, 1)
    expect(out[40][1]).toBeCloseTo(20, 1)
  })

  it('keeps the top of a stem written up and down again', () => {
    const pts = [...Array.from({ length: 20 }, (_, i) => [0, 20 - i, 0.3]), ...Array.from({ length: 21 }, (_, i) => [0, i, 0.3])]
    expect(Math.min(...steadyInk(pts, 3).map(([, y]) => y))).toBeLessThan(0.1)
  })

  it('stays quick with thousands of points on one spot', () => {
    const pts = Array.from({ length: 20000 }, (_, i) => [5, 5, 0.3 + (i % 3) / 100])
    const start = performance.now()
    steadyInk(pts, 3)
    expect(performance.now() - start).toBeLessThan(4000)
  })

  it('keeps small loops open', () => {
    const r = 3
    const pts = Array.from({ length: 40 }, (_, i) => [r * Math.cos(i / 6), r * Math.sin(i / 6), 0.3])
    const radius = mean(steadyInk(pts, 3).map(([x, y]) => Math.hypot(x, y)))
    expect(radius).toBeGreaterThan(r * 0.8)
  })

  it('has no blob where a pressure of 0 was saved as 0.5', () => {
    const pts = Array.from({ length: 30 }, (_, i) => [i, 0, i < 2 || i === 29 ? 0.5 : 0.1])
    for (const [, , p] of steadyInk(pts, 3)) expect(p).toBeCloseTo(0.1, 5)
  })

  it('keeps the corners of a clean shape', () => {
    const s: Stroke = {
      id: 's', tool: 'pen', color: '#000', size: 3,
      pts: shapeInBox('rectangle', [0, 0], [40, 30]).flatMap(([x, y]) => [x, y, 0.5]),
    }
    const out = strokeOutline(s)
    for (const [cx, cy] of [[40, 0], [40, 30], [0, 30]])
      expect(Math.min(...out.map(([x, y]) => Math.hypot(x - cx, y - cy)))).toBeLessThan(2.5)
  })

  it('draws dots and very short strokes', () => {
    for (const pts of [[5, 5, 0.3], [5, 5, 0.3, 5.5, 5, 0.3], [5, 5, 0.3, 5, 5, 0.3, 5, 5, 0.3, 5, 5, 0.3, 5, 5, 0.2]]) {
      const out = strokeOutline({ id: 's', tool: 'pen', color: '#000', size: 3, pr: 1, pts })
      expect(out.length).toBeGreaterThan(3)
      expect(out.flat().every(Number.isFinite)).toBe(true)
    }
  })
})
