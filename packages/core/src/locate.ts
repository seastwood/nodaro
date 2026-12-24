import type { Stroke } from './schema'
import { strokeHit, type Rect } from './ink'
import { segmentLines } from './layout'

/**
 * Where is a word in the handwriting / picture?
 * =============================================
 *
 * Find in note highlights the matching words inside drawings and pictures,
 * not just the whole block. Recognisers that read handwriting (an AI model,
 * Apple Vision on whole lines) give text but no positions per word, so for
 * ink the words are located from the strokes themselves: strokes are grouped
 * into lines, those are paired with the lines of text, and each line is cut
 * into its words at the gaps that suit them best. Pictures use the word
 * boxes Apple Vision reports (kept with the note, see `wordsKey`).
 */

export interface WordBox {
  text: string
  box: Rect
}

/** Transcripts-map key holding a picture's word boxes (JSON, see `PictureWords`). */
export const wordsKey = (attachmentId: string) => `words:att:${attachmentId}`

/** Word boxes read from a picture: normalised 0–1, origin top-left, one array per text line. */
export interface PictureWords {
  v: 1
  lines: { t: string; x: number; y: number; w: number; h: number }[][]
}

export function parsePictureWords(json: string | undefined | null): WordBox[][] | null {
  if (!json) return null
  try {
    const p = JSON.parse(json) as PictureWords
    if (p?.v !== 1 || !Array.isArray(p.lines)) return null
    return p.lines.map((l) => l.map((w) => ({ text: w.t, box: { x: w.x, y: w.y, w: w.w, h: w.h } })))
  } catch {
    return null
  }
}

