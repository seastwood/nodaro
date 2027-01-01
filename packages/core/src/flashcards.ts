import { newId } from './ids'

/**
 * Flash card decks in a note (web: editor/flashcards.tsx; server: ai.ts makeFlashcards)
 * =====================================================================================
 *
 * A deck is one block in a note: its cards (front and back) and how well each
 * is known live in the block's `cards` attribute as JSON, so a deck syncs,
 * works offline and moves with the note like anything else in it.
 *
 * Studying is rated like Anki (Again, Hard, Good, Easy), and when a card comes back is worked out
 * from its answers by FSRS (fsrs.ts). What that remembers of a card (`mem`) is in the deck with it, and a
 * second time in the note (decks.ts keepMemory), as apps from before FSRS leave it out of the decks they
 * save. Those go by five boxes with fixed gaps, so `box` is still kept: the one closest to the card's gap.
 *
 * A side may have pictures (attachment ids, like an image block's), e.g. from
 * an Anki package (server: ankiImport.ts) or added in the card list.
 *
 * A card made from something you read remembers where (`src`): studying it can go back there.
 */

/** Where a card was made from: a note, a passage in a book in it, or a file in it. */
export interface CardSource {
  noteId: string
  /** the first words of the text it's from, to find it in the note */
  find?: string
  /** the book, and the place in it (an EPUB CFI) */
  book?: string
  cfi?: string
  /** a file in the note, e.g. a PDF (its attachment id) */
  file?: string
  /** what it's called: a chapter, a file's name */
  label?: string
}

/** What FSRS remembers of a card (fsrs.ts). */
export interface CardMemory {
  /** how many days it lasts in your memory */
  s: number
  /** how hard it is for you, 1 to 10 */
  d: number
  /** when it was last answered (ms) */
  at: number
}

/** A card's memory from anything stored or sent; undefined when it isn't one. */
export function cardMemory(v: unknown): CardMemory | undefined {
  const { s, d, at } = (v ?? {}) as Record<string, unknown>
  const num = (x: unknown, min: number, max: number): x is number => typeof x === 'number' && x >= min && x <= max
  return num(s, 0.001, 36_500) && num(d, 1, 10) && num(at, 1, 8e15) ? { s, d, at } : undefined
}

export interface Flashcard {
  id: string
  front: string
  back: string
  /** how long its gap is, 0 (new or missed) … 5 (a month or more): see BOX_DAYS */
  box?: number
  /** when it's next due (ms); absent: due now */
  due?: number
  /** absent: new, or last studied in an app from before FSRS */
  mem?: CardMemory
  /** the AI model that made it ("Ollama · qwen3:8b"); absent: written or imported by hand */
  by?: string
  /** pictures on the front and back (attachment ids) */
  frontImgs?: string[]
  backImgs?: string[]
  src?: CardSource
}

/** A card's source from anything stored or sent; undefined when it names no note. */
export function cardSource(v: unknown): CardSource | undefined {
  if (!v || typeof v !== 'object') return undefined
  const o = v as Record<string, unknown>
  if (typeof o.noteId !== 'string' || !/^[a-z0-9]{8,64}$/.test(o.noteId)) return undefined
  const str = (x: unknown, max: number) => (typeof x === 'string' && x.trim() && x.length <= max ? x.trim() : undefined)
  const src: CardSource = { noteId: o.noteId }
  const book = str(o.book, 100)
  const cfi = str(o.cfi, 1000)
  if (book && cfi) Object.assign(src, { book, cfi })
  else {
    const file = str(o.file, 64)
    if (file) src.file = file
  }
  const find = str(o.find, 200)
  if (find) src.find = find
  if (typeof o.label === 'string' && o.label.trim()) src.label = o.label.trim().slice(0, 120)
  return src
}

/** How well an answer went (Again: missed it). */
export type Grade = 'again' | 'hard' | 'good' | 'easy'
export const GRADES: Grade[] = ['again', 'hard', 'good', 'easy']

const MAX_IMGS = 8
const imgList = (v: unknown): string[] | undefined => {
  if (!Array.isArray(v)) return undefined
  const ids = v.filter((x): x is string => typeof x === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test(x)).slice(0, MAX_IMGS)
  return ids.length ? ids : undefined
}
/** The card with its pictures (empty lists left off). */
const withImgs = (card: Flashcard, front: unknown, back: unknown): Flashcard => {
  const f = imgList(front)
  const b = imgList(back)
  if (f) card.frontImgs = f
  if (b) card.backImgs = b
  return card
}
/** Every picture a deck's cards use (so they sync, go offline and in exports with the note). */
export const cardImages = (cards: Flashcard[]): string[] => [...new Set(cards.flatMap((c) => [...(c.frontImgs ?? []), ...(c.backImgs ?? [])]))]

