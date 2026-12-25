import * as Y from 'yjs'
import { newId } from './ids'
import { strokeColor, strokeOpacity, strokePath } from './render'
import { DRAWING_WIDTH, getDrawingHeight, getDrawingMeta, getStrokes, type Stroke } from './schema'

/**
 * Canvas: a drawing with layers
 * =============================
 *
 * A canvas is an ordinary drawing (the same block, the same `ink:<drawingId>`) with more to it. Its
 * first layer is the drawing's own ink, so an app version that knows no layers still shows that one,
 * and any drawing can be opened as a canvas. The other layers' ink is in `ink:<drawingId>/<layer>/0`
 * (the last part is the frame, for animation to come). What a layer is called, its place, whether it
 * shows: one entry per layer in the map `canvas`, under `<drawingId>/<layer>`; the background is
 * under `<drawingId>`.
 */
export const CANVAS_FIELD = 'canvas'
/** the layer that is the drawing's own ink */
export const BASE_LAYER = 'base'
const FRAME = '0'

export interface LayerData {
  name: string
  /** from the bottom up */
  order: number
  /** 0–1 */
  opacity: number
  hidden?: boolean
  locked?: boolean
  /** the drawing's own ink can't be removed, only emptied and left out (until something is drawn there again, by an older app say) */
  gone?: boolean
}
export interface Layer extends LayerData {
  id: string
}
export interface CanvasData {
  /** the colour behind it all; unset: the note's own paper, with ink kept readable on it */
  bg?: string
  /** made as a canvas: artwork from the start, also with one layer */
  art?: boolean
}

const BASE: LayerData = { name: 'Layer 1', order: 0, opacity: 1 }

export const getCanvasMap = (doc: Y.Doc): Y.Map<LayerData | CanvasData> => doc.getMap<LayerData | CanvasData>(CANVAS_FIELD)
const layerKey = (drawingId: string, layer: string) => `${drawingId}/${layer}`
/** the canvas map, without making it (most notes have none) */
const mapIn = (doc: Y.Doc) => (doc.share.has(CANVAS_FIELD) ? getCanvasMap(doc) : null)

export function layerStrokes(doc: Y.Doc, drawingId: string, layer: string): Y.Array<Stroke> {
  return layer === BASE_LAYER ? getStrokes(doc, drawingId) : doc.getArray<Stroke>(`ink:${drawingId}/${layer}/${FRAME}`)
}

const clean = (id: string, d: LayerData): Layer => ({
  ...d,
  id,
  name: String(d.name || 'Layer'),
  order: Number(d.order) || 0,
  opacity: Number.isFinite(Number(d.opacity)) ? Math.min(1, Math.max(0, Number(d.opacity))) : 1,
})

/** A drawing's layers, bottom first: always at least one. */
export function listLayers(doc: Y.Doc, drawingId: string): Layer[] {
  const map = mapIn(doc)
  const base = clean(BASE_LAYER, (map?.get(layerKey(drawingId, BASE_LAYER)) as LayerData | undefined) ?? BASE)
  const out: Layer[] = []
  map?.forEach((v, k) => {
    if (k.startsWith(`${drawingId}/`) && k !== layerKey(drawingId, BASE_LAYER)) out.push(clean(k.slice(drawingId.length + 1), v as LayerData))
  })
  // (two devices can each delete the other's last layer; and ink is never left where it can't be seen)
  if (!base.gone || !out.length || getStrokes(doc, drawingId).length) out.push({ ...base, gone: false })
  return out.sort((a, b) => a.order - b.order || (a.id < b.id ? -1 : 1))
}

export const getCanvasData = (doc: Y.Doc, drawingId: string): CanvasData => (mapIn(doc)?.get(drawingId) as CanvasData | undefined) ?? {}

export function setCanvasData(doc: Y.Doc, drawingId: string, data: CanvasData) {
  const next = { ...getCanvasData(doc, drawingId), ...data }
  if (next.bg || next.art) getCanvasMap(doc).set(drawingId, next)
  else getCanvasMap(doc).delete(drawingId)
}

/** Has it anything a simple drawing can't show? Then it's shown as a picture in the note, and drawn on in the canvas. */
export function isCanvas(doc: Y.Doc, drawingId: string): boolean {
  if (!mapIn(doc)) return false
  const data = getCanvasData(doc, drawingId)
  if (data.bg || data.art) return true
  const layers = listLayers(doc, drawingId)
  return layers.length > 1 || layers[0].id !== BASE_LAYER || Boolean(layers[0].hidden || layers[0].locked) || layers[0].opacity < 1
}

export function updateLayer(doc: Y.Doc, drawingId: string, layer: string, patch: Partial<LayerData>) {
  const { id: _id, ...now } = listLayers(doc, drawingId).find((l) => l.id === layer) ?? { id: layer, ...BASE }
  getCanvasMap(doc).set(layerKey(drawingId, layer), { ...now, ...patch })
}