/** The text lines of a transcript, without Markdown list/heading/checkbox marks. */
export function transcriptLines(markdown: string): string[] {
  return markdown
    .split('\n')
    .map((l) =>
      l
        .replace(/^\s*(?:#{1,6}\s+)?(?:[-*+]\s+|\d+[.)]\s+)?(?:\[[ xX]?\]\s+)?/, '')
        .replace(/\*\*|__|`|~~/g, '')
        .trim(),
    )
    .filter(Boolean)
}

const words = (line: string) => line.split(/\s+/).filter(Boolean)

function strokeBox(s: Stroke): Rect {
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

function unite(a: Rect, b: Rect): Rect {
  const x = Math.min(a.x, b.x)
  const y = Math.min(a.y, b.y)
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y }
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b)
  return s.length ? s[Math.floor(s.length / 2)] : 0
}

/** A stroke of a line of writing, with the space before it in letter heights (infinite where a line starts). */
interface Piece {
  stroke: Stroke
  box: Rect
  gap: number
}

/** A line's strokes from left to right, with the gaps between them. */
function piecesOf(strokes: Stroke[]): { pieces: Piece[]; letter: number } {
  const sorted = strokes.map((stroke) => ({ stroke, box: strokeBox(stroke) })).sort((a, b) => a.box.x - b.box.x)
  const hs = sorted.map((p) => p.box.h)
  const m = median(hs)
  const letter = median(hs.filter((h) => h >= m * 0.5)) || m || 30
  // measured from everything to its left
  let right = -Infinity
  const pieces = sorted.map((p) => {
    const gap = right === -Infinity ? Infinity : (p.box.x - right) / letter
    right = Math.max(right, p.box.x + p.box.w)
    return { ...p, gap }
  })
  return { pieces, letter }
}

/**
 * How wide a gap (in letter heights) parts two words in this writing. Printed letters stand apart
 * too, some people's by half a letter: so the gaps of the whole drawing are sorted into two kinds,
 * between letters and between words, wherever they fall into two.
 */
function wordGap(lines: { pieces: Piece[]; letter: number }[]): number {
  const gaps = lines
    .flatMap((l) => l.pieces.map((p) => p.gap))
    .filter((g) => g > 0.02 && g < Infinity)
    .map((g) => Math.min(g, 2))
    .sort((a, b) => a - b)
  const total = gaps.reduce((a, b) => a + b, 0)
  let best = 0
  let split: { between: number; low: number; high: number } | null = null
  let sum = 0
  for (let i = 1; i < gaps.length; i++) {
    sum += gaps[i - 1]
    const low = sum / i
    const high = (total - sum) / (gaps.length - i)
    const spread = i * (gaps.length - i) * (high - low) ** 2
    if (spread > best) {
      best = spread
      split = { between: (gaps[i - 1] + gaps[i]) / 2, low, high }
    }
  }
  if (split && split.high >= 0.45 && split.high >= split.low * 1.8) return Math.min(1.2, Math.max(0.3, split.between))
  // all much alike: joined-up writing is a stroke or two per word, so the gaps are between words
  const wide = median(lines.flatMap((l) => l.pieces.map((p) => p.box.w / l.letter)))
  return wide > 1.6 ? 0.3 : 0.75
}

/** A line's strokes in words, wherever the gap is wide for this writing. */
function splitAtGaps(pieces: Piece[], gap: number): Piece[][] {
  const out: Piece[][] = []
  for (const p of pieces) {
    if (!out.length || p.gap > gap) out.push([p])
    else out[out.length - 1].push(p)
  }
  return out
}

/**
 * Share pieces out over these words, in order: cut where the gaps are widest, and where the ink
 * then is about as wide as the word is long. Every new line of ink starts a word. Null when it
 * can't be done (joined-up words, one stroke for several).
 */
function cutIntoWords(pieces: Piece[], texts: string[]): Piece[][] | null {
  const m = pieces.length
  const n = texts.length
  const starts = pieces.filter((p) => p.gap === Infinity).length
  if (!n || m < n || starts > n) return null
  const height = median(pieces.map((p) => p.box.h)) || 30
  /** no word takes more strokes than this: shading isn't writing, and would take long to go through */
  const most = texts.map((t) => 8 * t.length + 12)
  const longest = Math.max(...most)
  const rows: number[][] = []
  /** how wide the pieces from a on are, by how many; as far as the line and the longest word go */
  const widthsFrom = (a: number): number[] => {
    if (rows[a]) return rows[a]
    const row = [0]
    let right = -Infinity
    for (let i = a; i < m && row.length <= longest && (i === a || pieces[i].gap !== Infinity); i++) {
      right = Math.max(right, pieces[i].box.x + pieces[i].box.w)
      row.push(right - pieces[a].box.x)
    }
    return (rows[a] = row)
  }
  // how wide a letter is: all the ink, but for the spaces between the words
  let inked = 0
  for (let a = 0; a < m; ) {
    const { x } = pieces[a].box
    let right = -Infinity
    do {
      right = Math.max(right, pieces[a].box.x + pieces[a].box.w)
      a++
    } while (a < m && pieces[a].gap !== Infinity)
    inked += right - x
  }
  const spaces = n - starts
  const letters = texts.reduce((sum, t) => sum + t.length, 0) + spaces
  const letterW = inked / Math.max(1, letters)
  const fit = (w: number, text: string) => -0.2 * Math.min(1.5, Math.abs(w - text.length * letterW) / height)
  // best[k][b]: the first k words written with the first b pieces
  let best: number[] = [0, ...Array<number>(m).fill(-Infinity)]
  const from: number[][] = []
  for (let k = 0; k < n; k++) {
    const next = Array<number>(m + 1).fill(-Infinity)
    const back = Array<number>(m + 1).fill(-1)
    for (let a = k; a < m; a++) {
      if (best[a] === -Infinity) continue
      const cut = a === 0 ? 0 : Math.max(-1, Math.min(2, pieces[a].gap))
      const row = widthsFrom(a)
      for (let b = a + 1; b <= Math.min(m - (n - 1 - k), a + most[k], a + row.length - 1); b++) {
        const f = fit(row[b - a], texts[k])
        if (best[a] + cut + f > next[b]) {
          next[b] = best[a] + cut + f
          back[b] = a
        }
      }
    }
    best = next
    from.push(back)
  }
  if (best[m] === -Infinity) return null
  const out: Piece[][] = []
  for (let k = n - 1, b = m; k >= 0; k--) {
    const a = from[k][b]
    out.unshift(pieces.slice(a, b))
    b = a
  }
  return out
}

/**
 * Pair `sizes.length` things with fewer `targets`, in order: each target takes one or more in a
 * row, so that their sizes add up to about the target's (both as shares of the whole). Returns
 * how many each takes. `starts[i]`: thing i begins something new, so it isn't added to the one before.
 */
function shareOut(sizes: number[], targets: number[], starts?: boolean[]): number[] | null {
  const m = sizes.length
  const n = targets.length
  const MOST = 12
  if (!n || m < n || m > n * MOST) return null
  const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0) || 1
  const [all, wanted] = [sum(sizes), sum(targets)]
  let best: number[] = [0, ...Array<number>(m).fill(Infinity)]
  const from: number[][] = []
  for (let k = 0; k < n; k++) {
    const next = Array<number>(m + 1).fill(Infinity)
    const back = Array<number>(m + 1).fill(-1)
    for (let a = k; a < m; a++) {
      if (best[a] === Infinity) continue
      let size = 0
      let cost = 0
      for (let b = a + 1; b <= Math.min(m, a + MOST); b++) {
        size += sizes[b - 1] / all
        if (b > a + 1 && starts?.[b - 1]) cost += 1 / n
        const total = best[a] + cost + Math.abs(size - targets[k] / wanted)
        if (total < next[b]) {
          next[b] = total
          back[b] = a
        }
      }
    }
    best = next
    from.push(back)
  }
  if (best[m] === Infinity) return null
  const out: number[] = []
  for (let k = n - 1, b = m; k >= 0; k--) {
    const a = from[k][b]
    out.unshift(b - a)
    b = a
  }
  return out
}

/** Slice a box horizontally, for text that is laid out evenly across it. */
const slice = (b: Rect, from: number, to: number): Rect => ({ x: b.x + b.w * from, y: b.y, w: b.w * (to - from), h: b.h })

/** Spread a line's words across a box by their share of the characters. */
function spread(texts: string[], box: Rect): WordBox[] {
  const total = texts.reduce((n, t) => n + t.length, 0) + Math.max(0, texts.length - 1)
  let at = 0
  return texts.map((text) => {
    const b = slice(box, at / total, (at + text.length) / total)
    at += text.length + 1
    return { text, box: b }
  })
}

/** A word of the transcript, laid on the ink. */
interface LaidWord extends WordBox {
  /** its line in the transcript, and in the ink */
  textLine: number
  inkLine: number
  /** the strokes it was written with; null when only its place is known */
  pieces: Piece[] | null
}

function layTranscript(strokes: Stroke[], transcript: string | null) {
  const lines = segmentLines(strokes)
  const ink = lines.map((l) => piecesOf(l.strokes))
  const gap = wordGap(ink)
  const texts = transcript ? transcriptLines(transcript).map(words) : []
  const laid: LaidWord[] = []
  const exact = lines.length > 0 && lines.length === texts.length
  if (!lines.length || !texts.length) return { lines, ink, gap, texts, laid, exact }

  // Which lines of ink were read as which lines of text. Usually one each, but a list item that
  // runs on is several lines of ink and one of text, and a recogniser may split a line in two.
  const inkSize = lines.map((l) => l.bounds.w)
  const textSize = texts.map((ws) => ws.join(' ').length)
  const more = lines.length > texts.length
  const shares = exact
    ? texts.map(() => 1)
    : more
      ? shareOut(inkSize, textSize, lines.map((l) => l.bullet))
      : shareOut(textSize, inkSize)
  if (shares) {
    let i = 0
    let t = 0
    for (const share of shares) {
      const inkLines = Array.from({ length: more ? share : 1 }, (_, k) => i + k)
      const textLines = Array.from({ length: more ? 1 : share }, (_, k) => t + k)
      i += inkLines.length
      t += textLines.length
      const ws = textLines.flatMap((textLine) => texts[textLine].map((text) => ({ text, textLine })))
      const cut = cutIntoWords(inkLines.flatMap((l) => ink[l].pieces), ws.map((w) => w.text))
      if (cut) {
        let inkLine = inkLines[0] - 1
        ws.forEach((w, k) => {
          if (cut[k][0].gap === Infinity) inkLine++
          laid.push({ ...w, inkLine, pieces: cut[k], box: cut[k].map((p) => p.box).reduce(unite) })
        })
        continue
      }
      // joined-up writing: each word by its share of the length
      const perLine = inkLines.map(() => [] as typeof ws)
      const ends: number[] = []
      for (const l of inkLines) ends.push((ends[ends.length - 1] ?? 0) + lines[l].bounds.w)
      const chars = ws.reduce((sum, w) => sum + w.text.length + 1, 0)
      let at = 0
      for (const w of ws) {
        const middle = ((at + w.text.length / 2) / chars) * ends[ends.length - 1]
        at += w.text.length + 1
        const on = ends.findIndex((end) => middle <= end)
        perLine[on < 0 ? inkLines.length - 1 : on].push(w)
      }
      perLine.forEach((on, k) => {
        const inkLine = inkLines[k]
        spread(on.map((w) => w.text), lines[inkLine].bounds).forEach((w, j) => laid.push({ ...w, textLine: on[j].textLine, inkLine, pieces: null }))
      })
    }
    return { lines, ink, gap, texts, laid, exact }
  }

  // Nothing pairs up: lay all the words in order onto all the word-sized pieces of ink.
  const groups = ink.flatMap((l, inkLine) => splitAtGaps(l.pieces, gap).map((ps) => ({ inkLine, box: ps.map((p) => p.box).reduce(unite) })))
  const all = texts.flatMap((ws, textLine) => ws.map((text) => ({ text, textLine })))
  all.forEach((w, k) => {
    const a = Math.floor((k * groups.length) / all.length)
    const b = Math.max(a, Math.ceil(((k + 1) * groups.length) / all.length) - 1)
    let { box } = groups[a]
    // stay on one line of ink: don't stretch a box over two lines
    for (let g = a + 1; g <= b; g++) if (groups[g].inkLine === groups[a].inkLine) box = unite(box, groups[g].box)
    laid.push({ ...w, inkLine: groups[a].inkLine, box, pieces: null })
  })
  return { lines, ink, gap, texts, laid, exact }
}

/**
 * Lay a drawing's transcript onto its strokes: one array of words (with the
 * box of the ink each was read from) per transcript line.
 */
export function wordsInInk(strokes: Stroke[], transcript: string): WordBox[][] {
  const { texts, laid } = layTranscript(strokes, transcript)
  if (!laid.length) return []
  const out: WordBox[][] = texts.map(() => [])
  for (const { text, box, textLine } of laid) out[textLine].push({ text, box })
  return out
}

/** A handwritten word. */
export interface InkWord {
  strokes: Stroke[]
  box: Rect
  /** what it says in the transcript; null when it doesn't say */
  text: string | null
  /** its line of writing, from the top, and that line's bullet mark */
  line: number
  bullet: Stroke[]
  /** its line carries on from the line above (a sentence can run over both) */
  runsOn: boolean
  /** the transcript's lines pair up with the ink's, so the text is this word's and not a guess by position */
  exact: boolean
}

/** Every handwritten word of a drawing, in reading order – for selecting them. Sketches and underlines aren't words. */
export function inkWords(strokes: Stroke[], transcript: string | null): InkWord[] {
  const { lines, ink, gap, laid, exact } = layTranscript(strokes, transcript)
  const out: InkWord[] = []
  let above: number | null = null
  lines.forEach((line, i) => {
    const on = laid.filter((w) => w.inkLine === i)
    let found: { pieces: Piece[]; texts: string[] }[]
    if (on.length && on.every((w) => w.pieces)) {
      found = []
      for (const w of on) {
        const last = found[found.length - 1]
        // the text has more words than were written here: a cut between two letters isn't one
        if (last && w.pieces![0].gap < gap * 0.4) {
          last.pieces.push(...w.pieces!)
          last.texts.push(w.text)
        } else found.push({ pieces: [...w.pieces!], texts: [w.text] })
      }
    } else {
      found = splitAtGaps(ink[i].pieces, gap).map((pieces) => ({ pieces, texts: [] }))
      const boxes = found.map((f) => f.pieces.map((p) => p.box).reduce(unite))
      for (const w of on) {
        const x = w.box.x + w.box.w / 2
        const away = boxes.map((b) => Math.max(b.x - x, 0, x - b.x - b.w))
        found[away.indexOf(Math.min(...away))].texts.push(w.text)
      }
    }
    const textLine = on[0]?.textLine ?? null
    const prev = lines[i - 1]
    const close = prev && line.bounds.y - prev.bounds.y - prev.bounds.h < 1.2 * ink[i].letter
    const runsOn = Boolean(prev && !line.bullet && ((textLine !== null && textLine === above) || (close && line.full)))
    if (on.length) above = on[on.length - 1].textLine
    const text = new Set(line.strokes.map((s) => s.id))
    const bullet = line.bullet ? line.allStrokes.filter((s) => !text.has(s.id)) : []
    for (const f of found) {
      out.push({
        strokes: f.pieces.map((p) => p.stroke),
        box: f.pieces.map((p) => p.box).reduce(unite),
        text: f.texts.join(' ') || null,
        line: i,
        bullet,
        runsOn,
        exact,
      })
    }
  })
  return out
}

/** Some of a drawing's words in a row: the first and the last. */
export type WordRange = [number, number]

/** How far a point is from a box (0: inside it). */
const boxDistance = (b: Rect, x: number, y: number) => Math.hypot(Math.max(b.x - x, 0, x - b.x - b.w), Math.max(b.y - y, 0, y - b.y - b.h))
const fromMiddle = (b: Rect, y: number) => Math.abs(b.y + b.h / 2 - y)

/** The word at (x, y), at most `slack` away; -1 where there's none. */
export function wordAt(list: InkWord[], x: number, y: number, slack: number): number {
  let best = -1
  let bestD = Infinity
  list.forEach((w, i) => {
    const d = boxDistance(w.box, x, y)
    if (d > slack) return
    // inside the boxes of two lines (tall letters reach into the next line): the one whose middle is nearer
    if (d < bestD || (d === bestD && fromMiddle(w.box, y) < fromMiddle(list[best].box, y))) {
      best = i
      bestD = d
    }
  })
  return best
}

/** The word a selection dragged to (x, y) reaches: on the line at that height, the one nearest; -1 with no words. */
export function wordNear(list: InkWord[], x: number, y: number): number {
  const across = (b: Rect) => Math.max(b.x - x, 0, x - b.x - b.w)
  const up = (b: Rect) => Math.max(b.y - y, 0, y - b.y - b.h)
  // each line's nearest word first: writing slopes, so a line's height is taken where the finger is
  const perLine = new Map<number, number>()
  list.forEach((w, i) => {
    const now = perLine.get(w.line)
    if (now === undefined || across(w.box) < across(list[now].box)) perLine.set(w.line, i)
  })
  let best = -1
  for (const i of perLine.values()) {
    if (best < 0) best = i
    else {
      const d = up(list[i].box) - up(list[best].box)
      if (d < 0 || (d === 0 && fromMiddle(list[i].box, y) < fromMiddle(list[best].box, y))) best = i
    }
  }
  return best
}

/** The whole lines these words are on. */
export function linesAround(list: InkWord[], [from, to]: WordRange): WordRange {
  while (from > 0 && list[from - 1].line === list[from].line) from--
  while (to < list.length - 1 && list[to + 1].line === list[to].line) to++
  return [from, to]
}

/** The words these strokes were part of (the drawing may have been read, and cut into words, anew since). */
export function rangeOfStrokes(list: InkWord[], strokes: Stroke[]): WordRange | null {
  const ids = new Set(strokes.map((s) => s.id))
  const on = list.flatMap((w, i) => (w.strokes.some((s) => ids.has(s.id)) ? [i] : []))
  return on.length ? [on[0], on[on.length - 1]] : null
}

/** Where these words are: a box per line of writing. */
export function boxesOfWords(list: InkWord[], [from, to]: WordRange): Rect[] {
  const out: Rect[] = []
  for (let i = from; i <= to; i++) {
    if (i > from && list[i].line === list[i - 1].line) out[out.length - 1] = unite(out[out.length - 1], list[i].box)
    else out.push(list[i].box)
  }
  return out
}

const ENDS_SENTENCE = /[.!?…]["'”’)\]]*$/

/** The whole sentences these words are in, over as many lines as they run on. */
export function sentenceAround(list: InkWord[], [from, to]: WordRange): WordRange {
  /** word i carries on the sentence of the word before it */
  const goesOn = (i: number) => (list[i].line === list[i - 1].line || list[i].runsOn) && !ENDS_SENTENCE.test(list[i - 1].text ?? '')
  while (from > 0 && goesOn(from)) from--
  while (to < list.length - 1 && goesOn(to + 1)) to++
  return [from, to]
}

/** The strokes of these words. Several words that fill a line take its bullet mark along; one word doesn't. */
export function strokesOfWords(list: InkWord[], [from, to]: WordRange): Stroke[] {
  const out: Stroke[] = []
  for (let i = from; i <= to; i++) {
    const w = list[i]
    if (from < to && w.bullet.length && list[i - 1]?.line !== w.line) {
      const end = linesAround(list, [i, i])[1]
      if (end <= to) out.push(...w.bullet)
    }
    out.push(...w.strokes)
  }
  return out
}

/** What these words say, a new line where the writing starts one of its own; null when it isn't known. */
export function textOfWords(list: InkWord[], [from, to]: WordRange): string | null {
  let out = ''
  for (let i = from; i <= to; i++) {
    const { text, line, runsOn } = list[i]
    if (!text) continue
    if (out) out += i > from && list[i - 1].line !== line && !runsOn ? '\n' : ' '
    out += text
  }
  return out || null
}

/** The stroke at (x, y), at most `slack` away: a sketch, an underline, highlighter (the one on top). */
export const strokeNear = (strokes: Stroke[], x: number, y: number, slack: number): Stroke | null =>
  [...strokes].reverse().find((s) => strokeHit(s, x, y, slack)) ?? null

const norm = (s: string) => s.toLocaleLowerCase()

/**
 * Boxes to highlight for every match of `query` in these lines of words.
 * A match inside a word highlights that part of it; one spanning several
 * words gets one box per line.
 */
export function findWordBoxes(lines: WordBox[][], query: string): Rect[] {
  const q = norm(query.trim().replace(/\s+/g, ' '))
  if (!q) return []
  const out: Rect[] = []
  for (const line of lines) {
    if (!line.length) continue
    const starts: number[] = []
    let text = ''
    for (const w of line) {
      if (text) text += ' '
      starts.push(text.length)
      text += w.text
    }
    const hay = norm(text)
    for (let at = hay.indexOf(q); at >= 0; at = hay.indexOf(q, at + q.length)) {
      const end = at + q.length
      let box: Rect | null = null
      for (let i = 0; i < line.length; i++) {
        const w = line[i]
        const ws = starts[i]
        const we = ws + w.text.length
        if (we <= at || ws >= end) continue
        const len = Math.max(1, w.text.length)
        const piece = slice(w.box, (Math.max(at, ws) - ws) / len, (Math.min(end, we) - ws) / len)
        box = box ? unite(box, piece) : piece
      }
      if (box) out.push(box)
    }
  }
  return out
}
