/**
 * PDF manuals into sections
 * =========================
 *
 * A manual that's a PDF (a game manual, a datasheet) is read here, without
 * the AI: each line's text and its font size. Text bigger than the body is a
 * heading (the biggest sizes chapters, the next sections…); the headers and
 * footers repeated on every page and the page numbers are left out; lines are
 * joined back into paragraphs (and words hyphenated across lines into
 * words), bullets into lists (nested by how far in they are), bold and italic
 * words kept. Columns side by side (rows split by the same wide gaps) become
 * tables, one cell per column, its wrapped lines joined. The result: the manual's sections, each as a
 * small HTML page, which the web import turns into notes like any guide.
 */

import path from 'node:path'
import { createRequire } from 'node:module'

/** A stretch of text in one style. */
interface Run {
  s: string
  b: boolean
  i: boolean
}

interface Line {
  text: string
  /** the text with its bold and italic (its strings, joined, are `text`) */
  runs: Run[]
  size: number
  bold: boolean
  y: number
  x: number
  page: number
  /** the gap above it, in line heights */
  gap: number
  /** a figure (a picture of that part of the page) in place of text */
  figure?: { png: Buffer; alt: string }
  /** a table (columns side by side on the page) in place of text: its rows of cells, the first a header row if `head` */
  table?: { head: boolean; rows: Run[][][]; bottom: number }
}