/** The gap in days each box stands for. */
export const BOX_DAYS = [0, 1, 3, 7, 14, 30]
export const MAX_CARDS = 1000
const MAX_SIDE = 2000

/** The cards of a deck from its attribute (anything broken left out). */
export function readCards(json: unknown): Flashcard[] {
  let raw: unknown
  try {
    raw = typeof json === 'string' ? JSON.parse(json || '[]') : json
  } catch {
    return []
  }
  if (!Array.isArray(raw)) return []
  const out: Flashcard[] = []
  for (const c of raw) {
    if (!c || typeof c !== 'object') continue
    const o = c as Record<string, unknown>
    const front = typeof o.front === 'string' ? o.front : ''
    const back = typeof o.back === 'string' ? o.back : ''
    const card = withImgs({ id: typeof o.id === 'string' && o.id ? o.id : newId(), front, back }, o.frontImgs, o.backImgs)
    if (!front && !back && !card.frontImgs && !card.backImgs) continue
    if (typeof o.box === 'number' && o.box > 0) card.box = Math.min(BOX_DAYS.length - 1, Math.floor(o.box))
    if (typeof o.due === 'number' && o.due > 0) card.due = o.due
    const mem = card.box || card.due ? cardMemory(o.mem) : undefined
    if (mem) card.mem = mem
    if (typeof o.by === 'string' && o.by) card.by = o.by.slice(0, 120)
    const src = cardSource(o.src)
    if (src) card.src = src
    out.push(card)
  }
  return out.slice(0, MAX_CARDS)
}

export const writeCards = (cards: Flashcard[]) => JSON.stringify(cards.slice(0, MAX_CARDS))

export const isDue = (c: Flashcard, now = Date.now()) => !c.due || c.due <= now

/** The box closest to a gap of this many days (1 and up). */
export const boxFor = (days: number) => BOX_DAYS.reduce((box, d, i) => (i && days >= d ? i : box), 1)

/** Every card new again (who made it is kept). */
export const resetCards = (cards: Flashcard[]): Flashcard[] => cards.map(({ box: _b, due: _d, mem: _m, ...c }) => c)

