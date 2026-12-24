import { beforeEach, describe, expect, it, vi } from 'vitest'

/** the module reads what's saved as it loads: a fresh copy is what a reload gets */
const load = () => (vi.resetModules(), import('./folderFold'))

describe('folders open or closed in the side panel', () => {
  beforeEach(() => localStorage.clear())

  it('starts folders closed and the sections open', async () => {
    const { folds, isFolded, TAGS_KEY, PINNED_KEY, SMART_KEY } = await load()
    expect(isFolded(folds.get().saved, 'a')).toBe(true)
    for (const key of [TAGS_KEY, PINNED_KEY, SMART_KEY]) expect(isFolded(folds.get().saved, key)).toBe(false)
  })

  it('remembers each one after a reload', async () => {
    const before = await load()
    before.openFolder('a')
    before.openFolder('b')
    before.setFolded('b', true)
    before.setFolded(before.TAGS_KEY, true)
    const { folds, isFolded, TAGS_KEY } = await load()
    expect(isFolded(folds.get().saved, 'a')).toBe(false)
    expect(isFolded(folds.get().saved, 'b')).toBe(true)
    expect(isFolded(folds.get().saved, TAGS_KEY)).toBe(true)
  })

  it('keeps what was saved before folders started closed', async () => {
    localStorage.setItem('nodaro.collapsed', JSON.stringify({ shut: true, reopened: false }))
    const { folds, isFolded } = await load()
    expect(isFolded(folds.get().saved, 'shut')).toBe(true)
    expect(isFolded(folds.get().saved, 'reopened')).toBe(false)
  })
})
