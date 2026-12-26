/**
 * Steadier ink
 * ============
 *
 * The Pencil reports up to 240 points a second, each a little off, and a
 * pressure that flickers. Drawn as they are, slow strokes get small bumps
 * along the line and ticks at the ends. This evens out both when ink is drawn;
 * what is saved stays as it was written. Only for ink written with smoothing on
 * (`Stroke.smooth`) and for handwriting recognition: other ink is drawn exactly
 * as written (exactInk.ts).
 */

type Pt = number[] // [x, y, pressure]

/** a turn sharper than this is a corner, and stays one */
const CORNER = Math.cos((60 * Math.PI) / 180)

/**
 * At most this many points are looked at to either side. Written ink never
 * needs as many; without a limit, thousands of points on one spot (shrunk or
 * imported ink) would take minutes to draw.
 */
const NEAR = 60

/** `size` is the pen's size: shakes much smaller than the line is wide are evened out. */
export function steadyInk(input: Pt[], size: number): Pt[] {
  const pts = trimHooks(realEnds(input), size)
  const n = pts.length
  if (n < 4) return pts

  // how far along the stroke each point is
  const at = [0]
  for (let i = 1; i < n; i++) at.push(at[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]))

  const reach = Math.min(2, Math.max(0.6, size * 0.6))
  const out = pts.map((p) => p.slice())
  // the very ends, where the pen lands and lifts: onto the line they are part of
  for (const end of [0, n - 1]) settle(pts, at, end, reach * 2)
  for (const end of [0, n - 1]) out[end] = pts[end].slice()
  const ends = [0, ...corners(pts, at, reach * 1.5), n - 1]
  // each piece between two corners by itself, so that the corners stay put
  for (let k = 1; k < ends.length; k++) smooth(pts, at, out, ends[k - 1], ends[k], reach)
  // pressure changes slowly in a real hand: evened out over a longer way
  evenPressure(pts, at, out, reach * 2)
  if (at[n - 1] > size * LONG) lightEnds(out, size)
  return out
}

/** Only a stroke this many times longer than its line is wide has ends to tidy. */
const LONG = 4

/**
 * The pen often slips back a little as it lands or lifts. Shorter than the line is wide, that isn't
 * seen as a hook but as a dot at the end of the stroke: it's left out.
 */
function trimHooks(pts: Pt[], size: number): Pt[] {
  let long = 0
  for (let i = 1; i < pts.length && long <= size * LONG; i++) long += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1])
  if (long <= size * LONG) return pts
  return pts.slice(hook(pts, 0, size), pts.length - hook(pts, pts.length - 1, size))
}

/** How many points at this end go back over the line. */
function hook(pts: Pt[], end: number, size: number): number {
  const step = end === 0 ? 1 : -1
  // the tail that may be a hook, and which way the line was going before it
  let way = 0
  let tail = 0
  let k = 0
  while (way < size * 2) {
    k++
    const [p, q] = [pts[end + k * step], pts[end + (k - 1) * step]]
    if (!p) return 0
    way += Math.hypot(p[0] - q[0], p[1] - q[1])
    if (way <= size) tail = k
  }
  const [near, far] = [pts[end + tail * step], pts[end + k * step]]
  const [ux, uy] = [near[0] - far[0], near[1] - far[1]]
  const len = Math.hypot(ux, uy)
  if (!len) return 0
  const along = (j: number) => (pts[end + j * step][0] * ux + pts[end + j * step][1] * uy) / len
  let tip = 0
  for (let j = 1; j <= tail; j++) if (along(j) > along(tip)) tip = j
  return along(tip) - along(0) > size * 0.1 ? tip : 0
}

/** Pressed harder as it lands or lifts, a line ends in a dot: its ends get no thicker than it is just before them. */
function lightEnds(out: Pt[], size: number) {
  for (const [end, step] of [[0, 1], [out.length - 1, -1]]) {
    // (as the crow flies: a pen resting at the end trembles a long way on one spot)
    let k = 0
    while (out[end + k * step] && Math.hypot(out[end + k * step][0] - out[end][0], out[end + k * step][1] - out[end][1]) < size) k++
    const before = out[end + k * step]
    if (before) for (let j = 0; j < k; j++) out[end + j * step][2] = Math.min(out[end + j * step][2], before[2])
  }
}

/**
 * The Pencil often lands harder than it goes on, and rests a moment before it moves: a blob at the start of the
 * line. Its landing gets no wider than the line is just after it. No point moves; a dot or a short tick stays.
 */
export function lightLanding(pts: Pt[], size: number): Pt[] {
  const reach = size * 1.25
  let k = 0
  while (pts[k] && Math.hypot(pts[k][0] - pts[0][0], pts[k][1] - pts[0][1]) < reach) k++
  if (!k || k === pts.length) return pts
  let most = 0
  for (let j = k, way = 0; j < pts.length && way <= reach; j++) {
    most = Math.max(most, pts[j][2])
    if (pts[j + 1]) way += Math.hypot(pts[j + 1][0] - pts[j][0], pts[j + 1][1] - pts[j][1])
  }
  return pts.map((p, j) => (j < k && p[2] > most ? [p[0], p[1], most, ...p.slice(3)] : p))
}

/**
 * Ink saved before had a pressure of 0 (the pen touching down or lifting)
 * stored as 0.5: a blob at the end of a light stroke. Take the first real one's.
 */
