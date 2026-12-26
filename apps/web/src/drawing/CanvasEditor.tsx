import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import * as Y from 'yjs'
import { Download, Film, Layers, Settings2, X, ZoomIn, ZoomOut } from 'lucide-react'
import {
  DRAWING_WIDTH,
  PEN_PRESSURE,
  brushPixels,
  canvasSvg,
  everyInk,
  floodPixels,
  getGrid,
  pixelAt,
  pixelBox,
  pixelSide,
  pixelStrokes,
  pixelsOf,
  putPixels,
  readPixels,
  setGrid,
  shiftPixels,
  eraseFromStroke,
  getCanvasData,
  getCanvasMap,
  canvasHeight,
  getDrawingMeta,
  inkPlace,
  keepLayer,
  layerStrokes,
  listFrames,
  listLayers,
  newId,
  recognizeShape,
  round2,
  scaleStroke,
  setCanvasData,
  shapeInBox,
  strokeHit,
  strokeInLasso,
  translateStroke,
  unionBounds,
  type DrawnShape,
  type Grid,
  type Pixels,
  type Place,
  type Rect,
  type Stroke,
  type Tool,
} from '@nodaro/core'
import { DRAW_ORIGIN, UndoContext } from '../editor/undo'
import { backgroundBehind, readableOn, type RGB } from '../lib/contrast'
import { registerPad } from '../lib/controller'
import { saveBlob } from '../lib/files'
import { hideKeyboardIfTyping } from '../lib/keyboard'
import { settings } from '../lib/settings'
import { showToast } from '../lib/toast'
import { useWorkspace } from '../lib/workspace'
import { Popover } from '../components/Popover'
import { CanvasExport } from './CanvasExport.tsx' // with .tsx: a Mac's disk takes it for canvasExport.ts otherwise
import { CanvasFrames } from './CanvasFrames'
import { CanvasLayers } from './CanvasLayers'
import { watchCanvas } from './CanvasPicture'
import { AnyColor } from './ColorPicker'
import { canvasPng, paintLayers, paintOnion, paintPixels, spritePng, paintStroke, paintStrokes, pixelRatio, playFrames } from './canvasPaint'
import { inkClipboard } from './inkClipboard'
import { InkToolbar } from './InkToolbar'
import { PencilPalette } from './PencilPalette'
import { GridSizes, PixelToolbar, checkered, toolForKey } from './PixelTools'
import { pixelState, selectPixelTool, setPixelColor, usePixels } from './pixelState'
import { SIZES, inkUi, selectTool, toolState, useTools } from './toolState'

/**
 * A drawing full screen, as a canvas
 * ==================================
 *
 * Layers, zoom and room to work, with the notes' own pens (InkToolbar, PencilPalette). It works on the
 * drawing itself, so the note shows what's drawn here, and any drawing can be opened.
 *
 * - The Pencil and the mouse draw. Two fingers move and zoom; one finger draws until a Pencil has been
 *   used (or with "draw with finger"), and moves the canvas after that.
 * - Wheel or trackpad moves, with Ctrl or a pinch zooms; Space or the middle button drags.
 * - The layers under and over the one in use are each painted as one picture, so writing repaints
 *   little however many layers there are. While the view moves, what's painted moves along, and it's
 *   painted sharp again right after.
 * - An animation has frames (CanvasFrames), one row for all layers: one is drawn on, with the ones before
 *   and after it shown faintly. Playing paints whole frames on a picture of their own, over the others.
 * - A sprite is a canvas with a pixel grid, and tools of its own (PixelTools): what a hand does is shown
 *   as it goes and written when it lifts, pixel by pixel into the same ink (core's pixels.ts).
 * - It has an undo history of its own: undo here never changes text you can't see.
 */

interface View {
  /** screen pixels per drawing unit */
  z: number
  /** where the paper's top left corner is on the screen */
  x: number
  y: number
}
type Gesture =
  | { kind: 'ink'; stroke: Stroke; snapped?: boolean; shape?: { kind: DrawnShape; a: [number, number] } }
  /** wait: where a finger came down; nothing is erased until it moves or lifts, as it may be the start of a pinch */
  | { kind: 'erase'; wait?: { x: number; y: number }; erased?: boolean }
  /** on a layer that can't be drawn on: said when it lifts */
  | { kind: 'refused' }
  | { kind: 'lasso'; poly: number[] }
  | { kind: 'move'; x: number; y: number; dx: number; dy: number }
  | { kind: 'scale'; k: number }
  /** a sprite's pencil, or (color: null) its eraser */
  | { kind: 'pixels'; at: Set<number>; last: Place; color: string | null; brush: number }
  | { kind: 'fill' }
  | { kind: 'pick' }
  /** a sprite's selection being drawn, from one pixel to another */
  | { kind: 'box'; a: Place; b: Place }
  | { kind: 'pan'; x: number; y: number; from: View }

const HANDLE = 14
const ERASER = 12
/** a slow repaint waits for the view to rest */
const SLOW_MS = 10

/** room for the row of frames */
const STRIP = 124
const ONION_KEY = 'nodaro.onionSkin'

const SIZE_CHOICES = [
  { label: 'Wide (16:9)', height: 563 },
  { label: 'Landscape (4:3)', height: 750 },
  { label: 'Square', height: 1000 },
  { label: 'Portrait (3:4)', height: 1333 },
  { label: 'Page (A4)', height: 1414 },
]
const BACKGROUNDS = ['#ffffff', '#f6f0e2', '#dbeafe', '#1f2937', '#000000']

