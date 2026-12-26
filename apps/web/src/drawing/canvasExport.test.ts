import { describe, expect, it } from 'vitest'
import { gifDelays, sheetLayout, spriteWidths, videoSize } from './canvasExport'
import { gifPixels } from './gifPixels'

const rgba = (...colours: number[][]) => new Uint8ClampedArray(colours.flatMap(([r, g, b, a = 255]) => [r, g, b, a]))

describe('an animation as a file', () => {
  it('times a GIF without drifting', () => {
    const frames = Array.from({ length: 24 }, () => ({ hold: 1 }))
    const delays = gifDelays(frames, 24)
    expect(delays.reduce((a, b) => a + b)).toBe(1000)
    expect(new Set(delays)).toEqual(new Set([40, 50]))
    expect(gifDelays([{ hold: 3 }, { hold: 1 }], 10)).toEqual([300, 100])
  })

  it('keeps few colours exactly, and see-through pixels apart', async () => {
    const few = await gifPixels(rgba([1, 2, 3], [250, 128, 7], [1, 2, 3]))
    expect(few).toEqual({ index: new Uint8Array([0, 1, 0]), palette: [[1, 2, 3], [250, 128, 7]], clearIndex: -1 })
    const clear = await gifPixels(rgba([0, 0, 0, 0], [9, 9, 9], [9, 9, 9, 40]))
    expect(clear).toEqual({ index: new Uint8Array([1, 0, 1]), palette: [[9, 9, 9], [0, 0, 0]], clearIndex: 1 })
    // highlighter is faint, but there
    expect(await gifPixels(rgba([0, 0, 0, 0], [255, 200, 0, 89]))).toMatchObject({ index: new Uint8Array([1, 0]), palette: [[255, 236, 166], [0, 0, 0]] })
  })

  it('finds the nearest colours when there are too many', async () => {
    const many = Array.from({ length: 2000 }, (_, i) => [i % 256, (i * 7) % 256, (i * 13) % 256, i % 5 ? 255 : 0])
    const { index, palette, clearIndex } = await gifPixels(rgba(...many))
    expect(palette.length).toBeLessThanOrEqual(256)
    expect(clearIndex).toBe(palette.length - 1)
    many.forEach(([, , , a], i) => expect(index[i] === clearIndex).toBe(a === 0))
  })

  it('lays a sheet out in a grid or a row, within what a picture can hold', () => {
    expect(sheetLayout(6, { width: 128, height: 72 }, false)).toMatchObject({ columns: 2, rows: 3 })
    expect(sheetLayout(5, { width: 64, height: 64 }, true)).toMatchObject({ columns: 5, rows: 1 })
    expect(sheetLayout(5, { width: 64, height: 64 }, false)).toMatchObject({ columns: 2, rows: 3 })
    expect(sheetLayout(40, { width: 512, height: 512 }, true)).toBe(null)
  })

  it('makes videos with even sides that phones play', () => {
    expect(videoSize(563, 1280)).toEqual({ width: 1280, height: 720 })
    for (const height of [100, 563, 1000, 1414, 9000]) {
      const { width, height: h } = videoSize(height, 1920)
      expect([width % 2, h % 2, width * h <= 1920 * 1088, h <= 1920]).toEqual([0, 0, true, true])
    }
  })

  it('offers a sprite in whole times its size', () => {
    expect(spriteWidths({ w: 32, h: 32 }, false)).toEqual([32, 64, 128, 256, 512, 1024])
    expect(spriteWidths({ w: 16, h: 64 }, true)).toEqual([64, 160, 256])
    for (const grid of [{ w: 24, h: 24 }, { w: 15, h: 9 }, { w: 256, h: 200 }, { w: 7, h: 251 }]) {
      const widths = spriteWidths(grid, true)
      expect(widths.length).toBeGreaterThan(0)
      for (const width of widths) expect(videoSize((grid.h * 1000) / grid.w, width)).toEqual({ width, height: (width / grid.w) * grid.h })
    }
  })
})
