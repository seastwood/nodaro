import type { Stroke } from './schema'
import type { Rect } from './ink'

/**
 * Handwriting layout analysis
 * ===========================
 *
 * OCR models read text well but are poor at page structure: they split lines
 * into fragments and ignore indentation. Because we have the actual pen
 * strokes, we can recover the structure ourselves: group strokes into text
 * lines, spot bullet marks (– • ~ .) at the start of a line, and work out
 * how deeply each line is indented. Each line can then be recognised on its
 * own and reassembled as properly nested Markdown.
 */

export interface InkLine {
  /** strokes of the line's text, left to right (bullet mark excluded) */
  strokes: Stroke[]
  /** every stroke of the line, bullet mark included */
  allStrokes: Stroke[]
  /** the line starts with a bullet mark (dash, dot, tilde…) */
  bullet: boolean
  /** outline depth, 0 = leftmost */
  level: number
  bounds: Rect
  /** a plain line starting where the list item above's words start: maybe that item running on (see linesToMarkdown) */
  wraps?: boolean
  /** the line above runs (nearly) to the right edge of the writing, as a line that wraps does */
  full?: boolean
  /** a plain line right under a full plain one, at the same margin: maybe the same paragraph running on */
  flows?: boolean
}

interface Item {
  id: string
  b: Rect
  cy: number
}

/** A piece of ink (a pen stroke, or a blob of dark pixels in a picture). */
export interface InkBox {
  id: string
  box: Rect
}

/** Like InkLine, for boxes: which boxes form the line's text. */
export interface BoxLine {
  ids: string[]
  /** all boxes of the line, bullet mark included */
  allIds: string[]
  bullet: boolean
  level: number
  bounds: Rect
  wraps?: boolean
  full?: boolean
  flows?: boolean
}

function inkBounds(s: Stroke): Rect {
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (let i = 0; i < s.pts.length; i += 3) {
    minX = Math.min(minX, s.pts[i])
    maxX = Math.max(maxX, s.pts[i])
    minY = Math.min(minY, s.pts[i + 1])
    maxY = Math.max(maxY, s.pts[i + 1])
  }
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY }
}

function union(items: Item[]): Rect {
  const x = Math.min(...items.map((i) => i.b.x))
  const y = Math.min(...items.map((i) => i.b.y))
  return { x, y, w: Math.max(...items.map((i) => i.b.x + i.b.w)) - x, h: Math.max(...items.map((i) => i.b.y + i.b.h)) - y }
}

const median = (xs: number[]) => {
  if (!xs.length) return 0
  const s = [...xs].sort((a, b) => a - b)
  return s[Math.floor(s.length / 2)]
}

/** Typical letter height in this drawing, ignoring dots and dashes. */
function letterHeight(items: Item[]): number {
  const hs = items.map((i) => i.b.h)
  const m = median(hs)
  return median(hs.filter((h) => h >= m * 0.5)) || m || 30
}

/**
 * Ink that isn't writing: an underline or rule (flat and long), a box, an arrow or a sketch (much
 * taller than a letter). Left out of text lines: read as a line it's junk ("____"), and drawn into
 * a line's picture it hides the words.
 */
export function shapeStrokes(strokes: Stroke[]): Set<string> {
  const usable = strokes.filter((s) => s.tool !== 'highlighter' && s.tool !== 'pixel' && s.pts.length >= 3)
  const boxes = usable.map((s) => ({ id: s.id, b: inkBounds(s) }))
  const out = new Set<string>()
  if (boxes.length < 2) return out
  const h = letterHeight(boxes.map(({ id, b }) => ({ id, b, cy: b.y + b.h / 2 })))
  for (const { id, b } of boxes) if (b.h > 2.5 * h || (b.h < 0.3 * h && b.w > 3.5 * h)) out.add(id)
  return out
}

export function segmentLines(strokes: Stroke[]): InkLine[] {
  const shapes = shapeStrokes(strokes)
  const usable = strokes.filter((s) => s.tool !== 'highlighter' && s.tool !== 'pixel' && s.pts.length >= 3 && !shapes.has(s.id))
  const byId = new Map(usable.map((s) => [s.id, s]))
  return segmentBoxes(usable.map((s) => ({ id: s.id, box: inkBounds(s) }))).map((l) => ({
    strokes: l.ids.map((id) => byId.get(id)!),
    allStrokes: l.allIds.map((id) => byId.get(id)!),
    bullet: l.bullet,
    level: l.level,
    bounds: l.bounds,
    wraps: l.wraps,
    full: l.full,
    flows: l.flows,
  }))
}

