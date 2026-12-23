import { describe, expect, it } from 'vitest'
import { itemLabel } from '../src'

describe('itemLabel', () => {
  it('reads like the to-do: links as words, no due date, cut when long', () => {
    expect(itemLabel('Check [[Graph plan]] !2026-12-24@15:00 again')).toBe('Check Graph plan again')
    expect(itemLabel('Pay rent !2026-12-24')).toBe('Pay rent')
    expect(itemLabel('x'.repeat(80))).toBe(`${'x'.repeat(59)}…`)
    expect(itemLabel(' ')).toBe('a to-do')
  })
})
