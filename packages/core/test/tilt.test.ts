import { describe, expect, it } from 'vitest'
import { SHADE, drawingToSvg, eraseParts, grainTile, isShaded, recognitionStyle, strokeBounds, strokeHit, strokeOutline, strokeParts, strokePath, strokeSvg, translateStroke, type Stroke } from '../src'

const line = (n: number, o: Partial<Stroke> = {}, p = 0.3): Stroke => ({ id: 's', tool: 'pencil', color: '#333333', size: 3, pr: 1, pts: Array.from({ length: n }, (_, i) => [i * 2, 50, p]).flat(), ...o })
const lean = (n: number, a: number) => Array<number>(n).fill(a)
const ys = (d: string) => [...d.matchAll(/,(-?[\d.]+)/g)].map((m) => Number(m[1]))
const high = (d: string) => ys(d).reduce((a, b) => Math.max(a, b)) - ys(d).reduce((a, b) => Math.min(a, b))
const layers = (s: Stroke) => new Set(strokeParts(s).map((p) => p.grain)).size

describe('a pencil that leans', () => {
  it('is as it was while it writes', () => {
    const s = line(20)
    expect(strokeParts({ ...s, tilt: lean(20, 40) })).toEqual(strokeParts(s))
    expect(strokeParts(s)).toEqual([{ d: strokePath(s), opacity: 0.8 }])
    expect(isShaded({ ...s, tool: 'pen', tilt: lean(20, 80) })).toBe(false)
  })

  it('gets wider and lighter the more it leans, and darker when pressed', () => {
    const at = (a: number, p?: number) => line(20, { tilt: lean(20, a) }, p)
    const wide = [40, 55, 62, 75].map((a) => high(strokeParts(at(a))[0].d))
    expect([...wide].sort((a, b) => a - b)).toEqual(wide)
    expect(wide[3]).toBeGreaterThan(wide[0] * 4)
    expect(layers(at(56))).toBeGreaterThan(layers(at(75)))
    expect(layers(at(75, 0.9))).toBeGreaterThan(layers(at(75, 0.1)))
  })

  it('shades as dark as was chosen, and older ink as it did', () => {
    // about how much of the paper is covered: the layers, and how much each of them covers
    const dark = (shade?: number, p?: number) => strokeParts(line(20, { tilt: lean(20, 80), shade }, p)).reduce((n, q) => n + q.opacity, 0)
    const all = [0, 0.25, 0.5, 0.75, 1].map((k) => dark(k))
    for (let i = 1; i < all.length; i++) expect(all[i]).toBeGreaterThan(all[i - 1])
    expect(dark(SHADE)).toBeGreaterThan(dark() * 1.5)
    expect(strokeParts(line(20, { tilt: lean(20, 80) })).map((p) => p.opacity)).toEqual([0.4, 0.4])
    expect(dark(1, 0.9)).toBeGreaterThan(dark(1, 0.3))
    // writing with it isn't changed
    expect(strokeParts(line(20, { tilt: lean(20, 40), shade: 1 }))).toEqual(strokeParts(line(20)))
    expect(eraseParts(line(20, { tilt: lean(20, 80), shade: 0.7 }), 20, 50, 1, () => 'x')!.every((s) => s.shade === 0.7)).toBe(true)
  })

  it('has no gap where it begins to lean', () => {
    const s = line(60, { tilt: [...lean(30, 30), ...lean(30, 70)] })
    const xs = (d: string) => [...d.matchAll(/[ML](-?[\d.]+)/g)].map((m) => Number(m[1]))
    const parts = strokeParts(s)
    const solid = Math.max(...xs(parts.find((p) => p.grain === undefined)!.d))
    expect(Math.min(...xs(parts.find((p) => p.grain === 0)!.d))).toBeLessThan(solid)
    expect(solid).toBeGreaterThan(40)
  })

  it('does not go in and out of it while the hand writes near that angle', () => {
    for (const around of [48, 50, 51, 53]) {
      const s = line(300, { tilt: Array.from({ length: 300 }, (_, i) => around + [0, 1, -1, 1, 0, -1, 2][i % 7]) })
      expect(strokeParts(s).filter((p) => p.grain === undefined || p.grain === 0).length).toBeLessThanOrEqual(2)
    }
  })

  it('gets darker going to and fro', () => {
    const pts = [0, 1, 2, 3].flatMap((k) => Array.from({ length: 40 }, (_, i) => [k % 2 ? 80 - i * 2 : i * 2, 50 + k * 2, 0.3])).flat()
    const s = { ...line(0), pts, tilt: lean(160, 70) }
    expect(strokeParts(s).filter((p) => p.grain === 0)).toHaveLength(4)
    expect(strokeParts(line(160, { tilt: lean(160, 70) })).filter((p) => p.grain === 0)).toHaveLength(1)
  })

  it('has room, can be hit at its side, and keeps its angles', () => {
    const s = line(20, { tilt: Array.from({ length: 20 }, (_, i) => 60 + i) })
    expect(strokeBounds(s).h).toBeGreaterThanOrEqual(Math.max(...strokeParts(s).map((p) => high(p.d))))
    expect(strokeHit(s, 30, 58, 1)).toBe(true)
    expect(strokeHit({ ...s, tilt: undefined }, 30, 58, 1)).toBe(false)
    const pressed = { ...s, pts: s.pts.map((v, i) => (i % 3 === 2 ? 1 : v)), tilt: lean(20, 80), pr: 1.6 }
    expect(strokeBounds(pressed).h + 0.1).toBeGreaterThanOrEqual(Math.max(...strokeParts(pressed).map((p) => high(p.d))))
    let n = 0
    const left = eraseParts(s, 6, 50, 1, () => `n${n++}`)!
    expect(left.length).toBeGreaterThan(0)
    for (const p of left) expect(p.tilt).toHaveLength(p.pts.length / 3)
    expect(left.at(-1)!.tilt![0]).toBe(60 + left.at(-1)!.pts[0] / 2)
    expect(translateStroke(s, 5, 5, 'x').tilt).toEqual(s.tilt)
  })

  it('is really gone where it is rubbed out', () => {
    for (const size of [3, 8]) {
      const s = line(200, { size, tilt: lean(200, 75) })
      const left = eraseParts(s, 200, 50, 10, () => 'x')!
      const xs = left.map((p) => strokeParts(p).flatMap((q) => [...q.d.matchAll(/[ML](-?[\d.]+)/g)].map((m) => Number(m[1]))))
      expect(Math.min(...xs[1]) - Math.max(...xs[0])).toBeGreaterThan(16)
    }
  })

  it('is one picture in SVG, with each grain once, and plain for reading', () => {
    const s = line(20, { tilt: lean(20, 70) })
    const svg = drawingToSvg([s, { ...s, id: 't' }], 1000, 100)
    expect(svg.match(/<pattern id="grain-0-333333"/g)).toHaveLength(1)
    expect(svg.match(/url\(#grain-0-333333\)/g)).toHaveLength(2)
    expect(strokeSvg(line(5))).not.toContain('defs')
    expect(strokePath(s, recognitionStyle(s, 1))).toBe(strokePath({ ...s, tilt: undefined }, recognitionStyle(s, 1)))
    for (let i = 0; i < 6; i++) expect(grainTile(i).d.length).toBeLessThan(60_000)
  })

  it('works with smoothed lines, and points ahead of the pen', () => {
    expect(layers(line(20, { smooth: true, tilt: lean(20, 70) }))).toBeGreaterThan(0)
    expect(strokeParts(line(20, { tilt: lean(18, 70) }))).toEqual(strokeParts(line(20, { tilt: lean(20, 70) })))
  })
})

describe('a flat tip', () => {
  it('draws thick or thin by how it is rolled', () => {
    const wide = (a: number) => high(strokePath(line(20, { tool: 'highlighter', roll: lean(20, a) })))
    expect(wide(0)).toBeGreaterThan(wide(45))
    expect(wide(45)).toBeGreaterThan(wide(90))
    expect(wide(0)).toBeCloseTo(high(strokePath(line(20, { tool: 'highlighter' }))), 0)
    expect(high(strokePath(line(1, { tool: 'marker', roll: [0] })))).toBeGreaterThan(2)
  })
  it('does not spin from 359 degrees to 0', () => {
    const d = strokePath(line(20, { tool: 'highlighter', roll: Array.from({ length: 20 }, (_, i) => (i % 2 ? 359 : 0)) }))
    expect(d.match(/M/g)!.length).toBe(19)
  })
})

describe('how a line begins', () => {
  const size = (s: Stroke, to: number) => {
    const y = strokeOutline(s).filter(([x]) => x < to).map((p) => p[1])
    return Math.max(...y) - Math.min(...y)
  }
  it('has no blob where the pen landed hard', () => {
    const pts = Array.from({ length: 40 }, (_, i) => [i * 0.7, 50, i < 2 ? 0.7 : 0.15]).flat()
    const s = { ...line(0), tool: 'pen' as const, pts }
    const even = { ...s, pts: pts.map((v, i) => (i % 3 === 2 ? 0.15 : v)) }
    expect(size(s, 4)).toBeCloseTo(size(even, 4), 1)
  })
  it('keeps a dot, and a line pressed all along', () => {
    const dot = { ...line(0), tool: 'pen' as const, pts: [5, 50, 0.7, 5.5, 50, 0.1] }
    expect(size(dot, 99)).toBeGreaterThan(4)
    const s = { ...line(30, {}, 0.7), tool: 'pen' as const }
    expect(size(s, 1)).toBeGreaterThan(4)
  })
})
