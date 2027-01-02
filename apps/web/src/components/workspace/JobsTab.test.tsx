import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
// the notes' sync (IndexedDB) isn't needed: only which folders are unlocked
vi.mock('../../lib/workspace', async () => {
  const { Store } = await import('../../lib/store')
  const Y = await import('yjs')
  return { unlockedFolders: new Store({ ids: new Set<string>() }), workspaceDoc: new Y.Doc() }
})
// (the list marks to-dos done through it; the real one opens IndexedDB, which jsdom lacks)
vi.mock('../../lib/sync', async () => {
  const Y = await import('yjs')
  return { sync: { open: vi.fn(), workspace: { doc: new Y.Doc(), loaded: Promise.resolve() } } }
})
const openItem = vi.hoisted(() => vi.fn())
vi.mock('../../lib/itemJump', () => ({ openItem }))
const running = vi.hoisted(() => ({ list: [] as object[] }))
vi.mock('../../lib/jobs', async (real) => ({ ...(await real<object>()), useRunningAutomations: () => running.list }))
import { aiQueueStore, waitingOnYou, type Queue, type QueueItem } from '../../lib/aiQueue'
import { toasts } from '../../lib/toast'
import { AiQueue } from '../AiQueue'
import { JobsTab } from './JobsTab'

let root: Root | null = null
let host: HTMLElement
afterEach(() => {
  act(() => root?.unmount())
  root = null
  host?.remove()
  running.list = []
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

function render(q: Queue, onOpenNote = vi.fn(), onWatch: (session: string) => void = () => {}) {
  aiQueueStore.set({ q, key: '', error: null })
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  act(() => root!.render(<JobsTab project="p1" onWatch={onWatch} onOpenNote={onOpenNote} />))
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
    expect(texts('.ws-jobs-group.you .wjob-text')).toEqual(['Pick a name'])
    const next = group('Up next')!
    expect([...next.querySelectorAll('.wjob')].map((r) => [r.querySelector('.wjob-n')?.textContent, r.querySelector('.wjob-text')?.textContent])).toEqual([
      ['1', 'Paint it'],
      ['2', 'Wire it'],
      ['3', 'Test it'],
    ])
    // what it waits for, by its number
    expect(next.querySelector('.waits .wjob-meta')?.textContent).toContain('After #2')
    // another project's to-do isn't here
    expect(host.textContent).not.toContain('Elsewhere')
    const done = group('Finished')!
    expect([...done.querySelectorAll('.wjob-text')].map((e) => e.textContent)).toEqual(['New fix', 'Explained', 'Old fix', 'Nightly: every 60 min'])
    expect(texts('.wjob-note')).toContain('Fixed the new thing.')
    // where the changes went
    expect(texts('.job-commit:not(.review)').map((t) => t?.trim())).toEqual(['Committed, not pushed · def5678', 'No commit', 'Pushed · abc1234'])
    expect(texts('.job-commit.review').map((t) => t?.trim())).toEqual(['Review and push', 'Review'])
    expect(done.querySelector('a.job-commit')?.getAttribute('href')).toBe('https://x/commit/abc1234')
    // how long the run took
    expect(done.textContent).toContain('took 7 min')
  })

  it('lists what is running first, above what you hold up and what waits on you, as Tasks › AI does', () => {
    const why = { kind: 'todo' as const, noteId: 'note1', aiId: 'b1', text: 'Pay for it', title: 'Prompts', note: null, again: false }
    const busy: Queue = { ...q, items: [...q.items, item('w1', 'One', 'waiting', { why: [why] }), item('r1', 'Build it', 'working', { by: 'Claude' })] }
    render(busy)
    expect(texts('.ws-jobs-group h3').slice(0, 4)).toEqual(['Running now', 'Held up by you · 1', 'Waiting on you · 1', 'Up next · 4'])
    act(() => root!.render(<AiQueue activeNoteId={null} onOpen={() => {}} />))
    expect(texts('.due-group-label').slice(0, 3)).toEqual(['Running · 1', 'Held up by you · 1', 'Waiting on you · 1'])
    expect(host.querySelector('.due-group .wjob-text')?.textContent).toBe('Build it')
  })

  it('lists what only you can settle, most held up first, with its fix', async () => {
    const calls: unknown[] = []
    vi.stubGlobal('fetch', async (_url: string, init?: RequestInit) => {
      if (init?.method === 'POST') calls.push(JSON.parse(String(init.body)))
      return new Response(JSON.stringify(q))
    })
    try {
      const why = (kind: 'question' | 'todo', aiId: string, text: string) => ({ kind, noteId: 'note1', aiId, text, title: 'Prompts', note: null, again: false })
      const ask = why('question', 'a1', 'Pick a name')
      const pay = why('todo', 'b1', 'Pay for it')
      const held: Queue = { ...q, items: [...q.items.filter((t) => t.state !== 'waiting'), item('w1', 'One', 'waiting', { why: [ask, pay] }), item('w2', 'Two', 'waiting', { why: [pay] })] }
      render(held)
      const g = group('Held up by you')!
      expect([...g.querySelectorAll('.wjob')].map((r) => [r.querySelector('.wjob-text')?.textContent, r.querySelector('.ai-pill')?.textContent])).toEqual([
        ['Pay for it', 'Holds up 2'],
        ['Pick a name', 'Holds up 1'],
      ])
      // the question isn't listed twice, and counts once
      expect(group('Waiting on you')).toBeUndefined()
      expect(waitingOnYou(held)).toBe(2)
      // a plan's questions are there too, for this project's plans
      const asks: Queue = { ...held, planQuestions: [{ noteId: 'note1', title: 'Plan · Thu', count: 2, at: 1 }, { noteId: 'elsewhere', title: 'Plan · Fri', count: 1, at: 1 }] }
      expect(waitingOnYou(asks)).toBe(4)
      expect(waitingOnYou(asks, 'p1')).toBe(3)
      expect(group('Up next')!.textContent).toContain('Needs your answer on “Pick a name” (and 1 more)')
      await act(async () => [...g.querySelectorAll('button')].find((b) => b.textContent?.includes('Hand to AI'))!.click())
      expect(calls).toEqual([{ noteId: 'note1', aiId: 'b1', how: 'hand' }])
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('what you saved for later is folded away and not counted, but says it still holds others up', async () => {
    localStorage.clear()
    const calls: unknown[] = []
    const why = { kind: 'question' as const, noteId: 'note1', aiId: 'a1', text: 'Pick a name', title: 'Prompts', note: null, again: false, later: true }
    const saved: Queue = {
      ...q,
      items: [
        item('a1', 'Pick a name', 'question', { note: 'Which one?', later: true, laterWhy: 'Ask Sam first' }),
        item('n1', 'Pictures', 'needs', { note: 'Add a key', at: now, later: true }),
        item('n2', 'Update', 'needs', { note: 'Run it', at: now }),
        item('w1', 'One', 'waiting', { why: [why] }),
      ],
    }
    vi.stubGlobal('fetch', async (_url: string, init?: RequestInit) => {
      if (init?.method === 'POST') calls.push(JSON.parse(String(init.body)))
      return new Response(JSON.stringify(saved))
    })
    try {
      expect(waitingOnYou(saved)).toBe(1)
      render(saved)
      expect(group('Held up by you')).toBeUndefined()
      expect([...group('Waiting on you')!.querySelectorAll('.wjob-text')].map((e) => e.textContent)).toEqual(['Update'])
      expect(group('Up next')!.textContent).toContain('which you saved for later')
      const fold = host.querySelector<HTMLElement>('.later-toggle')!
      expect(fold.textContent).toBe('Saved for later · 21 holds up others')
      // folded, but the bar at the top goes to it
      const jump = host.querySelector<HTMLElement>('.ws-jobs-bar .later-jump')!
      expect(jump.textContent).toBe(' Saved for later 2')
      act(() => jump.click())
      expect(fold.getAttribute('aria-expanded')).toBe('true')
      const g = fold.parentElement!
      expect(g.textContent).toContain('Ask Sam first · Which one?')
      expect(g.textContent).toContain('Still holds up 1')
      await act(async () => [...g.querySelectorAll('button')].find((b) => b.textContent?.includes('Bring back'))!.click())
      expect(calls).toEqual([{ noteId: 'note1', aiId: 'a1', later: false }])
      // saving one asks why
      await act(async () => [...group('Waiting on you')!.querySelectorAll('.wjob')].find((r) => r.textContent?.includes('Update'))!.querySelector<HTMLElement>('[aria-label="Save for later"]')!.click())
      await act(async () => document.querySelector<HTMLElement>('.save-later button.primary')!.click())
      expect(calls[1]).toEqual({ noteId: 'note1', aiId: 'n2', later: true, why: '' })
      expect(document.querySelector('.save-later')).toBeNull()
      expect(toasts.get().current).toMatchObject({ text: 'Saved for later', action: { label: 'Show' } })
    } finally {
      vi.unstubAllGlobals()
      localStorage.clear()
    }
  })

  it('says when the queue stopped and why, with Start again', () => {
    render({ ...q, projects: [{ ...q.projects![0], stopped: { at: now, reason: 'Claude Code isn’t signed in' } }] })
    const bar = host.querySelector('.ws-jobs-bar')!
    expect(bar.textContent).toContain('Stopped: Claude Code isn’t signed in')
    expect(bar.querySelector('button')?.textContent).toContain('Start again')
  })

  it('opens a to-do in its note', () => {
    const open = render(q)
    act(() => group('Up next')!.querySelector<HTMLElement>('.wjob')!.click())
    expect(openItem).toHaveBeenCalledWith('note1', expect.any(String), { open })
  })

  it('goes from a running job to its to-do, or to its terminal', () => {
    const auto = { id: 'x', name: 'Work', projectId: 'p1', projectName: 'App', session: 'auto-work', since: now }
    running.list = [{ ...auto, tasks: ['Build it'], refs: ['note1:b7'] }, { ...auto, id: 'y', name: 'Nightly', session: 'auto-nightly', why: 'every 60 min', tasks: [], refs: [] }]
    openItem.mockClear()
    const watch = vi.fn()
    const open = render(q, vi.fn(), watch)
    const [job, timed] = group('Running now')!.querySelectorAll<HTMLElement>('.wjob')
    const button = (r: HTMLElement, t: string) => [...r.querySelectorAll('button')].find((b) => b.textContent?.trim() === t)
    act(() => job.click())
    act(() => button(job, 'Open to-do')!.click())
    expect(openItem.mock.calls).toEqual([['note1', 'b7', { open }], ['note1', 'b7', { open }]])
    expect(watch).not.toHaveBeenCalled()
    act(() => button(job, 'Terminal')!.click())
    expect(watch.mock.calls).toEqual([['auto-work']])
    // one without a to-do has only its terminal
    expect(button(timed, 'Open to-do')).toBeUndefined()
    act(() => timed.click())
    expect(watch).toHaveBeenLastCalledWith('auto-nightly')
    expect(openItem).toHaveBeenCalledTimes(2)
  })

  it('pauses before a job and moves it from its ⋯ menu', async () => {
    const calls: [string, unknown][] = []
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      if (init?.method === 'POST') calls.push([String(url).replace(/^.*(\/api[^?]*).*$/, '$1'), JSON.parse(String(init.body))])
      return new Response(JSON.stringify(q))
    })
    try {
      openItem.mockClear()
      render(q)
      const pick = async (row: number, label: string) => {
        await act(async () => group('Up next')!.querySelectorAll<HTMLElement>('.wjob-menu button')[row].click())
        const b = [...document.querySelectorAll<HTMLButtonElement>('.menu button')].find((x) => x.textContent?.includes(label))!
        await act(async () => b.click())
        expect(document.querySelector('.menu')).toBeNull()
      }
      await pick(1, 'Pause before this')
      await pick(1, 'Low')
      await pick(1, 'Move up')
      expect(calls).toEqual([
        ['/api/ai-queue/pause', { noteId: 'note1', aiId: 'a2', pause: true }],
        ['/api/ai-queue/priority', { noteId: 'note1', aiId: 'a2', priority: 'low' }],
        ['/api/ai-queue/reorder', { refs: ['note1:a3', 'note1:a2'], ref: 'note1:a2', to: 0 }],
      ])
      // using the menu doesn't open the note
      expect(openItem).not.toHaveBeenCalled()
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('shows a pause point with Continue', () => {
    render({ ...q, items: q.items.map((t) => (t.aiId === 'a2' ? { ...t, pause: true } : t)) })
    expect(host.querySelector('.wjob-pause')?.textContent).toContain('Continue')
    expect(host.querySelector('.ws-jobs-bar')?.textContent).toContain('paused after #1')
  })
})

describe('pause all AI to-dos', () => {
  const q = (pausedAll: Queue['pausedAll']): Queue => ({
    automations: { onReady: ['Claude'], running: [] },
    items: [item('a2', 'Wire it', 'queued'), item('a3', 'Urgent', 'queued')],
    projects: [{ id: 'p1', name: 'App', notes: ['note1'], next: ['note1:a2', 'note1:a3'], commitMode: 'main', runs: [] }],
    pausedAll,
  })
  const button = (label: string) => [...host.querySelectorAll('button')].find((b) => b.textContent?.trim() === label)

  it('offers to pause, and says so once paused, with what was let through', () => {
    render(q(null))
    expect(button('Pause all')).toBeTruthy()
    act(() => root!.unmount())
    host.remove()
    render(q({ since: 1, through: ['a3'] }))
    expect(button('Resume all')).toBeTruthy()
    expect(host.querySelector('.queue-status')?.textContent).toContain('All AI to-dos are paused')
    expect(button('Start now')?.disabled).toBe(false)
    expect(texts('.wjob-tag')).toEqual(['Runs during the pause'])
  })

  it('has no button for a server that can’t', () => {
    render(q(undefined))
    expect(button('Pause all')).toBeUndefined()
  })
})