/** A layer is used (drawn on, or built on): one that was only there because the others are gone is there to stay. */
export function keepLayer(doc: Y.Doc, drawingId: string, layer: string) {
  const entry = mapIn(doc)?.get(layerKey(drawingId, layer)) as LayerData | undefined
  if (entry?.gone) getCanvasMap(doc).set(layerKey(drawingId, layer), { ...entry, gone: false })
}

/** An order just above the layer at `index` (bottom first; -1: under them all). Renumbers them when there's no room left between two. */
function orderAbove(doc: Y.Doc, drawingId: string, layers: Layer[], index: number): number {
  const under = layers[index]
  const over = layers[index + 1]
  if (!under) return over ? over.order - 1 : 0
  if (!over) return under.order + 1
  const mid = (under.order + over.order) / 2
  if (mid > under.order && mid < over.order) return mid
  layers.forEach((l, i) => updateLayer(doc, drawingId, l.id, { order: i }))
  return index + 0.5
}

/** A new, empty layer right above another one. Returns its id. */
export function addLayer(doc: Y.Doc, drawingId: string, above: string, from?: Partial<LayerData>): string {
  const id = newId()
  doc.transact(() => {
    keepLayer(doc, drawingId, above)
    const layers = listLayers(doc, drawingId)
    const n = Math.max(0, ...layers.map((l) => Number(/^Layer (\d+)$/.exec(l.name)?.[1] ?? 0))) + 1
    const at = layers.findIndex((l) => l.id === above)
    const order = orderAbove(doc, drawingId, layers, at < 0 ? layers.length - 1 : at)
    getCanvasMap(doc).set(layerKey(drawingId, id), { name: `Layer ${n}`, opacity: 1, ...from, order })
  })
  return id
}

export function moveLayer(doc: Y.Doc, drawingId: string, layer: string, dir: 1 | -1) {
  doc.transact(() => {
    const layers = listLayers(doc, drawingId)
    const at = layers.findIndex((l) => l.id === layer)
    if (at < 0 || !layers[at + dir]) return
    const others = layers.filter((l) => l.id !== layer)
    updateLayer(doc, drawingId, layer, { order: orderAbove(doc, drawingId, others, at + dir - 1) })
  })
}

/** Remove a layer with its ink. The last one stays. */
export function deleteLayer(doc: Y.Doc, drawingId: string, layer: string) {
  doc.transact(() => {
    if (listLayers(doc, drawingId).length < 2) return
    const ink = layerStrokes(doc, drawingId, layer)
    if (ink.length) ink.delete(0, ink.length)
    if (layer === BASE_LAYER) updateLayer(doc, drawingId, layer, { gone: true })
    else getCanvasMap(doc).delete(layerKey(drawingId, layer))
  })
}

const copyStroke = (s: Stroke, id = s.id): Stroke => ({ ...s, id, pts: [...s.pts] })

/** A copy of a layer right above it. Returns its id. */
export function duplicateLayer(doc: Y.Doc, drawingId: string, layer: string): string | null {
  const from = listLayers(doc, drawingId).find((l) => l.id === layer)
  if (!from) return null
  let id = ''
  doc.transact(() => {
    id = addLayer(doc, drawingId, layer, { name: `${from.name} copy`, opacity: from.opacity })
    layerStrokes(doc, drawingId, id).push(layerStrokes(doc, drawingId, layer).toArray().map((s) => copyStroke(s, newId())))
  })
  return id
}

/** The layer a layer can be merged into: the one under it, if both show the same way and neither is locked. */
export function mergeTarget(layers: Layer[], layer: string): Layer | null {
  const at = layers.findIndex((l) => l.id === layer)
  const a = layers[at]
  const b = layers[at - 1]
  return a && b && a.opacity === b.opacity && !a.hidden && !b.hidden && !a.locked && !b.locked ? b : null
}

/** Put a layer's ink on the layer under it. Returns that layer's id. */
export function mergeDown(doc: Y.Doc, drawingId: string, layer: string): string | null {
  const into = mergeTarget(listLayers(doc, drawingId), layer)
  if (!into) return null
  doc.transact(() => {
    layerStrokes(doc, drawingId, into.id).push(layerStrokes(doc, drawingId, layer).toArray().map((s) => copyStroke(s)))
    deleteLayer(doc, drawingId, layer)
  })
  return into.id
}

// --- everything that belongs to a drawing ------------------------------------

/** Everything a drawing is made of, to put it in another note (its recognised text aside). */
export interface DrawingCopy {
  strokes: Stroke[]
  height?: number
  /** a canvas: its background, its layers and their ink, by layer */
  canvas?: { data: CanvasData; layers: Layer[]; ink: Record<string, Stroke[]> }
}

