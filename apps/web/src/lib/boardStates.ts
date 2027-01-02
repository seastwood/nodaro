import { AI_STATUS_LABELS, shownColumn, type ProjectColumn, type BoardCard, type BoardColumn } from '@nodaro/core'

/**
 * The colours and names of how a to-do is going, in one place: the board uses them, and any other view of the same
 * to-dos should too. They match the AI cards in the notes (styles/ai-cards.css).
 */
export type CardState = 'draft' | 'go' | 'ready' | 'waits' | 'working' | 'question' | 'needs' | 'later' | 'done' | 'dropped' | 'ticked'

export const CARD_STATES: Record<CardState, { label: string; color: string }> = {
  draft: { label: 'Not queued', color: 'var(--muted)' },
  // an AI filed it, or it's a decision: nothing happens until you say so
  go: { label: 'Waiting for your go-ahead', color: 'var(--attention)' },
  ready: { label: AI_STATUS_LABELS.ready, color: 'var(--accent)' },
  waits: { label: 'After another to-do', color: 'var(--blue)' },
  working: { label: AI_STATUS_LABELS.working, color: 'var(--working)' },
  question: { label: AI_STATUS_LABELS.question, color: 'var(--attention)' },
  needs: { label: 'For you', color: 'var(--attention)' },
  // over to you, but not now
  later: { label: 'Saved for later', color: 'var(--muted)' },
  done: { label: AI_STATUS_LABELS.done, color: 'var(--success)' },
  dropped: { label: AI_STATUS_LABELS.dropped, color: 'var(--muted)' },
  // you ticked it yourself, whatever the AI was at
  ticked: { label: 'Done', color: 'var(--success)' },
}

// Display only. Moving a draft back here writes the ordinary To do column.
export const DRAFT_SECTION = { id: ':draft', name: CARD_STATES.draft.label }
export function boardSection(c: Pick<BoardCard, 'column' | 'aiDraft'>, cols: ProjectColumn[]) {
  return c.aiDraft && c.column === 'todo' ? DRAFT_SECTION.id : shownColumn(c.column, cols)
}

const COLUMN_COLORS: Record<string, string> = { [DRAFT_SECTION.id]: CARD_STATES.draft.color, todo: 'var(--accent)', doing: 'var(--working)', waiting: 'var(--attention)', done: 'var(--success)' }
/** a column's colour; one a project added has its own */
export const columnColor = (column: BoardColumn): string => COLUMN_COLORS[column] ?? 'var(--blue)'

/** How a card is going, or null for a to-do of yours that waits for nothing: its column says it all. */
export function cardState(c: Pick<BoardCard, 'column' | 'ai' | 'aiDraft' | 'go'> & { waits?: string[] }): CardState | null {
  if (c.ai && c.column === 'done') return c.ai.status === 'dropped' || c.ai.status === 'done' ? c.ai.status : 'ticked'
  if (c.ai && c.column === 'waiting') return c.ai.later ? 'later' : c.ai.needs ? 'needs' : 'question'
  if (c.ai && c.column === 'doing') return 'working'
  if (c.go && c.column === 'waiting') return 'go'
  if (c.aiDraft && c.column === 'todo') return 'draft'
  if (c.waits?.length && c.column === 'todo') return 'waits'
  // (also one whose AI went quiet: free to be taken again)
  return c.ai ? 'ready' : null
}

/** The colour of a card's edge. Yours take their column's, and stay neutral in To do. */
export function cardColor(c: Parameters<typeof cardState>[0], shownIn: BoardColumn): string {
  const state = cardState(c)
  if (state) return CARD_STATES[state].color
  return shownIn === 'todo' ? 'color-mix(in srgb, var(--muted) 45%, var(--line))' : columnColor(shownIn)
}
