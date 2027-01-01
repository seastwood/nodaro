import type { Stroke } from './schema'

/**
 * Pens held at an angle, and rolled
 * =================================
 *
 * - A pencil leaned over draws with the side of its lead: wider, lighter, and catching only the tooth of
 *   the paper. How light is how many layers of grain are laid over each other (grainTile).
 * - A marker or highlighter has a flat tip that turns as the Pencil is rolled (Apple Pencil Pro).
 *
 * What the pen reported is saved beside the points (`Stroke.tilt`, `Stroke.roll`). Ink without it is drawn
 * as it always was.
 */

/** leaning less than this (degrees from upright) is just writing */
export const LEAN_FROM = 50
/** and from here on the lead lies flat */
const LEAN_TO = 75
/** how many times as wide the line of a lead lying flat is */
const FLAT = 6

/** how much of the lead's side is on the paper: 0 (its point) to 1 */
export const sideOf = (lean: number) => Math.min(1, Math.max(0, ((lean || 0) - LEAN_FROM) / (LEAN_TO - LEAN_FROM)))
export const sideWidth = (side: number) => 1 + (FLAT - 1) * side

/**
 * How much of the side is used at each point, evened out over a few: the angle is told in whole degrees, and a
 * hand near where shading begins would go in and out of it all the time. (Only the angle: no point moves.)
 */
export function sidesOf(tilt: number[]): number[] {
  const sum = [0]
  for (const a of tilt) sum.push(sum[sum.length - 1] + a)
  return tilt.map((_, i) => {
    const [from, to] = [Math.max(0, i - EVEN), Math.min(tilt.length, i + EVEN + 1)]
    return sideOf((sum[to] - sum[from]) / (to - from))
  })
}
const EVEN = 8

/** Which points show grain: from leaning clearly until it's back to writing. */
export function grainy(sides: number[]): boolean[] {
  let on = false
  return sides.map((side) => (on = side > (on ? 0 : 0.12)))
}

/** a point's angle. (Points put on at the end, ahead of the pen, are held as the last one that was reported.) */
export const angleAt = (angles: number[] | undefined, i: number) => angles?.[Math.min(i, angles.length - 1)] ?? 0

/** Is any of it drawn with the side of the lead? */
export const isShaded = (s: Stroke) => s.tool === 'pencil' && Boolean(s.tilt?.some((a) => a > LEAN_FROM))
/** Is it drawn with a flat tip? */
export const isFlat = (s: Stroke) => (s.tool === 'marker' || s.tool === 'highlighter') && Boolean(s.roll?.length)

/** How many layers of grain there can be. */
export const GRAINS = 6
/** How dark a leaning pencil shades unless you choose otherwise (`Stroke.shade`, 0 to 1). */
export const SHADE = 0.5
/** How much of what's under it a speck covers. */
export const grainOpacity = (shade?: number) => (shade === undefined ? 0.4 : 0.25 + 0.55 * shade)
/** How many layers a pencil leaves, by how much it lies on its side, how hard it's pressed and how dark it's to shade. */
export function grainsOf(side: number, pressure: number, shade?: number): number {
  // (the darker, the less it fades as it leans; some is left, so pressing always shows)
  const fades = shade === undefined ? 1 : 1.2 - shade * 0.95
  return Math.min(GRAINS, Math.max(2, Math.ceil((1 - side * fades * (0.75 - 0.6 * (pressure - 0.3))) * GRAINS)))
}

/** each layer repeats after a way of its own, so together they hardly do */
const TILES = [37, 31, 35, 29, 33, 27]
const tiles: { size: number; d: string }[] = []

/** The specks of a layer of grain: a square that repeats, `size` drawing units wide; its path is in tenths of them (short, as it goes into SVGs). The same on every device. */
export function grainTile(layer: number): { size: number; d: string } {
  if (tiles[layer]) return tiles[layer]
  const size = TILES[layer]
  let seed = 7919 * (layer + 1)
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  let d = ''
  for (let n = Math.round(size * size * 0.8); n > 0; n--) {
    const [x, y, turn] = [rand() * size, rand() * size, rand() * 6.3]
    const corners = [0, 1, 2, 3, 4].map((k) => {
      const [a, r] = [turn + k * 1.2566, 0.3 + rand() * 0.42]
      return [Math.cos(a) * r, Math.sin(a) * r]
    })
    // (over an edge: it goes on at the other side)
    const over = (v: number) => (v < 0.8 ? [0, size] : v > size - 0.8 ? [0, -size] : [0])
    const at = corners.map((c) => c.map((v) => Math.round(v * 10)))
    const shape = at.slice(1).map(([a, b], k) => `${a - at[k][0]},${b - at[k][1]}`).join(' ')
    for (const dx of over(x)) for (const dy of over(y)) d += `M${Math.round((x + dx) * 10) + at[0][0]},${Math.round((y + dy) * 10) + at[0][1]}l${shape}z`
  }
  return (tiles[layer] = { size, d })
}

/** [x, y, radius, side, layers of grain (0: the point of the lead, solid)] */
type Lead = number[]

