import { describe, expect, it, vi } from 'vitest'
import { MAX_IN_BAR, PLACES, USUAL, keepPlaces, shownPlaces, type PlaceId } from './phonePlaces'

// (these open the library, which needs a browser's storage)
vi.mock('./features', () => ({}))
vi.mock('./searchHistory', () => ({}))
vi.mock('./workspace', () => ({}))

const all = () => true
const without = (...ids: PlaceId[]) => (id: PlaceId) => !ids.includes(id)

describe('the places in the phone’s bottom bar', () => {
  it('shows the chosen ones in their order', () => {
    expect(shownPlaces(['books', 'notes', 'folder:a'], all)).toEqual(['books', 'notes', 'folder:a'])
    expect(shownPlaces(USUAL, all)).toEqual(USUAL)
  })
  it('leaves out what isn’t there, and doubles', () => {
    expect(shownPlaces(['notes', 'chats', 'books', 'books'], without('chats'))).toEqual(['notes', 'books'])
  })
  it('always has Notes', () => {
    expect(shownPlaces([], all)).toEqual(['notes'])
    expect(shownPlaces(['books'], all)).toEqual(['notes', 'books'])
    const many = [...PLACES.map((p) => p.id).filter((id) => id !== 'notes'), 'notes' as const]
    expect(shownPlaces(many, all)).toHaveLength(MAX_IN_BAR)
    expect(shownPlaces(many, all)).toContain('notes')
  })
  it('keeps a place whose feature is off for when it’s back on', () => {
    const isThere = without('chats')
    const kept = keepPlaces(['notes', 'chats', 'tasks'], ['notes', 'tasks', 'books'], isThere)
    expect(shownPlaces(kept, isThere)).toEqual(['notes', 'tasks', 'books'])
    expect(shownPlaces(kept, all)).toEqual(['notes', 'tasks', 'books', 'chats'])
  })
  it('forgets a place that was taken out', () => {
    expect(keepPlaces(['notes', 'chats', 'tasks'], ['notes', 'tasks'], all)).toEqual(['notes', 'tasks'])
  })
})
