import * as Y from 'yjs'
import { newId } from './ids'
import { cleanGrid, gridHeight, pixelSide, pixelsOf, pixelStroke, shiftPixels, type Grid } from './pixels'
import { strokeColor, strokeOpacity, strokePath } from './render'
import { DRAWING_WIDTH, getDrawingHeight, getDrawingMeta, getStrokes, type Stroke } from './schema'

/**
 * Canvas: a drawing with layers
 * =============================
 *
 * A canvas is an ordinary drawing (the same block, the same `ink:<drawingId>`) with more to it. Its
 * first layer is the drawing's own ink, so an app version that knows no layers still shows that one,
 * and any drawing can be opened as a canvas. The other layers' ink is in `ink:<drawingId>/<layer>/<frame>`.
 * What a layer is called, its place, whether it shows: one entry per layer in the map `canvas`, under
 * `<drawingId>/<layer>`; the background (and the frame rate) is under `<drawingId>`.
 *
 * An animation has frames, one row of them for all its layers: one entry per frame in the same map,
 * under `frames:<drawingId>/<frame>`. Frame `0` is always there (an app version that knows no frames
 * shows that one): when it's deleted, the next one's ink moves into it. Its ink on the first layer is
 * the drawing's own. A layer that is `still` shows its ink of frame `0` in every frame.
 */
export const CANVAS_FIELD = 'canvas'
/** the layer that is the drawing's own ink */
export const BASE_LAYER = 'base'
/** the frame that is always there, and the only one without animation */
export const BASE_FRAME = '0'
export const DEFAULT_FPS = 12
export const MAX_FPS = 30
/** ticks a frame can be held */
export const MAX_HOLD = 99

export interface LayerData {
  name: string
  /** from the bottom up */
  order: number
  /** 0–1 */
  opacity: number
  hidden?: boolean
  locked?: boolean
  /** the same in every frame: a background */
  still?: boolean
  /** the frame whose ink that is, when it isn't frame 0's own: what frame 0 had is kept there meanwhile */
  stillFrom?: string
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
  /** an animation's frames per second */
  fps?: number
  /** a sprite: so many pixels across and down, drawn with pixels (pixels.ts) */
  grid?: Grid
}
export interface FrameData {
  /** from the first on */
  order: number
  /** how long it shows, in ticks of the frame rate */
  hold: number
}
export interface Frame extends FrameData {
  id: string
}
type CanvasEntry = LayerData | CanvasData | FrameData

const BASE: LayerData = { name: 'Layer 1', order: 0, opacity: 1 }

export const getCanvasMap = (doc: Y.Doc): Y.Map<CanvasEntry> => doc.getMap<CanvasEntry>(CANVAS_FIELD)
const frameKey = (drawingId: string, frame: string) => `frames:${drawingId}/${frame}`
const layerKey = (drawingId: string, layer: string) => `${drawingId}/${layer}`
/** the canvas map, without making it (most notes have none) */
const mapIn = (doc: Y.Doc) => (doc.share.has(CANVAS_FIELD) ? getCanvasMap(doc) : null)

/** the ink kept for this very layer and frame */
const inkAt = (doc: Y.Doc, drawingId: string, layer: string, frame: string): Y.Array<Stroke> =>
  layer === BASE_LAYER && frame === BASE_FRAME ? getStrokes(doc, drawingId) : doc.getArray<Stroke>(`ink:${drawingId}/${layer}/${frame}`)

/** A layer's ink as a frame shows it (unset: the first frame). */
export function layerStrokes(doc: Y.Doc, drawingId: string, layer: string, frame?: string): Y.Array<Stroke> {
  const still = (mapIn(doc)?.get(layerKey(drawingId, layer)) as LayerData | undefined)?.still
  return inkAt(doc, drawingId, layer, still ? BASE_FRAME : (frame ?? listFrames(doc, drawingId)[0].id))
}

