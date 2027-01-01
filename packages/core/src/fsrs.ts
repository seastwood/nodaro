import { BOX_DAYS, boxFor, type CardMemory, type Flashcard, type Grade } from './flashcards'

/**
 * When a flash card comes back: FSRS, the method Anki offers
 * ==========================================================
 *
 * For each card it keeps how long it lasts in your memory (`s`, its stability: the days until you'd
 * remember it 9 times out of 10) and how hard it is for you (`d`, 1 to 10). Each answer changes both, by how
 * likely you were to remember the card by then, and the next gap follows from them.
 *
 * This is FSRS-6 with its standard weights, which were fitted to many people's reviews
 * (https://github.com/open-spaced-repetition). test/fsrs.test.ts compares it with their own ts-fsrs.
 */
const W = [0.212, 1.2931, 2.3065, 8.2956, 6.4133, 0.8334, 3.0194, 0.001, 1.8722, 0.1666, 0.796, 1.4835, 0.0614, 0.2629, 1.6483, 0.6014, 1.8729, 0.5425, 0.0912, 0.0658, 0.1542]
const FACTOR = 0.9 ** (-1 / W[20]) - 1
const MAX_DAYS = 36_500
const DAY = 86_400_000

/** How many of your cards to still remember when they come back (0.9: nine out of ten). */
export const CARD_GOAL = 0.9

const RATING: Record<Grade, number> = { again: 1, hard: 2, good: 3, easy: 4 }
const between = (x: number, min: number, max: number) => Math.min(max, Math.max(min, x))
const round = (x: number) => Math.round(x * 10_000) / 10_000
const firstDifficulty = (g: number) => W[4] - Math.exp(W[5] * (g - 1)) + 1

/** The day something was studied, counted in days (one starts at 4 am, as cards do). */
function dayOf(t: number): number {
  const d = new Date(t - 4 * 3_600_000)
  return Math.round(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY)
}

/** What's remembered of a card after an answer (`m` null: its first). */
export function nextMemory(m: CardMemory | null, grade: Grade, now: number): CardMemory {
  const g = RATING[grade]
  if (!m) return { s: W[g - 1], d: round(between(firstDifficulty(g), 1, 10)), at: now }
  const { s, d } = m
  const days = Math.max(0, dayOf(now) - dayOf(m.at))
  let next: number
  if (days === 0) {
    // again on the same day: that says less
    const more = Math.exp(W[17] * (g - 3 + W[18])) * s ** -W[19]
    next = s * (g > 1 ? Math.max(1, more) : more)
  } else {
    /** how likely you were to remember it by now */
    const r = (1 + (FACTOR * days) / s) ** -W[20]
    if (g === 1) next = Math.min(W[11] * d ** -W[12] * ((s + 1) ** W[13] - 1) * Math.exp(W[14] * (1 - r)), s / Math.exp(W[17] * W[18]))
    else next = s * (1 + Math.exp(W[8]) * (11 - d) * s ** -W[9] * (Math.exp(W[10] * (1 - r)) - 1) * (g === 2 ? W[15] : g === 4 ? W[16] : 1))
  }
  const harder = d + (-W[6] * (g - 3) * (10 - d)) / 9
  return { s: round(between(next, 0.001, MAX_DAYS)), d: round(between(W[7] * firstDifficulty(4) + (1 - W[7]) * harder, 1, 10)), at: now }
}

/** Days until a card that lasts `s` days should come back, to remember `goal` of them. */
export const gapFor = (s: number, goal = CARD_GOAL) => between(Math.round((s / FACTOR) * (between(goal, 0.7, 0.99) ** (-1 / W[20]) - 1)), 1, MAX_DAYS)

/**
 * What's remembered of a card now; null when it's new. One studied before FSRS (or in an app from before it)
 * only has its box and when it's due: the gap it had is taken for how long it lasts.
 */
export function memoryOf(c: Flashcard, now = Date.now()): CardMemory | null {
  if (c.mem) return c.mem
  if (!c.box && !c.due) return null
  const due = c.due ?? now
  if (!c.box) return { ...nextMemory(null, 'again', now), at: Math.min(now, due) }
  const days = BOX_DAYS[c.box]
  // (due later than its box says: from Anki, with a longer gap)
  return { s: Math.max(days, Math.ceil((due - now) / DAY)), d: 5, at: Math.min(now, due - days * DAY) }
}

/** Days until a card comes back after this answer (0: this session). */
export const nextDays = (c: Flashcard, grade: Grade, now = Date.now(), goal = CARD_GOAL) => (grade === 'again' ? 0 : gapFor(nextMemory(memoryOf(c, now), grade, now).s, goal))

/** The card after an answer. Its box is kept up too, closest to its gap: apps from before FSRS go by that. */
export function answer(c: Flashcard, grade: Grade, now = Date.now(), goal = CARD_GOAL): Flashcard {
  const mem = nextMemory(memoryOf(c, now), grade, now)
  // due now, with a time: that tells a missed card from one never studied
  if (grade === 'again') return { ...c, box: 0, due: now, mem }
  const days = gapFor(mem.s, goal)
  // due at the start of that day (4 am), so a card studied in the evening isn't a day late
  const d = new Date(now + days * DAY)
  d.setHours(4, 0, 0, 0)
  return { ...c, box: boxFor(days), due: d.getTime(), mem }
}

/**
 * A card whose memory an older app left out when it saved the deck, from the note's own copy of it (decks.ts).
 * Due at another time than that copy says: it was answered there since, so that answer is counted in.
 */
export function remembered(c: Flashcard, kept: CardMemory & { due: number; box: number }, now = Date.now()): Flashcard {
  const { due, box, ...mem } = kept
  if (due === (c.due ?? 0)) return { ...c, mem }
  const since = memoryOf(c, now)
  // (an older version of the note: not an answer since)
  if (!since || dayOf(since.at) < dayOf(mem.at)) return c
  const at = Math.max(since.at, mem.at)
  // in a lower box than it was: missed in between, or started over
  const missed = !c.box || c.box < box ? nextMemory(mem, 'again', at) : mem
  return { ...c, mem: c.box ? nextMemory(missed, 'good', at) : missed }
}
