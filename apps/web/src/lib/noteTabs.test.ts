import { describe, expect, it } from 'vitest'
import { MAX_TABS, SPLIT_MAX, SPLIT_MIN, besideTab, clampSplit, nearestPlace, nextTab, onlyThese, readSplit, shownIn, withTab, withoutTab } from './noteTabs'

describe('note tabs', () => {
  it('shows a note opened the usual way in the tab you are on', () => {
    expect(shownIn({ ids: ['a', 'b'], side: null }, 'a', 'c')).toEqual({ ids: ['c', 'b'], side: null })
  })
  it('switches to a note that already has a tab', () => {
    expect(shownIn({ ids: ['a', 'b'], side: null }, 'a', 'b')).toEqual({ ids: ['a', 'b'], side: null })
  })
  it('knows the tab at each side, with none past the ends', () => {
    const s = { ids: ['a', 'b', 'c'], side: null }
    expect([besideTab(s, 'b', -1), besideTab(s, 'b', 1)]).toEqual(['a', 'c'])
    expect([besideTab(s, 'a', -1), besideTab(s, 'c', 1)]).toEqual([null, null])
    expect([besideTab(s, 'x', 1), besideTab(s, null, -1)]).toEqual([null, null])
  })
  it('starts the first tab', () => {
    expect(shownIn({ ids: [], side: null }, null, 'a')).toEqual({ ids: ['a'], side: null })
  })
  it('swaps with the note beside it', () => {
    expect(shownIn({ ids: ['a', 'b'], side: 'c' }, 'a', 'c')).toEqual({ ids: ['c', 'b'], side: 'a' })
  })
  it('opens a new tab after the one you are on', () => {
    expect(withTab({ ids: ['a', 'b'], side: null }, 'a', 'c')).toEqual({ ids: ['a', 'c', 'b'], side: null })
    expect(withTab({ ids: [], side: null }, 'a', 'c')).toEqual({ ids: ['a', 'c'], side: null })
    // already open: no second tab
    expect(withTab({ ids: ['a', 'b'], side: null }, 'a', 'b').ids).toEqual(['a', 'b'])
    // the note beside it moves into the tab
    expect(withTab({ ids: ['a'], side: 'c' }, 'a', 'c')).toEqual({ ids: ['a', 'c'], side: null })
  })
  it('keeps at most MAX_TABS, dropping the oldest', () => {
    const ids = Array.from({ length: MAX_TABS }, (_, i) => `n${i}`)
    const s = withTab({ ids, side: null }, 'n0', 'new')
    expect(s.ids).toHaveLength(MAX_TABS)
    expect(s.ids).toContain('new')
    expect(s.ids).not.toContain('n1')
  })
  it('closes a tab and shows its neighbour', () => {
    expect(withoutTab({ ids: ['a', 'b', 'c'], side: null }, 'b', 'b')).toEqual({ state: { ids: ['a', 'c'], side: null }, open: 'c' })
    expect(withoutTab({ ids: ['a', 'b'], side: null }, 'b', 'b').open).toBe('a')
    expect(withoutTab({ ids: ['a', 'b'], side: null }, 'a', 'b').open).toBeUndefined()
  })
  it('steps round the tabs', () => {
    const s = { ids: ['a', 'b', 'c'], side: null }
    expect(nextTab(s, 'c', 1)).toBe('a')
    expect(nextTab(s, 'a', -1)).toBe('c')
    expect(nextTab({ ids: ['a'], side: null }, 'a', 1)).toBeNull()
  })
  it('forgets deleted notes', () => {
    expect(onlyThese({ ids: ['a', 'x', 'b'], side: 'x' }, (id) => id !== 'x')).toEqual({ ids: ['a', 'b'], side: null })
  })
})

describe('split layout', () => {
  it('keeps the size inside the limits', () => {
    expect(clampSplit(0.05)).toBe(SPLIT_MIN)
    expect(clampSplit(0.95)).toBe(SPLIT_MAX)
    expect(clampSplit(0.4)).toBe(0.4)
    expect(clampSplit(Number.NaN)).toBe(0.5)
    // a small room: each pane keeps its least pixels
    expect(clampSplit(0.2, 1000, 300)).toBe(0.3)
    expect(clampSplit(0.9, 400, 300)).toBe(0.5)
  })
  it('reads what was saved, or the usual layout', () => {
    expect(readSplit({ place: 'below', size: 0.3 })).toEqual({ place: 'below', size: 0.3 })
    expect(readSplit({ place: 'sideways', size: 'big' })).toEqual({ place: 'right', size: 0.5 })
    expect(readSplit(null)).toEqual({ place: 'right', size: 0.5 })
  })
  it('drops on the nearest edge', () => {
    expect(nearestPlace(0.1, 0.5)).toBe('left')
    expect(nearestPlace(0.9, 0.4)).toBe('right')
    expect(nearestPlace(0.5, 0.05)).toBe('above')
    expect(nearestPlace(0.45, 0.95)).toBe('below')
  })
})