/** A side as compared for duplicates: case, spacing, quotes and end punctuation don't count. */
const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/[‘’`]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/\s+/g, ' ')
    .replace(/^[\s"'*_-]+|[\s"'*_.?!:;,-]+$/g, '')

/**
 * The deck with more cards added, leaving out duplicates: the same front and back (however
 * written), or with `sameFront`, the same question at all (AI-made cards: a model asked for
 * "different cards" often asks the same thing again with the answer worded differently).
 * New ids unless `keepIds` (cards moved from another deck keep their id and progress).
 */
export function mergeCards(
  cards: Flashcard[],
  more: Partial<Flashcard>[],
  opts: { sameFront?: boolean; keepIds?: boolean } = {},
): { cards: Flashcard[]; added: number; skipped: number } {
  const pics = (c: Partial<Flashcard>) => [...(c.frontImgs ?? []), '|', ...(c.backImgs ?? [])].join(',')
  const key = (c: Partial<Flashcard> & { front: string; back: string }) => (opts.sameFront ? norm(c.front) : `${norm(c.front)}\u0000${norm(c.back)}\u0000${pics(c)}`)
  const have = new Set(cards.map(key))
  if (opts.sameFront) for (const c of cards) have.add(`${norm(c.front)}\u0000${norm(c.back)}\u0000${pics(c)}`)
  const ids = new Set(cards.map((c) => c.id))
  const fresh: Flashcard[] = []
  let skipped = 0
  for (const m of more) {
    const front = clip(String(m.front ?? ''))
    const back = clip(String(m.back ?? ''))
    const imgs = withImgs({ id: '', front, back }, m.frontImgs, m.backImgs)
    if (!front && !back && !imgs.frontImgs && !imgs.backImgs) continue
    const k = key(imgs)
    if (have.has(k)) {
      skipped++
      continue
    }
    have.add(k)
    const card: Flashcard = { ...imgs, id: opts.keepIds && m.id && !ids.has(m.id) ? m.id : newId() }
    if (opts.keepIds || m.box || m.due) {
      if (m.box) card.box = m.box
      if (m.due) card.due = m.due
      if (m.mem) card.mem = m.mem
    }
    if (m.by) card.by = String(m.by).slice(0, 120)
    const src = cardSource(m.src)
    if (src) card.src = src
    ids.add(card.id)
    fresh.push(card)
  }
  const room = Math.max(0, MAX_CARDS - cards.length)
  return { cards: [...cards, ...fresh.slice(0, room)], added: Math.min(room, fresh.length), skipped }
}

/** Fisher–Yates: the same items in a random order. */
export function shuffled<T>(items: T[]): T[] {
  const out = items.slice()
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[out[i], out[j]] = [out[j], out[i]]
  }
  return out
}

const clip = (s: string) => s.trim().slice(0, MAX_SIDE)

/** Split one CSV/TSV line, minding quotes ("a, b","c"). */
function splitDelimited(line: string, sep: string): string[] {
  const out: string[] = []
  let cur = ''
  let q = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (q) {
      if (ch === '"' && line[i + 1] === '"') (cur += '"'), i++
      else if (ch === '"') q = false
      else cur += ch
    } else if (ch === '"' && cur.trim() === '') (q = true), (cur = '')
    else if (ch === sep) (out.push(cur), (cur = ''))
    else cur += ch
  }
  out.push(cur)
  return out
}

/** Anki's exports have HTML in the fields: plain text of it. Pictures go into `pics` (their file names) when given. */
function fromHtml(s: string, pics?: string[]): string {
  s = s.replace(/\[sound:[^\]]*\]/g, '')
  if (!/<[a-z/][^>]*>|&[a-z#0-9]+;/i.test(s)) return s
  return s
    .replace(/<img\b[^>]*?\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))[^>]*>/gi, (_m, a?: string, b?: string, c?: string) => {
      const name = decodeEntities(a ?? b ?? c ?? '').trim()
      if (!name) return ''
      if (pics) return pics.push(name), ''
      return `[picture: ${name}]`
    })
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(div|p|li|h[1-6]|tr)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&[a-z#0-9]+;/gi, decodeEntities)
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
}

function decodeEntities(s: string): string {
  return s.replace(/&(nbsp|lt|gt|quot|apos|amp|#\d+|#x[0-9a-f]+);/gi, (m, e: string) => {
    const k = e.toLowerCase()
    if (k === 'nbsp') return ' '
    if (k === 'lt') return '<'
    if (k === 'gt') return '>'
    if (k === 'quot') return '"'
    if (k === 'apos') return "'"
    if (k === 'amp') return '&'
    const n = k.startsWith('#x') ? parseInt(k.slice(2), 16) : parseInt(k.slice(1), 10)
    return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m
  })
}

const CLOZE = /\{\{c\d+::([\s\S]*?)(?:::([\s\S]*?))?\}\}/g

/** A card from an Anki note's fields (HTML), with the file names of its pictures on each side. */
export interface AnkiCard {
  front: string
  back: string
  frontPics: string[]
  backPics: string[]
}

/**
 * One card from all of an Anki note's fields, so nothing is lost: the first field is the front
 * and every other field that has something goes on the back, one after another (an Anki note
 * often has more than two: "Ares (4)", "Is the god / goddess of…", "War", a picture…).
 * A cloze note ({{c1::…}}) asks with the gaps as […] (or their hint) and shows them filled in.
 */
export function cardFromAnki(fields: string[]): AnkiCard | null {
  const clozeAt = fields.findIndex((f) => /\{\{c\d+::/.test(f))
  const frontPics: string[] = []
  const backPics: string[] = []
  let front: string
  const back: string[] = []
  if (clozeAt >= 0) {
    const f = fields[clozeAt]
    front = fromHtml(f.replace(CLOZE, (_m, _a: string, hint?: string) => `[${hint?.trim() || '…'}]`), frontPics)
    back.push(fromHtml(f.replace(CLOZE, (_m, a: string) => a), []))
    fields.forEach((x, i) => i !== clozeAt && back.push(fromHtml(x, backPics)))
  } else {
    front = fromHtml(fields[0] ?? '', frontPics)
    for (const x of fields.slice(1)) back.push(fromHtml(x, backPics))
  }
  const card = { front: clip(front), back: clip(back.map((b) => b.trim()).filter(Boolean).join('\n\n')), frontPics, backPics }
  return card.front || card.back || frontPics.length || backPics.length ? card : null
}

/** Records of a CSV/TSV text: quoted fields may run over several lines. */
function records(text: string, sep: string): string[][] {
  const lines = text.split(/\r?\n/)
  const out: string[][] = []
  let pending = ''
  for (const line of lines) {
    const joined = pending ? pending + '\n' + line : line
    // an odd number of quotes: a quoted field goes on to the next line
    if ((joined.match(/"/g)?.length ?? 0) % 2 === 1) {
      pending = joined
      continue
    }
    pending = ''
    if (joined.trim() && !joined.startsWith('#')) out.push(splitDelimited(joined, sep))
  }
  if (pending.trim()) out.push(splitDelimited(pending, sep))
  return out
}

/**
 * Cards from pasted or imported text, in whatever form it comes:
 * - Anki "Notes in plain text" exports and Quizlet exports (a tab between front and back,
 *   `#separator:` / `#html:` header lines skipped, HTML made plain)
 * - CSV (front,back – a "front,back" header row is skipped)
 * - lines like `front :: back`, `front | back`, `front — back`, `front - back`, `Q: … / A: …`
 * - Markdown: `**front**: back`, a `### heading` with the back under it, `- front` with `  - back` nested
 */
export function parseCards(text: string): Flashcard[] {
  const src = text.replace(/^﻿/, '').replace(/\r\n?/g, '\n').trim()
  if (!src) return []
  const lines = src.split('\n')
  const make = (front: string, back: string): Flashcard | null => {
    const f = clip(fromHtml(front))
    const b = clip(fromHtml(back))
    return f || b ? { id: newId(), front: f, back: b } : null
  }
  const done = (cards: (Flashcard | null)[]) => cards.filter((c): c is Flashcard => c !== null).slice(0, MAX_CARDS)
  const header = (r: string[]) => /^(front|question|term|word|q)$/i.test(r[0]?.trim() ?? '') && /^(back|answer|definition|meaning|a)$/i.test(r[1]?.trim() ?? '')

  // Anki: "#separator:tab", "#guid column:1", "#deck column:3" etc.
  const sepLine = /^#separator:(\w+)/m.exec(src)?.[1]?.toLowerCase()
  const ankiSep = sepLine ? ({ tab: '\t', comma: ',', semicolon: ';', pipe: '|', space: ' ' } as Record<string, string>)[sepLine] : undefined
  // (blank lines kept: they may be inside a quoted field)
  const body = lines.filter((l) => !/^#[\w ]+:/.test(l))
  const filled = body.filter((l) => l.trim())
  const tabbed = filled.filter((l) => l.includes('\t')).length
  if (ankiSep || tabbed >= Math.max(1, filled.length * 0.6)) {
    // columns that aren't the note's fields (1-based in the header)
    const meta = new Set<number>()
    for (const m of src.matchAll(/^#(?:guid|notetype|deck|tags) column:(\d+)/gm)) meta.add(Number(m[1]) - 1)
    const rs = records(body.join('\n'), ankiSep ?? '\t').filter((r) => r.length >= 2)
    return done(
      (header(rs[0] ?? []) ? rs.slice(1) : rs).map((r) => {
        const c = cardFromAnki(r.filter((_, i) => !meta.has(i)))
        if (!c) return null
        // a text export has no pictures in it: their names say what was there
        const side = (t: string, pics: string[]) => clip([t, ...pics.map((n) => `[picture: ${n}]`)].filter(Boolean).join('\n'))
        return { id: newId(), front: side(c.front, c.frontPics), back: side(c.back, c.backPics) }
      }),
    )
  }

  // CSV: most lines have a comma outside quotes, and as many fields
  const csv = records(src, ',')
  if (csv.length >= 2 && csv.filter((r) => r.length >= 2).length >= csv.length * 0.8 && (header(csv[0]) || csv.every((r) => r.length === csv[0].length))) {
    return done((header(csv[0]) ? csv.slice(1) : csv).map((r) => make(r[0], r.slice(1).join(', '))))
  }

  // Q: … A: …
  if (/^\s*Q\s*[:.)]/im.test(src) && /^\s*A\s*[:.)]/im.test(src)) {
    const cards: (Flashcard | null)[] = []
    let q: string | null = null
    let a: string[] = []
    let inA = false
    const push = () => {
      if (q !== null) cards.push(make(q, a.join('\n')))
      ;(q = null), (a = []), (inA = false)
    }
    for (const l of lines) {
      const mq = /^\s*Q\s*[:.)]\s*(.*)$/i.exec(l)
      const ma = /^\s*A\s*[:.)]\s*(.*)$/i.exec(l)
      if (mq) (push(), (q = mq[1]))
      else if (ma && q !== null) ((inA = true), a.push(ma[1]))
      else if (l.trim() && q !== null) (inA ? a.push(l.trim()) : (q += ' ' + l.trim()))
    }
    push()
    return done(cards)
  }

  // ### heading, the back under it
  if (/^#{1,4}\s+\S/m.test(src) && lines.filter((l) => /^#{1,4}\s/.test(l)).length >= 2) {
    const cards: (Flashcard | null)[] = []
    let front: string | null = null
    let back: string[] = []
    const push = () => front !== null && cards.push(make(front, back.join('\n')))
    for (const l of lines) {
      const h = /^#{1,4}\s+(.*)$/.exec(l)
      if (h) (push(), (front = h[1]), (back = []))
      else if (front !== null) back.push(l)
    }
    push()
    return done(cards)
  }

  // - front, with the back nested under it
  const cards: (Flashcard | null)[] = []
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]
    const top = /^[-*•]\s+(.*)$/.exec(l) ?? /^\d+[.)]\s+(.*)$/.exec(l)
    const nested: string[] = []
    while (top && i + 1 < lines.length && /^\s{2,}\S|^\t/.test(lines[i + 1])) nested.push(lines[++i].trim().replace(/^[-*•]\s+/, ''))
    const line = top ? top[1] : l.trim()
    if (!line) continue
    if (nested.length) {
      cards.push(make(line, nested.join('\n')))
      continue
    }
    // **front**: back
    const bold = /^\*\*(.+?)\*\*\s*[:–—-]?\s*(.+)$/.exec(line)
    if (bold) {
      cards.push(make(bold[1], bold[2]))
      continue
    }
    const m = /^(.+?)\s*(?:::|\||\t|\s[—–=]\s|\s-\s|\s->\s|\s→\s)\s*(.+)$/.exec(line) ?? /^([^:]{1,120}):\s+(.+)$/.exec(line)
    if (m) cards.push(make(m[1], m[2]))
  }
  return done(cards)
}

