import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import * as Y from 'yjs'
import {
  DRAWING_WIDTH,
  eraseParts,
  getDrawingHeight,
  getDrawingMeta,
  getStrokes,
  inkWords,
  isShaded,
  newId,
  recognizeShape,
  shapeInBox,
  round1,
  round2,
  scaleStroke,
  strokeHit,
  strokeInLasso,
  strokeNear,
  strokeParts,
  strokesOfWords,
  PEN_PRESSURE,
  translateStroke,
  unionBounds,
  wordAt,
  wordNear,
  type DrawnShape,
  type InkWord,
  type Rect,
  type Stroke,
  type Tool,
  type WordRange,
} from '@nodaro/core'
import { DRAW_ORIGIN } from '../editor/undo'
import { inkUi, selectTool, toolState, useInkUi, useTools, type DrawTool } from './toolState'
import { InkHoldMenu, currentTranscript, type HeldInk } from './InkHoldMenu'
import { inkClipboard } from './inkClipboard'
import { LiveStroke, fillParts, toPaint, type PaintPart } from './canvasPaint'
import { addAngles, dropAngles, settleAngles } from './penAngles'
import { settings, useSettings } from '../lib/settings'
import { backgroundBehind, readableOn, type RGB } from '../lib/contrast'
import { hideKeyboardIfTyping } from '../lib/keyboard'
import { WordHighlights } from '../editor/findHighlights'
import { inRecording, playFrom, replay, strokeAt, useReplay } from '../lib/replay'

interface Props {
  doc: Y.Doc
  drawingId: string
  undoManager: Y.UndoManager | null
  editable: boolean
  /**
   * Controls shown in a bar under the drawing while it's being edited, below
   * a resize handle. Kept outside the ink area so a Pencil tap on a control
   * never draws.
   */
  footer?: React.ReactNode
  /**
   * Ink on top of a picture: the canvas covers the picture exactly (height =
   * width × aspect, so the ink scales with it), never grows, and only takes
   * input while open – otherwise touches reach the picture underneath.
   */
  overlay?: {
    aspect: number
    /** what's under it is scrolled by a finger in both directions (a page of a book, zoomed in) */
    pan?: boolean
  }
  /** false: there's nowhere for "Convert to text" to put the text (ink in a book) */
  convert?: boolean
  /** Find in note: words to highlight in the ink (drawing units) */
  highlights?: { rects: Rect[]; current: boolean }
}

const ERASER_RADIUS = 10
const GROW_MARGIN = 80
/** the selection's resize handle, in screen pixels */
const HANDLE = 14
const GROW_BY = 300
/** a finger held still this long on writing opens its menu (before a shape would snap) */
const PRESS_MS = 500
/** moving more than this (screen pixels) is a scroll or a stroke, not a hold */
const PRESS_MOVE = 8
/** how near the writing a held finger must be, in screen pixels */
const PRESS_REACH = 12
const MAX_HEIGHT = 20000
/** a canvas over a zoomed page gets no bigger than this (pixels): iPad Safari shows nothing at all past about 16.7M */
const MAX_PIXELS = 8_000_000

const isDark = () => document.documentElement.dataset.theme === 'dark'

/**
 * The colour a stroke shows in: ink too faint on this background (black ink in
 * dark mode, white ink written in dark mode and seen in light mode, a dark blue
 * on a dark page…) is lightened or darkened until it stands out. The saved
 * colour never changes. `bg` is null for ink on a picture, which shows as drawn.
 * Highlighter is meant to be pale, so it's left alone.
 */
function displayColor(s: Stroke, bg: RGB | null) {
  if (!bg || s.tool === 'highlighter' || s.tool === 'pixel') return s.color
  return readableOn(s.color, bg, 3)
}

/**
 * An ink canvas embedded in a note.
 *
 * Input handling mirrors Apple Notes on iPad:
 *  - Apple Pencil always draws; once a pencil has been used, fingers scroll
 *    instead (palm rejection) unless "draw with finger" is on.
 *  - Pressure, tilt-independent width and 240 Hz coalesced pencil samples are
 *    used, so a stroke goes through every place the pen was.
 *  - Eraser (whole stroke or pixel), lasso select / move / resize / copy /
 *    paste / convert to text, and an undo history
 *    shared with the typed text.
 *  - A finger held still on writing (or a right-click) selects the word and
 *    opens a menu: copy its text, look it up, ask about it, move it. Sliding on
 *    selects more words, and so does dragging either end of the selection.
 */