/** Which layer and frame of a drawing this ink is (as kept); null: it's something else. */
export function inkPlace(doc: Y.Doc, drawingId: string, type: unknown): { layer: string; frame: string } | null {
  const own = `ink:${drawingId}`
  for (const [name, t] of doc.share) {
    if (t !== type || !name.startsWith(own)) continue
    if (name === own) return { layer: BASE_LAYER, frame: BASE_FRAME }
    const m = /^\/([^/]+)\/([^/]+)$/.exec(name.slice(own.length))
    if (m) return { layer: m[1], frame: m[2] }
  }
  return null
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
  if (!base.gone || !out.length || listFrames(doc, drawingId).some((f) => inkAt(doc, drawingId, BASE_LAYER, f.id).length)) out.push({ ...base, gone: false })
  return out.sort((a, b) => a.order - b.order || (a.id < b.id ? -1 : 1))
}

export const getCanvasData = (doc: Y.Doc, drawingId: string): CanvasData => (mapIn(doc)?.get(drawingId) as CanvasData | undefined) ?? {}

export function setCanvasData(doc: Y.Doc, drawingId: string, data: CanvasData) {
  const next = { ...getCanvasData(doc, drawingId), ...data }
  if (next.bg || next.art || next.fps || next.grid) getCanvasMap(doc).set(drawingId, next)
  else getCanvasMap(doc).delete(drawingId)
}

/** A sprite's grid; null: it's no sprite. */
export const getGrid = (doc: Y.Doc, drawingId: string): Grid | null => cleanGrid(getCanvasData(doc, drawingId).grid)

/** How high a canvas is, in drawing units: a sprite's grid says so itself (an older app can have set another height). */
export function canvasHeight(doc: Y.Doc, drawingId: string): number {
  const grid = getGrid(doc, drawingId)
  return grid ? gridHeight(grid) : getDrawingHeight(doc, drawingId)
}

/** All the ink a drawing has in any layer and frame, also what isn't shown now. */
export const everyInk = (doc: Y.Doc, drawingId: string): Y.Array<Stroke>[] =>
  listLayers(doc, drawingId).flatMap((l) => listFrames(doc, drawingId).map((f) => inkAt(doc, drawingId, l.id, f.id)))

/** Give a sprite so many pixels (or make an empty drawing one). What's drawn stays in the middle, as big as it was in pixels; what no longer fits is gone. */
export function setGrid(doc: Y.Doc, drawingId: string, grid: Grid) {
  const was = getGrid(doc, drawingId)
  doc.transact(() => {
    setCanvasData(doc, drawingId, { grid, art: true })
    getDrawingMeta(doc).set(drawingId, { height: gridHeight(grid) })
    if (!was || (was.w === grid.w && was.h === grid.h)) return
    const [dc, dr] = [Math.floor((grid.w - was.w) / 2), Math.floor((grid.h - was.h) / 2)]
    for (const ink of everyInk(doc, drawingId)) {
      const all = ink.toArray()
      if (!all.length) continue
      const moved = all.flatMap((s) => {
        if (s.tool !== 'pixel') return [s]
        const pixels = shiftPixels(new Map(pixelsOf(s, was).map((p) => [p, s.color])), dc, dr, was, grid)
        return pixels.size ? [pixelStroke(pixels.keys(), s.color, grid)] : []
      })
      empty(ink)
      if (moved.length) ink.push(moved)
    }
  })
}

