import { getStroke, type StrokeOptions } from 'perfect-freehand'
import { pixelPath } from './pixels'
import type { Stroke, Tool } from './schema'
import { apart, bend, exactOutline } from './exactInk'
import { lightLanding, realEnds, steadyInk } from './smoothInk'
import { angleAt, flatPath, grainOpacity, grainsOf, grainTile, grainy, isFlat, isShaded, shadedPieces, sidesOf, sideWidth, unwound } from './tilt'

/**
 * Shared ink rendering. The web canvas and the server (which rasterises
 * drawings for handwriting recognition) both turn strokes into the same
 * filled outline paths, so what the AI reads matches what you see.
 */

export interface ToolStyle {
  sizeMul: number
  thinning: number
  opacity: number
  simulatePressure: boolean
}

// Like Apple Notes' pen: pressure changes the width gently (strong thinning
// makes ink blobby and uneven), and light pressure still leaves a full line.
export const TOOL_STYLES: Record<Tool, ToolStyle> = {
  pen: { sizeMul: 1, thinning: 0.38, opacity: 1, simulatePressure: false },
  pencil: { sizeMul: 0.8, thinning: 0.5, opacity: 0.8, simulatePressure: false },
  marker: { sizeMul: 2.2, thinning: 0.15, opacity: 1, simulatePressure: false },
  highlighter: { sizeMul: 5, thinning: 0, opacity: 0.35, simulatePressure: false },
}

const styleOf = (s: Stroke): ToolStyle => TOOL_STYLES[s.tool as Tool] ?? TOOL_STYLES.pen

/** Pen pressure sensitivity presets (Settings › Pencil), stored on each stroke as `pr`. */
export const PEN_PRESSURE = { off: 0, light: 0.5, normal: 1, strong: 1.6 } as const
export type PenPressure = keyof typeof PEN_PRESSURE

// How strongly each tool follows pressure (a marker stays fairly even).
const PRESSURE_GAIN: Record<Tool, number> = { pen: 1, pencil: 1.15, marker: 0.4, highlighter: 0 }

// Width at the Pencil's usual writing pressure (≈0.3) matches the original
// look, so changing the sensitivity doesn't make all ink thicker or thinner.
const BASE_WIDTH = 0.623
const TYPICAL = Math.sqrt(0.3)

/**
 * Stroke radius ÷ size for a pressure (0–1) at sensitivity `k`. A square-root
 * curve, because the Pencil reports most writing between 0.1 and 0.5: light
 * strokes get visibly thinner and firm ones fuller, like ink from a real pen.
 * k = 0.5 is about the original response; k = 1 is about 3× from light to firm.
 */
export function pressureWidth(p: number, k: number): number {
  const m = 1 + 1.6 * k * (Math.sqrt(Math.min(1, Math.max(0, p))) - TYPICAL)
  return BASE_WIDTH * Math.min(2.2, Math.max(0.3, m))
}

// How far apart the outline's points may be: wider leaves flat sides in curves.
const OUTLINE_SMOOTHING = 0.3

/** `live`: it's still being drawn, so a short one is the start of a line rather than a dot. `rest`: a later part of a line, which began before it. */
export type OutlineOptions = Partial<ToolStyle> & { size?: number; live?: boolean; rest?: boolean }

/** A dot is a little bigger than the line is wide, and never as faint as the lightest touch. */
const DOT = 1.25
const DOT_PRESSURE = 0.3

