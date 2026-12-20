import { describe, expect, it } from 'vitest'
import { toOwnTask } from '../src/mcp'

describe('links to a to-do’s own note', () => {
  const note = { id: 'n1', title: 'Prompts ToDo:' }
  it('point at the to-do itself, by title or id', () => {
    expect(toOwnTask('Reply under [[Prompts ToDo:]] with a letter', note, 'a1')).toBe('Reply under [[n1:a1]] with a letter')
    expect(toOwnTask('See [[n1]]', note, 'a1')).toBe('See [[n1:a1]]')
  })
  it('leave other links, headings and to-do links alone', () => {
    const s = 'Open [[Result: X]], [[Prompts ToDo:#Ideas]] and [[n1:b2]]'
    expect(toOwnTask(s, note, 'a1')).toBe(s)
  })
})