export interface PdfSection {
  title: string
  html: string
  /** pages it's on (1-based) */
  pages: [number, number]
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/** Headings that are no title for the whole document. */
const GENERIC_TITLE = /^(table of )?contents$|^(index|preface|foreword|introduction|overview)$/i

/** A caption: "Figure 8-3 BUMPER coverage requirements", "Fig. 2.1 …", "Image 4". */
const CAPTION = /^(?:figure|fig\.|image|diagram|illustration)\s*[A-Z]?\d+(?:[-.–]\d+)*\b/i

/** pdfjs's matrix product (m1 then m2 applied): the transform of an image in page space. */
const mul = (m1: number[], m2: number[]) => [
  m1[0] * m2[0] + m1[2] * m2[1],
  m1[1] * m2[0] + m1[3] * m2[1],
  m1[0] * m2[2] + m1[2] * m2[3],
  m1[1] * m2[2] + m1[3] * m2[3],
  m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
  m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
]

/** A box on a page, in PDF units (y up). */
interface Box {
  x0: number
  y0: number
  x1: number
  y1: number
}

const BOLD = /bold|black|heavy|semibold|demi/i
const ITALIC = /italic|oblique/i

/** A piece of text the PDF draws: where it starts, how wide it is, its style. */
interface Part {
  x: number
  w: number
  s: string
  b: boolean
  i: boolean
}

/** The parts on one line across the page. */
interface Row {
  y: number
  size: number
  parts: Part[]
}

/** A run of a row's parts with no wide gap in it: one column's piece of the line. */
interface Seg {
  x0: number
  x1: number
  runs: Run[]
  text: string
  bold: boolean
}

/** Runs cleaned up: spaces collapsed, none at the ends, the same style next to each other merged. */
function tidy(runs: Run[]): Run[] {
  const out: Run[] = []
  for (const r of runs) {
    let s = r.s.replace(/\s+/g, ' ')
    const prev = out[out.length - 1]
    if ((!prev || /\s$/.test(prev.s)) && s.startsWith(' ')) s = s.slice(1)
    if (!s) continue
    // a space takes the style of the text before it
    if (prev && (s === ' ' || (prev.b === r.b && prev.i === r.i))) prev.s += s
    else out.push({ s, b: r.b, i: r.i })
  }
  const last = out[out.length - 1]
  if (last) last.s = last.s.replace(/\s+$/, '')
  if (last && !last.s) out.pop()
  return out
}

/** Runs one after another, with a space between (or a hyphen across a line break taken out). */
function joinRuns(a: Run[], b: Run[]): Run[] {
  const text = a.map((r) => r.s).join('')
  if (!text) return tidy(b.map((r) => ({ ...r })))
  if (/\p{L}-$/u.test(text)) {
    const copy = a.map((r) => ({ ...r }))
    copy[copy.length - 1].s = copy[copy.length - 1].s.slice(0, -1)
    return tidy([...copy, ...b])
  }
  return tidy([...a, { s: ' ', b: false, i: false }, ...b])
}

const runsText = (runs: Run[]) => runs.map((r) => r.s).join('')

/** Runs without their first `n` characters (a list's bullet). */
function dropChars(runs: Run[], n: number): Run[] {
  const out: Run[] = []
  for (const r of runs) {
    if (n >= r.s.length) {
      n -= r.s.length
      continue
    }
    out.push({ ...r, s: r.s.slice(n) })
    n = 0
  }
  return tidy(out)
}

/** Runs as HTML: bold and italic kept (a whole bold line stays bold). */
function runsHtml(runs: Run[]): string {
  return runs
    .map((r) => {
      const lead = /^\s/.test(r.s) ? ' ' : ''
      const trail = /\s$/.test(r.s) && r.s.trim() ? ' ' : ''
      let t = esc(r.s.trim())
      if (!t) return r.s ? ' ' : ''
      if (r.i) t = `<em>${t}</em>`
      if (r.b) t = `<strong>${t}</strong>`
      return lead + t + trail
    })
    .join('')
}

/** A list bullet, a number ("1.1", "a)") or a rule's name ("G301") at the start of a line: it goes with the text after it. */
const MARKER = /^(?:[•◦▪●○■□–—\-−*·]|\(?[a-z0-9]{1,3}[.)]|\d+(?:\.\d+)*\.?|[A-Z]{1,3}\d{1,4}\.?)$/i

/** The end of a line whose sentence goes on below it. */
const WRAPS = /(?:[,;(\-–—/&]|\b(?:and|or|of|the|a|an|to|by|for|with|in|on|at|from|as|is|are|be|that|which|than|per|not|no))$/i

/** A row's segments: its parts split where there's a gap wider than a space between words could be. */
function segments(row: Row): Seg[] {
  const parts = [...row.parts].sort((a, b) => a.x - b.x)
  const wide = Math.max(8, row.size * 1.2)
  const segs: { x0: number; x1: number; parts: Part[] }[] = []
  for (const q of parts) {
    const blank = !q.s.trim()
    const cur = segs[segs.length - 1]
    if (!cur) {
      if (!blank) segs.push({ x0: q.x, x1: q.x + q.w, parts: [q] })
      continue
    }
    if (blank) {
      cur.parts.push(q)
      continue
    }
    if (q.x - cur.x1 > wide) segs.push({ x0: q.x, x1: q.x + q.w, parts: [q] })
    else {
      // a little gap and no space drawn: a space all the same
      const before = cur.parts[cur.parts.length - 1]
      if (q.x - cur.x1 > row.size * 0.2 && !/\s$/.test(before.s) && !/^\s/.test(q.s)) cur.parts.push({ ...q, s: ' ', w: 0 })
      cur.parts.push(q)
      cur.x1 = Math.max(cur.x1, q.x + q.w)
    }
  }
  const out: Seg[] = segs.map((g) => {
    const runs = tidy(g.parts.map((q) => ({ s: q.s, b: q.b, i: q.i })))
    return { x0: g.x0, x1: g.x1, runs, text: runsText(runs), bold: g.parts.every((q) => !q.s.trim() || q.b) }
  })
  // a bullet or a number by itself is the start of the text after it, not a column
  for (let k = 0; k < out.length - 1; k++) {
    if (MARKER.test(out[k].text)) {
      const a = out[k]
      const b = out[k + 1]
      out.splice(k, 2, { x0: a.x0, x1: b.x1, runs: tidy([...a.runs, { s: ' ', b: false, i: false }, ...b.runs]), text: '', bold: a.bold && b.bold })
      out[k].text = runsText(out[k].runs)
      k--
    }
  }
  return out.filter((g) => g.text)
}

/** The gaps between columns: x ranges no segment of these rows covers. */
function gutters(rows: Seg[][]): { x0: number; x1: number }[] {
  const spans = rows.flat().map((g) => [g.x0, g.x1]).sort((a, b) => a[0] - b[0])
  const merged: number[][] = []
  for (const [a, b] of spans) {
    const last = merged[merged.length - 1]
    if (last && a <= last[1] + 4) last[1] = Math.max(last[1], b)
    else merged.push([a, b])
  }
  const out: { x0: number; x1: number }[] = []
  for (let k = 1; k < merged.length; k++) out.push({ x0: merged[k - 1][1], x1: merged[k][0] })
  return out
}

const lineOf = (segs: Seg[], row: Row, page: number): Line => {
  let runs: Run[] = []
  for (const g of segs) runs = runs.length ? tidy([...runs, { s: ' ', b: false, i: false }, ...g.runs]) : g.runs
  return { text: runsText(runs), runs, size: row.size, bold: segs.every((g) => g.bold), y: row.y, x: segs[0]?.x0 ?? 0, page, gap: 0 }
}

/**
 * A page's rows as lines, in reading order. Where the page has columns side
 * by side (rows split by the same wide gaps, like "Purpose | Vision |
 * Mission" and the text under each), they become a table, each cell's lines
 * joined – or, for two long columns of running text, each column read top to
 * bottom – instead of lines that run across all of them.
 */
function layoutPage(rows: Row[], page: number): Line[] {
  const segs = rows.map(segments)
  const out: Line[] = []
  let i = 0
  while (i < rows.length) {
    if (segs[i].length < 2) {
      if (segs[i].length) out.push(lineOf(segs[i], rows[i], page))
      i++
      continue
    }
    // the rows that go with it: close below, either split the same way or a piece inside one of its columns
    let j = i + 1
    while (j < rows.length) {
      const gap = (rows[j - 1].y - rows[j].y) / Math.max(rows[j].size, 1)
      if (gap > 2.2 || !segs[j].length || Math.abs(rows[j].size - rows[i].size) > 1.5) break
      const gs = gutters(segs.slice(i, j))
      if (!gs.length) break
      // it mustn't run across a gap between columns
      if (segs[j].some((g) => gs.some((c) => g.x0 < c.x1 - 1 && g.x1 > c.x0 + 1))) {
        if (segs[j].length < 2) break
        // split differently: still columns, if the gaps it leaves are there
        if (!gutters(segs.slice(i, j + 1)).length) break
      }
      j++
    }
    const block = segs.slice(i, j)
    const gs = gutters(block)
    if (block.filter((s) => s.length >= 2).length < 2 || !gs.length) {
      out.push(lineOf(segs[i], rows[i], page))
      i++
      continue
    }
    const ncols = gs.length + 1
    const colOf = (g: Seg) => gs.filter((c) => c.x1 <= (g.x0 + g.x1) / 2).length
    const blockRows = rows.slice(i, j)
    const x0 = Math.min(...block.flat().map((g) => g.x0))
    const x1 = Math.max(...block.flat().map((g) => g.x1))
    const colW = Array.from({ length: ncols }, (_, c) => {
      const inCol = block.flat().filter((g) => colOf(g) === c)
      return inCol.length ? Math.max(...inCol.map((g) => g.x1)) - Math.min(...inCol.map((g) => g.x0)) : 0
    })
    const head = block[0].length >= 2 && block[0].every((g) => g.bold) && block.length > 1 && !block[1].every((g) => g.bold)
    // two wide columns of running text: read each top to bottom
    if (ncols === 2 && !head && block.length >= 8 && colW.every((w) => w >= (x1 - x0) * 0.35)) {
      for (let c = 0; c < ncols; c++)
        block.forEach((s, k) => {
          const inCol = s.filter((g) => colOf(g) === c)
          if (inCol.length) out.push(lineOf(inCol, blockRows[k], page))
        })
      i = j
      continue
    }
    // a table: its rows start at a bigger gap – or, evenly spaced, where a line doesn't carry on a cell's wrapped text
    const gapsAfterHead = blockRows.slice(head ? 2 : 1).map((r, k) => blockRows[k + (head ? 1 : 0)].y - r.y)
    const step = gapsAfterHead.length ? Math.min(...gapsAfterHead) : 0
    const padded = gapsAfterHead.some((g) => g > step * 1.15)
    const table: Run[][][] = []
    let prevCells: (Seg | null)[] = []
    block.forEach((s, k) => {
      const cells: (Seg | null)[] = Array(ncols).fill(null)
      for (const g of s) {
        const c = colOf(g)
        if (cells[c]) {
          const runs = joinRuns(cells[c]!.runs, g.runs)
          cells[c] = { ...g, x0: cells[c]!.x0, runs, text: runsText(runs) }
        } else cells[c] = g
      }
      let fresh = k === 0 || (head && k === 1)
      if (!fresh) {
        if (padded) fresh = blockRows[k - 1].y - blockRows[k].y > step * 1.15
        else
          fresh = !cells.every((g, c) => {
            if (!g) return true
            const p = prevCells[c]
            if (!p) return false
            // wrapped text goes on in lower case, or after a word a sentence can't stop at
            return !/[.!?]$/.test(p.text) && (/^\p{Ll}/u.test(g.text) || WRAPS.test(p.text))
          })
      }
      if (fresh) table.push(Array.from({ length: ncols }, () => []))
      const cur = table[table.length - 1]
      cells.forEach((g, c) => {
        if (g) cur[c] = cur[c].length ? joinRuns(cur[c], g.runs) : g.runs
      })
      prevCells = cells.map((g, c) => g ?? (fresh ? null : prevCells[c]))
    })
    const text = table.map((r) => r.map(runsText).join(' | ')).join(' / ')
    out.push({ text, runs: [{ s: text, b: false, i: false }], size: rows[i].size, bold: false, y: rows[i].y, x: x0, page, gap: 0, table: { head, rows: table, bottom: rows[j - 1].y } })
    i = j
  }
  return out
}

/** pdfjs draws on these (it needs a canvas for patterns and masks too). */
class CanvasFactory {
  constructor(private napi: typeof import('@napi-rs/canvas')) {}
  create(width: number, height: number) {
    const canvas = this.napi.createCanvas(Math.max(1, width), Math.max(1, height))
    return { canvas, context: canvas.getContext('2d') }
  }
  reset(c: { canvas: { width: number; height: number } }, width: number, height: number) {
    c.canvas.width = width
    c.canvas.height = height
  }
  destroy(c: { canvas: { width: number; height: number } | null; context: unknown }) {
    if (c.canvas) (c.canvas.width = 0), (c.canvas.height = 0)
    c.canvas = null
    c.context = null
  }
}

/** The PDF's lines, page by page (headers, footers and page numbers left out) – and its figures, as pictures. */
async function readLines(data: Buffer): Promise<{ lines: Line[]; title: string; pages: number }> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
  // drawing the figures needs @napi-rs/canvas; without it, the text only
  const napi = await import('@napi-rs/canvas').catch(() => null)
  const require = createRequire(import.meta.url)
  const fonts = (() => {
    try {
      return path.join(path.dirname(require.resolve('pdfjs-dist/package.json')), 'standard_fonts') + path.sep
    } catch {
      return undefined
    }
  })()
  const doc = await pdfjs.getDocument({
    data: new Uint8Array(data),
    isEvalSupported: false,
    useSystemFonts: false,
    disableFontFace: true,
    verbosity: 0,
    ...(fonts ? { standardFontDataUrl: fonts } : {}),
    ...(napi ? { CanvasFactory: class extends CanvasFactory { constructor() { super(napi!) } } } : {}),
  } as Parameters<typeof pdfjs.getDocument>[0]).promise
  const info = (await doc.getMetadata().catch(() => null))?.info as { Title?: string } | undefined
  const lines: Line[] = []
  /** each page's pictures (embedded images), for finding figures */
  const imageBoxes = new Map<number, Box[]>()
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p)
    // the operator list first: it loads the page's fonts, whose real names ("Roboto-BoldItalic") say bold and italic
    const ops = await page.getOperatorList().catch(() => null)
    const content = await page.getTextContent()
    const styles = content.styles as Record<string, { fontFamily?: string }>
    const objs = (page as unknown as { commonObjs?: { has(id: string): boolean; get(id: string): { name?: string } | null } }).commonObjs
    const fontNames = new Map<string, string>()
    const fontName = (id: string) => {
      if (!fontNames.has(id)) {
        let name = ''
        try {
          if (objs?.has(id)) name = objs.get(id)?.name ?? ''
        } catch {
          /* not loaded */
        }
        fontNames.set(id, `${name} ${id} ${styles[id]?.fontFamily ?? ''}`)
      }
      return fontNames.get(id)!
    }
    // items into rows: on the same line (a smaller superscript, like ®, too)
    const rows: Row[] = []
    for (const it of content.items as { str: string; transform: number[]; fontName: string; width: number }[]) {
      if (!it.str) continue
      const size = Math.round(Math.hypot(it.transform[2], it.transform[3]) * 10) / 10
      const x = it.transform[4]
      const y = it.transform[5]
      const name = fontName(it.fontName)
      const part: Part = { x, w: Math.max(0, it.width || 0), s: it.str, b: BOLD.test(name), i: ITALIC.test(name) }
      let row = rows.find((r) => Math.abs(r.y - y) < Math.max(2, Math.max(r.size || size, size) * 0.5))
      if (!row) rows.push((row = { y, size: 0, parts: [] }))
      if (it.str.trim() && size > row.size) (row.size = size), (row.y = y)
      row.parts.push(part)
    }
    rows.sort((a, b) => b.y - a.y)
    let prevY: number | null = null
    let prevSize = 0
    for (const l of layoutPage(rows, p)) {
      l.gap = prevY === null ? 9 : (prevY - l.y) / Math.max(prevSize, l.size, 1)
      lines.push(l)
      prevY = l.table ? l.table.bottom : l.y
      prevSize = l.size
    }
    // where its pictures are: each image's unit square through the transforms in force
    if (napi) {
      const boxes: Box[] = []
      if (ops) {
        const O = pdfjs.OPS
        let ctm = [1, 0, 0, 1, 0, 0]
        const stack: number[][] = []
        ops.fnArray.forEach((fn, i) => {
          const args = ops.argsArray[i] as unknown[]
          if (fn === O.save) stack.push(ctm)
          else if (fn === O.restore) ctm = stack.pop() ?? ctm
          else if (fn === O.transform) ctm = mul(ctm, args as number[])
          else if (fn === O.paintFormXObjectBegin) {
            stack.push(ctm)
            if (Array.isArray(args[0]) && args[0].length === 6) ctm = mul(ctm, args[0] as number[])
          } else if (fn === O.paintFormXObjectEnd) ctm = stack.pop() ?? ctm
          else if (fn === O.paintImageXObject || fn === O.paintInlineImageXObject || fn === O.paintImageMaskXObject) {
            const pts = [
              [0, 0],
              [1, 0],
              [0, 1],
              [1, 1],
            ].map(([u, v]) => [ctm[0] * u + ctm[2] * v + ctm[4], ctm[1] * u + ctm[3] * v + ctm[5]])
            boxes.push({ x0: Math.min(...pts.map((q) => q[0])), x1: Math.max(...pts.map((q) => q[0])), y0: Math.min(...pts.map((q) => q[1])), y1: Math.max(...pts.map((q) => q[1])) })
          }
        })
      }
      imageBoxes.set(p, boxes)
    }
    page.cleanup()
  }
  // the same line at the top or bottom of most pages (a running header or footer), and page numbers
  const norm = (t: string) => t.replace(/\d+/g, '#').toLowerCase()
  const edge = new Map<string, Set<number>>()
  const byPage = new Map<number, Line[]>()
  for (const l of lines) byPage.set(l.page, [...(byPage.get(l.page) ?? []), l])
  for (const [p, ls] of byPage) for (const l of [...ls.slice(0, 2), ...ls.slice(-2)]) edge.set(norm(l.text), (edge.get(norm(l.text)) ?? new Set()).add(p))
  const repeated = new Set([...edge].filter(([, pages]) => pages.size >= Math.max(3, doc.numPages * 0.4)).map(([t]) => t))
  // a header or footer that changes a little from page to page ("Section 6 Game Details … 40 of 166"):
  // the same place, the same first word and a number in it, on most pages
  const place = (l: Line) => `${Math.round(l.y / 3)}|${norm(l.text).split(' ')[0]}`
  const placed = new Map<string, Set<number>>()
  for (const [p, ls] of byPage) for (const l of [...ls.slice(0, 2), ...ls.slice(-2)]) if (/\d/.test(l.text)) placed.set(place(l), (placed.get(place(l)) ?? new Set()).add(p))
  const repeatedPlace = new Set([...placed].filter(([k, pages]) => pages.size >= Math.max(3, doc.numPages * 0.4) && /\p{L}{3}/u.test(k)).map(([k]) => k))
  let kept = lines.filter((l) => {
    const ls = byPage.get(l.page)!
    const atEdge = ls.indexOf(l) < 2 || ls.indexOf(l) >= ls.length - 2
    if (atEdge && repeated.has(norm(l.text))) return false
    if (atEdge && /\d/.test(l.text) && repeatedPlace.has(place(l))) return false
    // "40 of 166", "Page 40": this page's number
    if (atEdge && new RegExp(`(^|\\D)${l.page}\\s*(of|/)\\s*${doc.numPages}(\\D|$)|\\bpage\\s*${l.page}\\b`, 'i').test(l.text)) return false
    if (atEdge && /^(page\s*)?\d{1,4}(\s*(of|\/)\s*\d{1,4})?$/i.test(l.text)) return false
    return true
  })
  if (napi) kept = await withFigures(doc, kept, imageBoxes, napi)
  return { lines: kept, title: info?.Title?.trim() ?? '', pages: doc.numPages }
}

