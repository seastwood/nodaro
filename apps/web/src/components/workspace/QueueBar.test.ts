import { describe, expect, it } from 'vitest'
import { someNames } from './QueueBar'

describe('someNames', () => {
  it('keeps the line short, and names nothing twice', () => {
    expect(someNames(['Claude'])).toBe('Claude')
    expect(someNames(['Claude', 'Codex'])).toBe('Claude and Codex')
    expect(someNames(['Claude', 'Codex', 'Claude', 'Nightly'])).toBe('Claude, Codex and 2 more')
    expect(someNames(['Claude', 'Claude'])).toBe('Claude and 1 more')
  })
})
