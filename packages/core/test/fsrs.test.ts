import { describe, expect, it } from 'vitest'
import { answer, boxFor, gapFor, memoryOf, nextDays, nextMemory, readCards, writeCards, type CardMemory, type Flashcard, type Grade } from '../src'

const DAY = 86_400_000
const now = new Date(2026, 0, 1, 20).getTime()
const card: Flashcard = { id: '1', front: 'a', back: 'b' }

describe('FSRS', () => {
  it('gives the numbers ts-fsrs 5.4.2 does (FSRS-6, standard weights)', () => {
    // [days since the last answer, grade, stability, difficulty, days to the next]
    const runs: [number, Grade, number, number, number][][] = [
      [[0, 'good', 2.3065, 2.1181, 2], [2, 'good', 10.9643, 2.1112, 11], [11, 'good', 46.2802, 2.1043, 46], [46, 'good', 162.8622, 2.0975, 163]],
      [[0, 'again', 0.212, 6.4133, 1], [0, 'good', 0.2467, 6.4021, 1], [1, 'good', 2.0215, 6.3909, 2], [4, 'hard', 6.224, 7.5894, 6], [9, 'again', 1.1015, 9.1929, 1], [0, 'good', 1.1501, 9.1789, 1], [2, 'easy', 4.1376, 8.8898, 4]],
      [[0, 'easy', 8.2956, 1, 8], [8, 'hard', 26.7042, 4.0106, 27], [30, 'again', 2.2708, 8.0166, 2], [0, 'again', 0.7639, 9.3333, 1], [0, 'easy', 1.4054, 9.0957, 1], [3, 'good', 3.6356, 9.0819, 4]],
      [[0, 'hard', 1.2931, 5.1122, 1], [1, 'hard', 3.2494, 6.7405, 3], [1, 'good', 5.6326, 6.7289, 6], [0, 'hard', 5.6326, 7.8138, 6], [5, 'good', 12.2828, 7.8012, 12]],
    ]
    for (const run of runs) {
      let m: CardMemory | null = null
      let t = now
      for (const [days, grade, s, d, gap] of run) {
        m = nextMemory(m, grade, (t += days * DAY))
        expect(Math.abs(m.s - s) / s).toBeLessThan(0.001)
        expect(m.d).toBeCloseTo(d, 2)
        expect(gapFor(m.s)).toBe(gap)
      }
    }
    expect([gapFor(10, 0.8), gapFor(10, 0.9), gapFor(10, 0.95)]).toEqual([33, 10, 4])
  })
  it('brings a card back later and later, and a missed one right away', () => {
    let c = answer(card, 'good', now)
    expect(c).toMatchObject({ box: 1, due: new Date(2026, 0, 3, 4).getTime() })
    const gaps = []
    for (let i = 0; i < 4; i++) {
      const at = c.due! + 8 * 3_600_000
      gaps.push(nextDays(c, 'good', at))
      c = answer(c, 'good', at)
    }
    expect(gaps).toEqual([...gaps].sort((a, b) => a - b))
    expect(gaps[3]).toBeGreaterThan(300)
    expect(c.box).toBe(5)
    const missed = answer(c, 'again', c.due!)
    expect(missed).toMatchObject({ box: 0, due: c.due })
    expect(nextDays(missed, 'good', c.due!)).toBeLessThan(30)
  })
  it('gives a longer gap for a better answer, and a shorter one to remember more', () => {
    const c: Flashcard = { ...card, box: 4, due: now, mem: { s: 20, d: 5, at: now - 20 * DAY } }
    const gaps = (['again', 'hard', 'good', 'easy'] as const).map((g) => nextDays(c, g, now))
    expect(gaps[0]).toBe(0)
    expect(gaps).toEqual([...new Set(gaps)].sort((a, b) => a - b))
    expect(nextDays(c, 'good', now, 0.95)).toBeLessThan(gaps[2])
    expect(answer(c, 'good', now, 0.95).due).toBeLessThan(answer(c, 'good', now).due!)
  })
  it('goes on from the box of a card studied before', () => {
    const at = (c: Partial<Flashcard>) => memoryOf({ ...card, ...c }, now)
    expect(at({})).toBeNull()
    expect(at({ box: 3, due: now })).toEqual({ s: 7, d: 5, at: now - 7 * DAY })
    expect(at({ box: 0, due: now - DAY })).toMatchObject({ s: 0.212, at: now - DAY })
    // from Anki, due in a long time
    expect(at({ box: 5, due: now + 200 * DAY })).toMatchObject({ s: 200, at: now })
    expect(nextDays({ ...card, box: 5, due: now }, 'good', now)).toBeGreaterThan(30)
    expect([1, 2, 3, 6, 7, 29, 30, 900].map(boxFor)).toEqual([1, 1, 2, 2, 3, 4, 5, 5])
  })
  it('keeps what it remembers with the card, and leaves out what isn’t right', () => {
    const c = answer(card, 'good', now)
    expect(readCards(writeCards([c]))).toEqual([c])
    expect(readCards(JSON.stringify([{ ...c, mem: { s: -1, d: 5, at: 1 } }]))[0].mem).toBeUndefined()
    expect(readCards(JSON.stringify([{ ...card, mem: c.mem }]))[0].mem).toBeUndefined()
  })
})