/** Has it anything a simple drawing can't show? Then it's shown as a picture in the note, and drawn on in the canvas. */
export function isCanvas(doc: Y.Doc, drawingId: string): boolean {
  if (!mapIn(doc)) return false
  const data = getCanvasData(doc, drawingId)
  if (data.bg || data.art || data.grid) return true
  if (listFrames(doc, drawingId).length > 1) return true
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

/** An order just after the item at `index` (-1: before them all). `renumber` gives them 0, 1, 2… when there's no room left between two. */
function orderAfter(items: { order: number }[], index: number, renumber: () => void): number {
  const before = items[index]
  const after = items[index + 1]
  if (!before) return after ? after.order - 1 : 0
  if (!after) return before.order + 1
  const mid = (before.order + after.order) / 2
  if (mid > before.order && mid < after.order) return mid
  renumber()
  return index + 0.5
}
/** An order just above the layer at `index` (bottom first; -1: under them all). */
const orderAbove = (doc: Y.Doc, drawingId: string, layers: Layer[], index: number) =>
  orderAfter(layers, index, () => layers.forEach((l, i) => updateLayer(doc, drawingId, l.id, { order: i })))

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
    for (const f of listFrames(doc, drawingId)) empty(inkAt(doc, drawingId, layer, f.id))
    if (layer === BASE_LAYER) updateLayer(doc, drawingId, layer, { gone: true })
    else getCanvasMap(doc).delete(layerKey(drawingId, layer))
  })
}

const empty = (ink: Y.Array<Stroke>) => {
  if (ink.length) ink.delete(0, ink.length)
}
const copyStroke = (s: Stroke, id = s.id): Stroke => ({ ...s, id, pts: [...s.pts] })

/** Copies of that ink too (`fresh`: as strokes of their own, for where both stay). */
const addInk = (to: Y.Array<Stroke>, from: Y.Array<Stroke>, fresh = false) => {
  if (from.length) to.push(from.toArray().map((s) => copyStroke(s, fresh ? newId() : s.id)))
}

/** A copy of a layer right above it. Returns its id. */
export function duplicateLayer(doc: Y.Doc, drawingId: string, layer: string): string | null {
  const from = listLayers(doc, drawingId).find((l) => l.id === layer)
  if (!from) return null
  let id = ''
  doc.transact(() => {
    id = addLayer(doc, drawingId, layer, { name: `${from.name} copy`, opacity: from.opacity, ...(from.still ? { still: true, stillFrom: from.stillFrom } : {}) })
    for (const f of listFrames(doc, drawingId)) addInk(inkAt(doc, drawingId, id, f.id), inkAt(doc, drawingId, layer, f.id), true)
  })
  return id
}

/** The layer a layer can be merged into: the one under it, if both show the same way (in every frame, or each its own) and neither is locked. */
export function mergeTarget(layers: Layer[], layer: string): Layer | null {
  const at = layers.findIndex((l) => l.id === layer)
  const a = layers[at]
  const b = layers[at - 1]
  return a && b && a.opacity === b.opacity && !a.still === !b.still && !a.hidden && !b.hidden && !a.locked && !b.locked ? b : null
}

/** Put a layer's ink on the layer under it. Returns that layer's id. */
export function mergeDown(doc: Y.Doc, drawingId: string, layer: string): string | null {
  const into = mergeTarget(listLayers(doc, drawingId), layer)
  if (!into) return null
  doc.transact(() => {
    for (const f of listFrames(doc, drawingId)) addInk(inkAt(doc, drawingId, into.id, f.id), inkAt(doc, drawingId, layer, f.id))
    deleteLayer(doc, drawingId, layer)
  })
  return into.id
}

// --- frames ------------------------------------------------------------------

const holdOf = (n: unknown) => Math.min(MAX_HOLD, Math.max(1, Math.round(Number(n)) || 1))

/** A drawing's frames, the first one first: always at least one. */
export function listFrames(doc: Y.Doc, drawingId: string): Frame[] {
  const out: Frame[] = []
  const prefix = frameKey(drawingId, '')
  mapIn(doc)?.forEach((v, k) => {
    if (k.startsWith(prefix)) out.push({ id: k.slice(prefix.length), order: Number((v as FrameData).order) || 0, hold: holdOf((v as FrameData).hold) })
  })
  if (!out.some((f) => f.id === BASE_FRAME)) out.push({ id: BASE_FRAME, order: 0, hold: 1 })
  return out.sort((a, b) => a.order - b.order || (a.id < b.id ? -1 : 1))
}

