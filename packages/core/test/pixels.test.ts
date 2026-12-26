import { describe, expect, it } from 'vitest'
import * as Y from 'yjs'
import {
  BASE_LAYER, addFrame, addLayer, brushPixels, canvasSvg, cleanGrid, copyDrawing, eraseFromStroke, floodPixels, getDrawingHeight, getGrid, getStrokes, isCanvas, layerStrokes, pixelStroke,
  pixelStrokes, pixelsOf, putDrawing, putPixels, readPixels, setCanvasData, setGrid, shiftPixels, strokeHit, strokePath, translateStroke,
} from '../src'

const g = { w: 4, h: 3 }
const sorted = (n: Iterable<number>) => [...n].sort((a, b) => a - b)

describe('pixels', () => {
  it('are kept as runs, on any grid', () => {
    const s = pixelStroke([0, 1, 2, 3, 4, 6, 7], '#ff0000', g)
    expect(s.pts.length / 6).toBe(3)
    for (const w of [1, 3, 7, 16, 24, 48, 100, 255, 256]) {
      const grid = { w, h: 9 }
      const all = Array.from({ length: w * 9 }, (_, i) => i).filter((i) => i % 3 !== 1)
      expect(pixelsOf(pixelStroke(all, '#000000', grid), grid)).toEqual(all)
    }
  })

  it('painting and erasing take pixels out of what was there', () => {
    const ink = new Y.Doc().getArray<ReturnType<typeof pixelStroke>>('ink:d')
    putPixels(ink, new Map([0, 1, 2, 3].map((p) => [p, '#ff0000'])), g)
    putPixels(ink, new Map([[1, '#00ff00'], [2, null]]), g)
    expect(readPixels(ink.toArray(), g)).toEqual(new Map([[0, '#ff0000'], [3, '#ff0000'], [1, '#00ff00']]))
    expect(ink.toArray().flatMap((s) => pixelsOf(s, g)).length).toBe(3)
    putPixels(ink, new Map([0, 1, 3].map((p) => [p, null])), g)
    expect(ink.length).toBe(0)
  })

  it('brush, fill and move stay on the grid', () => {
    expect(brushPixels({ c: 0, r: 0 }, { c: 3, r: 0 }, 1, g)).toEqual([0, 1, 2, 3])
    expect(sorted(brushPixels({ c: 3, r: 2 }, { c: 3, r: 2 }, 2, g))).toEqual([11])
    const wall = new Map([1, 5, 9].map((p) => [p, '#000000']))
    expect(sorted(floodPixels(wall, 0, g))).toEqual([0, 4, 8])
    expect(sorted(floodPixels(wall, 5, g))).toEqual([1, 5, 9])
    expect(shiftPixels(new Map([[3, 'a'], [4, 'b']]), 1, 0, g)).toEqual(new Map([[5, 'b']]))
    expect(cleanGrid({ w: '16', h: 1000 })).toEqual({ w: 16, h: 256 })
    expect([cleanGrid(null), cleanGrid({ w: 0, h: 3 })]).toEqual([null, null])
  })

  it('work as ink in a plain drawing', () => {
    const s = translateStroke(pixelStroke([0, 1, 2], '#000000', g), 10, 10, 'moved')
    expect(strokePath(s)).toBe('M10,10h750v250h-750Z')
    expect([strokeHit(s, 400, 135, 5), strokeHit(s, 400, 600, 5)]).toEqual([true, false])
    expect(eraseFromStroke(s, 385, 135, 5)).toEqual([[135, 135, 0.5, 135, 135, 0.5, 635, 135, 0.5, 635, 135, 0.5]])
    expect(eraseFromStroke(s, 385, 900, 5)).toBe(null)
  })
})

describe('a sprite', () => {
  const sprite = () => {
    const doc = new Y.Doc()
    setGrid(doc, 'd1', { w: 16, h: 16 })
    putPixels(getStrokes(doc, 'd1'), new Map([[0, '#ff0000'], [17, '#00ff00']]), { w: 16, h: 16 })
    return doc
  }
  it('is a canvas, and is copied whole', () => {
    const doc = sprite()
    setCanvasData(doc, 'd1', { art: undefined })
    expect([isCanvas(doc, 'd1'), getGrid(doc, 'd1'), getDrawingHeight(doc, 'd1')]).toEqual([true, { w: 16, h: 16 }, 1000])
    const other = new Y.Doc()
    putDrawing(other, 'd2', copyDrawing(doc, 'd1'))
    expect([getGrid(other, 'd2'), canvasSvg(other, 'd2')]).toEqual([{ w: 16, h: 16 }, canvasSvg(doc, 'd1')])
  })

  it('is sharp squares in SVG', () => {
    const svg = canvasSvg(sprite(), 'd1', { size: true, color: () => '#123456' })
    expect(svg).toContain('width="512" height="512" viewBox="0 0 16 16" shape-rendering="crispEdges"')
    expect(svg).toContain('<path d="M0,0h1v1h-1Z" fill="#ff0000"/>')
    expect(svg).toContain('<path d="M1,1h1v1h-1Z" fill="#00ff00"/>')
  })

  it('keeps its pixels in the middle when it gets another size, in every layer and frame', () => {
    const doc = sprite()
    const layer = addLayer(doc, 'd1', BASE_LAYER)
    const frame = addFrame(doc, 'd1', '0')
    layerStrokes(doc, 'd1', layer, frame).push(pixelStrokes(new Map([[255, '#0000ff']]), { w: 16, h: 16 }))
    setGrid(doc, 'd1', { w: 24, h: 20 })
    const to = { w: 24, h: 20 }
    expect(readPixels(getStrokes(doc, 'd1').toArray(), to)).toEqual(new Map([[2 * 24 + 4, '#ff0000'], [3 * 24 + 5, '#00ff00']]))
    expect(readPixels(layerStrokes(doc, 'd1', layer, frame).toArray(), to)).toEqual(new Map([[17 * 24 + 19, '#0000ff']]))
    setGrid(doc, 'd1', { w: 8, h: 8 })
    expect(getStrokes(doc, 'd1').length).toBe(0)
  })
})
