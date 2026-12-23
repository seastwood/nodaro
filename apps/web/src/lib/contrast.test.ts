import { describe, expect, it } from 'vitest'
import { contrast, parseColor, readableOn, type RGB } from './contrast'

const white: RGB = [255, 255, 255]
const darkPaper: RGB = [20, 20, 21]
const rgb = (c: string) => parseColor(c)!.rgb

describe('readableOn', () => {
  it('keeps colours that already stand out', () => {
    expect(readableOn('#000000', white)).toBe('#000000')
    expect(readableOn('#1d4ed8', white)).toBe('#1d4ed8')
    expect(readableOn('#f5f5f5', darkPaper)).toBe('#f5f5f5')
  })

  it('swaps black and white ink between themes', () => {
    expect(readableOn('#000000', darkPaper)).toBe('#ffffff')
    expect(readableOn('#ffffff', white)).toBe('#000000')
    expect(readableOn('#5b5b5b', darkPaper)).toBe('#a4a4a4')
  })

  it('lightens or darkens colours, keeping them readable', () => {
    for (const [c, bg] of [
      ['#1e3a8a', darkPaper],
      ['#facc15', white],
      ['#fde68a', white],
      ['#4c1d95', darkPaper],
    ] as [string, RGB][]) {
      const out = readableOn(c, bg)
      expect(out).not.toBe(c)
      expect(contrast(rgb(out), bg)).toBeGreaterThanOrEqual(3)
    }
  })

  it('keeps see-through ink see-through', () => {
    expect(readableOn('#00000080', darkPaper)).toMatch(/^rgba\(255, 255, 255, 0\.50?2?\)$/)
  })
})