export const getFps = (doc: Y.Doc, drawingId: string): number => Math.min(MAX_FPS, Math.max(1, Math.round(Number(getCanvasData(doc, drawingId).fps)) || DEFAULT_FPS))

export function updateFrame(doc: Y.Doc, drawingId: string, frame: string, patch: Partial<FrameData>) {
  const now = listFrames(doc, drawingId).find((f) => f.id === frame)
  if (now) getCanvasMap(doc).set(frameKey(drawingId, frame), { order: patch.order ?? now.order, hold: holdOf(patch.hold ?? now.hold) })
}

const frameOrderAfter = (doc: Y.Doc, drawingId: string, frames: Frame[], index: number) =>
  orderAfter(frames, index, () => frames.forEach((f, i) => updateFrame(doc, drawingId, f.id, { order: i })))

/** A new frame right after another one, empty or (`copy`) with the same ink and hold. Returns its id. */
export function addFrame(doc: Y.Doc, drawingId: string, after: string, copy = false): string {
  const id = newId()
  doc.transact(() => {
    const frames = listFrames(doc, drawingId)
    const found = frames.findIndex((f) => f.id === after)
    const at = found < 0 ? frames.length - 1 : found
    const order = frameOrderAfter(doc, drawingId, frames, at)
    getCanvasMap(doc).set(frameKey(drawingId, id), { order, hold: copy ? frames[at].hold : 1 })
    if (!copy) return
    for (const l of listLayers(doc, drawingId)) if (!l.still) addInk(inkAt(doc, drawingId, l.id, id), inkAt(doc, drawingId, l.id, frames[at].id), true)
  })
  return id
}

/** Move a frame to that place in the row (0: the first). */
export function moveFrame(doc: Y.Doc, drawingId: string, frame: string, to: number) {
  doc.transact(() => {
    const frames = listFrames(doc, drawingId)
    const at = frames.findIndex((f) => f.id === frame)
    const place = Math.min(frames.length - 1, Math.max(0, to))
    if (at < 0 || place === at) return
    const others = frames.filter((f) => f.id !== frame)
    updateFrame(doc, drawingId, frame, { order: frameOrderAfter(doc, drawingId, others, place - 1) })
  })
}

/** Remove a frame with its ink. The last one stays. Returns the frame that takes its place on screen. */
export function deleteFrame(doc: Y.Doc, drawingId: string, frame: string): string {
  let show = frame
  doc.transact(() => {
    const frames = listFrames(doc, drawingId)
    const at = frames.findIndex((f) => f.id === frame)
    const next = frames[at + 1] ?? frames[at - 1]
    if (at < 0 || !next) return
    const layers = listLayers(doc, drawingId)
    // (frame 0 has to stay, for older apps: the next one becomes it. A still layer's ink is there for every frame.)
    const goes = frame === BASE_FRAME ? next : frames[at]
    if (frame === BASE_FRAME) {
      for (const l of layers) {
        if (l.still) {
          // (what frame 0 has of its own is kept in another frame: that's the next one's now)
          if (l.stillFrom && l.stillFrom !== next.id) {
            const kept = inkAt(doc, drawingId, l.id, l.stillFrom)
            empty(kept)
            addInk(kept, inkAt(doc, drawingId, l.id, next.id))
          }
          continue
        }
        const ink = inkAt(doc, drawingId, l.id, BASE_FRAME)
        empty(ink)
        addInk(ink, inkAt(doc, drawingId, l.id, next.id))
      }
      getCanvasMap(doc).set(frameKey(drawingId, BASE_FRAME), { order: next.order, hold: next.hold })
    }
    for (const l of layers) {
      empty(inkAt(doc, drawingId, l.id, goes.id))
      if (l.stillFrom === goes.id) updateLayer(doc, drawingId, l.id, { stillFrom: undefined })
    }
    getCanvasMap(doc).delete(frameKey(drawingId, goes.id))
    show = frame === BASE_FRAME ? BASE_FRAME : next.id
  })
  return show
}

