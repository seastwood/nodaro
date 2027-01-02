import { describe, expect, it } from 'vitest'
import { boardSection, DRAFT_SECTION, cardColor, cardState } from './boardStates'

const ai = (status: 'ready' | 'working' | 'done' | 'dropped' | 'question', needs = false) => ({ status, needs, by: null, priority: null })

describe('board card states', () => {
  it('keeps queued dependencies in To do and drafts gray even with dependencies', () => {
    const cols = [{ id: 'todo', name: 'Next' }]
    const draft = { column: 'todo', aiDraft: true as const, waits: ['Other'] }
    const queued = { column: 'todo', ai: ai('ready'), waits: ['Other'] }
    expect(boardSection(draft, cols)).toBe(DRAFT_SECTION.id)
    expect(boardSection(queued, cols)).toBe('todo')
    expect(boardSection({ column: 'todo' }, cols)).toBe('todo')
    expect(cardColor(draft, DRAFT_SECTION.id)).toBe('var(--muted)')
    expect(cardColor(queued, 'todo')).toBe('var(--blue)')
  })

  it('follows the AI status', () => {
    expect(cardState({ column: 'todo', ai: ai('ready') })).toBe('ready')
    expect(cardState({ column: 'todo', ai: ai('ready'), waits: ['Other'] })).toBe('waits')
    expect(cardState({ column: 'doing', ai: ai('working') })).toBe('working')
    // the AI went quiet: back in To do
    expect(cardState({ column: 'todo', ai: ai('working') })).toBe('ready')
    expect(cardState({ column: 'waiting', ai: ai('question') })).toBe('question')
    expect(cardState({ column: 'waiting', ai: ai('done', true) })).toBe('needs')
    expect(cardState({ column: 'waiting', ai: { ...ai('question'), later: true } })).toBe('later')
    expect(cardState({ column: 'waiting', go: true })).toBe('go')
    expect(cardState({ column: 'doing', go: true })).toBeNull()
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