/**
 * What a leaning pencil draws, in pieces: `grain` unset is solid, else the layer of grain it shows. A piece
 * ends where the hand turns back, so going to and fro gets darker, as it does on paper.
 */
export function shadedPieces(input: Lead[]): { pts: number[][]; grain?: number }[] {
  const out: { pts: number[][]; grain?: number }[] = []
  // the point of the lead: as far as it goes, up to where it leans
  for (const pts of runs(input, (p) => !p[4])) out.push({ pts })
  // (one point more to either side, so there's no gap)
  const leans = (i: number) => Boolean(input[i]?.[4])
  let part: Lead[] = []
  const flush = () => {
    if (part.length) for (const pass of passes(thin(part))) for (let grain = 0; grain < GRAINS; grain++) for (const pts of runs(pass, (p) => p[4] > grain)) out.push({ pts: pts.map((p) => [p[0], p[1], p[2] * narrower(grain, p[3])]), grain })
    part = []
  }
  input.forEach((p, i) => {
    if (leans(i)) part.push(p)
    else if (leans(i - 1) || leans(i + 1)) {
      part.push([p[0], p[1], p[2], p[3], GRAINS])
      if (!leans(i + 1)) flush()
    } else flush()
  })
  flush()
  return out
}

/** Each layer is a little narrower than the one under it: the side of a lead fades out towards its edges. */
const narrower = (grain: number, side: number) => 1 - 0.13 * grain * Math.min(1, side * 2)

/** The stretches of points that are like this. */
function runs(pts: Lead[], like: (p: Lead) => boolean): Lead[][] {
  const out: Lead[][] = []
  let on = false
  for (const p of pts) {
    const is = like(p)
    if (is && !on) out.push([])
    if (is) out[out.length - 1].push(p)
    on = is
  }
  return out
}

/** Points much nearer to each other than the line is wide add nothing to it but work. */
function thin(pts: Lead[]): Lead[] {
  let last = pts[0]
  return pts.filter((p, i) => {
    if (i && i < pts.length - 1 && p[4] === last[4] && Math.hypot(p[0] - last[0], p[1] - last[1]) < p[2] * 0.12) return false
    last = p
    return true
  })
}

/** Cut where the hand goes back the way it came. */
function passes(pts: Lead[]): Lead[][] {
  const out: Lead[][] = []
  let from = 0
  let back = 0
  const way = (i: number) => [pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]]
  let long = 0
  for (let i = 1; i < pts.length; i++) {
    const [x, y] = way(i)
    long += Math.hypot(x, y)
    // the way it went a little earlier: about as long ago as the line is wide
    while (back + 1 < i && long - Math.hypot(...way(back + 1)) > pts[i][2] * 2) long -= Math.hypot(...way(++back))
    if (back + 1 >= i) continue
    const [u, v] = way(back + 1)
    if (x * u + y * v < -0.5 * Math.hypot(x, y) * Math.hypot(u, v)) {
      out.push(pts.slice(from, i))
      from = back = i - 1
      long = Math.hypot(x, y)
    }
  }
  out.push(pts.slice(from))
  return out
}

/** how thick a flat tip is, of how long it is */
const THICK = 0.22

/** Path data of a line drawn with a flat tip: [x, y, half the tip's length, roll in degrees]. Everything the tip passed over. */
export function flatPath(pts: number[][]): string {
  const tips = pts.map(([x, y, r, roll]) => {
    // (not rolled, it stands upright: a line across the page is as wide as it gets)
    const a = ((roll + 90) * Math.PI) / 180
    const [ax, ay] = [Math.cos(a) * r, Math.sin(a) * r]
    const [bx, by] = [-ay * THICK, ax * THICK]
    return [[x + ax + bx, y + ay + by], [x - ax + bx, y - ay + by], [x - ax - bx, y - ay - by], [x + ax - bx, y + ay - by]]
  })
  const shape = (c: number[][]) => `M${around(c).map(([x, y]) => `${x.toFixed(2)},${y.toFixed(2)}`).join('L')}Z`
  if (tips.length === 1) return shape(tips[0])
  return tips.slice(1).map((t, i) => shape([...tips[i], ...t])).join('')
}

/** The outline round some points, always the same way about (so pieces that overlap never cancel each other). */
function around(points: number[][]): number[][] {
  const p = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1])
  const half = (list: number[][]) => {
    const h: number[][] = []
    for (const c of list) {
      while (h.length > 1) {
        const [a, b] = [h[h.length - 2], h[h.length - 1]]
        if ((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]) > 0) break
        h.pop()
      }
      h.push(c)
    }
    return h.slice(0, -1)
  }
  return [...half(p), ...half(p.reverse())]
}

/** Angles that go on where the last one was, not from 359° back to 0. A flat tip looks the same turned half round. */
export function unwound(angles: number[]): number[] {
  const out: number[] = []
  for (const a of angles) {
    const last = out[out.length - 1] ?? a
    out.push(a + Math.round((last - a) / 180) * 180)
  }
  return out
}