export function copyDrawing(doc: Y.Doc, drawingId: string): DrawingCopy {
  const out: DrawingCopy = { strokes: getStrokes(doc, drawingId).toArray(), height: getDrawingMeta(doc).get(drawingId)?.height }
  if (isCanvas(doc, drawingId)) {
    const layers = listLayers(doc, drawingId)
    out.canvas = {
      data: getCanvasData(doc, drawingId),
      layers,
      ink: Object.fromEntries(layers.filter((l) => l.id !== BASE_LAYER).map((l) => [l.id, layerStrokes(doc, drawingId, l.id).toArray()])),
    }
  }
  return out
}

/** Make `drawingId` in `doc` that drawing (whatever it was before). */
export function putDrawing(doc: Y.Doc, drawingId: string, copy: DrawingCopy) {
  doc.transact(() => {
    const fill = (ink: Y.Array<Stroke>, strokes: Stroke[]) => {
      if (ink.length) ink.delete(0, ink.length)
      if (strokes.length) ink.push(strokes.map((s) => copyStroke(s)))
    }
    fill(getStrokes(doc, drawingId), copy.strokes)
    if (copy.height) getDrawingMeta(doc).set(drawingId, { height: copy.height })
    const map = mapIn(doc)
    if (map) for (const k of [...map.keys()]) if (k === drawingId || k.startsWith(`${drawingId}/`)) map.delete(k)
    const c = copy.canvas
    if (!c) return
    setCanvasData(doc, drawingId, c.data)
    for (const { id, ...l } of c.layers) {
      getCanvasMap(doc).set(layerKey(drawingId, id), l)
      if (id !== BASE_LAYER) fill(layerStrokes(doc, drawingId, id), c.ink[id] ?? [])
    }
    if (!c.layers.some((l) => l.id === BASE_LAYER)) getCanvasMap(doc).set(layerKey(drawingId, BASE_LAYER), { ...BASE, gone: true })
  })
}

/** What a note's canvases are like (names, order, opacity, backgrounds), to tell whether they changed: '' without any. */
export function canvasPrint(doc: Y.Doc): string {
  const map = mapIn(doc)
  if (!map?.size) return ''
  return JSON.stringify([...map.entries()].sort(([a], [b]) => (a < b ? -1 : 1)))
}

// --- as a picture ------------------------------------------------------------

/** Highlighter goes underneath other ink, like a real one. */
export const inkOrder = (strokes: Stroke[]): Stroke[] => [...strokes.filter((s) => s.tool === 'highlighter'), ...strokes.filter((s) => s.tool !== 'highlighter')]

const attr = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

export interface CanvasSvgOptions {
  /** in place of its own background; null: none */
  bg?: string | null
  /** the colour a stroke shows in (its own, unless given) */
  color?: (s: Stroke) => string
  className?: string
  /** with a width and height, for a file of its own */
  size?: boolean
  /** with the layers' names (not in what's shared: they're yours) */
  names?: boolean
}

/** A drawing as SVG with all its visible layers, each a group. Safe to put in a page: names and colours are checked. */
export function canvasSvg(doc: Y.Doc, drawingId: string, opts: CanvasSvgOptions = {}): string {
  const height = Math.max(1, Math.round(Number(getDrawingHeight(doc, drawingId)) || 1))
  const bg = opts.bg === undefined ? getCanvasData(doc, drawingId).bg : opts.bg
  const groups = listLayers(doc, drawingId)
    .filter((l) => !l.hidden && l.opacity > 0)
    .map((l) => {
      const paths = inkOrder(layerStrokes(doc, drawingId, l.id).toArray())
        .map((s) => {
          const d = strokePath(s)
          const op = strokeOpacity(s)
          return d ? `<path d="${d}" fill="${strokeColor(opts.color?.(s) ?? s.color)}"${op < 1 ? ` fill-opacity="${op}"` : ''}/>` : ''
        })
        .join('')
      return paths ? `<g${opts.names ? ` data-name="${attr(l.name)}"` : ''}${l.opacity < 1 ? ` opacity="${l.opacity}"` : ''}>${paths}</g>` : ''
    })
    .join('')
  return (
    `<svg${opts.className ? ` class="${attr(opts.className)}"` : ''} xmlns="http://www.w3.org/2000/svg"${opts.size ? ` width="${DRAWING_WIDTH}" height="${height}"` : ''} viewBox="0 0 ${DRAWING_WIDTH} ${height}" preserveAspectRatio="xMinYMin meet">` +
    `${bg ? `<rect width="${DRAWING_WIDTH}" height="${height}" fill="${strokeColor(bg)}"/>` : ''}${groups}</svg>`
  )
}