export default function CanvasEditor({ doc, drawingId, noteId, editable, noteUndo, onClose, onInsert }: { doc: Y.Doc; drawingId: string; noteId: string; editable: boolean; noteUndo: Y.UndoManager | null; onClose: () => void; /** put a file in the note, under this drawing */ onInsert: (file: File) => Promise<boolean> }) {
  const title = useWorkspace().notes.find((n) => n.id === noteId)?.title ?? ''
  /** what the toolbar calls this drawing, so the one in the note doesn't take its buttons too */
  const uiId = `canvas:${drawingId}`
  const root = useRef<HTMLDivElement>(null)
  const stage = useRef<HTMLDivElement>(null)
  const painted = useRef<HTMLDivElement>(null)
  const under = useRef<HTMLCanvasElement>(null)
  const ink = useRef<HTMLCanvasElement>(null)
  const live = useRef<HTMLCanvasElement>(null)
  const over = useRef<HTMLCanvasElement>(null)
  const play = useRef<HTMLCanvasElement>(null)
  const strip = useRef<HTMLDivElement>(null)
  const lassoLine = useRef<SVGPathElement>(null)
  const selBox = useRef<SVGRectElement>(null)
  const selKnob = useRef<SVGCircleElement>(null)

  const [, changed] = useState(0)
  const [activeId, setActiveId] = useState(() => listLayers(doc, drawingId).at(-1)!.id)
  const [panel, setPanel] = useState(() => window.innerWidth >= 900)
  const [menu, setMenu] = useState<'save' | 'canvas' | null>(null)
  const saveRef = useRef<HTMLButtonElement>(null)
  const canvasRef = useRef<HTMLButtonElement>(null)
  const [draftOpacity, setDraftOpacity] = useState<number | null>(null)
  const tool = useTools((s) => s.tool)

  const layers = listLayers(doc, drawingId)
  const active = layers.find((l) => l.id === activeId) ?? layers.at(-1)!
  const frames = listFrames(doc, drawingId)
  const animated = frames.length > 1
  const [frameId, setFrameId] = useState(frames[0].id)
  /** where the frame on screen is in the row: gone (undone, or deleted elsewhere), the one there now is shown */
  const framePlace = useRef(0)
  const found = frames.findIndex((f) => f.id === frameId)
  framePlace.current = found < 0 ? Math.min(framePlace.current, frames.length - 1) : found
  const frame = frames[framePlace.current].id
  const frameNow = useRef(frame)
  frameNow.current = frame
  const [showFrames, setShowFrames] = useState(animated)
  const stripOpen = showFrames && (editable || animated)
  const [onion, setOnionState] = useState(() => localStorage.getItem(ONION_KEY) !== '0')
  const setOnion = (on: boolean) => {
    setOnionState(on)
    try {
      localStorage.setItem(ONION_KEY, on ? '1' : '0')
    } catch {
      /* full: until it's closed */
    }
  }
  const [playing, setPlaying] = useState(false)
  const playingNow = useRef(playing)
  playingNow.current = playing
  const [exporting, setExporting] = useState(false)
  const height = canvasHeight(doc, drawingId)
  const ownBg = getCanvasData(doc, drawingId).bg
  const strokes = layerStrokes(doc, drawingId, active.id, frame)
  const grid = getGrid(doc, drawingId)
  const pixelTool = usePixels((s) => s.tool)
  const gridLines = usePixels((s) => s.lines)

  const [um, setUm] = useState<Y.UndoManager | null>(null)
  useEffect(() => {
    // (what's one step is said by `change` and the start of a gesture, not by the clock)
    const made = new Y.UndoManager([getCanvasMap(doc), getDrawingMeta(doc)], { trackedOrigins: new Set([DRAW_ORIGIN]), captureTimeout: 3_600_000 })
    setUm(made)
    return () => made.destroy()
  }, [doc])
  // undone or redone in a frame that's not on screen: go there, to see it
  useEffect(() => {
    if (!um) return
    const on = ({ changedParentTypes }: { changedParentTypes: Map<unknown, unknown> }) => {
      const still = new Set(listLayers(doc, drawingId).filter((l) => l.still).map((l) => l.id))
      const there = new Set(listFrames(doc, drawingId).map((f) => f.id))
      const hit = [...changedParentTypes.keys()].map((t) => inkPlace(doc, drawingId, t)).filter((p) => p && !still.has(p.layer) && there.has(p.frame))
      if (hit.length && !hit.some((p) => p!.frame === frameNow.current)) setFrameId(hit[0]!.frame)
    }
    um.on('stack-item-popped', on)
    return () => um.off('stack-item-popped', on)
  }, [um, doc, drawingId])
  // (every layer, in the note's history too: there, undo goes on with what was drawn here)
  useLayoutEffect(() => {
    noteUndo?.addToScope(getCanvasMap(doc))
    const ink = layers.flatMap((l) => [...new Set(frames.map((f) => layerStrokes(doc, drawingId, l.id, f.id)))])
    for (const m of [um, noteUndo]) m?.addToScope(ink)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc, drawingId, um, noteUndo, layers.map((l) => `${l.id}${l.still ? '=' : ''}`).join(), frames.map((f) => f.id).join()])
  /** a change that's one step to undo */
  const change = (run: () => void) => {
    um?.stopCapturing()
    doc.transact(run, DRAW_ORIGIN)
    um?.stopCapturing()
  }

  // --- the view ---------------------------------------------------------------
  const [size, setSize] = useState({ w: 0, h: 0 })
  const [view, setViewState] = useState<View>({ z: 1, x: 0, y: 0 })
  const viewRef = useRef(view)
  /** the view was moved by hand: a new window size leaves it */
  const moved = useRef(false)
  const fitted = useCallback((): View => {
    const { w, h } = { w: stage.current?.clientWidth ?? 0, h: stage.current?.clientHeight ?? 0 }
    const [top, bottom, side] = [64, (editable ? 84 : 20) + (stripOpen ? STRIP : 0), w < 600 ? 10 : 28]
    const z = Math.max(0.05, Math.min((w - side * 2) / DRAWING_WIDTH, (h - top - bottom) / height))
    return { z, x: (w - DRAWING_WIDTH * z) / 2, y: top + (h - top - bottom - height * z) / 2 }
  }, [height, editable, stripOpen])
  const setView = (v: View) => {
    // some of the paper always stays in sight
    const { clientWidth: w, clientHeight: h } = stage.current!
    const keep = 60
    const next = { z: v.z, x: Math.min(w - keep, Math.max(keep - DRAWING_WIDTH * v.z, v.x)), y: Math.min(h - keep, Math.max(keep - height * v.z, v.y)) }
    viewRef.current = next
    setViewState(next)
  }
  const fit = () => {
    moved.current = false
    setView(fitted())
  }
  const zoomTo = (px: number, py: number, z: number, from = viewRef.current, tx = px, ty = py) => {
    moved.current = true
    const f = fitted().z
    const nz = Math.min(Math.max(40, f), Math.max(f * 0.25, z))
    const k = nz / from.z
    setView({ z: nz, x: tx - (px - from.x) * k, y: ty - (py - from.y) * k })
  }
  const zoomBy = (k: number) => zoomTo(size.w / 2, size.h / 2, viewRef.current.z * k)
  useLayoutEffect(() => {
    const el = stage.current!
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }))
    ro.observe(el)
    setSize({ w: el.clientWidth, h: el.clientHeight })
    return () => ro.disconnect()
  }, [])
  useLayoutEffect(() => {
    if (!moved.current) setView(fitted())
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [size.w, size.h, fitted])

  // --- painting ---------------------------------------------------------------
  const [selection, setSelection] = useState<{ ids: Set<string>; bounds: Rect; /** in a sprite: its pixels */ pixels?: Pixels } | null>(null)
  const selectionRef = useRef(selection)
  selectionRef.current = selection
  const gesture = useRef<Gesture | null>(null)
  /** the selection is drawn on the live canvas while it's dragged */
  const lifted = useRef(false)
  /** the view the canvases were painted for */
  const paintedFor = useRef<View>(view)
  const cost = useRef(0)

  /** the paper's colour, for ink that must stay readable on it; null: a background of its own, colours as chosen */
  const paperRgb = (): RGB | null => (ownBg ? null : backgroundBehind(root.current))

  const prepare = (c: HTMLCanvasElement | null) => {
    if (!c || !size.w || !size.h) return null
    const v = paintedFor.current
    const dpr = pixelRatio(size.w, size.h)
    const [w, h] = [Math.round(size.w * dpr), Math.round(size.h * dpr)]
    if (c.width !== w || c.height !== h) {
      c.width = w
      c.height = h
    }
    const ctx = c.getContext('2d')
    if (!ctx) return null
    ctx.restore() // (the last painting's clip)
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, w, h)
    ctx.save()
    ctx.setTransform(v.z * dpr, 0, 0, v.z * dpr, v.x * dpr, v.y * dpr)
    ctx.beginPath()
    ctx.rect(0, 0, DRAWING_WIDTH, height)
    ctx.clip()
    return ctx
  }
  /** what's on screen, in drawing units */
  const seen = (): Rect => {
    const v = paintedFor.current
    return { x: -v.x / v.z, y: -v.y / v.z, w: size.w / v.z, h: size.h / v.z }
  }
  const paintAround = () => {
    const at = layers.indexOf(active)
    const bg = paperRgb()
    const a = prepare(under.current)
    if (a) paintLayers(a, doc, drawingId, layers.slice(0, at), bg, seen(), frame)
    // (over the layers under this one, or a painted background would hide it)
    if (a && onion && stripOpen && animated) paintOnion(a, doc, drawingId, layers, frames, frame, seen())
    const b = prepare(over.current)
    if (b) paintLayers(b, doc, drawingId, layers.slice(at + 1), bg, seen(), frame)
  }
  const paintInk = () => {
    const ctx = prepare(ink.current)
    if (!ctx) return
    const sel = lifted.current ? selectionRef.current : null
    const all = strokes.toArray()
    if (grid) {
      const g = gesture.current
      const box = (c: CanvasRenderingContext2D, p: number, color: string | null) => {
        const [x, y] = [p % grid.w, Math.floor(p / grid.w)]
        if (color === null) return c.clearRect(x, y, 1, 1)
        c.fillStyle = color
        c.fillRect(x, y, 1, 1)
      }
      return paintPixels(ctx, all, grid, (c) => {
        if (g?.kind === 'pixels') for (const p of g.at) box(c, p, g.color)
        if (g?.kind !== 'move' || !sel?.pixels) return
        for (const p of sel.pixels.keys()) box(c, p, null)
        for (const [p, color] of shiftPixels(sel.pixels, ...steps(g, grid), grid)) box(c, p, color)
      })
    }
    paintStrokes(ctx, sel ? all.filter((s) => !sel.ids.has(s.id)) : all, paperRgb(), seen())
  }
  const paintLive = () => {
    const ctx = prepare(live.current)
    if (!ctx) return
    const g = gesture.current
    const bg = paperRgb()
    if (g?.kind === 'ink') paintStroke(ctx, g.stroke, bg, true)
    const sel = selectionRef.current
    const [dx, dy, k] = [g?.kind === 'move' ? g.dx : 0, g?.kind === 'move' ? g.dy : 0, g?.kind === 'scale' ? g.k : 1]
    if (sel && lifted.current && !grid) {
      ctx.translate(sel.bounds.x + dx, sel.bounds.y + dy)
      ctx.scale(k, k)
      ctx.translate(-sel.bounds.x, -sel.bounds.y)
      paintStrokes(ctx, strokes.toArray().filter((s) => sel.ids.has(s.id)), bg)
    }
    // the marks: the lasso's line, the box round the selection and its handle
    const v = viewRef.current
    const [px, py] = [(x: number) => x * v.z + v.x, (y: number) => y * v.z + v.y]
    let d = ''
    if (g?.kind === 'lasso') for (let i = 0; i < g.poly.length; i += 2) d += `${i ? 'L' : 'M'}${px(g.poly[i])},${py(g.poly[i + 1])}`
    lassoLine.current?.setAttribute('d', d)
    const box = selBox.current
    const knob = selKnob.current
    if (box && knob) {
      const b = g?.kind === 'box' && grid ? pixelBounds(boxOf(g), grid) : sel?.bounds
      box.style.display = b ? '' : 'none'
      knob.style.display = b && !grid ? '' : 'none'
      if (b) {
        const [x, y, w, h] = [px(b.x + dx), py(b.y + dy), b.w * k * v.z, b.h * k * v.z]
        for (const [name, value] of Object.entries({ x, y, width: w, height: h })) box.setAttribute(name, String(value))
        knob.setAttribute('cx', String(x + w))
        knob.setAttribute('cy', String(y + h))
      }
    }
  }
  const paintAll = () => {
    const start = performance.now()
    paintedFor.current = viewRef.current
    if (painted.current) painted.current.style.transform = ''
    paintAround()
    paintInk()
    paintLive()
    cost.current = performance.now() - start
  }
  const paintPlay = (id: string) => {
    paintedFor.current = viewRef.current
    if (painted.current) painted.current.style.transform = ''
    const ctx = prepare(play.current)
    if (ctx) paintLayers(ctx, doc, drawingId, listLayers(doc, drawingId), paperRgb(), seen(), id)
  }
  const paint = useRef({ paintAll, paintInk, paintLive, paintPlay })
  paint.current = { paintAll, paintInk, paintLive, paintPlay }

  // the view moved: at once if that's quick, else what's painted moves along until it rests
  useLayoutEffect(() => {
    const from = paintedFor.current
    // (playing paints it itself)
    if (from === view || playingNow.current) return
    if (cost.current < SLOW_MS) return paint.current.paintAll()
    const k = view.z / from.z
    if (painted.current) painted.current.style.transform = `translate(${view.x - from.x * k}px, ${view.y - from.y * k}px) scale(${k})`
    paint.current.paintLive()
    const t = setTimeout(() => paint.current.paintAll(), 90)
    return () => clearTimeout(t)
  }, [view])

  // anything changed here or on another device
  const print = [frame, grid ? `${grid.w}x${grid.h}` : '', playing, onion && stripOpen, ...frames.map((f) => f.id), ...layers.map((l) => `${l.id}:${l.hidden ? 0 : l.opacity}:${l.still ? 1 : 0}`)].join()
  useLayoutEffect(() => paint.current.paintAll(), [size.w, size.h, height, ownBg, print, active.id])
  useEffect(() => {
    let raf = 0
    let all = false
    const later = (around: boolean) => {
      all ||= around
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(() => {
        if (all) paint.current.paintAll()
        else paint.current.paintInk(), paint.current.paintLive()
        all = false
      })
    }
    const mine = layerStrokes(doc, drawingId, active.id, frame)
    const onInk = () => {
      const ids = new Set(mine.toArray().map((s) => s.id))
      const sel = selectionRef.current
      const g = getGrid(doc, drawingId)
      if (sel?.pixels) {
        const now = g && readPixels(mine.toArray(), g)
        if (![...sel.pixels].every(([p, color]) => now?.get(p) === color)) setSelection(null)
      } else if (sel && ![...sel.ids].every((id) => ids.has(id))) setSelection(null)
      later(false)
    }
    mine.observe(onInk)
    const stop = watchCanvas(doc, drawingId, (types) => {
      changed((n) => n + 1)
      // (the ink in use is repainted above)
      if (types.some((t) => t !== mine)) later(true)
    })
    const mo = new MutationObserver(() => later(true))
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-palette', 'style', 'class'] })
    return () => (mine.unobserve(onInk), stop(), mo.disconnect(), cancelAnimationFrame(raf))
  }, [doc, drawingId, active.id, active.still, frame])
  useLayoutEffect(() => paint.current.paintLive(), [selection])

  // --- drawing ----------------------------------------------------------------
  const local = (e: { clientX: number; clientY: number }) => {
    const r = stage.current!.getBoundingClientRect()
    return { px: e.clientX - r.left, py: e.clientY - r.top }
  }
  const toPaper = (e: { clientX: number; clientY: number }) => {
    const { px, py } = local(e)
    const v = viewRef.current
    return { x: (px - v.x) / v.z, y: (py - v.y) / v.z }
  }
  const pointers = useRef(new Map<number, { px: number; py: number }>())
  const pinch = useRef<{ dist: number; mx: number; my: number; from: View } | null>(null)
  const drawing = useRef<{ id: number; type: string } | null>(null)
  const penUpAt = useRef(0)
  const space = useRef(false)
  const hold = useRef<{ timer: ReturnType<typeof setTimeout> | null; x: number; y: number }>({ timer: null, x: 0, y: 0 })
  const stopHold = () => {
    if (hold.current.timer) clearTimeout(hold.current.timer)
    hold.current.timer = null
  }
  useEffect(() => stopHold, [])

  /** held still at the end of a stroke: a wobbly line, box or circle becomes a clean one */
  const watchHold = (x: number, y: number) => {
    const h = hold.current
    if (h.timer && Math.hypot(x - h.x, y - h.y) * viewRef.current.z < 3) return
    stopHold()
    h.x = x
    h.y = y
    h.timer = setTimeout(() => {
      h.timer = null
      const g = gesture.current
      if (g?.kind !== 'ink' || g.snapped || g.shape || settings.get().shapeSnap === false) return
      const pts: [number, number][] = []
      for (let i = 0; i < g.stroke.pts.length; i += 3) pts.push([g.stroke.pts[i], g.stroke.pts[i + 1]])
      const shape = recognizeShape(pts)
      if (!shape) return
      g.snapped = true
      g.stroke.pts = shape.points.flatMap(([a, b]) => [round2(a), round2(b), 0.5])
      paint.current.paintLive()
    }, 550)
  }

  const cancelGesture = () => {
    stopHold()
    const was = gesture.current
    // (what the first finger of a pinch erased comes back)
    if (was?.kind === 'erase' && was.erased) um?.undo()
    gesture.current = null
    drawing.current = null
    if (lifted.current || was?.kind === 'pixels') {
      lifted.current = false
      paintInk()
    }
    if (was) paintLive()
  }

  // --- frames -------------------------------------------------------------------
  /** a frame was picked while it played */
  const picked = useRef(false)
  /** whatever a hand is doing ends here (what it erased stays erased: only a pinch takes that back) */
  const endGesture = () => {
    if (gesture.current?.kind === 'erase') gesture.current.erased = false
    cancelGesture()
  }
  const goTo = (id: string) => {
    endGesture()
    picked.current = true
    setPlaying(false)
    setFrameId(id)
  }
  const step = (by: 1 | -1) => goTo(frames[(framePlace.current + by + frames.length) % frames.length].id)
  const togglePlay = () => {
    endGesture()
    setSelection(null)
    setPlaying(!playing && animated)
  }
  useEffect(() => {
    if (!playing) return
    const c = play.current
    let at = frameNow.current
    picked.current = false
    let view: View | null = null
    const mark = (id: string | null) => {
      for (const el of strip.current?.querySelectorAll<HTMLElement>('[data-frame]') ?? []) el.toggleAttribute('data-now', el.dataset.frame === id)
    }
    const stop = playFrames(doc, drawingId, at, (id, another) => {
      if (another) mark(id)
      if (another || view !== viewRef.current) paint.current.paintPlay(id)
      view = viewRef.current
      at = id
    })
    return () => {
      stop()
      mark(null)
      if (c) c.width = c.height = 0
      // it stays on the frame you stopped it at
      if (!picked.current) setFrameId(at)
    }
  }, [playing, doc, drawingId])
  useEffect(() => {
    if (!animated) setPlaying(false)
  }, [animated])

  const eraseAt = (x: number, y: number) => {
    const r = ERASER / viewRef.current.z
    const whole = toolState.get().eraserMode === 'object'
    const all = strokes.toArray()
    let hit = false
    doc.transact(() => {
      for (let i = all.length - 1; i >= 0; i--) {
        if (whole) {
          if (!strokeHit(all[i], x, y, r)) continue
          hit = true
          strokes.delete(i, 1)
          continue
        }
        const left = eraseFromStroke(all[i], x, y, r)
        if (!left) continue
        hit = true
        strokes.delete(i, 1)
        if (left.length) strokes.insert(i, left.map((pts) => ({ ...all[i], id: newId(), pts })))
      }
    }, DRAW_ORIGIN)
    if (hit && gesture.current?.kind === 'erase') gesture.current.erased = true
  }
  /** two fingers (or more: the first two) move and zoom, from where they are now */
  const startPinch = () => {
    const [a, b] = [...pointers.current.values()]
    pinch.current = { dist: Math.hypot(a.px - b.px, a.py - b.py), mx: (a.px + b.px) / 2, my: (a.py + b.py) / 2, from: viewRef.current }
  }

  const onPointerDown = (e: React.PointerEvent) => {
    // (menus opened from here are drawn elsewhere, but come through too)
    if (!e.currentTarget.contains(e.target as Node)) return
    hideKeyboardIfTyping()
    if (document.activeElement instanceof HTMLInputElement) document.activeElement.blur()
    const at = local(e)
    if (e.pointerType === 'touch') {
      // a hand resting beside the Pencil
      if (drawing.current?.type === 'pen' || Date.now() - penUpAt.current < 300 || Math.max(e.width, e.height) > 90) return
      pointers.current.set(e.pointerId, at)
      e.currentTarget.setPointerCapture(e.pointerId)
      if (pointers.current.size === 2) cancelGesture()
      if (pointers.current.size > 1) return startPinch()
    }
    if (e.pointerType === 'pen') {
      if (!inkUi.get().pencilSeen) inkUi.set({ pencilSeen: true })
      // it wins over a hand that got there first
      pointers.current.clear()
      pinch.current = null
      if (drawing.current && drawing.current.type !== 'pen') cancelGesture()
    }
    if (drawing.current) return
    if (e.pointerType === 'mouse' && e.button > 1) return
    e.preventDefault()
    e.currentTarget.setPointerCapture(e.pointerId)
    drawing.current = { id: e.pointerId, type: e.pointerType }
    const fingerPans = e.pointerType === 'touch' && inkUi.get().pencilSeen && !settings.get().fingerDrawing
    if (!editable || playing || fingerPans || space.current || e.button === 1) {
      gesture.current = { kind: 'pan', x: at.px, y: at.py, from: viewRef.current }
      return
    }
    if (inkUi.get().activeDrawing !== uiId || inkUi.get().palette) inkUi.set({ activeDrawing: uiId, palette: null })
    if (grid && (e.altKey || pixelState.get().tool === 'pick')) {
      gesture.current = { kind: 'pick' }
      return
    }
    if (active.locked || active.hidden) {
      gesture.current = { kind: 'refused' }
      return
    }
    const { x, y } = toPaper(e)
    const t = toolState.get()
    um?.stopCapturing()
    if (grid) return spriteDown(x, y, e.pointerType === 'pen' && e.button === 5)
    if (t.tool === 'eraser' || (e.pointerType === 'pen' && e.button === 5)) {
      gesture.current = { kind: 'erase', ...(e.pointerType === 'touch' ? { wait: { x, y } } : {}) }
      if (e.pointerType !== 'touch') eraseAt(x, y)
      return
    }
    if (t.tool === 'lasso') {
      const b = selectionRef.current?.bounds
      const near = (HANDLE * 1.5) / viewRef.current.z
      if (b && Math.hypot(x - b.x - b.w, y - b.y - b.h) <= near) gesture.current = { kind: 'scale', k: 1 }
      else if (b && x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h) gesture.current = { kind: 'move', x, y, dx: 0, dy: 0 }
      else {
        setSelection(null)
        gesture.current = { kind: 'lasso', poly: [x, y] }
        return
      }
      lifted.current = true
      paintInk()
      paintLive()
      return
    }
    const shape = t.tool === 'shape'
    const pen: Tool = shape ? 'pen' : (t.tool as Tool)
    const stroke: Stroke = {
      id: newId(),
      tool: pen,
      color: t.colors[pen],
      size: t.sizes[pen],
      pts: [round2(x), round2(y), round2(!shape && e.pointerType === 'pen' ? e.pressure || 0.5 : 0.5)],
      t: Date.now(),
      ...(shape ? {} : { pr: PEN_PRESSURE[settings.get().penPressure ?? 'normal'] ?? 1 }),
    }
    gesture.current = { kind: 'ink', stroke, ...(shape ? { shape: { kind: t.shape ?? 'rectangle', a: [x, y] as [number, number] } } : {}) }
    paintLive()
  }

  // --- a sprite's pixels --------------------------------------------------------
  const placeAt = (x: number, y: number): Place => ({ c: Math.floor(x / pixelSide(grid!)), r: Math.floor(y / pixelSide(grid!)) })
  const spriteDown = (x: number, y: number, erases: boolean) => {
    const g = grid!
    const p = placeAt(x, y)
    const { tool, color, brush } = pixelState.get()
    if (erases || tool === 'eraser' || tool === 'pencil') {
      const hue = erases || tool === 'eraser' ? null : color
      gesture.current = { kind: 'pixels', at: new Set(brushPixels(p, p, brush, g)), last: p, color: hue, brush }
      return paintInk()
    }
    if (tool === 'fill') gesture.current = { kind: 'fill' }
    else {
      const b = selectionRef.current?.bounds
      if (b && x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h) {
        gesture.current = { kind: 'move', x, y, dx: 0, dy: 0 }
        lifted.current = true
      } else {
        setSelection(null)
        selectionRef.current = null
        gesture.current = { kind: 'box', a: p, b: p }
        paintLive()
      }
    }
  }
  const selectPixels = (pixels: Pixels) => {
    const box = grid && pixelBox(pixels.keys(), grid)
    const next = box ? { ids: new Set<string>(), pixels, bounds: pixelBounds(box, grid!) } : null
    selectionRef.current = next
    setSelection(next)
  }
  const put = (pixels: Map<number, string | null>) => {
    if (!pixels.size || active.locked || active.hidden) return
    change(() => (keepLayer(doc, drawingId, active.id), putPixels(strokes, pixels, grid!)))
  }
  /** put the selected pixels somewhere else, or (`copy`) there too */
  const moveSelected = (dc: number, dr: number, copy = false) => {
    const from = selectionRef.current?.pixels
    if (!from || active.locked || active.hidden || !(dc || dr)) return
    const there = shiftPixels(from, dc, dr, grid!)
    put(new Map<number, string | null>([...(copy ? [] : [...from.keys()].map((p) => [p, null] as const)), ...there]))
    selectPixels(there)
  }
  const spriteUp = (g: Gesture, { x, y }: { x: number; y: number }) => {
    const p = pixelAt(placeAt(x, y), grid!)
    if (g.kind === 'pixels') put(new Map([...g.at].map((at) => [at, g.color])))
    else if (g.kind === 'fill' && p >= 0) {
      const { color } = pixelState.get()
      const now = readPixels(strokes.toArray(), grid!)
      if (now.get(p) !== color) put(new Map(floodPixels(now, p, grid!).map((at) => [at, color])))
    } else if (g.kind === 'pick' && p >= 0) {
      // the colour on top there
      for (const l of [...layers].reverse()) {
        const color = !l.hidden && l.opacity > 0 && readPixels(layerStrokes(doc, drawingId, l.id, frame).toArray(), grid!).get(p)
        if (color) return setPixelColor(color)
      }
    } else if (g.kind === 'box') {
      const { from, to } = boxOf(g)
      selectPixels(new Map([...readPixels(strokes.toArray(), grid!)].filter(([at]) => at % grid!.w >= from.c && at % grid!.w <= to.c && Math.floor(at / grid!.w) >= from.r && Math.floor(at / grid!.w) <= to.r)))
    } else if (g.kind === 'move') moveSelected(...steps(g, grid!))
  }
  const spriteAct = (action: string, color?: string) => {
    const pixels = selectionRef.current?.pixels
    if (action === 'paste') {
      const clip = inkClipboard.get().strokes.filter((s) => s.tool === 'pixel')
      if (!clip.length) return showToast('Only pixels can be pasted in a sprite.')
      if (active.locked || active.hidden) return
      // (in place; from a bigger sprite, moved to where it can be seen)
      const from = { w: Math.max(1, Math.round(DRAWING_WIDTH / clip[0].size)), h: 4096 }
      const all: Pixels = new Map(clip.flatMap((s) => pixelsOf(s, from).map((p) => [p, s.color] as const)))
      const box = pixelBox(all.keys(), from)
      if (!box) return
      const here = shiftPixels(all, box.to.c < grid!.w ? 0 : -box.from.c, box.to.r < grid!.h ? 0 : -box.from.r, from, grid!)
      put(here)
      selectPixelTool('select')
      return selectPixels(here)
    }
    if (!pixels) return
    if (action === 'copy-selection' || action === 'cut-selection') inkClipboard.set({ strokes: pixelStrokes(pixels, grid!), from: uiId })
    if (active.locked || active.hidden) return
    if (action === 'cut-selection' || action === 'delete-selection') {
      put(new Map([...pixels.keys()].map((p) => [p, null])))
      setSelection(null)
    } else if (action === 'duplicate-selection') moveSelected(1, 1, true)
    else if (action === 'recolor-selection' && color) {
      const recolored: Pixels = new Map([...pixels.keys()].map((p) => [p, color]))
      put(recolored)
      selectPixels(recolored)
    }
  }
  const resizeSprite = (next: Grid) => {
    const ink = everyInk(doc, drawingId)
    for (const m of [um, noteUndo]) m?.addToScope(ink)
    setSelection(null)
    change(() => setGrid(doc, drawingId, next))
    moved.current = false
    setMenu(null)
  }
  // a new one: how big?
  const isSprite = Boolean(grid)
  useEffect(() => {
    inkUi.set({ sprite: isSprite })
    if (isSprite && editable && everyInk(doc, drawingId).every((i) => !i.length)) setMenu('canvas')
    return () => inkUi.set({ sprite: false })
  }, [isSprite, editable, doc, drawingId])

  const onPointerMove = (e: React.PointerEvent) => {
    if (pointers.current.has(e.pointerId)) pointers.current.set(e.pointerId, local(e))
    const p = pinch.current
    if (p) {
      if (!pointers.current.has(e.pointerId)) return
      const [a, b] = [...pointers.current.values()]
      const mx = (a.px + b.px) / 2
      const my = (a.py + b.py) / 2
      return zoomTo(p.mx, p.my, (p.from.z * Math.hypot(a.px - b.px, a.py - b.py)) / Math.max(1, p.dist), p.from, mx, my)
    }
    const g = gesture.current
    if (!g || e.pointerId !== drawing.current?.id) return
    if (g.kind === 'pan') {
      const { px, py } = local(e)
      moved.current = true
      return setView({ z: g.from.z, x: g.from.x + px - g.x, y: g.from.y + py - g.y })
    }
    if (g.kind === 'refused' || (g.kind === 'ink' && g.snapped)) return
    if (g.kind === 'erase' && g.wait) {
      const { x, y } = toPaper(e)
      if (Math.hypot(x - g.wait.x, y - g.wait.y) * viewRef.current.z < 6) return
      eraseAt(g.wait.x, g.wait.y)
      g.wait = undefined
    }
    const events = e.nativeEvent.getCoalescedEvents?.() ?? []
    for (const ev of events.length ? events : [e.nativeEvent]) {
      const { x, y } = toPaper(ev)
      if (g.kind === 'ink' && g.shape) {
        g.stroke.pts = shapeInBox(g.shape.kind, g.shape.a, [x, y], e.shiftKey).flatMap(([a, b]) => [round2(a), round2(b), 0.5])
      } else if (g.kind === 'ink') {
        const pts = g.stroke.pts
        if (Math.abs(pts[pts.length - 3] - x) + Math.abs(pts[pts.length - 2] - y) < 0.4 / Math.max(1, viewRef.current.z)) continue
        pts.push(round2(x), round2(y), round2(ev.pointerType === 'pen' ? ev.pressure || pts[pts.length - 1] : 0.5))
        watchHold(x, y)
      } else if (g.kind === 'pixels') {
        const p = placeAt(x, y)
        for (const at of brushPixels(g.last, p, g.brush, grid!)) g.at.add(at)
        g.last = p
      } else if (g.kind === 'box') g.b = placeAt(x, y)
      else if (g.kind === 'fill' || g.kind === 'pick') continue
      else if (g.kind === 'erase') eraseAt(x, y)
      else if (g.kind === 'lasso') g.poly.push(round2(x), round2(y))
      else if (g.kind === 'move') {
        g.dx = x - g.x
        g.dy = y - g.y
        // (a sprite's go by whole pixels)
        if (grid) [g.dx, g.dy] = steps(g, grid).map((n) => n * pixelSide(grid))
      } else {
        const b = selectionRef.current?.bounds
        if (b) g.k = Math.min(20, Math.max(0.05, ((x - b.x) / Math.max(b.w, 1) + (y - b.y) / Math.max(b.h, 1)) / 2))
      }
    }
    if (grid) paintInk()
    paintLive()
  }

  /** Replace the selected strokes with changed ones, still selected. */
  const reshape = (make: (s: Stroke, id: string) => Stroke) => {
    const sel = selectionRef.current
    if (!sel || active.locked || active.hidden) return
    const out: Stroke[] = []
    change(() => {
      const all = strokes.toArray()
      for (let i = all.length - 1; i >= 0; i--) {
        if (!sel.ids.has(all[i].id)) continue
        const s = make(all[i], newId())
        out.push(s)
        strokes.delete(i, 1)
        strokes.insert(i, [s])
      }
    })
    select(out)
  }
  const select = (chosen: Stroke[]) => {
    const bounds = unionBounds(chosen)
    const next = bounds && { ids: new Set(chosen.map((s) => s.id)), bounds }
    selectionRef.current = next // (seen by the repaint before React has it)
    setSelection(next)
  }

  const onPointerUp = (e: React.PointerEvent) => {
    pointers.current.delete(e.pointerId)
    if (pinch.current) {
      // the finger left over doesn't draw
      if (pointers.current.size < 2) pinch.current = null
      else startPinch()
      return
    }
    if (e.pointerId !== drawing.current?.id) return
    if (e.pointerType === 'pen') penUpAt.current = Date.now()
    stopHold()
    const g = gesture.current
    gesture.current = null
    drawing.current = null
    lifted.current = false
    if (g?.kind === 'pan' && playing && e.type === 'pointerup') {
      // a tap stops it
      const { px, py } = local(e)
      if (Math.hypot(px - g.x, py - g.y) < 6) setPlaying(false)
    }
    if (!g || g.kind === 'pan') return
    if (e.type === 'pointercancel' && g.kind !== 'erase') {
      paintInk()
      return paintLive()
    }
    if (g.kind === 'refused') {
      showToast(`${active.name} is ${active.locked ? 'locked' : 'hidden'}. ${active.locked ? 'Unlock it' : 'Show it'} or pick another layer to draw.`)
      return setPanel(true)
    }
    if (grid) {
      spriteUp(g, toPaper(e))
      paintInk()
      return paintLive()
    }
    if (g.kind === 'erase' && g.wait) eraseAt(g.wait.x, g.wait.y)
    if (g.kind === 'ink') {
      // (a shape tapped rather than dragged leaves nothing)
      if (!g.shape || g.stroke.pts.length > 3) change(() => (keepLayer(doc, drawingId, active.id), strokes.push([g.stroke])))
    } else if (g.kind === 'lasso') select(strokes.toArray().filter((s) => strokeInLasso(s, g.poly)))
    else if (g.kind === 'move' && (g.dx || g.dy)) reshape((s, id) => translateStroke(s, g.dx, g.dy, id))
    else if (g.kind === 'scale' && Math.abs(g.k - 1) > 0.01) {
      const from = selectionRef.current?.bounds
      if (from) reshape((s, id) => scaleStroke(s, from.x, from.y, g.k, id))
    }
    paintInk()
    paintLive()
  }

  // --- the selection's buttons and keys ----------------------------------------
  const selected = () => strokes.toArray().filter((s) => selectionRef.current?.ids.has(s.id))
  const copy = () => {
    const chosen = selected()
    if (chosen.length) inkClipboard.set({ strokes: chosen, from: uiId })
  }
  const remove = () => {
    const ids = selectionRef.current?.ids
    if (!ids || active.locked || active.hidden) return
    change(() => {
      const all = strokes.toArray()
      for (let i = all.length - 1; i >= 0; i--) if (ids.has(all[i].id)) strokes.delete(i, 1)
    })
    setSelection(null)
  }
  const addCopies = (from: Stroke[], by: number) => {
    if (!from.length || active.locked || active.hidden) return
    const copies = from.map((s) => translateStroke(s, by, by, newId()))
    change(() => (keepLayer(doc, drawingId, active.id), strokes.push(copies)))
    if (toolState.get().tool !== 'lasso') selectTool('lasso')
    select(copies)
  }
  const act = (action: string, color?: string) => {
    if (grid) return spriteAct(action, color)
    if (action === 'copy-selection') copy()
    else if (action === 'cut-selection') (copy(), remove())
    else if (action === 'delete-selection') remove()
    else if (action === 'duplicate-selection') addCopies(selected(), 24)
    else if (action === 'recolor-selection' && color) reshape((s, id) => ({ ...s, id, color }))
    else if (action === 'paste') {
      // (into another layer: exactly in place)
      const { strokes: clip } = inkClipboard.get()
      addCopies(clip, strokes.toArray().some((s) => s.id === clip[0]?.id) ? 24 : 0)
    }
  }
  const actRef = useRef(act)
  actRef.current = act
  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent<{ drawingId: string; action: string; color?: string }>).detail
      if (d.drawingId === uiId) actRef.current(d.action, d.color)
    }
    window.addEventListener('nodaro:ink-action', on)
    return () => window.removeEventListener('nodaro:ink-action', on)
  }, [uiId])
  useEffect(() => {
    window.dispatchEvent(new CustomEvent('nodaro:ink-selection', { detail: { drawingId: uiId, count: selection?.ids.size ?? 0 } }))
  }, [selection, uiId])
  useEffect(() => {
    if (isSprite ? pixelTool !== 'select' : tool !== 'lasso') setSelection(null)
  }, [tool, pixelTool, isSprite])
  useEffect(() => setSelection(null), [active.id, active.locked, active.hidden, active.still, frame])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null
      if (exporting) {
        // (the window over it, wherever the focus is)
        if (e.key !== 'Escape') return
        e.preventDefault()
        e.stopPropagation()
        return setExporting(false)
      }
      if (el?.closest?.('input:not([type=range]):not([type=color]), textarea, select, .menu') || document.querySelector('.menu.canvas-menu')) return
      const cmd = e.metaKey || e.ctrlKey
      const k = e.key.toLowerCase()
      if (k === ' ' && !el?.closest?.('button')) space.current = true
      else if (k === 'escape') {
        if (inkUi.get().palette) inkUi.set({ palette: null })
        else if (selectionRef.current) setSelection(null)
        else onClose()
      } else if (cmd && k === '0') fit()
      else if ((k === '+' || k === '=') && !e.altKey) zoomBy(1.25)
      else if (k === '-') zoomBy(1 / 1.25)
      else if (animated && stripOpen && !cmd && (k === ',' || k === '.')) step(k === ',' ? -1 : 1)
      else if (animated && stripOpen && k === 'enter' && !el?.closest?.('button')) togglePlay()
      else if (!editable || playing) return
      else if (grid && !cmd && !e.altKey && toolForKey(k)) selectPixelTool(toolForKey(k)!)
      else if (grid && cmd && k === 'a') {
        selectPixelTool('select')
        selectPixels(readPixels(strokes.toArray(), grid))
      } else if (grid && selectionRef.current && k.startsWith('arrow') && !gesture.current) moveSelected(k === 'arrowleft' ? -1 : k === 'arrowright' ? 1 : 0, k === 'arrowup' ? -1 : k === 'arrowdown' ? 1 : 0)
      else if (cmd && k === 'z') e.shiftKey ? um?.redo() : um?.undo()
      else if (cmd && k === 'y') um?.redo()
      else if (selectionRef.current && cmd && k === 'c') act('copy-selection')
      else if (selectionRef.current && cmd && k === 'x') act('cut-selection')
      else if (selectionRef.current && cmd && k === 'd') act('duplicate-selection')
      else if (selectionRef.current && (k === 'backspace' || k === 'delete')) act('delete-selection')
      else if (cmd && k === 'v' && inkClipboard.get().strokes.length) act('paste')
      else return
      e.preventDefault()
      e.stopPropagation()
    }
    const onUp = (e: KeyboardEvent) => {
      if (e.key === ' ') space.current = false
    }
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('keyup', onUp, true)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('keyup', onUp, true)
    }
  })

  useEffect(() => {
    const el = stage.current!
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      const { px, py } = local(e)
      const v = viewRef.current
      if (e.ctrlKey || e.metaKey) return zoomTo(px, py, v.z * Math.exp(-e.deltaY * 0.01))
      moved.current = true
      setView({ z: v.z, x: v.x - (e.shiftKey ? e.deltaY : e.deltaX), y: v.y - (e.shiftKey ? 0 : e.deltaY) })
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  })

  // --- opening and closing ------------------------------------------------------
  useEffect(() => {
    const all = [under.current, ink.current, live.current, over.current, play.current]
    // (Safari frees a canvas's memory late otherwise)
    return () => all.forEach((c) => c && (c.width = c.height = 0))
  }, [])
  useEffect(() => {
    const back = document.activeElement as HTMLElement | null
    back?.blur?.()
    root.current?.focus()
    const { sizes } = toolState.get()
    return () => {
      inkUi.set({ activeDrawing: null, palette: null })
      // a size only the canvas offers isn't left behind for writing in notes
      const now = toolState.get().sizes
      const kept = Object.fromEntries(Object.entries(now).map(([t, s]) => [t, SIZES.includes(s) ? s : sizes[t as Tool]])) as Record<Tool, number>
      toolState.set({ sizes: kept })
    }
  }, [])
  useEffect(() => {
    if (editable) inkUi.set({ activeDrawing: uiId, palette: null })
  }, [editable, uiId])
  const pad = useRef({ onClose, zoomBy })
  pad.current = { onClose: exporting ? () => setExporting(false) : onClose, zoomBy }
  useEffect(
    () =>
      registerPad({
        el: () => root.current,
        on: (a) => {
          if (a === 'back') pad.current.onClose()
          else if (a === 'zoomIn' || a === 'zoomOut') pad.current.zoomBy(a === 'zoomIn' ? 1.25 : 1 / 1.25)
          else return false
          return true
        },
      }),
    [],
  )

  const fileName = title.replace(/[\\/:*?"<>|]+/g, ' ').trim().slice(0, 60) || 'Canvas'
  const save = async (kind: 'png' | 'clear' | 'svg', times?: number) => {
    setMenu(null)
    try {
      const blob =
        kind === 'svg'
          ? new Blob([canvasSvg(doc, drawingId, { size: true, names: true, frame, ...(ownBg ? {} : { color: (s: Stroke) => (s.tool === 'highlighter' ? s.color : readableOn(s.color, [255, 255, 255], 3)) }) })], { type: 'image/svg+xml' })
          : times
            ? await spritePng(doc, drawingId, times, kind === 'clear', frame)
            : await canvasPng(doc, drawingId, kind === 'clear', frame)
      if (!blob) throw new Error()
      await saveBlob(blob, `${fileName}.${kind === 'svg' ? 'svg' : 'png'}`)
    } catch {
      showToast('Couldn’t save the picture.')
    }
  }

  const percent = Math.round((view.z / (size.w ? fitted().z : 1)) * 100)
  return createPortal(
    <UndoContext.Provider value={um}>
      <div ref={root} className={`canvas-editor${stripOpen ? ' with-frames' : ''}`} role="dialog" aria-modal="true" aria-label="Canvas" tabIndex={-1}>
        <div
          ref={stage}
          className={`canvas-stage tool-${editable ? (grid ? pixelTool : tool) : 'none'}`}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onContextMenu={(e) => e.preventDefault()}
        >
          <div className="canvas-paper" style={{ width: DRAWING_WIDTH * view.z, height: height * view.z, transform: `translate(${view.x}px, ${view.y}px)`, ...(grid && !ownBg ? checkered(grid) : { background: ownBg }) }} />
          <div ref={painted} className={`canvas-painted${playing ? ' playing' : ''}`}>
            <canvas ref={under} />
            <div style={{ opacity: draftOpacity ?? active.opacity, visibility: active.hidden ? 'hidden' : undefined }}>
              <canvas ref={ink} />
              <canvas ref={live} />
            </div>
            <canvas ref={over} />
            <canvas ref={play} className="canvas-play" />
          </div>
          <svg className="canvas-marks" aria-hidden="true">
            {grid && gridLines && !playing && <GridLines grid={grid} view={view} />}
            <path ref={lassoLine} />
            <rect ref={selBox} />
            <circle ref={selKnob} r={HANDLE / 2} />
          </svg>
        </div>

        <div className="canvas-bar">
          <button className="icon" onClick={onClose} aria-label="Close canvas" title="Back to the note (Esc)">
            <X size={22} />
          </button>
          <span className="canvas-title">{title || 'Canvas'}</span>
          <button className="icon wide-only" onClick={() => zoomBy(1 / 1.5)} aria-label="Zoom out" title="Zoom out (−)">
            <ZoomOut size={20} />
          </button>
          <button className="canvas-zoom" onClick={fit} title="Fit to the screen">
            {percent}%
          </button>
          <button className="icon wide-only" onClick={() => zoomBy(1.5)} aria-label="Zoom in" title="Zoom in (+)">
            <ZoomIn size={20} />
          </button>
          {editable && (
            <button ref={canvasRef} className="icon" onClick={() => setMenu(menu === 'canvas' ? null : 'canvas')} aria-label="Size and background" title="Size and background">
              <Settings2 size={20} />
            </button>
          )}
          {(editable || animated) && (
            <button className={`icon${stripOpen ? ' on' : ''}`} onClick={() => (setPlaying(false), setShowFrames(!showFrames))} aria-label="Animation" aria-pressed={stripOpen} title="Animation: draw it frame by frame">
              <Film size={20} />
            </button>
          )}
          <button ref={saveRef} className="icon" onClick={() => setMenu(menu === 'save' ? null : 'save')} aria-label="Save as a picture" title="Save as a picture">
            <Download size={20} />
          </button>
          {editable && (
            <button className={`icon${panel ? ' on' : ''}`} onClick={() => setPanel(!panel)} aria-label="Layers" aria-pressed={panel} title="Layers">
              <Layers size={20} />
            </button>
          )}
        </div>

        {menu === 'save' && (
          <Popover anchorRef={saveRef} align="right" className="canvas-menu" onClose={() => setMenu(null)}>
            {grid ? (
              (ownBg ? (['png', 'clear'] as const) : (['clear'] as const)).map((kind) => (
                <div key={kind}>
                  <div className="menu-label">{!ownBg ? 'PNG' : kind === 'png' ? 'PNG with its background' : 'PNG without a background'}</div>
                  {[1, 4, 8, 16].map((n) => (
                    <button key={n} onClick={() => void save(kind, n)}>
                      {grid.w * n} × {grid.h * n}
                      {n === 1 ? ' (exact size)' : ''}
                    </button>
                  ))}
                </div>
              ))
            ) : (
              <>
                <button onClick={() => void save('png')}>PNG picture</button>
                <button onClick={() => void save('clear')}>PNG without a background</button>
              </>
            )}
            <button onClick={() => void save('svg')}>SVG (stays sharp at any size)</button>
            {animated && (
              <>
                <div className="menu-label">Animation</div>
                <button onClick={() => (setMenu(null), setPlaying(false), setExporting(true))}>Video, GIF or sprite sheet…</button>
              </>
            )}
          </Popover>
        )}
        {menu === 'canvas' && (
          <Popover anchorRef={canvasRef} align="right" className="canvas-menu" onClose={() => setMenu(null)}>
            {grid && <GridSizes grid={grid} onPick={resizeSprite} />}
            {!grid && <div className="menu-label">Size</div>}
            {!grid && SIZE_CHOICES.map((c) => (
              <button
                key={c.height}
                className={c.height === height ? 'on' : ''}
                onClick={() => {
                  change(() => getDrawingMeta(doc).set(drawingId, { height: c.height }))
                  moved.current = false
                  setMenu(null)
                }}
              >
                {c.label}
              </button>
            ))}
            <div className="menu-label">Background</div>
            <button className={ownBg ? '' : 'on'} onClick={() => (change(() => setCanvasData(doc, drawingId, { bg: undefined })), setMenu(null))}>
              {grid ? 'See-through' : 'Like the note'}
            </button>
            <div className="canvas-backgrounds">
              {BACKGROUNDS.map((c) => (
                <button key={c} data-keep-open className={`swatch${ownBg === c ? ' on' : ''}`} style={{ background: c }} aria-label={`Background ${c}`} onClick={() => change(() => setCanvasData(doc, drawingId, { bg: c }))} />
              ))}
              <AnyColor value={ownBg ?? '#ffffff'} label="Another background colour" onPick={(bg) => change(() => setCanvasData(doc, drawingId, { bg }))} />
            </div>
          </Popover>
        )}
        {editable && panel && (
          <CanvasLayers doc={doc} drawingId={drawingId} layers={layers} active={active} frame={frame} animated={animated} change={change} onPick={setActiveId} onOpacity={setDraftOpacity} />
        )}
        {stripOpen && (
          <CanvasFrames ref={strip} doc={doc} drawingId={drawingId} frames={frames} frame={frame} editable={editable} playing={playing} onion={onion} change={(run) => (endGesture(), change(run))} onPick={goTo} onPlay={togglePlay} onOnion={setOnion} />
        )}
        {exporting && <CanvasExport doc={doc} drawingId={drawingId} name={fileName} onInsert={editable ? onInsert : null} onClose={() => setExporting(false)} />}
        {editable && !grid && <InkToolbar convert={false} canvas />}
        {editable && !grid && <PencilPalette />}
        {editable && grid && <PixelToolbar selected={selection?.pixels?.size ?? 0} used={() => [...new Set(everyInk(doc, drawingId).flatMap((i) => i.toArray().map((s) => s.color)))].slice(0, 48)} onAction={act} />}
      </div>
    </UndoContext.Provider>,
    document.body,
  )
}

/** how many pixels a selection was dragged */
const steps = (g: { dx: number; dy: number }, grid: Grid): [number, number] => [Math.round(g.dx / pixelSide(grid)), Math.round(g.dy / pixelSide(grid))]
const boxOf = ({ a, b }: { a: Place; b: Place }) => ({ from: { c: Math.min(a.c, b.c), r: Math.min(a.r, b.r) }, to: { c: Math.max(a.c, b.c), r: Math.max(a.r, b.r) } })
const pixelBounds = ({ from, to }: { from: Place; to: Place }, grid: Grid): Rect => {
  const k = pixelSide(grid)
  return { x: from.c * k, y: from.r * k, w: (to.c - from.c + 1) * k, h: (to.r - from.r + 1) * k }
}

/** Lines between a sprite's pixels, once they're big enough to have some. */
function GridLines({ grid: { w, h }, view }: { grid: Grid; view: View }) {
  const side = (DRAWING_WIDTH / w) * view.z
  if (side < 5) return null
  let d = ''
  for (let c = 1; c < w; c++) d += `M${view.x + c * side},${view.y}v${h * side}`
  for (let r = 1; r < h; r++) d += `M${view.x},${view.y + r * side}h${w * side}`
  return <path className="pixel-lines" d={d} />
}