/** Steepest slant of a page of writing looked for (a rise of 1 in 4). */
const MOST_SLANT = 0.25

/**
 * How much the lines of writing climb or fall across the page (dy/dx; negative climbs). Unlined
 * paper and a tablet's screen make most people's lines slant. At the right slant the writing falls
 * into clear rows with gaps between them. 0 unless another slant is clearly better: a few words
 * don't tell.
 */
function pageSlant(items: Item[], h: number): number {
  const letters = items.filter((i) => i.b.h >= 0.4 * h || i.b.w >= 2 * h)
  if (letters.length < 12) return 0
  const bin = h / 4
  // how sharply the ink gathers in rows: each piece counts by its width (a whole word, or a letter)
  const score = (slant: number) => {
    const rows = new Map<number, number>()
    for (const { b, cy } of letters) {
      const weight = Math.min(4, Math.max(0.5, b.w / h))
      const at = (cy - slant * (b.x + b.w / 2)) / bin
      const low = Math.floor(at)
      rows.set(low, (rows.get(low) ?? 0) + weight * (low + 1 - at))
      rows.set(low + 1, (rows.get(low + 1) ?? 0) + weight * (at - low))
    }
    let sum = 0
    for (const [k, v] of rows) sum += (v + 0.5 * ((rows.get(k - 1) ?? 0) + (rows.get(k + 1) ?? 0))) ** 2
    return sum
  }
  const level = score(0)
  let best = 0
  let bestScore = level
  const steps = 50
  for (let i = -steps; i <= steps; i++) {
    const slant = (i / steps) * MOST_SLANT
    const sc = score(slant)
    if (sc > bestScore) {
      bestScore = sc
      best = slant
    }
  }
  if (bestScore <= 1.1 * level) return 0
  // The rows of two columns side by side can fall together at a slant too. So the writing itself has
  // to slant that way: each run of letters or words on its own.
  const runs = chainAlong(letters, h).filter((g) => g.length >= 3)
  const slopes = runs.map((g) => ({ slope: slopeOf(g), w: union(g).w })).filter((r) => r.w >= 4 * h)
  if (!slopes.length) return 0
  // (the middle one, long runs counting for more)
  slopes.sort((a, b) => a.slope - b.slope)
  let half = slopes.reduce((sum, r) => sum + r.w, 0) / 2
  const own = slopes.find((r) => (half -= r.w) <= 0)!.slope
  return Math.abs(own - best) <= 0.4 * Math.abs(best) ? best : 0
}

/** The straight line that fits the middles of these pieces best: how much it falls (dy/dx). */
function slopeOf(g: Item[]): number {
  const xs = g.map((i) => i.b.x + i.b.w / 2)
  const mx = xs.reduce((a, b) => a + b, 0) / g.length
  const my = g.reduce((a, i) => a + i.cy, 0) / g.length
  let xy = 0
  let xx = 0
  g.forEach((i, k) => {
    xy += (xs[k] - mx) * (i.cy - my)
    xx += (xs[k] - mx) ** 2
  })
  return xx ? xy / xx : 0
}

/** The height of a piece of a line at its left or right end: the middle of its last few letters there. */
function endHeight(byX: Item[], end: 'left' | 'right', h: number): number {
  const letters = byX.filter((i) => i.b.h >= 0.4 * h)
  const from = letters.length ? letters : byX
  return median((end === 'left' ? from.slice(0, 5) : from.slice(-5)).map((i) => i.cy))
}

/**
 * Step 1 of finding the lines: chain each piece to its neighbours on the left/right when they sit
 * at the same height (like reading along a line). This follows sloped writing and keeps close or
 * slightly overlapping lines apart, which grouping by height alone cannot.
 */