export function strokeOutline(s: Stroke, override?: OutlineOptions): number[][] {
  // (a thinning of its own: for handwriting recognition, which reads steadier ink better)
  if (!s.smooth && override?.thinning === undefined) return exactInk(s, override)
  const style = { ...styleOf(s), ...(override ?? {}) }
  const raw: number[][] = []
  // Mouse / touch input reports a constant pressure; let perfect-freehand
  // simulate pressure from velocity in that case so lines still look natural.
  let constant = true
  for (let i = 0; i < s.pts.length; i += 3) {
    raw.push([s.pts[i], s.pts[i + 1], s.pts[i + 2]])
    if (i > 0 && s.pts[i + 2] !== s.pts[2]) constant = false
  }
  const size = override?.size ?? s.size * style.sizeMul
  // (by the pen's own size, so ink is read as the same shape it is shown in)
  const pts = steadyInk(raw, s.size)
  // (those report 0.5; anything else that stays the same is a Pencil's, in its first moments)
  const pen = s.pr !== undefined && s.pts[2] !== 0.5
  const simulate = style.simulatePressure || (constant && !pen && s.tool !== 'highlighter')
  if (s.pr !== undefined && style.thinning > 0 && override?.thinning === undefined) {
    const k = s.pr * (PRESSURE_GAIN[s.tool as Tool] ?? 1)
    const dot = tapped(pts, s.size, override?.live)
    if (dot) {
      const p = override?.live ? dot[2] : Math.max(DOT_PRESSURE, dot[2])
      // (a mouse or finger's line starts at this width)
      const r = size * (simulate ? Math.SQRT1_2 : pressureWidth(p, k)) * (override?.live ? 1 : DOT)
      return circle(dot[0], dot[1], r)
    }
  }
  // Real pen pressure with a chosen sensitivity: map pressure to width
  // ourselves (thinning 1 hands the raw pressure to the easing function).
  if (s.pr !== undefined && !simulate && style.thinning > 0 && override?.thinning === undefined) {
    const k = s.pr * (PRESSURE_GAIN[s.tool as Tool] ?? 1)
    return outline(pts.length === 2 ? between(pts[0], pts[1]) : pts, {
      size,
      thinning: 1,
      easing: (p: number) => pressureWidth(p, k),
      smoothing: OUTLINE_SMOOTHING,
      streamline: 0.5,
      simulatePressure: false,
      last: true,
      start: { cap: true },
      end: { cap: true },
    })
  }
  return outline(pts, {
    size,
    thinning: style.thinning,
    // lifts light pressure (the Pencil's first and last samples are very light)
    easing: (t: number) => Math.sin((t * Math.PI) / 2),
    smoothing: OUTLINE_SMOOTHING,
    streamline: 0.5,
    simulatePressure: simulate,
    last: true,
    start: { cap: true },
    end: { cap: true },
  })
}

/** Every point where it was written, as wide as it was pressed there. */
function exactInk(s: Stroke, opts?: OutlineOptions): number[][] {
  return exactOutline(exactPoints(s, opts))
}

/** Its points as [x, y, radius, which point it is, pressure]. */
function exactPoints(s: Stroke, { size, live, rest }: OutlineOptions = {}): number[][] {
  const { sizeMul, thinning } = styleOf(s)
  const wide = size ?? s.size * sizeMul
  let pts: number[][] = []
  let even = true
  for (let i = 0; i < s.pts.length; i += 3) {
    pts.push([s.pts[i], s.pts[i + 1], s.pts[i + 2], i / 3])
    if (s.pts[i + 2] !== 0.5) even = false
  }
  // (a finger or a mouse presses the same everywhere, and says 0.5: as wide as a Pencil's usual line)
  if (even || !thinning) return pts.map(([x, y, p, i]) => [x, y, wide * (thinning ? BASE_WIDTH : 0.5), i, p])
  // (of a mere tap, often only the lightest first touch was saved)
  if (pts.length === 1 && !live) pts[0][2] = Math.max(DOT_PRESSURE, pts[0][2])
  const k = (s.pr ?? 0) * (PRESSURE_GAIN[s.tool as Tool] ?? 1)
  const radius = s.pr === undefined ? (p: number) => Math.sin(((0.5 - thinning * (0.5 - p)) * Math.PI) / 2) : (p: number) => pressureWidth(p, k)
  // (only ink that was smoothed gets here when smoothing is on: a leaning pencil's or a flat tip's)
  if (s.smooth) pts = steadyInk(pts, s.size)
  else pts = rest ? realEnds(pts) : lightLanding(realEnds(pts), s.size)
  return pts.map(([x, y, p, i]) => [x, y, wide * radius(p), i, p])
}