export function realEnds(pts: Pt[]): Pt[] {
  const n = pts.length
  const out = pts.slice()
  if (n < 2) return out
  for (const [end, step] of [
    [0, 1],
    [n - 1, -1],
  ]) {
    let k = 0
    while (k < 12 && k < n - 1 && pts[end + k * step][2] === 0.5) k++
    const real = pts[end + k * step][2]
    if (real < 0.4) for (let j = 0; j < k; j++) out[end + j * step] = [pts[end + j * step][0], pts[end + j * step][1], real, ...pts[end + j * step].slice(3)]
  }
  return out
}

/** The points where the stroke turns sharply, seen over `w` to either side (so a shake isn't one). */
function corners(pts: Pt[], at: number[], w: number): number[] {
  const n = pts.length
  const found: { i: number; tip: number }[] = []
  let a = 0
  let b = 0
  for (let i = 1; i < n - 1; i++) {
    while (a + 1 < i && at[i] - at[a + 1] >= w) a++
    while (b < n - 1 && (b <= i || at[b] - at[i] < w)) b++
    // too near an end to tell a corner from the pen settling
    if (at[i] < w || at[n - 1] - at[i] < w) continue
    const [ux, uy] = [pts[i][0] - pts[a][0], pts[i][1] - pts[a][1]]
    const [vx, vy] = [pts[b][0] - pts[i][0], pts[b][1] - pts[i][1]]
    const len = Math.hypot(ux, uy) * Math.hypot(vx, vy)
    const cos = len ? (ux * vx + uy * vy) / len : 1
    if (cos > CORNER) continue
    // one corner per turn: the point sticking out most (in a stem written up and
    // down again, every point near the top turns as sharply)
    const tip = Math.hypot(ux - vx, uy - vy)
    const last = found[found.length - 1]
    if (last && at[i] - at[last.i] < w * 1.5) {
      if (tip > last.tip) found[found.length - 1] = { i, tip }
    } else found.push({ i, tip })
  }
  return found.map((f) => f.i)
}

/**
 * Average the points from..to with those around them, the nearest counting
 * most. Past an end the piece is continued as its mirror image through that
 * end, so the ends stay where they are and the line doesn't get shorter.
 */
function smooth(pts: Pt[], at: number[], out: Pt[], from: number, to: number, reach: number) {
  const far = reach * 2.5
  // how much of the line a point stands for: many points where the pen went slowly don't count for more
  const share = (j: number) => (at[Math.min(to, j + 1)] - at[Math.max(from, j - 1)]) / 2 + 1e-3
  for (let i = from + 1; i < to; i++) {
    let x = 0
    let y = 0
    let total = 0
    const add = (d: number, j: number, mirror?: Pt) => {
      const w = share(j) * Math.exp((-d * d) / (2 * reach * reach))
      total += w
      x += w * (mirror ? 2 * mirror[0] - pts[j][0] : pts[j][0])
      y += w * (mirror ? 2 * mirror[1] - pts[j][1] : pts[j][1])
    }
    for (let j = i; j >= from && i - j <= NEAR && at[i] - at[j] <= far; j--) add(at[i] - at[j], j)
    for (let j = i + 1; j <= to && j - i <= NEAR && at[j] - at[i] <= far; j++) add(at[j] - at[i], j)
    for (let j = from + 1; j <= to && j - from <= NEAR && at[i] + at[j] - 2 * at[from] <= far; j++) add(at[i] + at[j] - 2 * at[from], j, pts[from])
    for (let j = to - 1; j >= from && to - j <= NEAR && 2 * at[to] - at[i] - at[j] <= far; j--) add(2 * at[to] - at[i] - at[j], j, pts[to])
    out[i][0] = x / total
    out[i][1] = y / total
  }
}

/** Pressure, averaged with the points around (at an end: with those on the one side there is). */
function evenPressure(pts: Pt[], at: number[], out: Pt[], reach: number) {
  const n = pts.length
  const far = reach * 2.5
  for (let i = 0; i < n; i++) {
    let sum = 0
    let total = 0
    const add = (j: number) => {
      const d = at[i] - at[j]
      const w = ((at[Math.min(n - 1, j + 1)] - at[Math.max(0, j - 1)]) / 2 + 1e-3) * Math.exp((-d * d) / (2 * reach * reach))
      total += w
      sum += w * pts[j][2]
    }
    for (let j = i; j >= 0 && i - j <= NEAR && at[i] - at[j] <= far; j--) add(j)
    for (let j = i + 1; j < n && j - i <= NEAR && at[j] - at[i] <= far; j++) add(j)
    out[i][2] = sum / total
  }
}

/** Move an end sideways onto the straight line through the points within `w` of it (not along it: the stroke keeps its length). */
function settle(pts: Pt[], at: number[], end: number, w: number) {
  const near: Pt[] = []
  const step = end === 0 ? 1 : -1
  for (let j = end; pts[j] && Math.abs(at[j] - at[end]) <= w; j += step) near.push(pts[j])
  if (near.length < 4) return
  const mx = near.reduce((a, p) => a + p[0], 0) / near.length
  const my = near.reduce((a, p) => a + p[1], 0) / near.length
  let xx = 0
  let xy = 0
  let yy = 0
  for (const [x, y] of near) {
    xx += (x - mx) ** 2
    xy += (x - mx) * (y - my)
    yy += (y - my) ** 2
  }
  const angle = Math.atan2(2 * xy, xx - yy) / 2
  const [dx, dy] = [Math.cos(angle), Math.sin(angle)]
  const [x, y, ...rest] = pts[end]
  const along = (x - mx) * dx + (y - my) * dy
  pts[end] = [mx + along * dx, my + along * dy, ...rest]
}
