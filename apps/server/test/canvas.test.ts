import { describe, expect, it } from 'vitest'
import * as Y from 'yjs'
import { BASE_LAYER, addLayer, getStrokes, layerStrokes, setCanvasData, updateLayer, type Stroke } from '@nodaro/core'
import { drawingPng, renderDrawingPng } from '../src/ai'
import { drawingSvg } from '../src/shares'

const stroke = (id: string, color: string): Stroke => ({ id, tool: 'pen', color, size: 5, pts: [100, 100, 0.5, 400, 300, 0.5] })

describe('a canvas on the server', () => {
  it('is shown with all its layers, to an AI and in a shared note', () => {
    const doc = new Y.Doc()
    getStrokes(doc, 'd1').push([stroke('a', '#ff0000')])
    expect(drawingPng(doc, 'd1')).toEqual(renderDrawingPng(getStrokes(doc, 'd1').toArray()))
    const top = addLayer(doc, 'd1', BASE_LAYER)
    layerStrokes(doc, 'd1', top).push([stroke('b', '#00ff00')])
    setCanvasData(doc, 'd1', { bg: '#102030' })
    const png = drawingPng(doc, 'd1')!
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1500, 750])
    const svg = drawingSvg(doc, 'd1')
    for (const c of ['#102030', '#ff0000', '#00ff00']) expect(svg).toContain(c)
    updateLayer(doc, 'd1', top, { hidden: true })
    expect(drawingSvg(doc, 'd1')).not.toContain('#00ff00')
    updateLayer(doc, 'd1', BASE_LAYER, { hidden: true })
    expect(drawingPng(doc, 'd1')).toBeNull()
  })
})
