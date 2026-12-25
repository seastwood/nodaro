import { describe, expect, it } from 'vitest'
import * as Y from 'yjs'
import {
  BASE_LAYER, addLayer, canvasPrint, canvasSvg, copyDrawing, deleteLayer, duplicateLayer, getDrawingMeta, getStrokes, isCanvas, layerStrokes, listLayers,
  mergeDown, mergeTarget, moveLayer, putDrawing, restoreNoteContent, setCanvasData, updateLayer, type Stroke,
} from '../src'

const stroke = (id: string, color = '#ff0000'): Stroke => ({ id, tool: 'pen', color, size: 3, pts: [10, 10, 0.5, 200, 90, 0.5] })
const names = (doc: Y.Doc, id = 'd1') => listLayers(doc, id).map((l) => l.name)
const ids = (doc: Y.Doc, layer: string, id = 'd1') => layerStrokes(doc, id, layer).toArray().map((s) => s.id)
const synced = (from: Y.Doc) => {
  const to = new Y.Doc()
  Y.applyUpdate(to, Y.encodeStateAsUpdate(from))
  return to
}

describe('canvas layers', () => {
  it('starts as an ordinary drawing, its ink the first layer', () => {
    const doc = new Y.Doc()
    getStrokes(doc, 'd1').push([stroke('a')])
    expect(isCanvas(doc, 'd1')).toBe(false)
    expect(names(doc)).toEqual(['Layer 1'])
    expect(ids(doc, BASE_LAYER)).toEqual(['a'])
    expect([canvasPrint(doc), doc.share.has('canvas')]).toEqual(['', false])
  })

  it('adds, orders and removes layers, and is simple again with one left', () => {
    const doc = new Y.Doc()
    const two = addLayer(doc, 'd1', BASE_LAYER)
    const between = addLayer(doc, 'd1', BASE_LAYER)
    expect(names(doc)).toEqual(['Layer 1', 'Layer 3', 'Layer 2'])
    moveLayer(doc, 'd1', BASE_LAYER, 1)
    expect(names(doc)).toEqual(['Layer 3', 'Layer 1', 'Layer 2'])
    moveLayer(doc, 'd1', two, 1) // at the top already
    moveLayer(doc, 'd1', two, -1)
    moveLayer(doc, 'd1', two, -1)
    expect(names(doc)).toEqual(['Layer 2', 'Layer 3', 'Layer 1'])
    deleteLayer(doc, 'd1', two)
    deleteLayer(doc, 'd1', between)
    expect([names(doc), isCanvas(doc, 'd1')]).toEqual([['Layer 1'], false])
    deleteLayer(doc, 'd1', BASE_LAYER)
    expect(names(doc)).toEqual(['Layer 1'])
  })

  it('keeps the order when there is no room left between two layers', () => {
    const doc = new Y.Doc()
    const top = addLayer(doc, 'd1', BASE_LAYER)
    for (let i = 0; i < 80; i++) addLayer(doc, 'd1', BASE_LAYER, { name: `n${i}` })
    const all = names(doc)
    expect(all.slice(0, 3)).toEqual(['Layer 1', 'n79', 'n78'])
    expect(listLayers(doc, 'd1').at(-1)!.id).toBe(top)
    expect(new Set(listLayers(doc, 'd1').map((l) => l.order)).size).toBe(all.length)
  })

  it('can lose its first layer; two devices each removing the other’s last one leave one', () => {
    const doc = new Y.Doc()
    getStrokes(doc, 'd1').push([stroke('a')])
    const two = addLayer(doc, 'd1', BASE_LAYER)
    const other = synced(doc)
    deleteLayer(doc, 'd1', BASE_LAYER)
    expect([names(doc), isCanvas(doc, 'd1'), getStrokes(doc, 'd1').length]).toEqual([['Layer 2'], true, 0])
    deleteLayer(other, 'd1', two)
    Y.applyUpdate(doc, Y.encodeStateAsUpdate(other))
    expect(names(doc)).toEqual(['Layer 1'])
    // it's there to stay once used, with or without ink
    addLayer(doc, 'd1', BASE_LAYER)
    expect(names(doc)).toEqual(['Layer 1', 'Layer 2'])
  })

  it('never hides ink drawn on a removed first layer (by an older app, or offline)', () => {
    const doc = new Y.Doc()
    addLayer(doc, 'd1', BASE_LAYER)
    deleteLayer(doc, 'd1', BASE_LAYER)
    expect(names(doc)).toEqual(['Layer 2'])
    getStrokes(doc, 'd1').push([stroke('late')])
    expect(names(doc)).toEqual(['Layer 1', 'Layer 2'])
    expect(canvasSvg(doc, 'd1')).toContain('<path')
  })

  it('made as a canvas is one with a single layer; a lock makes one too', () => {
    const doc = new Y.Doc()
    setCanvasData(doc, 'd1', { art: true })
    expect(isCanvas(doc, 'd1')).toBe(true)
    setCanvasData(doc, 'd1', { bg: '#ffffff' })
    setCanvasData(doc, 'd1', { bg: undefined })
    expect(isCanvas(doc, 'd1')).toBe(true)
    updateLayer(doc, 'd2', BASE_LAYER, { locked: true })
    expect(isCanvas(doc, 'd2')).toBe(true)
  })

  it('duplicates and merges', () => {
    const doc = new Y.Doc()
    getStrokes(doc, 'd1').push([stroke('a')])
    const copy = duplicateLayer(doc, 'd1', BASE_LAYER)!
    expect(names(doc)).toEqual(['Layer 1', 'Layer 1 copy'])
    expect(ids(doc, copy)[0]).not.toBe('a')
    updateLayer(doc, 'd1', copy, { opacity: 0.5 })
    expect([mergeTarget(listLayers(doc, 'd1'), copy), mergeDown(doc, 'd1', copy)]).toEqual([null, null])
    updateLayer(doc, 'd1', copy, { opacity: 1 })
    expect(mergeDown(doc, 'd1', copy)).toBe(BASE_LAYER)
    expect([getStrokes(doc, 'd1').length, isCanvas(doc, 'd1')]).toEqual([2, false])
  })

  it('keeps layers from two devices', () => {
    const a = new Y.Doc()
    addLayer(a, 'd1', BASE_LAYER, { name: 'From A' })
    const b = new Y.Doc()
    addLayer(b, 'd1', BASE_LAYER, { name: 'From B' })
    Y.applyUpdate(a, Y.encodeStateAsUpdate(b))
    expect(names(a).sort()).toEqual(['From A', 'From B', 'Layer 1'])
  })

  it('comes back whole: undo, a copy, an earlier version', () => {
    const doc = new Y.Doc()
    getStrokes(doc, 'd1').push([stroke('a')])
    getDrawingMeta(doc).set('d1', { height: 700 })
    const two = addLayer(doc, 'd1', BASE_LAYER, { name: 'Sky' })
    layerStrokes(doc, 'd1', two).push([stroke('b')])
    setCanvasData(doc, 'd1', { bg: '#102030' })
    updateLayer(doc, 'd1', two, { opacity: 0.4 })
    const was = canvasSvg(doc, 'd1')

    const um = new Y.UndoManager([doc.getMap('canvas'), layerStrokes(doc, 'd1', two)])
    deleteLayer(doc, 'd1', two)
    expect(canvasSvg(doc, 'd1')).not.toBe(was)
    um.undo()
    expect(canvasSvg(doc, 'd1')).toBe(was)

    const other = new Y.Doc()
    putDrawing(other, 'd2', JSON.parse(JSON.stringify(copyDrawing(doc, 'd1'))))
    expect(canvasSvg(other, 'd2')).toBe(was)
    deleteLayer(doc, 'd1', BASE_LAYER)
    putDrawing(other, 'd2', copyDrawing(doc, 'd1'))
    expect(names(other, 'd2')).toEqual(['Sky'])

    const earlier = synced(doc)
    addLayer(doc, 'd1', two)
    updateLayer(doc, 'd1', two, { hidden: true })
    expect(canvasPrint(doc)).not.toBe(canvasPrint(earlier))
    restoreNoteContent(doc, earlier)
    expect(canvasSvg(doc, 'd1')).toBe(canvasSvg(earlier, 'd1'))
    // to before it had layers
    restoreNoteContent(doc, new Y.Doc())
    expect(isCanvas(doc, 'd1')).toBe(false)
  })

  it('draws only visible layers, and nothing unsafe', () => {
    const doc = new Y.Doc()
    getStrokes(doc, 'd1').push([stroke('a', '"/><script>')])
    const two = addLayer(doc, 'd1', BASE_LAYER, { name: '"><img src=x>', opacity: 0.5 })
    layerStrokes(doc, 'd1', two).push([stroke('b', '#00ff00')])
    expect(canvasSvg(doc, 'd1')).not.toContain('data-name')
    const svg = canvasSvg(doc, 'd1', { size: true, names: true })
    expect(svg).toContain('opacity="0.5"')
    expect(svg).toContain('width="1000" height="500"')
    expect(svg).not.toMatch(/<script|<img/)
    updateLayer(doc, 'd1', two, { hidden: true })
    expect(canvasSvg(doc, 'd1')).not.toContain('#00ff00')
  })
})