/** Two frames of a layer trade their ink. */
function swapInk(doc: Y.Doc, drawingId: string, layer: string, one: string, two: string) {
  const [a, b] = [inkAt(doc, drawingId, layer, one), inkAt(doc, drawingId, layer, two)]
  const was = a.toArray().map((s) => copyStroke(s))
  empty(a)
  addInk(a, b)
  empty(b)
  if (was.length) b.push(was)
}

/**
 * Make a layer the same in every frame, or let each frame have its own again. What it shows in `frame`
 * (the one on screen) is what every frame gets; that trades places with what frame 0 had, and back again after.
 */
export function setStill(doc: Y.Doc, drawingId: string, layer: string, still: boolean, frame: string) {
  doc.transact(() => {
    const now = listLayers(doc, drawingId).find((l) => l.id === layer)
    if (!now || Boolean(now.still) === still) return
    const other = still ? frame : now.stillFrom
    const swap = other && other !== BASE_FRAME && listFrames(doc, drawingId).some((f) => f.id === other)
    if (swap) swapInk(doc, drawingId, layer, BASE_FRAME, other)
    updateLayer(doc, drawingId, layer, { still, stillFrom: still && swap ? other : undefined })
  })
}

/** How many ticks of the frame rate it lasts, held frames counted for as long as they show. */
export const frameTicks = (frames: Frame[]): number => frames.reduce((n, f) => n + f.hold, 0)

/** The frame showing at a tick (going round), by its place in the row. */
export function frameAtTick(frames: Frame[], tick: number): number {
  let left = Math.floor(tick) % frameTicks(frames)
  for (let i = 0; i < frames.length; i++) if ((left -= frames[i].hold) < 0) return i
  return 0
}

// --- everything that belongs to a drawing ------------------------------------

/** Everything a drawing is made of, to put it in another note (its recognised text aside). */
export interface DrawingCopy {
  strokes: Stroke[]
  height?: number
  /** a canvas: its background, its layers and their ink, by layer */
  canvas?: {
    data: CanvasData
    layers: Layer[]
    ink: Record<string, Stroke[]>
    /** an animation: its frames, and the ink of all but frame 0 (which is in `strokes` and `ink`), by `<layer>/<frame>` */
    frames?: Frame[]
    frameInk?: Record<string, Stroke[]>
  }
}

export function copyDrawing(doc: Y.Doc, drawingId: string): DrawingCopy {
  const out: DrawingCopy = { strokes: getStrokes(doc, drawingId).toArray(), height: getDrawingMeta(doc).get(drawingId)?.height }
  if (isCanvas(doc, drawingId)) {
    const layers = listLayers(doc, drawingId)
    out.canvas = {
      data: getCanvasData(doc, drawingId),
      layers,
      ink: Object.fromEntries(layers.filter((l) => l.id !== BASE_LAYER).map((l) => [l.id, inkAt(doc, drawingId, l.id, BASE_FRAME).toArray()])),
    }
    const frames = listFrames(doc, drawingId)
    if (frames.length > 1 || frames[0].hold > 1) {
      out.canvas.frames = frames
      out.canvas.frameInk = {}
      for (const f of frames) {
        if (f.id === BASE_FRAME) continue
        for (const l of layers) {
          const ink = inkAt(doc, drawingId, l.id, f.id)
          if (ink.length) out.canvas.frameInk[`${l.id}/${f.id}`] = ink.toArray()
        }
      }
    }
  }
  return out
}

