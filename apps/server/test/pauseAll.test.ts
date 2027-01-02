import { describe, expect, it } from 'vitest'
import { Automations } from '../src/automations'
import { pauseAllOf } from '../src/aiPauseAll'

function make() {
  const settings = new Map<string, unknown>()
  const commands: string[] = []
  const a = new Automations({
    store: { getSetting: (k: string) => settings.get(k) ?? null, setSetting: (k: string, v: unknown) => settings.set(k, v) } as never,
    sync: { getDoc: () => null, noteMeta: () => new Map(), hocuspocus: { documents: new Map() }, store: { db: { prepare: () => ({ all: () => [] }) } } } as never,
    keys: {} as never,
    ssh: { exec: async (c: string) => (commands.push(c), { code: 0, stdout: 'Done.', stderr: '' }) } as never,
    projects: { get: (id: string) => ({ id, name: 'Site', dir: '/home/sam/site' }) } as never,
    notifier: { alert: () => {} } as never,
    ready: () => true,
    engines: () => [],
    engineContext: async (e) => ({ engine: e, note: null }),
  })
  // two to-dos Ready for AI, with a pause point before the second
  let ready = ['n:first', 'n:urgent']
  const item = (ref: string) => ({ ref, text: `to-do ${ref}`, priority: null, order: null, at: null, pause: ref === 'n:urgent', model: null, pick: null })
  a.queued = () => ready.map(item)
  a.readyItems = () => ready.slice(0, ready[0] === 'n:urgent' ? 0 : 1).map(item)
  const taker = a.create({ projectId: 'p', name: 'To-dos', prompt: 'list_tasks, claim_task, complete_task', onReady: true, permission: 'edit' })
  return { a, taker, commands, settings, setReady: (r: string[]) => (ready = r) }
}
const settle = () => new Promise((r) => setTimeout(r, 20))

describe('pause all AI to-dos', () => {
  it('starts nothing while paused, also with Start now, and goes on when resumed', async () => {
    const { a, commands, settings } = make()
    a.pauseAll(true)
    expect(await a.tick()).toEqual([])
    expect(await a.tick(Date.now(), true)).toEqual([])
    await settle()
    expect(commands).toEqual([])
    a.pauseAll(false)
    expect(pauseAllOf({ getSetting: (k: string) => settings.get(k) ?? null } as never)).toBeNull()
    expect(await a.tick()).toEqual(['To-dos'])
  })

  it('runs one let through, also past a pause point, and only that one', async () => {
    const { a, setReady } = make()
    a.pauseAll(true)
    a.letThrough('n', 'urgent', true)
    expect(await a.tick()).toEqual(['To-dos'])
    await settle()
    expect(a.runs()[0].tasks?.map((t) => t.ref)).toEqual(['n:urgent'])
    expect(a.runs()[0].output).toContain('All AI to-dos are paused')
    setReady(['n:first'])
    expect(await a.tick()).toEqual([])
  })

  it('holds one again when it’s taken back, and refuses one no automation takes', async () => {
    const { a, taker } = make()
    a.pauseAll(true)
    a.letThrough('n', 'urgent', true)
    a.letThrough('n', 'urgent', false)
    expect(await a.tick()).toEqual([])
    a.setEnabled(taker.id, false)
    expect(() => a.letThrough('n', 'urgent', true)).toThrow(/No automation/)
  })

  it('keeps what a failed run held back through letting one through, and resuming', async () => {
    const { a } = make()
    const held = { failed: 2, at: Date.now() - 60_000, reason: 'signed out', held: ['n:first', 'n:urgent'] }
    const state = a as unknown as { trouble: Map<string, typeof held>; seen: Map<string, Set<string>> }
    state.trouble.set('p', held)
    state.seen.set('p', new Set(held.held))
    a.pauseAll(true)
    a.letThrough('n', 'urgent', true)
    expect(state.trouble.get('p')?.held).toEqual(['n:first'])
    // stopped before the pause: still stopped after it
    a.pauseAll(false)
    expect(state.seen.get('p')?.has('n:first')).toBe(true)
    // failed during a pause: goes on with the rest
    a.pauseAll(true)
    state.trouble.set('p', { ...held, at: Date.now() + 1, held: ['n:first'] })
    a.pauseAll(false)
    expect(state.seen.get('p')?.has('n:first')).toBe(false)
  })

  it('keeps a set time about the to-dos for later', async () => {
    const { a, taker } = make()
    a.update(taker.id, { onReady: false, everyMinutes: 30 })
    a.pauseAll(true)
    expect(await a.tick()).toEqual([])
    expect(a.get(taker.id).lastRun ?? null).toBeNull()
    a.pauseAll(false)
    expect(await a.tick()).toEqual(['To-dos'])
  })
})
