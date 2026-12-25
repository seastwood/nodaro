import { describe, expect, it } from 'vitest'
import { cardColor, cardState } from './boardStates'

const ai = (status: 'ready' | 'working' | 'done' | 'dropped' | 'question', needs = false) => ({ status, needs, by: null, priority: null })

describe('board card states', () => {
  it('follows the AI status', () => {
    expect(cardState({ column: 'todo', ai: ai('ready') })).toBe('ready')
    expect(cardState({ column: 'todo', ai: ai('ready'), waits: ['Other'] })).toBe('waits')
    expect(cardState({ column: 'doing', ai: ai('working') })).toBe('working')
    // the AI went quiet: back in To do
    expect(cardState({ column: 'todo', ai: ai('working') })).toBe('ready')
    expect(cardState({ column: 'waiting', ai: ai('question') })).toBe('question')
    expect(cardState({ column: 'waiting', ai: ai('done', true) })).toBe('needs')
    expect(cardState({ column: 'waiting', ai: { ...ai('question'), later: true } })).toBe('later')
    expect(cardState({ column: 'done', ai: ai('done') })).toBe('done')
    expect(cardState({ column: 'done', ai: ai('dropped') })).toBe('dropped')
    expect(cardState({ column: 'done', ai: ai('ready') })).toBe('ticked')
  })

  it('gives your own to-dos their column’s colour, neutral in To do', () => {
    expect(cardState({ column: 'doing' })).toBeNull()
    expect(cardColor({ column: 'doing' }, 'doing')).toBe('var(--working)')
    expect(cardColor({ column: 'todo' }, 'todo')).toContain('--muted')
    expect(cardColor({ column: 'testing1' }, 'testing1')).toBe('var(--blue)')
  })
})