/**
 * The figures, as pictures where they are on the page: below (or above) each
 * "Figure …" caption, down to the next line of body text – drawings made of
 * lines and shapes as much as embedded pictures – and pictures without a
 * caption (not the logo on every page). The words inside a figure (its labels)
 * are in the picture, so they leave the text.
 */
async function withFigures(
  doc: { numPages: number; getPage(n: number): Promise<{ view: number[]; getViewport(o: { scale: number }): { width: number; height: number; convertToViewportRectangle(r: number[]): number[] }; render(o: object): { promise: Promise<void> }; cleanup(): void }> },
  lines: Line[],
  imageBoxes: Map<number, Box[]>,
  napi: typeof import('@napi-rs/canvas'),
): Promise<Line[]> {
  // the body text: its size, and the left edges paragraphs start at
  const chars = new Map<number, number>()
  for (const l of lines) chars.set(l.size, (chars.get(l.size) ?? 0) + l.text.length)
  const body = [...chars].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 10
  const bodyLines = lines.filter((l) => Math.abs(l.size - body) < 0.6)
  const xs = new Map<number, number>()
  for (const l of bodyLines) xs.set(Math.round(l.x), (xs.get(Math.round(l.x)) ?? 0) + 1)
  const margins = [...xs].filter(([, n]) => n >= Math.max(2, bodyLines.length * 0.03)).map(([x]) => x)
  if (!margins.length) return lines
  const left = Math.min(...margins)
  const isBody = (l: Line) => Math.abs(l.size - body) < 0.6 && margins.some((m) => Math.abs(l.x - m) < 4) && !CAPTION.test(l.text)
  // the same picture in the same place on many pages: a logo
  const seen = new Map<string, number>()
  for (const boxes of imageBoxes.values()) for (const b of boxes) {
    const k = [b.x0, b.y0, b.x1, b.y1].map(Math.round).join(',')
    seen.set(k, (seen.get(k) ?? 0) + 1)
  }
  const out: Line[] = []
  const byPage = new Map<number, Line[]>()
  for (const l of lines) byPage.set(l.page, [...(byPage.get(l.page) ?? []), l])
  for (const p of [...new Set(lines.map((l) => l.page)), ...imageBoxes.keys()].filter((v, i, a) => a.indexOf(v) === i).sort((a, b) => a - b)) {
    const ls = byPage.get(p) ?? []
    const page = await doc.getPage(p)
    const [, , width] = page.view
    const lowest = ls.length ? Math.min(...ls.map((l) => l.y)) - 6 : page.view[1] + 36
    const pics = (imageBoxes.get(p) ?? []).filter(
      (b) => b.x1 - b.x0 >= 50 && b.y1 - b.y0 >= 30 && (seen.get([b.x0, b.y0, b.x1, b.y1].map(Math.round).join(',')) ?? 0) < 3,
    )
    // a line a figure ends at: body text, a heading, another caption
    const stops = (l: Line) => isBody(l) || l.size > body * 1.1 || CAPTION.test(l.text)
    /** each figure: where it may be, best first (the first with something drawn in it is used) */
    const wanted: { alt: string; boxes: Box[] }[] = []
    const used = new Set<Box>()
    ls.forEach((c, i) => {
      if (!CAPTION.test(c.text) || c.text.length > 160) return
      const options: Box[] = []
      // a picture right above or below the caption: that's it
      const near = pics.filter((b) => !used.has(b) && ((b.y0 >= c.y - 2 && b.y0 - (c.y + c.size) < 40) || (b.y1 <= c.y + c.size && c.y - b.y1 < 40)))
      if (near.length) {
        near.forEach((b) => used.add(b))
        options.push({ x0: Math.min(...near.map((b) => b.x0)) - 2, x1: Math.max(...near.map((b) => b.x1)) + 2, y0: Math.min(...near.map((b) => b.y0)) - 2, y1: Math.max(...near.map((b) => b.y1)) + 2 })
      }
      // a drawing: below the caption down to the next line of text, or above it up to the line before
      const next = ls.slice(i + 1).find(stops)
      const prev = ls.slice(0, i).reverse().find(stops)
      const below = { x0: left - 6, x1: width - left + 6, y1: c.y - c.size * 0.35, y0: next ? next.y + next.size * 0.95 : lowest }
      const above = { x0: left - 6, x1: width - left + 6, y1: prev ? prev.y - prev.size * 0.3 : page.view[3] - 36, y0: c.y + c.size * 1.05 }
      for (const o of [below, above]) if (o.y1 - o.y0 >= 30) options.push(o)
      if (options.length) wanted.push({ alt: c.text, boxes: options })
    })
    // pictures with no caption
    for (const b of pics) if (!used.has(b)) wanted.push({ alt: 'Picture', boxes: [{ x0: b.x0 - 2, x1: b.x1 + 2, y0: b.y0 - 2, y1: b.y1 + 2 }] })
    if (!wanted.length) {
      out.push(...ls)
      page.cleanup()
      continue
    }
    // the page, drawn at twice its size; each figure cut out of it
    const scale = 2
    const viewport = page.getViewport({ scale })
    const canvas = napi.createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height))
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    try {
      await page.render({ canvasContext: ctx, viewport }).promise
    } catch {
      out.push(...ls)
      page.cleanup()
      continue
    }
    const regions: (Box & { alt: string })[] = []
    const figures: Line[] = []
    for (const w of wanted) {
      for (const r of w.boxes) {
        const [ax, ay, bx, by] = viewport.convertToViewportRectangle([r.x0, r.y0, r.x1, r.y1])
        const sx = Math.max(0, Math.floor(Math.min(ax, bx)))
        const sy = Math.max(0, Math.floor(Math.min(ay, by)))
        const sw = Math.min(canvas.width - sx, Math.ceil(Math.abs(bx - ax)))
        const sh = Math.min(canvas.height - sy, Math.ceil(Math.abs(by - ay)))
        if (sw < 20 || sh < 20) continue
        // something drawn there (not a blank strip of page)?
        const px = ctx.getImageData(sx, sy, sw, sh).data
        let ink = 0
        let n = 0
        for (let k = 0; k < px.length; k += 4 * 7) {
          n++
          if (px[k] < 235 || px[k + 1] < 235 || px[k + 2] < 235) ink++
        }
        if (ink / n < 0.02) continue
        const cut = napi.createCanvas(sw, sh)
        cut.getContext('2d').drawImage(canvas, sx, sy, sw, sh, 0, 0, sw, sh)
        regions.push({ ...r, alt: w.alt })
        figures.push({ text: '', runs: [], size: body, bold: false, y: r.y1, x: r.x0, page: p, gap: 9, figure: { png: cut.toBuffer('image/png'), alt: w.alt } })
        break
      }
    }
    page.cleanup()
    // the page's lines without the figures' labels, and the figures, top to bottom
    const inFigure = (l: Line) => regions.some((r) => l.y < r.y1 && l.y > r.y0 && l.x >= r.x0 - 2 && l.x <= r.x1)
    out.push(...[...ls.filter((l) => !inFigure(l)), ...figures].sort((a, b) => b.y - a.y))
  }
  return out
}