function chainAlong(items: Item[], h: number): Item[][] {
  const parent = items.map((_, i) => i)
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])))
  const join = (a: number, b: number) => {
    parent[find(a)] = find(b)
  }
  const order = items.map((_, i) => i).sort((a, b) => items[a].b.x - items[b].b.x)
  for (let oi = 0; oi < order.length; oi++) {
    const a = items[order[oi]]
    for (let oj = oi + 1; oj < order.length; oj++) {
      const b = items[order[oj]]
      const big = Math.max(a.b.h, b.b.h, 0.5 * h)
      const gapX = b.b.x - (a.b.x + a.b.w)
      if (gapX > 2 * big) break // sorted by x: everything further is further away
      const overlapY = Math.min(a.b.y + a.b.h, b.b.y + b.b.h) - Math.max(a.b.y, b.b.y)
      const small = Math.max(1, Math.min(a.b.h, b.b.h))
      // (a perfectly flat dash has no height to overlap with: it's enough that it runs into the other)
      const flat = Math.min(a.b.h, b.b.h) < 1 && overlapY >= 0
      if ((flat || overlapY / small > 0.4) && Math.abs(a.cy - b.cy) < 0.6 * big) join(order[oi], order[oj])
    }
  }
  const byRoot = new Map<number, Item[]>()
  items.forEach((it, i) => {
    const r = find(i)
    if (!byRoot.has(r)) byRoot.set(r, [])
    byRoot.get(r)!.push(it)
  })
  return [...byRoot.values()]
}

