import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
// the notes' sync (IndexedDB) isn't needed: only which folders are unlocked
vi.mock('../../lib/workspace', async () => {
  const { Store } = await import('../../lib/store')
  return { unlockedFolders: new Store({ ids: new Set<string>() }) }
})
const openItem = vi.hoisted(() => vi.fn())
vi.mock('../../lib/itemJump', () => ({ openItem }))
import { aiQueueStore, type Queue, type QueueItem } from '../../lib/aiQueue'
import { JobsTab } from './JobsTab'

let root: Root | null = null
let host: HTMLElement
afterEach(() => {
  act(() => root?.unmount())
  root = null
  host?.remove()
})

const item = (aiId: string, text: string, state: QueueItem['state'], more: Partial<QueueItem> = {}): QueueItem => ({
  noteId: 'note1',
  title: 'Prompts',
  folder: [],
  aiId,
  text,
  state,
  by: null,
  key: null,
  at: null,
  note: null,
  priority: null,
  yourAi: false,
  ask: false,
  after: [],
  summary: null,
  commit: null,
  ...more,
})

function render(q: Queue, onOpenNote = vi.fn()) {
  aiQueueStore.set({ q, key: '', error: null })
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  act(() => root!.render(<JobsTab project="p1" onWatch={() => {}} onOpenNote={onOpenNote} />))
  return onOpenNote
}
const texts = (sel: string) => [...host.querySelectorAll(sel)].map((e) => e.textContent)
const group = (title: string) => [...host.querySelectorAll('.ws-jobs-group')].find((g) => g.querySelector('h3')?.textContent?.startsWith(title))

describe('JobsTab (the Workspace’s jobs list)', () => {
  const now = Date.now()
  const q: Queue = {
    automations: { onReady: ['Claude'], running: [] },
    items: [
      item('a1', 'Pick a name', 'question', { note: 'Which one?' }),
      item('a2', 'Wire it', 'queued'),
      item('a3', 'Paint it', 'queued', { priority: 'high' }),
      item('a4', 'Test it', 'waiting', { after: [{ noteId: 'note1', text: 'Wire it' }] }),
      item('a5', 'Old fix', 'done', { at: now - 3_600_000, summary: 'Fixed the old thing.', commit: { hash: 'abc1234', branch: 'main', pushed: true, pr: false, url: 'https://x/commit/abc1234' } }),
      item('a6', 'New fix', 'done', { at: now - 60_000, summary: 'Fixed the new thing.', commit: { hash: 'def5678', branch: 'main', pushed: false, pr: false, url: null } }),
      item('a7', 'Explained', 'done', { at: now - 120_000, summary: 'It works like so.' }),
      { ...item('x1', 'Elsewhere', 'queued'), noteId: 'other' },
    ],
    projects: [
      {
        id: 'p1',
        name: 'App',
        notes: ['note1'],
        // the runs take Paint it (high) first, then Wire it
        next: ['note1:a3', 'note1:a2'],
        commitMode: 'main',
        runs: [
          { id: 'r1', automation: 'Claude', projectId: 'p1', at: now - 4_000_000, ended: now - 3_600_000, ok: true, why: 'to-do', agent: 'Claude', tasks: [{ ref: 'note1:a5', text: 'Old fix', status: 'done' }], outcome: null },
          { id: 'r2', automation: 'Nightly', projectId: 'p1', at: now - 7_300_000, ended: now - 7_200_000, ok: true, why: 'every 60 min', agent: 'Claude', tasks: [], outcome: '🔀 Committed 1111111 and pushed to main.' },
        ],
      },
    ],
  }

  it('lists what waits on you, what runs next in order, and what finished newest first', () => {
    render(q)
    expect(texts('.ws-jobs-group.you .job-text')).toEqual(['Pick a name'])
    const next = group('Up next')!
    expect([...next.querySelectorAll('.job-row')].map((r) => [r.querySelector('.job-n')?.textContent, r.querySelector('.job-text')?.textContent])).toEqual([
      ['1', 'Paint it'],
      ['2', 'Wire it'],
      ['3', 'Test it'],
    ])
    // what it waits for, by its number
    expect(next.querySelector('.waits .job-sub')?.textContent).toContain('After #2')
    // another project's to-do isn't here
    expect(host.textContent).not.toContain('Elsewhere')
    const done = group('Finished')!
    expect([...done.querySelectorAll('.job-text')].map((e) => e.textContent)).toEqual(['New fix', 'Explained', 'Old fix', 'Nightly: every 60 min'])
    expect(texts('.job-summary')).toContain('Fixed the new thing.')
    // where the changes went
    expect(texts('.job-commit').map((t) => t?.trim())).toEqual(['Committed, not pushed · def5678', 'No commit', 'Pushed · abc1234'])
    expect(done.querySelector('a.job-commit')?.getAttribute('href')).toBe('https://x/commit/abc1234')
    // how long the run took
    expect(done.textContent).toContain('took 7 min')
  })

  it('opens a to-do in its note', () => {
    const open = render(q)
    act(() => group('Up next')!.querySelector<HTMLElement>('.job-row')!.click())
    expect(openItem).toHaveBeenCalledWith('note1', expect.any(String), { open })
  })
})