/** The middle of a stroke that hardly went anywhere (while it's drawn: that has only one point), else null. */
function tapped(pts: number[][], size: number, live = false): number[] | null {
  if (pts.length === 1) return pts[0]
  if (live) return null
  const [xs, ys] = [pts.map((p) => p[0]), pts.map((p) => p[1])]
  const span = (v: number[]) => v.reduce((a, b) => Math.max(a, b)) - v.reduce((a, b) => Math.min(a, b))
  if (Math.hypot(span(xs), span(ys)) > size * 0.4) return null
  const mean = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length
  return [mean(xs), mean(ys), pts.reduce((a, p) => Math.max(a, p[2]), 0)]
}

function circle(x: number, y: number, r: number): number[][] {
  return Array.from({ length: 16 }, (_, i) => [x + r * Math.cos((i * Math.PI) / 8), y + r * Math.sin((i * Math.PI) / 8)])
}

/**
 * perfect-freehand leaves out what's within 3 units of the end. Of a shorter stroke that's everything, and
 * its start was then rounded with a circle as wide as the stroke is long: a blob, there for a moment
 * whenever a line began. Those are worked out enlarged.
 */
const ROOM = 8
function outline(pts: number[][], options: StrokeOptions & { size: number }): number[][] {
  let long = 0
  for (let i = 1; i < pts.length && long < ROOM; i++) long += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1])
  if (!long || long >= ROOM) return getStroke(pts, options)
  const k = ROOM / long
  return getStroke(pts.map(([x, y, p]) => [x * k, y * k, p]), { ...options, size: options.size * k }).map(([x, y]) => [x / k, y / k])
}

/** Two points as five. (perfect-freehand does this itself, but forgets the pressure: a thick start to a light line.) */
function between(a: number[], b: number[]): number[][] {
  return [0, 0.25, 0.5, 0.75, 1].map((t) => a.map((v, i) => v + (b[i] - v) * t))
}

/** A part of a stroke to be painted: all of it, unless a pencil leaned. */
export interface InkPart {
  d: string
  opacity: number
  /** show only this layer of the paper's grain (grainTile); unset: solid */
  grain?: number
}

/** What to paint for a stroke, one after the other. */
export function strokeParts(s: Stroke, override?: OutlineOptions): InkPart[] {
  if (!isShaded(s)) {
    const d = strokePath(s, override)
    return d ? [{ d, opacity: strokeOpacity(s) }] : []
  }
  // (with "Pen pressure" off, pressing harder isn't darker either)
  const heed = Math.min(1, s.pr ?? 1)
  const sides = sidesOf(s.tilt!)
  const grain = grainy(sides)
  const pts = exactPoints(s, override).map(([x, y, r, i, p]) => {
    const at = Math.min(i, sides.length - 1)
    return [x, y, r * sideWidth(sides[at]), sides[at], grain[at] ? grainsOf(sides[at], 0.3 + (p - 0.3) * heed, s.shade) : 0]
  })
  // (all that's solid as one path: where its pieces meet it isn't darker)
  let solid = ''
  const parts: InkPart[] = []
  for (const { pts: piece, grain } of shadedPieces(pts)) {
    const d = polygon(exactOutline(piece.map(([x, y, r]) => [x, y, r])))
    if (grain === undefined) solid += d
    else parts.push({ d, opacity: grainOpacity(s.shade), grain })
  }
  return solid ? [{ d: solid, opacity: strokeOpacity(s) }, ...parts] : parts
}

/**
 * A stroke in SVG. `color`: one that's safe there. `seen`: the grain that's in the picture already (give the
 * same set for all its strokes), as each is only needed once.
 */
export function strokeSvg(s: Stroke, color = strokeColor(s.color), seen = new Set<string>()): string {
  let defs = ''
  const paths = strokeParts(s)
    .map(({ d, opacity, grain }) => {
      let fill = color
      if (grain !== undefined) {
        const id = `grain-${grain}-${color.replace(/[^0-9a-zA-Z]/g, '')}`
        if (!seen.has(id)) {
          seen.add(id)
          const { size, d } = grainTile(grain)
          defs += `<pattern id="${id}" width="${size}" height="${size}" patternUnits="userSpaceOnUse"><path transform="scale(.1)" d="${d}" fill="${color}"/></pattern>`
        }
        fill = `url(#${id})`
      }
      return `<path d="${d}" fill="${fill}"${opacity < 1 ? ` fill-opacity="${opacity}"` : ''}/>`
    })
    .join('')
  return (defs && `<defs>${defs}</defs>`) + paths
}