/** Group ink boxes into text lines with bullets and indentation levels. */
export function segmentBoxes(boxes: InkBox[]): BoxLine[] {
  const placed: Item[] = boxes.map(({ id, box }) => ({ id, b: box, cy: box.y + box.h / 2 }))
  if (!placed.length) return []
  const h = letterHeight(placed)
  // work on the page set level: each piece moved up or down by how much the lines slant there
  const slant = pageSlant(placed, h)
  const items: Item[] = slant
    ? placed.map((i) => {
        const dy = -slant * (i.b.x + i.b.w / 2)
        return { id: i.id, b: { ...i.b, y: i.b.y + dy }, cy: i.cy + dy }
      })
    : placed
  const where = new Map(boxes.map((b) => [b.id, b.box]))

  let groups: Item[][] = chainAlong(items, h)

  groups = groups.flatMap((g) => splitRows(g, h))
  groups = joinAlong(groups, h)

  // 2. Tiny groups (i-dots, stray marks, a lone accent) belong to the nearest line.
  const isTinyFor = (g: Item[], ref: Item[]) => g.length <= 2 && g.every((i) => Math.max(i.b.w, i.b.h) < 0.45 * letterHeight(ref))
  let changed = true
  while (changed && groups.length > 1) {
    changed = false
    for (let gi = 0; gi < groups.length; gi++) {
      const g = groups[gi]
      if (g.length > 2) continue
      const cy = median(g.map((i) => i.cy))
      let best = -1
      let bestD = Infinity
      groups.forEach((o, oi) => {
        if (oi === gi || o.length <= 2) return
        const b = union(o)
        const d = cy < b.y ? b.y - cy : cy > b.y + b.h ? cy - (b.y + b.h) : 0
        if (d < bestD) {
          bestD = d
          best = oi
        }
      })
      if (best >= 0 && isTinyFor(g, groups[best]) && bestD < 1.2 * letterHeight(groups[best])) {
        groups[best].push(...g)
        groups = groups.filter((_, i) => i !== gi)
        changed = true
        break
      }
    }
  }

  // 3. Per line: order left to right and detect a leading bullet mark.
  const lines = groups
    .map((g) => {
      const h = letterHeight(g)
      const byX = [...g].sort((a, b) => a.b.x - b.b.x)
      let bullet = false
      let markerX = byX[0].b.x
      if (byX.length > 1) {
        const f = byX[0]
        const next = byX[1]
        const dash = f.b.h < 0.45 * h && f.b.w >= 1.3 * Math.max(f.b.h, 1) && f.b.w < 1.3 * h // – ~ _
        const ratio = f.b.w / Math.max(f.b.h, 1)
        const gap = next.b.x - (f.b.x + f.b.w)
        // • . – small, narrow, and followed by a clear space (unlike a letter such as "a" or "o")
        const dot = Math.max(f.b.w, f.b.h) < 0.7 * h && Math.min(f.b.w, f.b.h) < 0.45 * h && ratio > 0.25 && ratio < 4 && gap >= 0.4 * h
        const separate = next.b.x >= f.b.x + f.b.w - 0.05 * h
        // at the height of the words, not above them: the dot of an "i" or "j" (or an accent)
        // starting the line sits higher than the letter after it starts
        const level = f.cy >= next.b.y - 0.1 * h && f.cy >= median(byX.slice(1).map((i) => i.cy)) - 0.4 * h
        if ((dash || dot) && separate && level) {
          bullet = true
          byX.shift()
          markerX = f.b.x
        }
      }
      // (where it really is on the page, not set level)
      const bounds = union((byX.length ? byX : g).map((i) => ({ ...i, b: where.get(i.id)! })))
      // (a line's height on the page set level: the pieces of two slanted lines sort right)
      return { items: byX, all: g, bullet, markerX, h, bounds, y: median(g.filter((i) => i.b.h >= 0.4 * h).map((i) => i.cy)) || median(g.map((i) => i.cy)) }
    })
    .sort((a, b) => a.y - b.y)

  // 4. Indentation → outline levels.
  const levels = outlineLevels(lines.map((l) => ({ x: l.markerX, bullet: l.bullet, h: l.h })))
  // A plain line just under a list item, starting where that item's words start, may be the item
  // running on ("- Standardized task boards for all / teams in Q4") rather than a sub-item.
  const left = Math.min(...lines.map((l) => l.bounds.x))
  const right = Math.max(...lines.map((l) => l.bounds.x + l.bounds.w))
  const full = (l: (typeof lines)[number]) => l.bounds.x + l.bounds.w >= left + 0.8 * (right - left)
  // how far apart the lines are: a wider gap starts a new paragraph
  const pitch = median(lines.slice(1).map((l, i) => l.y - lines[i].y))
  let item: (typeof lines)[number] | null = null
  return lines.map((l, i) => {
    const prev = i > 0 ? lines[i - 1] : null
    const wraps =
      !l.bullet &&
      item !== null &&
      prev !== null &&
      Math.abs(l.bounds.x - item.bounds.x) < 0.6 * l.h &&
      l.bounds.y - (prev.bounds.y + prev.bounds.h) < 1.2 * l.h
    if (l.bullet) item = l
    else if (!wraps) item = null
    return {
      ids: l.items.map((it) => it.id),
      allIds: l.all.map((it) => it.id),
      bullet: l.bullet,
      level: levels[i],
      bounds: l.bounds,
      wraps,
      full: prev !== null && full(prev),
      flows:
        prev !== null &&
        !l.bullet &&
        !prev.bullet &&
        levels[i] === 0 &&
        levels[i - 1] === 0 &&
        full(prev) &&
        prev.bounds.w >= 8 * h &&
        Math.abs(l.bounds.x - prev.bounds.x) < 1.6 * h &&
        l.y - prev.y < Math.min(1.35 * pitch, 5 * h),
    }
  })
}

/**
 * Two lines run together (a tail reaching into the line below links them): taken apart again.
 * Each piece goes to the row it's in, when there are clearly two rows one under the other.
 */
function splitRows(g: Item[], h: number): Item[][] {
  const letters = g.filter((i) => i.b.h >= 0.4 * h)
  if (letters.length < 6) return [g]
  // two rows: the two middles that the letters lie closest to
  const sorted = letters.map((i) => i.cy).sort((a, b) => a - b)
  let up = sorted[Math.floor(sorted.length * 0.1)]
  let down = sorted[Math.floor(sorted.length * 0.9)]
  if (down - up < 1.1 * h) return [g]
  for (let n = 0; n < 12; n++) {
    const middle = (up + down) / 2
    const above = sorted.filter((y) => y < middle)
    const below = sorted.filter((y) => y >= middle)
    if (!above.length || !below.length) return [g]
    up = median(above)
    down = median(below)
  }
  const middle = (up + down) / 2
  if (down - up < 1.2 * h) return [g]
  const top = g.filter((i) => i.cy < middle)
  const bottom = g.filter((i) => i.cy >= middle)
  if (top.length < 3 || bottom.length < 3) return [g]
  // clear space between them: few letters midway
  const midway = letters.filter((i) => Math.abs(i.cy - middle) < 0.2 * (down - up)).length
  if (midway > 0.15 * letters.length) return [g]
  // one above the other, not one line that climbs or falls more than the rest
  const a = union(top)
  const b = union(bottom)
  const shared = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)
  if (shared < 0.4 * Math.min(a.w, b.w)) return [g]
  return [...splitRows(top, h), ...splitRows(bottom, h)]
}