/** A deck as text to export or copy (tab between front and back: Anki and Quizlet import it). */
export function cardsToTsv(cards: Flashcard[]): string {
  const cell = (s: string) => (/[\t\n"]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s)
  return '#separator:tab\n#html:false\n' + cards.map((c) => `${cell(c.front)}\t${cell(c.back)}`).join('\n') + '\n'
}

/** The words of a text and what's between them, to choose the ones a card asks for (joined again, they're the text). */
export const clozeWords = (text: string): string[] => text.split(/(\s+)/).filter(Boolean)

/**
 * A card that asks for the words left out of a text (`hidden`: their places in clozeWords): the front has
 * […] for them, one for words next to each other, and the back is the whole text, as with Anki's cloze cards.
 */
export function clozeCard(text: string, hidden: ReadonlySet<number>): { front: string; back: string } | null {
  const words = clozeWords(text.trim())
  const isGap = (i: number) => hidden.has(i) && Boolean(words[i]?.trim())
  let front = ''
  let any = false
  for (let i = 0; i < words.length; i++) {
    if (!isGap(i)) {
      front += words[i]
      continue
    }
    any = true
    let end = i
    // (the space between two of them goes too)
    while (isGap(end + 2) && !words[end + 1].trim()) end += 2
    // punctuation around them stays, so the sentence still reads as one
    const said = words.slice(i, end + 1).join('')
    const before = /^[("“‘'[]*/.exec(said)![0]
    const after = /[)"”’'\],.;:!?…]*$/.exec(said.slice(before.length))![0]
    front += `${before}[…]${after}`
    i = end
  }
  return any ? { front, back: text.trim() } : null
}

/** Cards from an AI's answer: JSON (an array, or {cards: […]}) or, failing that, any form parseCards reads. */
export function cardsFromAi(text: string): Flashcard[] {
  const s = text.replace(/<think>[\s\S]*?<\/think>/g, '').trim()
  const json = /```(?:json)?\s*([\s\S]*?)```/.exec(s)?.[1] ?? s.slice(Math.max(0, Math.min(...['[', '{'].map((c) => (s.indexOf(c) < 0 ? Infinity : s.indexOf(c))))))
  try {
    const v = JSON.parse(json.trim()) as unknown
    const arr = Array.isArray(v) ? v : Array.isArray((v as { cards?: unknown })?.cards) ? (v as { cards: unknown[] }).cards : null
    if (arr) {
      const cards = arr
        .map((c) => {
          const o = (c ?? {}) as Record<string, unknown>
          const front = String(o.front ?? o.question ?? o.q ?? o.term ?? '').trim()
          const back = String(o.back ?? o.answer ?? o.a ?? o.definition ?? '').trim()
          return front && back ? { id: newId(), front: clip(front), back: clip(back) } : null
        })
        .filter((c): c is Flashcard => c !== null)
      if (cards.length) return cards.slice(0, MAX_CARDS)
    }
  } catch {
    /* not JSON */
  }
  return parseCards(s).filter((c) => c.front && c.back)
}