/** Make `drawingId` in `doc` that drawing (whatever it was before). */
export function putDrawing(doc: Y.Doc, drawingId: string, copy: DrawingCopy) {
  doc.transact(() => {
    const fill = (ink: Y.Array<Stroke>, strokes: Stroke[]) => {
      empty(ink)
      if (strokes.length) ink.push(strokes.map((s) => copyStroke(s)))
    }
    fill(getStrokes(doc, drawingId), copy.strokes)
    if (copy.height) getDrawingMeta(doc).set(drawingId, { height: copy.height })
    const map = mapIn(doc)
    if (map) for (const k of [...map.keys()]) if (k === drawingId || k.startsWith(`${drawingId}/`) || k.startsWith(frameKey(drawingId, ''))) map.delete(k)
    const c = copy.canvas
    if (!c) return
    setCanvasData(doc, drawingId, c.data)
    for (const { id, ...l } of c.layers) {
      getCanvasMap(doc).set(layerKey(drawingId, id), l)
      if (id !== BASE_LAYER) fill(inkAt(doc, drawingId, id, BASE_FRAME), c.ink[id] ?? [])
    }
    for (const { id, order, hold } of c.frames ?? []) {
      getCanvasMap(doc).set(frameKey(drawingId, id), { order, hold: holdOf(hold) })
      if (id !== BASE_FRAME) for (const l of c.layers) fill(inkAt(doc, drawingId, l.id, id), c.frameInk?.[`${l.id}/${id}`] ?? [])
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
  /** which frame; unset: the first */
  frame?: string
}

/** A sprite's stroke in SVG, counted in pixels: sharp boxes at any size. (Ink from an app version that knows no pixels is there too.) */
function spritePath(s: Stroke, grid: Grid): string {
  if (s.tool !== 'pixel') return `<path transform="scale(${1 / pixelSide(grid)})" d="${strokePath(s)}" fill="${strokeColor(s.color)}"/>`
  const pixels = pixelsOf(s, grid)
  if (!pixels.length) return ''
  const own = pixelStroke(pixels, s.color, grid)
  const [size, k] = [own.size, 1 / own.size]
  return `<path d="${strokePath({ ...own, size: 1, pts: own.pts.map((n, i) => (i % 3 < 2 ? Math.round((n - size / 2) * k) + 0.5 : n)) })}" fill="${strokeColor(s.color)}"/>`
}

/** A drawing as SVG with all its visible layers, each a group. Safe to put in a page: names and colours are checked. */
export function canvasSvg(doc: Y.Doc, drawingId: string, opts: CanvasSvgOptions = {}): string {
  const height = Math.max(1, Math.round(Number(getDrawingHeight(doc, drawingId)) || 1))
  const grid = getGrid(doc, drawingId)
  // (a sprite is as big as it has pixels: shown that many times larger, so they stay sharp)
  const [w, h] = grid ? [grid.w, grid.h] : [DRAWING_WIDTH, height]
  const k = grid ? Math.max(1, Math.floor(512 / Math.max(w, h))) : 1
  const bg = opts.bg === undefined ? getCanvasData(doc, drawingId).bg : opts.bg
  const frame = opts.frame ?? listFrames(doc, drawingId)[0].id
  const groups = listLayers(doc, drawingId)
    .filter((l) => !l.hidden && l.opacity > 0)
    .map((l) => {
      const paths = inkOrder(layerStrokes(doc, drawingId, l.id, frame).toArray())
        .map((s) => {
          if (grid) return spritePath(s, grid)
          const d = strokePath(s)
          const op = strokeOpacity(s)
          return d ? `<path d="${d}" fill="${strokeColor((s.tool !== 'pixel' && opts.color?.(s)) || s.color)}"${op < 1 ? ` fill-opacity="${op}"` : ''}/>` : ''
        })
        .join('')
      return paths ? `<g${opts.names ? ` data-name="${attr(l.name)}"` : ''}${l.opacity < 1 ? ` opacity="${l.opacity}"` : ''}>${paths}</g>` : ''
    })
    .join('')
  return (
    `<svg${opts.className ? ` class="${attr(opts.className)}"` : ''} xmlns="http://www.w3.org/2000/svg"${opts.size ? ` width="${w * k}" height="${h * k}"` : ''} viewBox="0 0 ${w} ${h}"${grid ? ' shape-rendering="crispEdges"' : ''} preserveAspectRatio="xMinYMin meet">` +
    `${bg ? `<rect width="${w}" height="${h}" fill="${strokeColor(bg)}"/>` : ''}${groups}</svg>`
  )
}