/** The manual's sections: split at its biggest headings (or by pages, if it has none). */
export async function pdfSections(data: Buffer): Promise<{ title: string; sections: PdfSection[]; pages: number }> {
  const { lines, title: metaTitle, pages } = await readLines(data)
  if (!lines.length) throw new Error('No text in this PDF (it may be scanned pictures of pages) – it was kept as a file instead.')
  // the body's size: the one most of the text is in
  const chars = new Map<number, number>()
  for (const l of lines) chars.set(l.size, (chars.get(l.size) ?? 0) + l.text.length)
  const body = [...chars].sort((a, b) => b[1] - a[1])[0][0]
  // headings: bigger than the body (or bold on a line of its own), short, not a sentence
  const isHeading = (l: Line) => !l.table && l.text.length <= 140 && !/[.,;:]$/.test(l.text) && /\p{L}/u.test(l.text) && (l.size >= body * 1.12 || (l.bold && l.gap > 1.4 && l.size >= body && l.text.length <= 90))
  const headSizes = [...new Set(lines.filter(isHeading).map((l) => l.size))].sort((a, b) => b - a)
  const level = (l: Line) => Math.min(3, headSizes.indexOf(l.size) + 1) || 3

  // blocks: headings, list items and paragraphs
  type Block =
    | { kind: 'h'; level: number; text: string; page: number }
    | { kind: 'p'; text: string; runs: Run[]; page: number }
    | { kind: 'li'; text: string; runs: Run[]; page: number; x: number }
    | { kind: 'img'; png: Buffer; alt: string; page: number }
    | { kind: 'table'; head: boolean; rows: Run[][][]; page: number }
  const blocks: Block[] = []
  const BULLET = /^([•◦▪●○■□–—\-−*·➢►✓§]|o(?=\s)|\(?[a-z0-9]{1,3}[.)])\s+/i
  // how long a full line of body text usually is (a shorter one can end a paragraph)
  const bodyLens = lines.filter((l) => l.size === body && !l.figure).map((l) => l.text.length).sort((a, b) => a - b)
  const typical = bodyLens[Math.floor(bodyLens.length * 0.75)] ?? 80
  let prev: Line | null = null
  for (const l of lines) {
    if (l.figure) {
      blocks.push({ kind: 'img', png: l.figure.png, alt: l.figure.alt, page: l.page })
      prev = null
      continue
    }
    if (l.table) {
      const last = blocks[blocks.length - 1]
      const width = (rows: Run[][][]) => rows[0]?.length ?? 0
      // a table that goes on over the page: one table (its header row, repeated on the new page, once)
      if (last?.kind === 'table' && last.page !== l.page && width(last.rows) === width(l.table.rows)) {
        const same = (a: Run[][], b: Run[][]) => a.map(runsText).join('|') === b.map(runsText).join('|')
        const rows = l.table.head && last.head && same(last.rows[0], l.table.rows[0]) ? l.table.rows.slice(1) : l.table.rows
        last.rows.push(...rows)
        last.page = l.page
      } else blocks.push({ kind: 'table', head: l.table.head, rows: l.table.rows, page: l.page })
      prev = null
      continue
    }
    const last = blocks[blocks.length - 1]
    const before = prev
    prev = l
    if (isHeading(l)) {
      // a heading over two lines
      if (last?.kind === 'h' && l.gap < 1.6 && level(l) === last.level) last.text += ` ${l.text}`
      else blocks.push({ kind: 'h', level: level(l), text: l.text, page: l.page })
      continue
    }
    const bullet = BULLET.exec(l.text)
    // a rule's number ("R12.", "G301.") isn't a list marker: it's what the rule is called
    if (bullet && !/^[a-z]{1,3}\d{1,4}[.)]$/i.test(bullet[1]) && bullet[1] !== 'O' && (/^([•◦▪●○■□–—\-−*·➢►✓§]|o)$/.test(bullet[1]) || l.gap > 1.2)) {
      blocks.push({ kind: 'li', text: l.text.slice(bullet[0].length), runs: dropChars(l.runs, bullet[0].length), page: l.page, x: l.x })
      continue
    }
    // a new paragraph: a rule starts its own (G302 …), and so does the line after
    // a short one that ends a sentence (the paragraph above ended there)
    const startsRule = /^[A-Z]{1,3}\d{2,4}\b/.test(l.text)
    const prevEnded = Boolean(before && /[.!?:]$/.test(before.text) && before.text.length < typical * 0.7)
    // carries on the paragraph above (close below it), else a new one
    if (last && (last.kind === 'p' || last.kind === 'li') && l.gap < 1.6 && l.page === last.page && !startsRule && !prevEnded) {
      last.text = /[\p{L}]-$/u.test(last.text) ? last.text.slice(0, -1) + l.text : `${last.text} ${l.text}`
      last.runs = joinRuns(last.runs, l.runs)
    } else if (last && (last.kind === 'p' || last.kind === 'li') && l.page !== last.page && !/[.!?:]$/.test(last.text) && /^\p{Ll}/u.test(l.text) && !startsRule) {
      // a sentence that runs on to the next page
      last.text = `${last.text} ${l.text}`
      last.runs = joinRuns(last.runs, l.runs)
    } else blocks.push({ kind: 'p', text: l.text, runs: l.runs, page: l.page })
  }

  // the sections: at the biggest headings that split it into several parts
  const splitLevel = [1, 2, 3].find((lv) => blocks.filter((b) => b.kind === 'h' && b.level === lv).length >= 2)
  const parts: Block[][] = []
  if (splitLevel) {
    for (const b of blocks) {
      if (b.kind === 'h' && b.level <= splitLevel) parts.push([b])
      else if (parts.length) parts[parts.length - 1].push(b)
      else parts.push([b])
    }
  } else {
    // no headings to go by: about ten pages a part
    for (const b of blocks) {
      const n = Math.floor((b.page - 1) / 10)
      ;(parts[n] ??= []).push(b)
    }
  }
  // a title: the PDF's own, or its first heading – not "Contents", which says nothing about it
  const firstHead = blocks.find((b) => b.kind === 'h')?.text ?? ''
  const named = metaTitle || (GENERIC_TITLE.test(firstHead) ? '' : firstHead)
  const docTitle = named || firstHead || 'PDF'
  const sections: PdfSection[] = parts
    .filter((p) => p && p.length)
    .map((p, i) => {
      const head = p[0].kind === 'h' ? p[0].text : splitLevel ? (i === 0 ? docTitle : `Part ${i + 1}`) : `Pages ${p[0].page}–${p[p.length - 1].page}`
      let html = ''
      /** the open lists, by how far in their bullets are */
      const lists: number[] = []
      const closeLists = (above = -Infinity) => {
        while (lists.length && lists[lists.length - 1] > above + 6) (html += '</li></ul>'), lists.pop()
      }
      for (const [j, b] of p.entries()) {
        if (b.kind !== 'li') closeLists()
        if (b.kind === 'h') html += `<h${j === 0 ? 1 : Math.min(6, b.level - (splitLevel ?? 1) + 1 + 0)}>${esc(b.text)}</h${j === 0 ? 1 : Math.min(6, b.level - (splitLevel ?? 1) + 1 + 0)}>`
        else if (b.kind === 'li') {
          // further in than the item above: a list inside it; back out: that list ends
          closeLists(b.x)
          if (!lists.length || b.x > lists[lists.length - 1] + 6) (html += '<ul>'), lists.push(b.x)
          else html += '</li>'
          html += `<li>${runsHtml(b.runs)}`
        } else if (b.kind === 'img') html += `<p><img src="data:image/png;base64,${b.png.toString('base64')}" alt="${esc(b.alt).replace(/"/g, '&quot;')}"></p>`
        else if (b.kind === 'table') {
          // a header cell is bold anyway
          const cell = (tag: string, c: Run[]) => `<${tag}>${runsHtml(tag === 'th' ? c.map((r) => ({ ...r, b: false })) : c)}</${tag}>`
          html += `<table>${b.rows.map((r, k) => `<tr>${r.map((c) => cell(b.head && k === 0 ? 'th' : 'td', c)).join('')}</tr>`).join('')}</table>`
        } else html += `<p>${runsHtml(b.runs)}</p>`
      }
      closeLists()
      if (p[0].kind !== 'h') html = `<h1>${esc(head)}</h1>${html}`
      return { title: head.slice(0, 120), html: `<html><head><title>${esc(head)}</title></head><body><main>${html}</main></body></html>`, pages: [p[0].page, p[p.length - 1].page] as [number, number] }
    })
  return { title: named, sections, pages }
}