const polygon = (pts: number[][]) => `M${pts.map(([x, y]) => `${x.toFixed(2)},${y.toFixed(2)}`).join('L')}Z`

/** SVG path data for a stroke outline: the line of a pencil's point, however it leaned (strokeParts has its shading). */
export function strokePath(s: Stroke, override?: OutlineOptions): string {
  if (s.tool === 'pixel') return pixelPath(s)
  if (isFlat(s) && s.pts.length && override?.thinning === undefined) {
    const pts = exactPoints(s, override)
    const roll = unwound(pts.map((p) => angleAt(s.roll, p[3])))
    return flatPath(bend(apart(pts.map(([x, y, r], i) => [x, y, r, roll[i]]))))
  }
  const pts = strokeOutline(s, override)
  if (!pts.length) return ''
  if (!s.smooth && override?.thinning === undefined) return polygon(pts)
  const avg = (a: number, b: number) => ((a + b) / 2).toFixed(2)
  let d = `M${pts[0][0].toFixed(2)},${pts[0][1].toFixed(2)} Q`
  for (let i = 0; i < pts.length; i++) {
    const [x0, y0] = pts[i]
    const [x1, y1] = pts[(i + 1) % pts.length]
    d += `${x0.toFixed(2)},${y0.toFixed(2)} ${avg(x0, x1)},${avg(y0, y1)} `
  }
  return d + 'Z'
}

export function strokeOpacity(s: Stroke): number {
  return styleOf(s).opacity
}

/**
 * Render a whole drawing to a standalone SVG string (white background).
 *
 * `recognition` renders for handwriting recognition rather than display:
 * highlighter is left out, all ink is near-black (pale colours vanish on
 * white), and lines are evenly thick with a minimum width of ~3 output pixels
 * so light Apple Pencil pressure stays readable.
 */
export function drawingToSvg(
  strokes: Stroke[],
  width: number,
  height: number,
  scale = 1,
  opts: { recognition?: boolean } = {},
): string {
  const seen = new Set<string>()
  const paths = strokes
    .filter((s) => !opts.recognition || s.tool !== 'highlighter')
    .map((s) => {
      if (opts.recognition) {
        const d = strokePath(s, recognitionStyle(s, scale))
        return d ? `<path d="${d}" fill="#111111"/>` : ''
      }
      return strokeSvg(s, undefined, seen)
    })
    .join('')
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.round(width * scale)}" height="${Math.round(height * scale)}" viewBox="0 0 ${width} ${height}">` +
    `<rect width="${width}" height="${height}" fill="#ffffff"/>${paths}</svg>`
  )
}

/** A colour that's safe to put in SVG (black when it isn't one). */
export function strokeColor(v: string) {
  return /^#[0-9a-fA-F]{3,8}$|^[a-z]+$/.test(v) ? v : '#000000'
}

/**
 * How a stroke is drawn for handwriting recognition (server and on-device):
 * evenly thick, at least ~3 output pixels wide, so light pencil pressure
 * stays legible.
 */
export function recognitionStyle(s: Stroke, scale: number): Partial<ToolStyle> & { size: number } {
  return { thinning: 0.15, simulatePressure: false, size: Math.max(s.size * 1.2, 3 / scale) }
}

/** A short fingerprint of a drawing's strokes (same value on every device and the server). */
export function inkHash(strokes: { id: string }[]): string {
  let h = 0x811c9dc5
  for (const s of strokes) {
    for (let i = 0; i < s.id.length; i++) {
      h ^= s.id.charCodeAt(i)
      h = Math.imul(h, 0x01000193)
    }
    h ^= 44 // ","
    h = Math.imul(h, 0x01000193)
  }
  return `${strokes.length}-${(h >>> 0).toString(36)}`
}

/** Key in a note's transcripts map recording who recognised a drawing, e.g. "device:<inkHash>". */
export const transcriptSourceKey = (drawingId: string) => `${drawingId}#src`
