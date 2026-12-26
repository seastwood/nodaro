/**
 * Ink exactly as it was written
 * =============================
 *
 * The outline of a line that goes through every point the pen reported, as wide at each as it was pressed
 * there. Nothing is averaged, moved or left out. Between two points far apart (a quick stroke) it bends the
 * way the stroke was going, instead of showing a corner at each point.
 */

type Pt = number[] // [x, y, radius]

/** how far the outline may be from a true curve, in drawing units (it can be zoomed in on) */
const FINE = 0.03
/** a turn sharper than this is a corner, with straight lines to it */
const CORNER = Math.cos((60 * Math.PI) / 180)

/** One closed polygon, to be filled with the nonzero rule (it may overlap itself). */
export function exactOutline(input: Pt[]): number[][] {
  const pts = bend(apart(input))
  const n = pts.length
  if (!n) return []
  if (n === 1) return arc(pts[0], 0, Math.PI * 2)

  // the way each piece goes, and how long it is
  const angle: number[] = []
  const long: number[] = []
  for (let i = 0; i < n - 1; i++) {
    const [dx, dy] = [pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]]
    angle.push(Math.atan2(dy, dx))
    long.push(Math.hypot(dx, dy))
  }

  // Pressed much harder at a point than just beside it, the round nib sticks out there: all of it, then.
  const nib = (i: number) => (pts[i][2] - (pts[i - 1]?.[2] ?? Infinity) > long[i - 1] / 4 || pts[i][2] - (pts[i + 1]?.[2] ?? Infinity) > long[i] / 4 ? Math.PI * 2 : 0)

  const side = Math.PI / 2
  const one: number[][] = []
  const other: number[][] = []
  for (let i = 1; i < n - 1; i++) {
    const p = pts[i]
    const [a, turn] = [angle[i - 1], turned(angle[i - 1], angle[i])]
    const half = Math.abs(turn) / 2
    if (nib(i)) one.push(...arc(p, a - side, Math.PI * 2))
    // hardly a turn: one point on either side will do
    if (p[2] * (1 - Math.cos(half)) < FINE / 2 && p[2] * Math.tan(half) < Math.min(long[i - 1], long[i]) / 2) {
      one.push(on(p, a + turn / 2 - side))
      other.push(on(p, a + turn / 2 + side))
      continue
    }
    // Round on the outside. On the inside by way of the point itself: then every part of the
    // polygon goes round the same way, and none cancels another where they overlap.
    const round = (from: number) => arc(p, from, turn)
    const inner = (from: number) => [on(p, from), [p[0], p[1]], on(p, from + turn)]
    one.push(...(turn > 0 ? round(a - side) : inner(a - side)))
    other.push(...(turn > 0 ? inner(a + side) : round(a + side)))
  }
  return [...arc(pts[0], angle[0] + side, Math.PI + nib(0)), ...one, ...arc(pts[n - 1], angle[n - 2] - side, Math.PI + nib(n - 1)), ...other.reverse()]
}

const on = ([x, y, r]: Pt, angle: number) => [x + r * Math.cos(angle), y + r * Math.sin(angle)]

function arc(p: Pt, from: number, turn: number): number[][] {
  const step = p[2] > FINE ? 2 * Math.acos(1 - FINE / p[2]) : Math.PI / 2
  const n = Math.max(1, Math.ceil(Math.abs(turn) / Math.min(step, Math.PI / 4)))
  return Array.from({ length: n + 1 }, (_, i) => on(p, from + (turn * i) / n))
}

/** from one direction to another, the short way round */
function turned(a: number, b: number) {
  const d = b - a
  return d > Math.PI ? d - Math.PI * 2 : d <= -Math.PI ? d + Math.PI * 2 : d
}

/** Points on the very same spot as one, pressed as hard as the hardest. */
export function apart(pts: Pt[]): Pt[] {
  const out: Pt[] = []
  for (const p of pts) {
    const last = out[out.length - 1]
    if (last && Math.abs(last[0] - p[0]) + Math.abs(last[1] - p[1]) < 1e-3) last[2] = Math.max(last[2], p[2])
    else out.push(p.slice())
  }
  return out
}

/** More points in between where the line bends and its points are far apart. Those there are stay. (Whatever else a point has changes evenly.) */
export function bend(pts: Pt[]): Pt[] {
  const n = pts.length
  if (n < 3) return pts
  const way = (i: number) => {
    const [dx, dy] = [pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]]
    const len = Math.hypot(dx, dy)
    return [dx / len, dy / len, len]
  }
  const ways = Array.from({ length: n - 1 }, (_, i) => way(i))
  // the way the line goes at a point: in between those of its two pieces, most like the shorter one's
  const at = (i: number): number[] | null => {
    const [a, b] = [ways[i - 1], ways[i]]
    if (!a || !b || a[0] * b[0] + a[1] * b[1] < CORNER) return null
    const [x, y] = [a[0] * b[2] + b[0] * a[2], a[1] * b[2] + b[1] * a[2]]
    const len = Math.hypot(x, y)
    return [x / len, y / len]
  }
  const out = [pts[0]]
  let from = at(0)
  for (let i = 0; i < n - 1; i++) {
    const to = at(i + 1)
    const [p, q, w] = [pts[i], pts[i + 1], ways[i]]
    const [s, e] = [from ?? w, to ?? w]
    // how far the curve is from the straight line, at most (about)
    const off = (w[2] * (Math.hypot(s[0] - w[0], s[1] - w[1]) + Math.hypot(e[0] - w[0], e[1] - w[1]))) / 8
    const parts = Math.min(24, Math.ceil(Math.sqrt(off / FINE)))
    for (let k = 1; k < parts; k++) {
      const t = k / parts
      const [t2, t3] = [t * t, t * t * t]
      const [h1, h2, h3, h4] = [2 * t3 - 3 * t2 + 1, (t3 - 2 * t2 + t) * w[2], 3 * t2 - 2 * t3, (t3 - t2) * w[2]]
      out.push([h1 * p[0] + h2 * s[0] + h3 * q[0] + h4 * e[0], h1 * p[1] + h2 * s[1] + h3 * q[1] + h4 * e[1], ...p.slice(2).map((v, j) => v + (q[j + 2] - v) * t)])
    }
    out.push(q)
    from = to
  }
  return out
}
