import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('./sync', () => ({ sync: {}, syncStatus: { get: () => ({}) } }))
vi.mock('./features', () => ({ isFeatureOn: () => true, useFeature: () => true }))
vi.mock('./search', () => ({ cardTimesIn: () => undefined, cardTimesStore: {} }))
vi.mock('./workspace', () => ({ getWorkspace: () => ({ notes: [], folders: [] }), onWorkspaceChange: () => () => {}, unlockedFolders: { subscribe: () => () => {} } }))

const { countNew, countDue, newToday } = await import('./studyCount')
const { pickCards } = await import('./studyCards')

const now = new Date(2026, 11, 26, 12).getTime()
const card = (id: string, more = {}) => ({ key: `n/d/${id}`, noteId: 'n', deckId: 'd', deck: '', card: { id, front: id, back: id, ...more } })
const many = Array.from({ length: 30 }, (_, i) => card(`w${i}`))
const times = (cs: ReturnType<typeof card>[]) => [cs.map((c) => (c.card as { due?: number }).due ?? 0)]

describe('what a session has', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    // a day of its own for each test
    vi.setSystemTime((vi.getMockedSystemTime()?.getTime() ?? now) + 86_400_000)
  })
  it('cards to repeat first, then 20 new ones, and as many more as asked for', () => {
    const t = Date.now()
    const all = [...many, card('old', { box: 2, due: t - 1 }), card('later', { box: 2, due: t + 1e6 })]
    const s = pickCards(all)
    expect(s.cards[0].card.id).toBe('old')
    expect(s.cards).toHaveLength(21)
    expect(s.newLeft).toBe(10)
    expect(pickCards(all, 5).cards).toHaveLength(26)
    expect(countDue(times(all), newToday(), t)).toEqual({ decks: true, due: 21 })
  })
  it('new cards had today leave room for fewer, but a missed one always comes again', () => {
    countNew()
    const all = [...many, card('missed', { due: Date.now() - 1 })]
    const s = pickCards(all)
    expect(s.cards[0].card.id).toBe('missed')
    expect(s.cards).toHaveLength(20)
    expect(countDue(times(all), newToday(), Date.now()).due).toBe(20)
    // the next day
    vi.setSystemTime(Date.now() + 86_400_000)
    expect(pickCards(all).cards).toHaveLength(21)
  })
})