export function DrawingCanvas({ doc, drawingId, undoManager, editable, footer, overlay, convert = true, highlights }: Props) {
  const wrapRef = useRef<HTMLDivElement>(null)
  const baseRef = useRef<HTMLCanvasElement>(null)
  const liveRef = useRef<HTMLCanvasElement>(null)
  /** covers the whole drawing and takes the pen, mouse and finger (the canvases only cover what's on screen) */
  const inputRef = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  const [storedHeight, setHeight] = useState(() => getDrawingHeight(doc, drawingId))
  const height = overlay ? DRAWING_WIDTH * overlay.aspect : storedHeight
  const open = useInkUi((s) => s.activeDrawing === drawingId)
  const openRef = useRef(open)
  openRef.current = open
  // Opening (or closing) a drawing adds (or removes) its buttons above it.
  // Keep the ink where it was on screen, so a stroke begun with the touch
  // that opened it doesn't jump: read where it was before the change is
  // committed, then scroll the note by however far it moved.
  const wasOpen = useRef(open)
  const topBefore = useRef<number | null>(null)
  if (open !== wasOpen.current && wrapRef.current) topBefore.current = wrapRef.current.getBoundingClientRect().top
  useLayoutEffect(() => {
    wasOpen.current = open
    const before = topBefore.current
    topBefore.current = null
    const el = wrapRef.current
    const scroller = el?.closest('.editor-scroll, .book-draw')
    if (before === null || !el || !scroller) return
    const shift = el.getBoundingClientRect().top - before
    if (Math.abs(shift) >= 1) scroller.scrollTop += shift
  }, [open])
  /** two or more fingers are down: they scroll, nothing draws */
  const multiTouch = useRef(false)
  const [selection, setSelection] = useState<{ ids: Set<string>; bounds: Rect } | null>(null)
  const selectionRef = useRef(selection)
  selectionRef.current = selection
  const tool = useTools((s) => s.tool)

  /** writing held with a finger: its menu is open */
  const [held, setHeld] = useState<HeldInk | null>(null)
  const heldRef = useRef(held)
  heldRef.current = held
  /** "Move" was chosen on held writing: the lasso is on for it, and these tools come back afterwards */
  const moving = useRef<{ tool: DrawTool; previousTool: DrawTool } | null>(null)

  const strokes = getStrokes(doc, drawingId)
  const scale = width / DRAWING_WIDTH
  const cssHeight = height * scale

  // The canvases only cover the part of the drawing near the screen (CSS px
  // from its top). A canvas as tall as a long handwriting section is more
  // than iPad Safari allows (about 16.7M pixels each, and a total for the
  // page), and it then shows nothing at all: the writing vanished.
  const [win, setWin] = useState({ top: 0, h: 0 })
  const winRef = useRef(win)
  winRef.current = win
  const fitWindow = () => {
    const el = wrapRef.current
    if (!el) return
    const total = cssHeight
    let next: { top: number; h: number }
    if (overlay || total <= 0) next = { top: 0, h: Math.max(0, total) }
    else {
      const r = el.getBoundingClientRect()
      const vh = window.innerHeight || 800
      const visTop = Math.min(total, Math.max(0, -r.top))
      const visBottom = Math.min(total, Math.max(0, vh - r.top))
      const cur = winRef.current
      if (cur.h && visTop >= cur.top && visBottom <= cur.top + cur.h && cur.top + cur.h <= total) return
      // a screen's height either side, so scrolling a little doesn't redraw
      const top = Math.floor(Math.max(0, visTop - vh))
      const bottom = Math.ceil(Math.min(total, visBottom + vh))
      next = { top, h: Math.max(0, bottom - top) }
    }
    const cur = winRef.current
    if (next.top !== cur.top || next.h !== cur.h) {
      winRef.current = next
      setWin(next)
    }
  }
  useLayoutEffect(() => fitWindow())
  useEffect(() => {
    const onScroll = () => fitWindow()
    window.addEventListener('scroll', onScroll, { capture: true, passive: true })
    window.addEventListener('resize', onScroll)
    return () => {
      window.removeEventListener('scroll', onScroll, { capture: true })
      window.removeEventListener('resize', onScroll)
    }
  })

  // Keep ink in the undo history.
  useEffect(() => {
    undoManager?.addToScope(strokes)
  }, [undoManager, strokes])

  // Track width (ink is stored in a fixed 1000-unit-wide coordinate space).
  useEffect(() => {
    const el = wrapRef.current!
    const ro = new ResizeObserver(() => setWidth(el.clientWidth))
    ro.observe(el)
    setWidth(el.clientWidth)
    return () => ro.disconnect()
  }, [])

  // Height is shared between devices.
  useEffect(() => {
    const meta = getDrawingMeta(doc)
    const update = () => setHeight(getDrawingHeight(doc, drawingId))
    meta.observe(update)
    return () => meta.unobserve(update)
  }, [doc, drawingId])

  // --- Rendering ------------------------------------------------------------
  const pathCache = useRef(new Map<string, PaintPart[]>())
  const pathFor = (s: Stroke) => {
    let p = pathCache.current.get(s.id)
    if (!p) {
      p = toPaint(strokeParts(s))
      pathCache.current.set(s.id, p)
    }
    return p
  }

  const prepare = (canvas: HTMLCanvasElement | null) => {
    const { top, h: winH } = winRef.current
    if (!canvas || !width || !winH) return null
    const full = window.devicePixelRatio || 1
    const dpr = overlay ? Math.min(full, Math.sqrt(MAX_PIXELS / (width * winH))) : full
    const w = Math.round(width * dpr)
    const h = Math.round(winH * dpr)
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w
      canvas.height = h
    }
    const ctx = canvas.getContext('2d')!
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, w, h)
    ctx.setTransform(dpr * scale, 0, 0, dpr * scale, 0, -top * dpr)
    return ctx
  }

  /** the colour behind the ink, worked out again when the theme changes */
  const bgRef = useRef<RGB | null>(null)
  const pageBg = () => {
    if (overlay) return null
    if (bgRef.current) return bgRef.current
    const bg = backgroundBehind(wrapRef.current)
    if (wrapRef.current) bgRef.current = bg
    return bg
  }

  const paintStroke = (ctx: CanvasRenderingContext2D, s: Stroke, bg: RGB | null, parts?: PaintPart[]) => {
    // replaying a recording: ink not yet written at this point is faded
    const r = replay.get()
    const later = r.playhead !== null && inRecording(s, r) && (s.t ?? 0) > r.playhead
    fillParts(ctx, parts ?? pathFor(s), displayColor(s, bg), later ? 0.15 : 1)
  }

  const hiddenIds = useRef<Set<string>>(new Set())

  const renderBase = () => {
    const ctx = prepare(baseRef.current)
    if (!ctx) return
    const bg = pageBg()
    // Highlighter goes underneath other ink, like a real highlighter.
    const all = strokes.toArray().filter((s) => !hiddenIds.current.has(s.id))
    for (const s of all) if (s.tool === 'highlighter') paintStroke(ctx, s, bg)
    for (const s of all) if (s.tool !== 'highlighter') paintStroke(ctx, s, bg)
    ctx.globalAlpha = 1
  }

  useEffect(() => {
    renderBase()
    const obs = () => {
      // drop cached paths for strokes that no longer exist
      const ids = new Set(strokes.toArray().map((s) => s.id))
      for (const id of pathCache.current.keys()) if (!ids.has(id)) pathCache.current.delete(id)
      renderBase()
      const sel = selectionRef.current
      if (sel && ![...sel.ids].every((id) => ids.has(id))) setSelection(null)
    }
    strokes.observe(obs)
    // replay: redraw as the recording plays (at most once a frame)
    let frame = 0
    const unReplay = replay.subscribe(() => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(renderBase)
    })
    // a theme, palette or background change: read the background again and redraw
    const mo = new MutationObserver(() => {
      bgRef.current = null
      renderBase()
    })
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-palette', 'style', 'class'] })
    return () => {
      strokes.unobserve(obs)
      unReplay()
      cancelAnimationFrame(frame)
      mo.disconnect()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [strokes, width, height, win.top, win.h])

  // Clear lasso selection when switching tools.
  useEffect(() => {
    if (tool !== 'lasso') setSelection(null)
  }, [tool])

  // The menu on held writing closes with its selection (the writing changed, or was deleted).
  useEffect(() => {
    if (!selection) setHeld(null)
  }, [selection])

  // "Move" ends when nothing is selected any more or the drawing is closed: back to the earlier tool.
  const endMove = () => {
    const back = moving.current
    moving.current = null
    if (back && toolState.get().tool === 'lasso') toolState.set(back)
  }
  useEffect(() => {
    if (!moving.current || (open && selection)) return
    endMove()
    setSelection(null)
  }, [open, selection])
  useEffect(() => endMove, [])

  // --- Input --------------------------------------------------------------
  type Gesture =
    /** focusTap: the drawing was opened by this touch – a mere tap leaves no dot */
    /** shape: the shapes tool – the stroke is redrawn as that shape from where it started to the pen */
    | { kind: 'ink'; stroke: Stroke; focusTap?: boolean; snapped?: boolean; shape?: { kind: DrawnShape; a: [number, number] } }
    | { kind: 'erase' }
    | { kind: 'lasso'; poly: number[] }
    | { kind: 'move'; startX: number; startY: number; dx: number; dy: number }
    /** dragging the selection's corner: k = how much bigger (uniform, around its top-left) */
    | { kind: 'scale'; k: number }

  const gesture = useRef<Gesture | null>(null)
  const activePointer = useRef<number | null>(null)
  /** what's drawing now: a Pencil stroke isn't cancelled or scrolled away by a resting palm */
  const activeType = useRef<string | null>(null)

  const toLocal = (e: { clientX: number; clientY: number }) => {
    // the on-screen size, so this is right when the drawing is zoomed (picture viewer) too
    const r = inputRef.current!.getBoundingClientRect()
    const s = r.width / DRAWING_WIDTH || scale
    return { x: (e.clientX - r.left) / s, y: (e.clientY - r.top) / s }
  }

  /** On the selection, or its corner handle? */
  const onSelection = (x: number, y: number) => {
    const b = selectionRef.current?.bounds
    return Boolean(b && ((x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h) || Math.hypot(x - b.x - b.w, y - b.y - b.h) <= (HANDLE * 1.5) / scale))
  }

  /** Screen pixels per drawing unit, zoomed or not. */
  const screenScale = () => (inputRef.current?.getBoundingClientRect().width ?? 0) / DRAWING_WIDTH || scale || 1

  const canDraw = (e: React.PointerEvent | PointerEvent) => {
    if (!editable) return false
    if (e.pointerType === 'pen') return true
    if (e.pointerType === 'mouse') return e.button === 0 || e.buttons === 1
    // "Move" on held writing: a finger drags it, and still scrolls anywhere else
    if (moving.current && openRef.current && !multiTouch.current) {
      const { x, y } = toLocal(e)
      if (onSelection(x, y)) return true
    }
    // touch: fingers scroll the page. With "draw with finger" (phones), one
    // finger draws once the drawing is open; a second finger scrolls instead.
    return settings.get().fingerDrawing && openRef.current && !multiTouch.current
  }

  // iOS: stop the Pencil (and a drawing finger) from scrolling the page, but
  // let fingers scroll otherwise. In an open drawing with finger drawing on,
  // two fingers scroll the note (and cancel the stroke the first one began).
  useEffect(() => {
    const el = inputRef.current!
    let lastMid: number | null = null
    const onTouch = (e: TouchEvent) => {
      // the finger that opened the menu on held writing doesn't scroll until it lifts
      if (pressed.current && e.type === 'touchmove') return e.preventDefault()
      if (!editable) return
      // The Pencil is writing (or touching): a palm resting on the screen must
      // neither scroll the note nor count as a two-finger scroll that cancels
      // the stroke – that made writing slide away and vanish.
      const stylus = Array.from(e.touches).some((t) => (t as Touch & { touchType?: string }).touchType === 'stylus')
      if (stylus || activeType.current === 'pen') return e.preventDefault()
      // a finger dragging held writing ("Move")
      if (moving.current && gesture.current && !settings.get().fingerDrawing) return e.preventDefault()
      if (!settings.get().fingerDrawing || !openRef.current) return // fingers scroll normally
      e.preventDefault()
      if (e.touches.length >= 2) {
        if (!multiTouch.current) {
          multiTouch.current = true
          cancelGesture()
        }
        const mid = (e.touches[0].clientY + e.touches[1].clientY) / 2
        const scroller = el.closest('.editor-scroll, .book-draw')
        if (lastMid !== null && scroller) scroller.scrollTop -= mid - lastMid
        lastMid = mid
      }
    }
    const onEnd = (e: TouchEvent) => {
      if (e.touches.length < 2) lastMid = null
      if (e.touches.length === 0) {
        multiTouch.current = false
        pressed.current = false
        if (slide.current) endSlide()
      }
    }
    el.addEventListener('touchstart', onTouch, { passive: false })
    el.addEventListener('touchmove', onTouch, { passive: false })
    el.addEventListener('touchend', onEnd)
    el.addEventListener('touchcancel', onEnd)
    return () => {
      el.removeEventListener('touchstart', onTouch)
      el.removeEventListener('touchmove', onTouch)
      el.removeEventListener('touchend', onEnd)
      el.removeEventListener('touchcancel', onEnd)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editable])

  /** Drop the stroke in progress (a second finger turned it into a scroll). */
  const cancelGesture = () => {
    stopHold()
    const id = activePointer.current
    if (id === null) return
    activePointer.current = null
    penDone()
    gesture.current = null
    try {
      inputRef.current?.releasePointerCapture(id)
    } catch {
      /* already released */
    }
    hiddenIds.current = new Set()
    renderBase()
    drawLive()
  }

  const growIfNeeded = (y: number) => {
    if (overlay) return
    const h = getDrawingHeight(doc, drawingId)
    if (y > h - GROW_MARGIN && h < MAX_HEIGHT) getDrawingMeta(doc).set(drawingId, { height: h + GROW_BY })
  }

  const eraseAt = (x: number, y: number) => {
    const mode = toolState.get().eraserMode
    const arr = strokes.toArray()
    doc.transact(() => {
      for (let i = arr.length - 1; i >= 0; i--) {
        const s = arr[i]
        if (mode === 'object') {
          if (strokeHit(s, x, y, ERASER_RADIUS)) strokes.delete(i, 1)
        } else {
          const left = eraseParts(s, x, y, ERASER_RADIUS, newId)
          if (left) {
            strokes.delete(i, 1)
            strokes.insert(i, left)
          }
        }
      }
    }, DRAW_ORIGIN)
  }

  /** Of a long stroke that shades, what lies further back is kept as a picture: it's a lot of work to paint. */
  const shading = useRef<{ stroke: string; view: string; live: LiveStroke; done: HTMLCanvasElement } | null>(null)
  const drawShading = (ctx: CanvasRenderingContext2D, s: Stroke, bg: RGB | null) => {
    const { width: w, height: h } = ctx.canvas
    const view = `${w} ${h} ${Object.values(ctx.getTransform().toJSON()).join(' ')} ${bg}`
    let on = shading.current
    if (on?.stroke !== s.id || on.view !== view) {
      const done = on?.done ?? document.createElement('canvas')
      done.width = done.height = 0
      on = shading.current = { stroke: s.id, view, live: new LiveStroke(), done }
    }
    const { live, done } = on
    const ready = () => {
      const g = done.getContext('2d')
      if (!done.width) {
        done.width = w
        done.height = h
        g?.setTransform(ctx.getTransform())
      }
      return g
    }
    live.paint(ctx, ready, s, bg)
    if (!done.width) return
    ctx.save()
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.drawImage(done, 0, 0)
    ctx.restore()
  }

  const drawLive = () => {
    const ctx = prepare(liveRef.current)
    if (!ctx) return
    const g = gesture.current
    const dark = isDark()
    const bg = pageBg()
    if (g?.kind !== 'ink' && shading.current) {
      // (Safari keeps a canvas's memory until much later unless it's made small)
      shading.current.done.width = shading.current.done.height = 0
      shading.current = null
    }
    if (g?.kind === 'ink' && g.stroke.pts.length && isShaded(g.stroke)) drawShading(ctx, g.stroke, bg)
    else if (g?.kind === 'ink' && g.stroke.pts.length) {
      paintStroke(ctx, g.stroke, bg, toPaint(strokeParts(g.stroke, { live: true })))
    }
    if (g?.kind === 'lasso' && g.poly.length > 2) {
      ctx.globalAlpha = 1
      ctx.setLineDash([6, 6])
      ctx.lineWidth = 1.5 / scale
      ctx.strokeStyle = dark ? '#e5e5e5' : '#444'
      ctx.beginPath()
      ctx.moveTo(g.poly[0], g.poly[1])
      for (let i = 2; i < g.poly.length; i += 2) ctx.lineTo(g.poly[i], g.poly[i + 1])
      ctx.stroke()
    }
    const sel = selectionRef.current
    if (sel) {
      const dx = g?.kind === 'move' ? g.dx : 0
      const dy = g?.kind === 'move' ? g.dy : 0
      const k = g?.kind === 'scale' ? g.k : 1
      const { x: bx, y: by } = sel.bounds
      for (const s of strokes.toArray()) {
        if (sel.ids.has(s.id)) {
          ctx.save()
          ctx.translate(dx + bx, dy + by)
          ctx.scale(k, k)
          ctx.translate(-bx, -by)
          paintStroke(ctx, s, bg)
          ctx.restore()
        }
      }
      ctx.globalAlpha = 1
      ctx.setLineDash([])
      // held writing is marked word by word instead (InkHoldMenu)
      if (heldRef.current?.range) return
      ctx.setLineDash([6, 6])
      ctx.lineWidth = 1.5 / scale
      ctx.strokeStyle = '#0a84ff'
      const w = sel.bounds.w * k
      const h = sel.bounds.h * k
      ctx.strokeRect(bx + dx, by + dy, w, h)
      // the corner handle: drag it to make the selection bigger or smaller
      if (editable) {
        const r = HANDLE / scale
        ctx.setLineDash([])
        ctx.fillStyle = '#ffffff'
        ctx.beginPath()
        ctx.arc(bx + dx + w, by + dy + h, r / 2, 0, Math.PI * 2)
        ctx.fill()
        ctx.stroke()
      }
    }
    ctx.setLineDash([])
    ctx.globalAlpha = 1
  }

  useEffect(drawLive)

  /** Replay mode: a tap on writing plays the recording from when it was written. */
  const onReplayTap = (e: React.MouseEvent) => {
    if (!replay.get().attachmentId) return
    const { x, y } = toLocal(e)
    const hit = strokeAt(strokes.toArray(), x, y, 18 / scale)
    if (hit) playFrom(hit)
  }

  // While the Pencil is down, a palm anywhere on the page doesn't scroll it
  // (the note would slide away under the pen), and a palm touching typed
  // text doesn't put the cursor there – that opened the keyboard while
  // writing. The palm usually lifts just after the pen, so taps stay blocked
  // a little longer.
  const palmGuard = useRef((e: TouchEvent) => {
    if (e.cancelable) e.preventDefault()
  }).current
  const palmTapGuard = useRef((e: TouchEvent) => {
    const stylus = Array.from(e.changedTouches).some((t) => (t as Touch & { touchType?: string }).touchType === 'stylus')
    // only on typed text: a finger tapping a toolbar button still works
    const onText = (e.target as HTMLElement | null)?.closest?.('[contenteditable="true"], input, textarea')
    if (!stylus && onText && e.cancelable) e.preventDefault()
  }).current
  const palmTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const dropPalmTapGuard = () => {
    if (palmTimer.current) clearTimeout(palmTimer.current)
    palmTimer.current = null
    document.removeEventListener('touchstart', palmTapGuard, { capture: true })
    document.removeEventListener('touchend', palmTapGuard, { capture: true })
  }
  const penDown = () => {
    document.addEventListener('touchmove', palmGuard, { passive: false })
    dropPalmTapGuard()
    document.addEventListener('touchstart', palmTapGuard, { capture: true, passive: false })
    document.addEventListener('touchend', palmTapGuard, { capture: true, passive: false })
  }
  const penDone = () => {
    if (inputRef.current) delete inputRef.current.dataset.dragging
    const wasPen = activeType.current === 'pen'
    if (wasPen) penUpAt.current = Date.now()
    activeType.current = null
    document.removeEventListener('touchmove', palmGuard)
    if (wasPen) {
      if (palmTimer.current) clearTimeout(palmTimer.current)
      palmTimer.current = setTimeout(dropPalmTapGuard, 600)
    }
  }
  useEffect(
    () => () => {
      penDone()
      dropPalmTapGuard()
    },
    [],
  )

  // --- Holding a finger on writing ------------------------------------------
  const press = useRef<{ id: number; timer: ReturnType<typeof setTimeout>; x: number; y: number } | null>(null)
  /** the finger that opened the menu is still down */
  const pressed = useRef(false)
  const penUpAt = useRef(0)
  const stopPress = () => {
    if (press.current) clearTimeout(press.current.timer)
    press.current = null
  }
  useEffect(() => stopPress, [])

  /** Select some words in a row; their menu opens (once the finger lifts). */
  const pickWords = (words: InkWord[], range: WordRange) => {
    const chosen = strokesOfWords(words, range)
    setSelection({ ids: new Set(chosen.map((s) => s.id)), bounds: unionBounds(chosen)! })
    setHeld({ words, range, strokes: chosen })
  }

  /** Select the word at a place (or the sketch, where there's no writing); null where there's no ink. */
  const holdInk = (x: number, y: number, slack: number): HeldInk | null => {
    const all = strokes.toArray()
    const words = inkWords(all, currentTranscript(doc, drawingId))
    const i = wordAt(words, x, y, slack)
    const sketch = i < 0 ? strokeNear(all, x, y, slack) : null
    if (i < 0 && !sketch) return null
    cancelGesture()
    if (!sketch) {
      pickWords(words, [i, i])
      return { words, range: [i, i], strokes: words[i].strokes }
    }
    const now: HeldInk = { words, range: null, strokes: [sketch] }
    setSelection({ ids: new Set([sketch.id]), bounds: unionBounds([sketch])! })
    setHeld(now)
    return now
  }

  // Selecting more words: the finger that held one slides on, or an end of the selection is dragged.
  const slide = useRef<{
    id: number
    words: InkWord[]
    /** these stay selected, whichever way it goes */
    keep: WordRange
    /** where it began, on screen; and from there to the word it stands for */
    x: number
    y: number
    dx: number
    dy: number
    going: boolean
  } | null>(null)
  /** a finger is choosing the words: the menu waits until it lifts */
  const [sliding, setSliding] = useState(false)
  const slideTo = (e: React.PointerEvent) => {
    const s = slide.current
    if (!s || s.id !== e.pointerId) return
    if (!s.going && Math.hypot(e.clientX - s.x, e.clientY - s.y) <= PRESS_MOVE) return
    s.going = true
    const now = heldRef.current
    if (!now?.range) return // the writing changed meanwhile
    const { x, y } = toLocal({ clientX: e.clientX + s.dx, clientY: e.clientY + s.dy })
    const i = wordNear(s.words, x, y)
    if (i < 0) return
    const range: WordRange = [Math.min(s.keep[0], i), Math.max(s.keep[1], i)]
    if (range[0] !== now.range[0] || range[1] !== now.range[1]) pickWords(s.words, range)
  }
  const endSlide = () => {
    slide.current = null
    if (inputRef.current && activePointer.current === null) delete inputRef.current.dataset.dragging
    setSliding(false)
  }
  // the selection went away meanwhile (its writing was changed or deleted), and the knob with it
  useEffect(() => {
    if (!held && slide.current) endSlide()
  }, [held])
  /** An end of the selection is taken hold of: the other end stays where it is. */
  const grabEnd = (e: React.PointerEvent, end: 'start' | 'end') => {
    const now = heldRef.current
    if (!now?.range || slide.current || (e.pointerType === 'mouse' && e.button !== 0)) return
    e.currentTarget.setPointerCapture(e.pointerId)
    const [from, to] = now.range
    const { box } = now.words[end === 'start' ? from : to]
    const r = inputRef.current!.getBoundingClientRect()
    const k = screenScale()
    const other = end === 'start' ? to : from
    slide.current = {
      id: e.pointerId,
      words: now.words,
      keep: [other, other],
      x: e.clientX,
      y: e.clientY,
      // from the knob, above or below the writing, to just inside the word it is on
      dx: r.left + (end === 'start' ? box.x + 1 : box.x + box.w - 1) * k - e.clientX,
      dy: r.top + (box.y + box.h / 2) * k - e.clientY,
      going: false,
    }
    setSliding(true)
    swallowClick()
  }

  /** Lifting the finger that opened the menu must not count as a tap (it would open the drawing). */
  const swallowClick = () => {
    const stop = (e: Event) => {
      e.preventDefault()
      e.stopPropagation()
      done()
    }
    const lifted = () => setTimeout(done, 400)
    const done = () => {
      window.removeEventListener('click', stop, true)
      window.removeEventListener('pointerup', lifted, true)
      window.removeEventListener('pointercancel', lifted, true)
      window.removeEventListener('pointerdown', done, true)
    }
    window.addEventListener('click', stop, true)
    window.addEventListener('pointerup', lifted, true)
    window.addEventListener('pointercancel', lifted, true)
    window.addEventListener('pointerdown', done, true)
  }

  const watchPress = (e: React.PointerEvent) => {
    // a second finger (a scroll or a pinch), or the Pencil: not a hold
    if (press.current || e.pointerType !== 'touch') return stopPress()
    // a palm: beside a writing Pencil, just after it, or simply big
    if (activeType.current === 'pen' || Date.now() - penUpAt.current < 1000 || Math.max(e.width, e.height) > 90) return
    // dragging the selection, or erasing: holding still is part of that
    const g = gesture.current?.kind
    if (g === 'move' || g === 'scale' || g === 'erase') return
    const { x, y } = toLocal(e)
    const slack = PRESS_REACH / screenScale()
    const { pointerId: id, clientX, clientY } = e
    const timer = setTimeout(() => {
      press.current = null
      const now = holdInk(x, y, slack)
      if (!now) return
      pressed.current = true
      if (now.range) {
        slide.current = { id, words: now.words, keep: now.range, x: clientX, y: clientY, dx: 0, dy: 0, going: false }
        setSliding(true)
        // neither the picture viewer nor a swipe between screens moves along
        inputRef.current!.dataset.dragging = ''
      }
      swallowClick()
    }, PRESS_MS)
    press.current = { id, timer, x: clientX, y: clientY }
  }

  const onContextMenu = (e: React.MouseEvent) => {
    e.preventDefault()
    // a right-click only: a held finger has its own timer, and the Pencil draws
    const type = (e.nativeEvent as PointerEvent).pointerType
    if (replay.get().attachmentId || (type ? type !== 'mouse' : lastPointer.current !== 'mouse')) return
    const { x, y } = toLocal(e)
    holdInk(x, y, PRESS_REACH / screenScale())
  }

  const closeHeld = () => {
    setHeld(null)
    if (!moving.current) setSelection(null)
  }
  /** "Move": the selection can be dragged (also by a finger) until you tap elsewhere. */
  const startMove = () => {
    const { tool: now, previousTool } = toolState.get()
    moving.current ??= { tool: now, previousTool }
    inkUi.set({ activeDrawing: drawingId, palette: null })
    selectTool('lasso')
    // said again now the drawing is open, so the toolbar shows what can be done with it
    setSelection((s) => s && { ...s })
  }

  /** the last pointer that touched the ink (Safari's click and contextmenu don't say) */
  const lastPointer = useRef('mouse')
  const onClick = (e: React.MouseEvent) => {
    // "Move": a finger tapping anywhere else ends it (it doesn't draw, so nothing else would)
    if (moving.current && lastPointer.current === 'touch') {
      const { x, y } = toLocal(e)
      if (!onSelection(x, y)) {
        // (that's all this tap does: a book's page under it doesn't turn)
        e.preventDefault()
        setSelection(null)
      }
    }
    onReplayTap(e)
  }

  // A press outside the menu only closes it: no dot, nothing erased, the drawing not opened.
  // (Seen before the menu's own listener on the document closes it.)
  const dismissing = useRef<Event | null>(null)
  useEffect(() => {
    if (!held) return
    const onDown = (e: PointerEvent) => {
      if (!(e.target as Element | null)?.closest?.('.ink-hold-menu, .ink-knob')) dismissing.current = e
    }
    window.addEventListener('pointerdown', onDown, true)
    return () => window.removeEventListener('pointerdown', onDown, true)
  }, [held])

  const onPointerDown = (e: React.PointerEvent) => {
    lastPointer.current = e.pointerType
    const dismisses = dismissing.current === e.nativeEvent
    dismissing.current = null
    // a second finger while the first drags held writing: a pinch or a scroll
    if (e.pointerType === 'touch' && moving.current && gesture.current && activeType.current === 'touch') cancelGesture()
    // the "finger" on the writing was a palm, resting there before the Pencil came down
    if (e.pointerType === 'pen' && slide.current) {
      endSlide()
      closeHeld()
    }
    // (the Pencil may start writing at once; only its tap leaves nothing)
    if (dismisses && e.pointerType !== 'pen') swallowClick()
    else startGesture(e, dismisses)
    if (!replay.get().attachmentId) watchPress(e)
  }

  /** `tapsOnly`: this press closed a menu, so a mere tap does nothing more */
  const startGesture = (e: React.PointerEvent, tapsOnly: boolean) => {
    // A finger or the Pencil on a drawing puts the on-screen keyboard away,
    // even when the finger only scrolls: typed text above or below that
    // caught the cursor by mistake shouldn't keep the keyboard up.
    if (e.pointerType !== 'mouse') hideKeyboardIfTyping()
    if (replay.get().attachmentId) return // replaying: taps play, they don't write
    if (e.pointerType === 'pen' && !inkUi.get().pencilSeen) inkUi.set({ pencilSeen: true })
    if (!canDraw(e)) return
    if (activePointer.current !== null) {
      // the Pencil wins over a finger (or palm) that got there first
      if (e.pointerType === 'pen' && activeType.current !== 'pen') cancelGesture()
      else return
    }
    e.preventDefault()
    // The first touch on a drawing that isn't open only opens it: a tap
    // leaves no dot (and never erases or selects), but writing straight away
    // still draws.
    const opening = tapsOnly || inkUi.get().activeDrawing !== drawingId
    inkUi.set({ activeDrawing: drawingId, palette: null })
    activePointer.current = e.pointerId
    activeType.current = e.pointerType
    if (e.pointerType === 'pen') penDown()
    inputRef.current!.setPointerCapture(e.pointerId)
    const { x, y } = toLocal(e)
    if (moving.current && e.pointerType === 'pen' && !onSelection(x, y)) {
      // the Pencil writing elsewhere ends "Move", and writes with the earlier tool
      endMove()
      setSelection(null)
    }
    const t = toolState.get()
    undoManager?.stopCapturing()
    // the picture viewer doesn't pan under a finger that drags held writing
    if (moving.current && e.pointerType === 'touch') inputRef.current!.dataset.dragging = ''

    const isInk = !(t.tool === 'eraser' || t.tool === 'lasso' || (e.pointerType === 'pen' && e.button === 5))
    if (opening && !isInk) {
      activePointer.current = null
      penDone()
      inputRef.current!.releasePointerCapture(e.pointerId)
      return
    }

    if (t.tool === 'eraser' || (e.pointerType === 'pen' && e.button === 5)) {
      gesture.current = { kind: 'erase' }
      eraseAt(x, y)
    } else if (t.tool === 'lasso') {
      const sel = selectionRef.current
      const grab = (HANDLE * 1.5) / scale
      if (sel && Math.hypot(x - (sel.bounds.x + sel.bounds.w), y - (sel.bounds.y + sel.bounds.h)) <= grab) {
        gesture.current = { kind: 'scale', k: 1 }
        hiddenIds.current = new Set(sel.ids)
        renderBase()
      } else if (sel && x >= sel.bounds.x && x <= sel.bounds.x + sel.bounds.w && y >= sel.bounds.y && y <= sel.bounds.y + sel.bounds.h) {
        gesture.current = { kind: 'move', startX: x, startY: y, dx: 0, dy: 0 }
        hiddenIds.current = new Set(sel.ids)
        renderBase()
      } else if (moving.current) {
        // "Move" on held writing: a touch elsewhere ends it, and the earlier tool is back
        setSelection(null)
        activePointer.current = null
        penDone()
        inputRef.current!.releasePointerCapture(e.pointerId)
        return
      } else {
        setSelection(null)
        gesture.current = { kind: 'lasso', poly: [x, y] }
      }
    } else if (t.tool === 'shape') {
      gesture.current = {
        kind: 'ink',
        stroke: { id: newId(), tool: 'pen', color: t.colors.pen, size: t.sizes.pen, pts: [round1(x), round1(y), 0.5], t: Date.now() },
        focusTap: opening,
        shape: { kind: t.shape ?? 'rectangle', a: [x, y] },
      }
    } else {
      const inkTool = t.tool as Tool
      gesture.current = {
        kind: 'ink',
        stroke: {
          id: newId(),
          tool: inkTool,
          color: t.colors[inkTool],
          size: t.sizes[inkTool],
          pts: [round2(x), round2(y), round2(e.pointerType === 'pen' ? e.pressure || 0.1 : 0.5)], // (0: it has only just touched)
          t: Date.now(),
          pr: PEN_PRESSURE[settings.get().penPressure ?? 'normal'] ?? 1,
          ...(settings.get().smoothInk ? { smooth: true } : {}),
        },
        focusTap: opening,
      }
      addAngles(gesture.current.stroke, e.nativeEvent)
    }
    drawLive()
  }

  // Shape snapping: hold the pen still at the end of a stroke and a wobbly
  // line, box, triangle, circle or arrow becomes a clean one.
  const hold = useRef<{ timer: ReturnType<typeof setTimeout> | null; x: number; y: number }>({ timer: null, x: 0, y: 0 })
  const stopHold = () => {
    if (hold.current.timer) clearTimeout(hold.current.timer)
    hold.current.timer = null
  }
  const watchHold = (x: number, y: number) => {
    const h = hold.current
    // ignore tiny tremor (≈3 screen pixels) while holding still
    if (h.timer && Math.hypot(x - h.x, y - h.y) * scale < 3) return
    stopHold()
    h.x = x
    h.y = y
    h.timer = setTimeout(() => {
      h.timer = null
      const g = gesture.current
      if (!g || g.kind !== 'ink' || g.snapped || !settings.get().shapeSnap) return
      const pts: [number, number][] = []
      for (let i = 0; i < g.stroke.pts.length; i += 3) pts.push([g.stroke.pts[i], g.stroke.pts[i + 1]])
      const shape = recognizeShape(pts)
      if (!shape) return
      g.snapped = true
      g.stroke.pts = shape.points.flatMap(([px, py]) => [round1(px), round1(py), 0.5])
      dropAngles(g.stroke)
      drawLive()
    }, 550)
  }

  const onPointerMove = (e: React.PointerEvent) => {
    const p = press.current
    if (p && p.id === e.pointerId && Math.hypot(e.clientX - p.x, e.clientY - p.y) > PRESS_MOVE) stopPress()
    if (slide.current?.id === e.pointerId) return slideTo(e)
    if (e.pointerId !== activePointer.current) return
    const g = gesture.current
    if (!g) return
    if (g.kind === 'ink' && g.snapped) return // the shape is set; lifting the pen keeps it
    const events = e.nativeEvent.getCoalescedEvents?.() ?? [e.nativeEvent]
    for (const ev of events.length ? events : [e.nativeEvent]) {
      const { x, y } = toLocal(ev)
      if (g.kind === 'ink' && g.shape) {
        // the shape fills what's been dragged (Shift: a square, a circle, a straight angle)
        g.stroke.pts = shapeInBox(g.shape.kind, g.shape.a, [x, y], e.shiftKey).flatMap(([px, py]) => [round1(px), round1(py), 0.5])
      } else if (g.kind === 'ink') {
        const p = g.stroke.pts
        const lx = p[p.length - 3]
        const ly = p[p.length - 2]
        if (Math.abs(lx - x) + Math.abs(ly - y) < 0.4) {
          // (still at the same spot: it's as wide there as it's pressed)
          if (ev.pointerType === 'pen') p[p.length - 1] = Math.max(p[p.length - 1], round2(ev.pressure))
          continue
        }
        // a pressure of 0 (the Pencil lifting) goes on as it was: 0.5 would leave a blob
        p.push(round2(x), round2(y), round2(ev.pointerType === 'pen' ? ev.pressure || p[p.length - 1] : 0.5))
        addAngles(g.stroke, ev)
        watchHold(x, y)
      } else if (g.kind === 'erase') {
        eraseAt(x, y)
      } else if (g.kind === 'lasso') {
        g.poly.push(round1(x), round1(y))
      } else if (g.kind === 'move') {
        g.dx = x - g.startX
        g.dy = y - g.startY
      } else if (g.kind === 'scale') {
        const b = selectionRef.current?.bounds
        if (b) g.k = Math.min(6, Math.max(0.15, ((x - b.x) / Math.max(b.w, 1) + (y - b.y) / Math.max(b.h, 1)) / 2))
      }
    }
    drawLive()
  }

  const finish = (e: React.PointerEvent) => {
    if (press.current?.id === e.pointerId) stopPress()
    if (slide.current?.id === e.pointerId) return endSlide()
    if (e.pointerId !== activePointer.current) return
    stopHold()
    activePointer.current = null
    penDone()
    const g = gesture.current
    gesture.current = null
    if (!g) return
    if (g.kind === 'ink' && ((g.focusTap && isTap(g.stroke, scale)) || (g.shape && g.stroke.pts.length <= 3))) {
      // just opened the drawing with a tap, or a shape tapped rather than dragged: no dot
    } else if (g.kind === 'ink' && g.stroke.pts.length >= 3) {
      settleAngles(g.stroke)
      undoManager?.stopCapturing()
      doc.transact(() => strokes.push([g.stroke]), DRAW_ORIGIN)
      // keep the cached path so the committed stroke renders without a flicker
      pathCache.current.set(g.stroke.id, toPaint(strokeParts(g.stroke)))
      growIfNeeded(Math.max(...g.stroke.pts.filter((_, i) => i % 3 === 1)))
    } else if (g.kind === 'lasso') {
      const chosen = strokes.toArray().filter((s) => strokeInLasso(s, g.poly))
      const bounds = unionBounds(chosen)
      setSelection(bounds ? { ids: new Set(chosen.map((s) => s.id)), bounds } : null)
    } else if (g.kind === 'move') {
      const sel = selectionRef.current
      hiddenIds.current = new Set()
      if (sel && (g.dx || g.dy)) {
        const arr = strokes.toArray()
        const moved: Stroke[] = []
        undoManager?.stopCapturing()
        doc.transact(() => {
          for (let i = arr.length - 1; i >= 0; i--) {
            if (!sel.ids.has(arr[i].id)) continue
            const s = translateStroke(arr[i], g.dx, g.dy, newId())
            moved.push(s)
            strokes.delete(i, 1)
            strokes.insert(i, [s])
          }
        }, DRAW_ORIGIN)
        const bounds = unionBounds(moved)!
        setSelection({ ids: new Set(moved.map((s) => s.id)), bounds })
        growIfNeeded(bounds.y + bounds.h)
      } else renderBase()
    } else if (g.kind === 'scale') {
      const sel = selectionRef.current
      hiddenIds.current = new Set()
      if (sel && Math.abs(g.k - 1) > 0.01) {
        const arr = strokes.toArray()
        const out: Stroke[] = []
        undoManager?.stopCapturing()
        doc.transact(() => {
          for (let i = arr.length - 1; i >= 0; i--) {
            if (!sel.ids.has(arr[i].id)) continue
            const s = scaleStroke(arr[i], sel.bounds.x, sel.bounds.y, g.k, newId())
            out.push(s)
            strokes.delete(i, 1)
            strokes.insert(i, [s])
          }
        }, DRAW_ORIGIN)
        const bounds = unionBounds(out)!
        setSelection({ ids: new Set(out.map((s) => s.id)), bounds })
        growIfNeeded(bounds.y + bounds.h)
      } else renderBase()
    }
    drawLive()
  }

  const selectedStrokes = () => {
    const sel = selectionRef.current
    return sel ? strokes.toArray().filter((s) => sel.ids.has(s.id)) : []
  }
  const copySelection = () => {
    const chosen = selectedStrokes()
    if (chosen.length) inkClipboard.set({ strokes: chosen, from: drawingId })
  }
  /** Add strokes (a copy, offset by dx, dy) and select them. */
  const addCopies = (from: Stroke[], dx: number, dy: number) => {
    if (!from.length) return
    const copies = from.map((s) => translateStroke(s, dx, dy, newId()))
    undoManager?.stopCapturing()
    doc.transact(() => strokes.push(copies), DRAW_ORIGIN)
    const bounds = unionBounds(copies)!
    if (toolState.get().tool !== 'lasso') selectTool('lasso')
    setSelection({ ids: new Set(copies.map((s) => s.id)), bounds })
    growIfNeeded(bounds.y + bounds.h)
  }
  const pasteInk = () => {
    const { strokes: clip, from } = inkClipboard.get()
    if (!clip.length) return
    // into the drawing it came from: a little lower and to the right, so it's seen
    const b = unionBounds(clip)!
    const off = from === drawingId && strokes.toArray().some((s) => s.id === clip[0].id) ? 24 : 0
    // keep it inside this drawing
    const dx = Math.min(off, DRAWING_WIDTH - b.x - b.w)
    addCopies(clip, Math.max(dx, -b.x), off)
  }
  const convertSelection = () => {
    const sel = selectionRef.current
    if (sel) window.dispatchEvent(new CustomEvent('nodaro:convert-ink', { detail: { drawingId, strokeIds: [...sel.ids] } }))
  }

  const deleteSelection = () => {
    const sel = selectionRef.current
    if (!sel) return
    const arr = strokes.toArray()
    undoManager?.stopCapturing()
    doc.transact(() => {
      for (let i = arr.length - 1; i >= 0; i--) if (sel.ids.has(arr[i].id)) strokes.delete(i, 1)
    }, DRAW_ORIGIN)
    setSelection(null)
  }

  const recolorSelection = (color: string) => {
    const sel = selectionRef.current
    if (!sel) return
    const arr = strokes.toArray()
    const ids = new Set<string>()
    doc.transact(() => {
      for (let i = arr.length - 1; i >= 0; i--) {
        if (!sel.ids.has(arr[i].id)) continue
        const s = { ...arr[i], id: newId(), color }
        ids.add(s.id)
        strokes.delete(i, 1)
        strokes.insert(i, [s])
      }
    }, DRAW_ORIGIN)
    setSelection({ ids, bounds: sel.bounds })
  }

  // Expose selection actions to the toolbar.
  useEffect(() => {
    const onAction = (e: Event) => {
      const { drawingId: id, action, color } = (e as CustomEvent).detail
      if (id !== drawingId) return
      if (action === 'delete-selection') deleteSelection()
      if (action === 'recolor-selection') recolorSelection(color)
      if (action === 'copy-selection') copySelection()
      if (action === 'cut-selection') (copySelection(), deleteSelection())
      if (action === 'duplicate-selection') addCopies(selectedStrokes(), 24, 24)
      if (action === 'paste') pasteInk()
      if (action === 'convert-selection') convertSelection()
    }
    window.addEventListener('nodaro:ink-action', onAction)
    return () => window.removeEventListener('nodaro:ink-action', onAction)
  })

  // keyboard (iPad keyboard, Mac): ⌘C ⌘X ⌘V ⌘D, Delete – while this drawing is open and nothing typed has focus
  useEffect(() => {
    if (!open || !editable) return
    const onKey = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement | null)?.closest?.('input, textarea')
      if (typing) return
      const cmd = e.metaKey || e.ctrlKey
      const sel = selectionRef.current
      const k = e.key.toLowerCase()
      if (sel && cmd && k === 'c') copySelection()
      else if (sel && cmd && k === 'x') (copySelection(), deleteSelection())
      else if (sel && cmd && k === 'd') addCopies(selectedStrokes(), 24, 24)
      else if (sel && !cmd && (e.key === 'Backspace' || e.key === 'Delete')) deleteSelection()
      else if (cmd && k === 'v' && toolState.get().tool === 'lasso' && inkClipboard.get().strokes.length) pasteInk()
      else return
      e.preventDefault()
      e.stopPropagation()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  })

  useEffect(() => {
    if (!selection) return
    window.dispatchEvent(new CustomEvent('nodaro:ink-selection', { detail: { drawingId, count: selection.ids.size } }))
    return () => {
      window.dispatchEvent(new CustomEvent('nodaro:ink-selection', { detail: { drawingId, count: 0 } }))
    }
  }, [selection, drawingId])

  // Resize handle: drag to make the drawing taller or shorter. Pointer
  // capture keeps the drag going (finger, mouse or Pencil) even when the
  // pointer leaves the handle.
  const onResizeDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault()
    e.stopPropagation()
    const handle = e.currentTarget
    const id = e.pointerId
    handle.setPointerCapture(id)
    handle.classList.add('dragging')
    const startY = e.clientY
    const startH = getDrawingHeight(doc, drawingId)
    const ink = unionBounds(strokes.toArray())
    const minH = Math.max(150, (ink?.y ?? 0) + (ink?.h ?? 0) + 20)
    const heightAt = (y: number) => Math.min(MAX_HEIGHT, Math.max(minH, startH + (y - startY) / scale))
    let last = startY
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== id) return
      last = ev.clientY
      setHeight(heightAt(last))
    }
    const end = (ev: PointerEvent) => {
      if (ev.pointerId !== id) return
      handle.removeEventListener('pointermove', move)
      handle.removeEventListener('pointerup', end)
      handle.removeEventListener('pointercancel', end)
      handle.classList.remove('dragging')
      if (ev.type === 'pointerup') last = ev.clientY
      getDrawingMeta(doc).set(drawingId, { height: Math.round(heightAt(last)) })
    }
    handle.addEventListener('pointermove', move)
    handle.addEventListener('pointerup', end)
    handle.addEventListener('pointercancel', end)
  }

  const replaying = useReplay((r) => Boolean(r.attachmentId))
  const paper = useSettings((s) => s.drawingPaper ?? 'dots')
  const layer = { width: '100%', top: win.top, height: win.h, bottom: 'auto' }
  // fingers draw only in an open drawing (and only with "draw with finger"); otherwise they scroll
  const touchAction = settings.get().fingerDrawing && open ? 'none' : overlay?.pan ? 'pan-x pan-y' : 'pan-y pinch-zoom'

  return (
    <>
    {/* the drawing's buttons sit above it, so they never cover the ink */}
    {editable && footer && !overlay && <div className="drawing-header">{footer}</div>}
    <div
      ref={wrapRef}
      className={`drawing-canvas${overlay ? ' overlay' : ` paper-${paper}`}${open ? (overlay ? ' open' : ' paper-open') : ''}${replaying ? ' replay' : ''}`}
      style={overlay ? undefined : ({ height: cssHeight || 200, '--paper-step': `${PAPER_STEP * (scale || 1)}px` } as React.CSSProperties)}
    >
      <canvas ref={baseRef} className="ink-layer" style={layer} />
      <canvas ref={liveRef} className="ink-layer" style={layer} />
      <div
        ref={inputRef}
        className={`ink-layer ink-input tool-${tool}`}
        style={{ touchAction }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={finish}
        onPointerCancel={finish}
        onClick={onClick}
        onContextMenu={onContextMenu}
      />
      {held && selection && (
        <InkHoldMenu
          doc={doc}
          drawingId={drawingId}
          held={held}
          bounds={selection.bounds}
          scale={scale}
          choosing={sliding}
          onPick={pickWords}
          onGrab={grabEnd}
          onDrag={slideTo}
          onDrop={(e) => slide.current?.id === e.pointerId && endSlide()}
          onMove={editable ? startMove : null}
          // (writing on a picture has no text of its own below it)
          onConvert={editable && !overlay && convert ? convertSelection : null}
          onClose={closeHeld}
        />
      )}
      {highlights && <WordHighlights rects={highlights.rects} current={highlights.current} scale={scale} />}
    </div>
    {editable && footer && !overlay && (
      <div className="drawing-footer">
        <div
          className="drawing-resize-bar"
          onPointerDown={onResizeDown}
          title="Drag to make the drawing taller or shorter"
          aria-label="Resize drawing"
          role="separator"
        >
          <span className="resize-grip" aria-hidden="true" />
        </div>
      </div>
    )}
    </>
  )
}

/** Spacing of the paper's dots, lines or squares, in drawing units: it scales with the ink, so writing stays on its lines on every screen. */
const PAPER_STEP = 32

/** A stroke that barely moved (under ~6 screen pixels across): a tap, not writing. */
function isTap(s: Stroke, scale: number): boolean {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  for (let i = 0; i < s.pts.length; i += 3) {
    minX = Math.min(minX, s.pts[i])
    maxX = Math.max(maxX, s.pts[i])
    minY = Math.min(minY, s.pts[i + 1])
    maxY = Math.max(maxY, s.pts[i + 1])
  }
  return Math.max(maxX - minX, maxY - minY) * scale < 6
}