/**
 * Join the pieces of one line: words with a wide space between them (a date written far to the
 * right, or just airy writing). They go together when the one starts at the height where the other
 * ends, nearest pieces first. A lone small mark isn't joined (a bullet, a dot).
 */
function joinAlong(all: Item[][], h: number): Item[][] {
  const pieceOf = (items: Item[]) => {
    const byX = [...items].sort((a, b) => a.b.x - b.b.x)
    return { items: byX, box: union(byX), left: endHeight(byX, 'left', h), right: endHeight(byX, 'right', h), mid: median(byX.map((i) => i.cy)), h: letterHeight(byX) }
  }
  type Piece = ReturnType<typeof pieceOf>
  /** what it costs to go on from a to b, or Infinity when they aren't one line */
  const costOf = (a: Piece, b: Piece) => {
    const gap = b.box.x - (a.box.x + a.box.w)
    if (a === b || b.box.x <= a.box.x || gap < -0.4 * h) return Infinity
    const small = Math.min(a.items.length, b.items.length) <= 2
    // one or two strokes: a short word ("I", "so"), when it's as tall as writing and near
    if (small && (gap > 5 * h || Math.min(a.box.h, b.box.h) < 0.6 * h)) return Infinity
    const off = Math.abs(a.right - b.left)
    const tall = Math.max(a.h, b.h)
    if (off > 0.6 * tall) return Infinity
    // far apart they may be two columns: only at the same height as a whole, too
    if (gap > 3.5 * h && Math.max(off, Math.abs(a.mid - b.mid)) > 0.35 * tall) return Infinity
    return off + 0.15 * Math.max(0, gap)
  }
  let pieces = all.map(pieceOf)
  // the best next piece for each, looked up again only when it's gone (a noisy photo has thousands)
  const next = new Map<Piece, { to: Piece; cost: number } | null>()
  const lookUp = (a: Piece) => {
    let best: { to: Piece; cost: number } | null = null
    for (const to of pieces) {
      const cost = costOf(a, to)
      if (cost < (best?.cost ?? Infinity)) best = { to, cost }
    }
    next.set(a, best)
  }
  pieces.forEach(lookUp)
  for (;;) {
    let from: Piece | null = null
    let best: { to: Piece; cost: number } | null = null
    for (const [a, n] of next)
      if (n && n.cost < (best?.cost ?? Infinity)) {
        from = a
        best = n
      }
    if (!from || !best) break
    const gone = [from, best.to]
    const joined = pieceOf([...from.items, ...best.to.items])
    pieces = [...pieces.filter((p) => !gone.includes(p)), joined]
    gone.forEach((p) => next.delete(p))
    for (const [a, n] of [...next]) {
      if (n && gone.includes(n.to)) lookUp(a)
      else {
        const cost = costOf(a, joined)
        if (cost < (n?.cost ?? Infinity)) next.set(a, { to: joined, cost })
      }
    }
    lookUp(joined)
  }
  // a comma or full stop a little way after the line's last word
  for (const mark of pieces.filter((p) => p.items.length === 1 && p.box.w < 0.6 * h && p.box.h < h)) {
    const cy = mark.items[0].cy
    const before = pieces
      .filter((p) => p !== mark && p.items.length > 2)
      .map((p) => ({ p, gap: mark.box.x - (p.box.x + p.box.w), drop: cy - p.right }))
      .filter(({ gap, drop }) => gap > -0.4 * h && gap < 2 * h && drop > 0 && drop < h)
      .sort((a, b) => a.drop - b.drop)[0]
    if (!before) continue
    pieces.splice(pieces.indexOf(mark), 1)
    pieces.splice(pieces.indexOf(before.p), 1, pieceOf([...before.p.items, ...mark.items]))
  }
  return pieces.map((p) => p.items)
}

