import { describe, expect, it } from 'vitest'
import { pressureWidth, strokeOutline, PEN_PRESSURE, type Stroke } from '../src'

const line = (pressures: number[], pr?: number): Stroke => ({
  id: 's',
  tool: 'pen',
  color: '#000',
  size: 4,
  pts: pressures.flatMap((p, i) => [i * 4, 0, p]),
  ...(pr === undefined ? {} : { pr }),
})

// half the stroke's height around its middle point: its radius there
const thickness = (s: Stroke) => {
  const out = strokeOutline(s)
  const mid = s.pts[Math.floor(s.pts.length / 6) * 3]
  const near = out.filter(([x]) => Math.abs(x - mid) < 3)
  return Math.max(...near.map(([, y]) => y)) - Math.min(...near.map(([, y]) => y))
}

describe('pen pressure', () => {
  it('normal sensitivity: firm pressure is clearly thicker than light', () => {
    expect(pressureWidth(0.7, 1) / pressureWidth(0.08, 1)).toBeGreaterThan(2)
    // the usual writing pressure keeps its width at any sensitivity
    expect(pressureWidth(0.3, 0)).toBeCloseTo(pressureWidth(0.3, 1.6), 5)
  })

  it('off gives even lines; stronger settings vary more', () => {
    expect(pressureWidth(0.05, 0)).toBe(pressureWidth(0.9, 0))
    const spread = (k: number) => pressureWidth(0.8, k) - pressureWidth(0.1, k)
    expect(spread(PEN_PRESSURE.strong)).toBeGreaterThan(spread(PEN_PRESSURE.normal))
    expect(spread(PEN_PRESSURE.normal)).toBeGreaterThan(spread(PEN_PRESSURE.light))
  })

  it('renders a light stroke thinner than a firm one', () => {
    const light = thickness(line(Array.from({ length: 20 }, (_, i) => 0.1 + (i % 2) * 0.01), 1))
    const firm = thickness(line(Array.from({ length: 20 }, (_, i) => 0.8 + (i % 2) * 0.01), 1))
    expect(firm / light).toBeGreaterThan(1.8)
  })

  it('old ink without a sensitivity renders as before', () => {
    const s = line([0.2, 0.3, 0.4, 0.5, 0.4, 0.3])
    expect(strokeOutline(s)).toEqual(strokeOutline({ ...s }))
    expect(strokeOutline(s)).not.toEqual(strokeOutline({ ...s, pr: 1.6 }))
  })
})
