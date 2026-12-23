// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'

vi.mock('./api', () => ({ api: vi.fn() }))
vi.mock('./settings', () => ({ isSyncConfigured: () => true }))
vi.mock('./workspace', () => ({ unlockedFolders: { get: () => ({ ids: new Set() }), subscribe: () => () => undefined }, useWorkspace: () => ({ allNotes: [] }), getWorkspace: () => ({ lockedNoteIds: new Set(['locked']) }) }))

import { itemLinkLabel, savedWords } from './liveItems'

describe('what a to-do link reads', () => {
  const now = { noteId: 'n', label: 'New words', done: false }
  it("follows the to-do, but keeps words of its own and what was saved when nothing's known", () => {
    expect(itemLinkLabel('Old words', true, now)).toBe('New words')
    expect(itemLinkLabel('that one', false, now)).toBe('that one')
    expect(itemLinkLabel('the rest of it…', false, now)).toBe('the rest of it…')
    expect(itemLinkLabel(42, null, now)).toBe('42')
    // from before it was kept whose words they are
    expect(itemLinkLabel('Cut off long a…', null, now)).toBe('New words')
    expect(itemLinkLabel('Old words', true, undefined)).toBe('Old words')
  })
  it('saves no words from a locked folder in the link', () => {
    expect(savedWords('locked', 'Secret', 'Plans')).toEqual({ label: 'a to-do', title: '' })
    expect(savedWords('open', 'Milk', 'Shop')).toEqual({ label: 'Milk', title: 'Shop' })
  })
})
