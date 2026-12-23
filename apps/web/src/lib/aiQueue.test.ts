import { afterEach, describe, expect, it, vi } from 'vitest'
import { aiQueueStore, queueRowOf, type QueueItem } from './aiQueue'

// the app's notes aren't needed here (they'd open the browser's database)
vi.mock('./sync', async () => {
  const Y = await import('yjs')
  return { sync: { open: vi.fn(), workspace: { doc: new Y.Doc(), loaded: Promise.resolve() } } }
})

describe('where a to-do can be moved in its queue', () => {
  afterEach(() => aiQueueStore.set({ q: null }))
  const t = (aiId: string, priority: QueueItem['priority'] = null) => ({ noteId: 'n', title: '', folder: [], aiId, text: aiId, state: 'queued' as const, by: null, key: null, at: null, note: null, priority, yourAi: false, ask: false, after: [] })

  it('stops behind the Force ones, unless it is one', () => {
    aiQueueStore.set({ q: { items: [t('a', 'force'), t('b', 'force'), t('c', 'high'), t('d')], automations: { onReady: [], running: [] }, projects: [{ id: 'p', name: 'P', notes: ['n'], next: ['n:a', 'n:b', 'n:c', 'n:d'], runs: [], commitMode: null }] } })
    expect(queueRowOf('d')).toMatchObject({ at: 3, first: 2 })
    expect(queueRowOf('c')).toMatchObject({ at: 2, first: 2 })
    expect(queueRowOf('b')).toMatchObject({ at: 1, first: 0 })
    expect(queueRowOf('x')).toBeNull()
  })
})