/**
 * Outline levels from where each line starts. Bullet lines form a list whose
 * nesting follows how far each bullet is indented relative to the ones
 * above. A plain line at (or left of) the list's margin is a paragraph and
 * ends the list; an indented plain line continues it as a sub-item.
 * `h` is the line's letter height; indents smaller than `tol × h` are noise.
 */
export function outlineLevels(lines: { x: number; bullet: boolean; h: number }[], tol = 0.6): number[] {
  let stack: number[] = []
  return lines.map((l) => {
    const t = tol * l.h
    if (!l.bullet && (!stack.length || l.x <= stack[0] + t)) {
      stack = []
      return 0
    }
    while (stack.length && l.x < stack[stack.length - 1] - t) stack.pop()
    if (!stack.length || l.x > stack[stack.length - 1] + t) stack.push(l.x)
    return stack.length - 1
  })
}

// A bullet the OCR read: • or ·; a dash or ~ before a space or a word ("-5°C" keeps its minus);
// * or . only before a space ("**bold**", "...and then" stay); a box to tick.
const BULLET_TEXT = /^\s*(?:[•·▪◦]\s*|[-–—~](?:\s+|$|(?=\p{L}))|[*.](?:\s+|$)|\[\s?\]\s*|\[x\]\s*)/iu

