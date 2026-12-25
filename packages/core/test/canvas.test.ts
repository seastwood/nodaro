import { describe, expect, it } from 'vitest'
import * as Y from 'yjs'
import {
  BASE_FRAME, addFrame, deleteFrame, frameAtTick, frameTicks, getFps, inkPlace, listFrames, moveFrame, setStill, updateFrame,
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

describe('canvas frames', () => {
  const at = (doc: Y.Doc, layer: string, frame?: string) => layerStrokes(doc, 'd1', layer, frame).toArray().map((s) => s.color)
  const row = (doc: Y.Doc) => listFrames(doc, 'd1').map((f) => at(doc, BASE_LAYER, f.id).join('+') || '-')
  /** a, b, c: one frame each */
  const three = () => {
    const doc = new Y.Doc()
    getStrokes(doc, 'd1').push([stroke('a', '#aaaaaa')])
    const b = addFrame(doc, 'd1', BASE_FRAME)
    layerStrokes(doc, 'd1', BASE_LAYER, b).push([stroke('b', '#bbbbbb')])
    const c = addFrame(doc, 'd1', b)
    layerStrokes(doc, 'd1', BASE_LAYER, c).push([stroke('c', '#cccccc')])
    return { doc, b, c }
  }

  it('has one until more are added, and shows the first without being asked for one', () => {
    const doc = new Y.Doc()
    expect(listFrames(doc, 'd1')).toEqual([{ id: BASE_FRAME, order: 0, hold: 1 }])
    expect(doc.share.has('canvas')).toBe(false)
    const { doc: t, c } = three()
    expect([row(t), isCanvas(t, 'd1'), names(t)]).toEqual([['#aaaaaa', '#bbbbbb', '#cccccc'], true, ['Layer 1']])
    expect(canvasSvg(t, 'd1')).toContain('#aaaaaa')
    expect(canvasSvg(t, 'd1', { frame: c })).toContain('#cccccc')
    expect(canvasSvg(t, 'd1', { frame: c })).not.toContain('#aaaaaa')
    // an older app's first frame is the drawing's own ink
    expect(getStrokes(t, 'd1').get(0).id).toBe('a')
    expect(inkPlace(t, 'd1', layerStrokes(t, 'd1', BASE_LAYER, c))).toEqual({ layer: BASE_LAYER, frame: c })
    expect(inkPlace(t, 'd1', getStrokes(t, 'd1'))).toEqual({ layer: BASE_LAYER, frame: BASE_FRAME })
  })

  it('copies, reorders and holds them', () => {
    const { doc, b, c } = three()
    moveFrame(doc, 'd1', c, 0)
    expect(row(doc)).toEqual(['#cccccc', '#aaaaaa', '#bbbbbb'])
    expect(canvasSvg(doc, 'd1')).toContain('#cccccc')
    moveFrame(doc, 'd1', c, 1)
    expect(row(doc)).toEqual(['#aaaaaa', '#cccccc', '#bbbbbb'])
    updateFrame(doc, 'd1', b, { hold: 3 })
    const copy = addFrame(doc, 'd1', b, true)
    expect([row(doc).at(-1), listFrames(doc, 'd1').at(-1)!.hold]).toEqual(['#bbbbbb', 3])
    expect(layerStrokes(doc, 'd1', BASE_LAYER, copy).get(0).id).not.toBe('b')
    const frames = listFrames(doc, 'd1')
    expect(frameTicks(frames)).toBe(8)
    expect([0, 1, 2, 4, 5, 7, 8].map((t) => frameAtTick(frames, t))).toEqual([0, 1, 2, 2, 3, 3, 0])
    updateFrame(doc, 'd1', b, { hold: -4 })
    expect(listFrames(doc, 'd1')[2].hold).toBe(1)
    updateFrame(doc, 'd1', 'nowhere', { hold: 2 })
    expect(listFrames(doc, 'd1').length).toBe(4)
  })

  it('keeps frame 0 when it is deleted: the next one becomes it', () => {
    const { doc, b, c } = three()
    expect(deleteFrame(doc, 'd1', BASE_FRAME)).toBe(BASE_FRAME)
    expect([row(doc), getStrokes(doc, 'd1').get(0).id]).toEqual([['#bbbbbb', '#cccccc'], 'b'])
    expect(listFrames(doc, 'd1').some((f) => f.id === b)).toBe(false)
    expect(deleteFrame(doc, 'd1', c)).toBe(BASE_FRAME)
    expect([row(doc), isCanvas(doc, 'd1')]).toEqual([['#bbbbbb'], false])
    expect(deleteFrame(doc, 'd1', BASE_FRAME)).toBe(BASE_FRAME)
    expect(row(doc)).toEqual(['#bbbbbb'])
  })

  it('has layers that are the same in every frame', () => {
    const { doc, b, c } = three()
    const sky = addLayer(doc, 'd1', BASE_LAYER)
    layerStrokes(doc, 'd1', sky, c).push([stroke('s', '#0000ff')])
    setStill(doc, 'd1', sky, true, c)
    expect([undefined, b, c].map((f) => at(doc, sky, f))).toEqual([['#0000ff'], ['#0000ff'], ['#0000ff']])
    expect(mergeTarget(listLayers(doc, 'd1'), sky)).toBe(null)
    // it stays when the first frame goes, and isn't copied with a frame
    deleteFrame(doc, 'd1', BASE_FRAME)
    addFrame(doc, 'd1', c, true)
    expect([at(doc, sky, c), row(doc)]).toEqual([['#0000ff'], ['#bbbbbb', '#cccccc', '#cccccc']])
    setStill(doc, 'd1', sky, false, c)
    expect([at(doc, sky), at(doc, sky, c)]).toEqual([[], ['#0000ff']])
  })

  it('gives each frame its own ink back when a layer is no longer the same in all', () => {
    const { doc, b, c } = three()
    setStill(doc, 'd1', BASE_LAYER, true, c)
    expect(row(doc)).toEqual(['#cccccc', '#cccccc', '#cccccc'])
    expect(getStrokes(doc, 'd1').get(0).id).toBe('c')
    setStill(doc, 'd1', BASE_LAYER, false, b)
    expect(row(doc)).toEqual(['#aaaaaa', '#bbbbbb', '#cccccc'])
    setStill(doc, 'd1', BASE_LAYER, true, c)
    deleteFrame(doc, 'd1', BASE_FRAME)
    setStill(doc, 'd1', BASE_LAYER, false, BASE_FRAME)
    expect(row(doc)).toEqual(['#bbbbbb', '#cccccc'])
  })

  it('duplicates, merges and removes a layer in all frames', () => {
    const { doc, c } = three()
    const copy = duplicateLayer(doc, 'd1', BASE_LAYER)!
    expect(at(doc, copy, c)).toEqual(['#cccccc'])
    mergeDown(doc, 'd1', copy)
    expect(row(doc)).toEqual(['#aaaaaa+#aaaaaa', '#bbbbbb+#bbbbbb', '#cccccc+#cccccc'])
    const top = addLayer(doc, 'd1', BASE_LAYER)
    deleteLayer(doc, 'd1', BASE_LAYER)
    expect([names(doc), at(doc, top, c), at(doc, BASE_LAYER, c)]).toEqual([['Layer 2'], [], []])
  })

  it('comes along whole: a copy, an earlier version, undo, the frame rate', () => {
    const { doc, c } = three()
    setCanvasData(doc, 'd1', { fps: 8 })
    updateFrame(doc, 'd1', c, { hold: 2 })
    const other = new Y.Doc()
    getStrokes(other, 'd1').push([stroke('x')])
    addFrame(other, 'd1', BASE_FRAME, true)
    putDrawing(other, 'd1', JSON.parse(JSON.stringify(copyDrawing(doc, 'd1'))))
    expect([row(other), getFps(other, 'd1'), listFrames(other, 'd1')]).toEqual([row(doc), 8, listFrames(doc, 'd1')])
    const earlier = synced(doc)
    const um = new Y.UndoManager([doc.getMap('canvas'), getStrokes(doc, 'd1'), ...listFrames(doc, 'd1').slice(1).map((f) => layerStrokes(doc, 'd1', BASE_LAYER, f.id))])
    deleteFrame(doc, 'd1', BASE_FRAME)
    um.undo()
    expect(row(doc)).toEqual(row(earlier))
    deleteFrame(doc, 'd1', c)
    restoreNoteContent(doc, earlier)
    expect(row(doc)).toEqual(['#aaaaaa', '#bbbbbb', '#cccccc'])
    putDrawing(other, 'd1', { strokes: [stroke('one')] })
    expect(isCanvas(other, 'd1')).toBe(false)
  })
})
