import { newId } from './ids'

/**
 * Flash card decks in a note (web: editor/flashcards.tsx; server: ai.ts makeFlashcards)
 * =====================================================================================
 *
 * A deck is one block in a note: its cards (front and back) and how well each
 * is known live in the block's `cards` attribute as JSON, so a deck syncs,
 * works offline and moves with the note like anything else in it.
 *
 * Studying uses Leitner boxes: a card you get right moves up a box and comes
 * back after longer (box 1: tomorrow … box 5: in a month); one you miss goes
 * back to box 0 and comes up again in this session.
 */

export interface Flashcard {
  id: string
  front: string
  back: string
  /** Leitner box, 0 (new or missed) … 5 */
  box?: number
  /** when it's next due (ms); absent: due now */
  due?: number
  /** the AI model that made it ("Ollama · qwen3:8b"); absent: written or imported by hand */
  by?: string
}

/** Days until a card in each box comes up again. */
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
    if (!front && !back) continue
    const card: Flashcard = { id: typeof o.id === 'string' && o.id ? o.id : newId(), front, back }
    if (typeof o.box === 'number' && o.box > 0) card.box = Math.min(BOX_DAYS.length - 1, Math.floor(o.box))
    if (typeof o.due === 'number' && o.due > 0) card.due = o.due
    if (typeof o.by === 'string' && o.by) card.by = o.by.slice(0, 120)
    out.push(card)
  }
  return out.slice(0, MAX_CARDS)
}

export const writeCards = (cards: Flashcard[]) => JSON.stringify(cards.slice(0, MAX_CARDS))

export const isDue = (c: Flashcard, now = Date.now()) => !c.due || c.due <= now

/** The card after an answer: right moves it up a box (later), wrong back to box 0 (now). */
export function answer(c: Flashcard, right: boolean, now = Date.now()): Flashcard {
  if (!right) return { ...c, box: 0, due: undefined }
  const box = Math.min(BOX_DAYS.length - 1, (c.box ?? 0) + 1)
  // due at the start of that day (4 am), so a card studied in the evening isn't a day late
  const d = new Date(now + BOX_DAYS[box] * 86_400_000)
  d.setHours(4, 0, 0, 0)
  return { ...c, box, due: d.getTime() }
}

/** Every card new again (who made it is kept). */
export const resetCards = (cards: Flashcard[]): Flashcard[] => cards.map(({ id, front, back, by }) => (by ? { id, front, back, by } : { id, front, back }))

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
  const key = (c: { front: string; back: string }) => (opts.sameFront ? norm(c.front) : `${norm(c.front)}\u0000${norm(c.back)}`)
  const have = new Set(cards.map(key))
  if (opts.sameFront) for (const c of cards) have.add(`${norm(c.front)}\u0000${norm(c.back)}`)
  const ids = new Set(cards.map((c) => c.id))
  const fresh: Flashcard[] = []
  let skipped = 0
  for (const m of more) {
    const front = clip(String(m.front ?? ''))
    const back = clip(String(m.back ?? ''))
    if (!front && !back) continue
    const k = key({ front, back })
    if (have.has(k)) {
      skipped++
      continue
    }
    have.add(k)
    const card: Flashcard = { id: opts.keepIds && m.id && !ids.has(m.id) ? m.id : newId(), front, back }
    if (opts.keepIds) {
      if (m.box) card.box = m.box
      if (m.due) card.due = m.due
    }
    if (m.by) card.by = String(m.by).slice(0, 120)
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

/** Anki's exports have HTML in the fields: plain text of it. */
function fromHtml(s: string): string {
  if (!/<[a-z/][^>]*>|&[a-z#0-9]+;/i.test(s)) return s
  return s
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(div|p|li)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\n{3,}/g, '\n\n')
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

  // Anki: "#separator:tab" etc.
  const sepLine = /^#separator:(\w+)/m.exec(src)?.[1]?.toLowerCase()
  const ankiSep = sepLine ? ({ tab: '\t', comma: ',', semicolon: ';', pipe: '|', space: ' ' } as Record<string, string>)[sepLine] : undefined
  const body = lines.filter((l) => l.trim() && !/^#\w+:/.test(l))
  const tabbed = body.filter((l) => l.includes('\t')).length
  if (ankiSep || tabbed >= Math.max(1, body.length * 0.6)) {
    const rs = records(body.join('\n'), ankiSep ?? '\t').filter((r) => r.length >= 2)
    return done((header(rs[0] ?? []) ? rs.slice(1) : rs).map((r) => make(r[0], r[1])))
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