/** A line of text that Markdown would take for something else than words: a list, heading, quote, table or rule. */
const MARKDOWN_TEXT = /^\s*(?:#{1,6}\s|[>|+=_-]|\*(?!\*)|\d+[.)]\s|\[[ x]?\])/i

/**
 * Which lines carry on the paragraph of the line above. Where a line starts and ends says it may
 * (`flows`); the words say whether this is running text (many lines start mid-sentence, with a small
 * letter) or a list of things that happen to be as long as each other.
 */
function runningText(lines: { flows?: boolean }[], texts: string[]): boolean[] {
  const text = lines.map((_, i) => (texts[i] ?? '').trim())
  const may = lines.map((l, i) => !!l.flows && i > 0 && !!text[i] && !!text[i - 1] && !MARKDOWN_TEXT.test(text[i]) && !MARKDOWN_TEXT.test(text[i - 1]) && !BULLET_TEXT.test(text[i]))
  const small = may.map((m, i) => m && /^\p{Ll}/u.test(text[i]))
  const count = (xs: boolean[]) => xs.filter(Boolean).length
  const prose = count(small) >= 2 && count(small) >= 0.4 * count(may)
  return prose ? may : small
}

/**
 * Assemble recognised lines into Markdown. `texts[i]` is the text read from
 * `lines[i]`. Indented lines become nested list items.
 */
export function linesToMarkdown(lines: { bullet: boolean; level: number; wraps?: boolean; full?: boolean; flows?: boolean }[], texts: string[]): string {
  const out: string[] = []
  const paragraph = runningText(lines, texts)
  // the list item just written (where a line that runs on goes)
  let item = -1
  lines.forEach((l, i) => {
    let t = (texts[i] ?? '').replace(/\s*\n\s*/g, ' ').trim()
    if (!t) return
    // the item above running on: the line above was full, or this one carries on mid-sentence
    if (l.wraps && item === out.length - 1 && item >= 0 && !BULLET_TEXT.test(t) && (l.full || /^\p{Ll}/u.test(t))) {
      out[item] += ` ${t}`
      return
    }
    // the paragraph above running on: on a line of its own still (so each line of text stays with its
    // line of ink), which Markdown shows as one paragraph
    if (paragraph[i] && out.length >= 2 && out[out.length - 1] === '') {
      out[out.length - 2] += `\n${t}`
      return
    }
    let bullet = l.bullet
    // the OCR may have read the bullet mark itself
    const checkbox = /^\s*\[(x| )?\]\s*/i.exec(t)
    if (BULLET_TEXT.test(t) && !/^\.\d/.test(t)) {
      bullet = true
      t = t.replace(BULLET_TEXT, '').trim()
    }
    if (!t) return // the line was only a bullet mark
    const entry = checkbox ? `[${checkbox[1]?.toLowerCase() === 'x' ? 'x' : ' '}] ${t}` : t
    if (bullet || l.level > 0) {
      out.push(`${'  '.repeat(l.level)}- ${entry}`)
      item = out.length - 1
    } else {
      if (out.length && /^\s*- /.test(out[out.length - 1])) out.push('')
      out.push(entry, '')
      item = -1
    }
  })
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim()
}

/**
 * What linesToMarkdown made (tidied by a model since, maybe), with each paragraph on one line: for
 * a note, whose editor shows every line break. Lists, tables, headings and quotes stay as they are.
 */
export function joinRunningLines(markdown: string): string {
  if (/^\s*(```|~~~)/m.test(markdown)) return markdown
  const out: string[] = []
  let running = false
  for (const line of markdown.split('\n')) {
    const plain = !!line.trim() && !MARKDOWN_TEXT.test(line) && !BULLET_TEXT.test(line) && !/^\s{2,}/.test(line)
    if (plain && running) out[out.length - 1] += ` ${line.trim()}`
    else out.push(line)
    // (two spaces at the end: a line break that's meant)
    running = plain && !/ {2}$/.test(line)
  }
  return out.join('\n')
}

/**
 * Turn text lines found by a recogniser that reports positions (e.g. Apple
 * Vision; boxes normalised 0–1, origin top-left) into structured Markdown:
 * pieces on the same row are joined left to right, and indentation becomes
 * list nesting.
 */
export function positionedLinesToMarkdown(found: { text: string; x: number; y: number; w: number; h: number }[]): string {
  const usable = found.filter((l) => l.text.trim())
  if (!usable.length) return ''
  const boxes = usable.map((l, i) => ({ id: String(i), box: { x: l.x * 1000, y: l.y * 1000, w: l.w * 1000, h: l.h * 1000 } }))
  const grouped = segmentBoxes(boxes)
  const rows = grouped.map((g) => {
    const parts = g.ids.map((id) => usable[Number(id)]).sort((a, b) => a.x - b.x)
    const text = parts.map((l) => l.text.trim()).join(' ')
    return {
      text,
      // here bullet marks arrive as text ("- how?"), not as separate ink
      bullet: BULLET_TEXT.test(text) && !/^\.\d/.test(text),
      x: parts[0].x * 1000,
      // these boxes are whole text lines, so a smaller share of their height marks an indent
      h: (parts.reduce((sum, l) => sum + l.h, 0) / parts.length) * 1000 * 0.6,
    }
  })
  const levels = outlineLevels(rows)
  return linesToMarkdown(
    rows.map((r, i) => ({ bullet: r.bullet, level: levels[i] })),
    rows.map((r) => r.text),
  )
}

type TextBox = { text: string; x: number; y: number; w: number; h: number }

/** The gaps between the boxes along one axis (a stretch no box covers), widest first. */
function gapsAlong(boxes: TextBox[], start: (b: TextBox) => number, size: (b: TextBox) => number): { at: number; size: number }[] {
  const spans = boxes.map((b) => [start(b), start(b) + size(b)] as const).sort((a, b) => a[0] - b[0])
  const out: { at: number; size: number }[] = []
  let end = spans[0][1]
  for (const [s, e] of spans.slice(1)) {
    if (s > end) out.push({ at: (s + end) / 2, size: s - end })
    end = Math.max(end, e)
  }
  return out
}

const centreY = (b: TextBox) => b.y + b.h / 2
/** Do two boxes sit on the same line (their middles within half a line of each other)? */
const sameRow = (a: TextBox, b: TextBox) => Math.abs(centreY(a) - centreY(b)) < Math.min(a.h, b.h) / 2

/**
 * Is this a table (names on the left, amounts on the right, row by row) rather than columns of text?
 * The right side's lines are short and have numbers in them, and line up with lines on the left.
 */
function isTable(left: TextBox[], right: TextBox[]): boolean {
  const cells = right.filter((r) => /\d|[½⅓⅔¼¾⅛]/.test(r.text) && r.text.trim().length <= 20)
  const matched = right.filter((r) => left.some((l) => sameRow(l, r))).length
  return right.length >= 2 && cells.length >= right.length * 0.6 && matched >= right.length * 0.6
}

/**
 * Text found in a photo (each line's box, 0–1 from the top left) in reading order, column by column:
 * a printed page or card laid out in columns or a grid of steps reads down each column (and row of
 * the grid) instead of straight across them. Cut where blank space runs right across (between rows
 * of a grid, under a title), else down (between columns, the leftmost first); a table's rows stay
 * together ("Zucchini   1 | 2"). Blocks are separated by a blank line.
 */
export function readingOrderText(found: TextBox[]): string {
  const usable = found.filter((l) => l.text.trim())
  if (!usable.length) return ''
  const heights = usable.map((b) => b.h).sort((a, b) => a - b)
  const lineH = heights[Math.floor(heights.length / 2)]
  const blocks: TextBox[][] = []
  const cut = (bs: TextBox[], depth: number) => {
    if (bs.length > 1 && depth < 40) {
      // a band of space right across, taller than a line: rows (of a grid, or under a title) – the widest
      const across = gapsAlong(bs, (b) => b.y, (b) => b.h).filter((g) => g.size >= lineH * 1.2)
      if (across.length) {
        const g = across.reduce((a, b) => (b.size > a.size ? b : a))
        cut(bs.filter((b) => centreY(b) < g.at), depth + 1)
        cut(bs.filter((b) => centreY(b) >= g.at), depth + 1)
        return
      }
      // a gap down the whole of it: columns, the leftmost first (unless it's a table's)
      const down = gapsAlong(bs, (b) => b.x, (b) => b.w)
        .filter((g) => g.size >= 0.012)
        .sort((a, b) => a.at - b.at)
      for (const g of down) {
        const left = bs.filter((b) => b.x + b.w / 2 < g.at)
        const right = bs.filter((b) => b.x + b.w / 2 >= g.at)
        if (isTable(left, right)) continue
        cut(left, depth + 1)
        cut(right, depth + 1)
        return
      }
    }
    blocks.push(bs)
  }
  cut(usable, 0)
  return blocks
    .map((bs) => {
      // a block's lines, top to bottom; pieces of one line (a table's cells) joined left to right
      const rows: TextBox[][] = []
      for (const b of [...bs].sort((a, b) => centreY(a) - centreY(b))) {
        const row = rows[rows.length - 1]
        if (row && row.some((r) => sameRow(r, b))) row.push(b)
        else rows.push([b])
      }
      return rows.map((r) => r.sort((a, b) => a.x - b.x).map((b) => b.text.trim()).join('  ')).join('\n')
    })
    .join('\n\n')
}

/**
 * Which way up a photo of text is: the quarter turns clockwise that set it upright (0 – it is
 * already; 1, 2, 3), or null when it can't tell. Apple's text recognition reads text on its side
 * too, so how well it reads doesn't tell; which way its words run does: left to right when upright,
 * down the page when the photo was turned clockwise, up it when turned the other way, right to left
 * when upside down. `aspect`: the photo's width over its height (the boxes are 0–1 of each).
 */
export function uprightTurns(found: { text: string; x: number; y: number; w: number; h: number; words?: { x: number; y: number; w: number; h: number }[] }[], aspect: number): number | null {
  const votes = [0, 0, 0, 0]
  let total = 0
  for (const l of found) {
    const ws = l.words ?? []
    if (ws.length < 2) continue
    const a = ws[0]
    const b = ws[ws.length - 1]
    const dx = (b.x + b.w / 2 - (a.x + a.w / 2)) * aspect
    const dy = b.y + b.h / 2 - (a.y + a.h / 2)
    if (Math.max(Math.abs(dx), Math.abs(dy)) < 0.01) continue
    const turns = Math.abs(dx) >= Math.abs(dy) ? (dx > 0 ? 0 : 2) : dy > 0 ? 3 : 1
    votes[turns] += ws.length
    total += ws.length
  }
  if (total >= 6) {
    const best = votes.indexOf(Math.max(...votes))
    if (votes[best] >= total * 0.7) return best
  }
  return null
}

/** Are most of the lines on their side (taller than wide)? For when there are no word boxes to tell which way. */
export function linesOnTheirSide(found: { text: string; w: number; h: number }[], aspect: number): boolean {
  const long = found.filter((l) => l.text.trim().length >= 6)
  return long.length >= 3 && long.filter((l) => l.h > l.w * aspect * 1.5).length >= long.length * 0.6
}
