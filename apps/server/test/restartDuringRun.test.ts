import { describe, expect, it } from 'vitest'
import { ADOPTED, Automations } from '../src/automations'
import { saveSnapshot, type Snapshot } from '../src/autoCommit'
import type { ExecResult } from '../src/userSsh'

const snap: Snapshot = { head: 'abc', branch: 'main', ci: true, origin: '', files: new Map() }
const settle = () => new Promise((r) => setTimeout(r, 10))

/** Automations over settings that outlive them (as the database does), with a run and a commit that end when told. */
function make(settings = new Map<string, unknown>(), status = 'done') {
  const at: { state?: (s: string) => void; end?: (r: Partial<ExecResult>) => void; commit?: () => void } = {}
  const started: string[] = []
  const a = new Automations({
    store: { getSetting: (k: string) => settings.get(k) ?? null, setSetting: (k: string, v: unknown) => settings.set(k, JSON.parse(JSON.stringify(v))) } as never,
    sync: { getDoc: () => null } as never,
    keys: {} as never,
    ssh: {
      exec: (c: string, o: { onStderr?: (s: string) => void }) =>
        new Promise<ExecResult>((resolve) => {
          started.push(c)
          at.state = (s) => o.onStderr?.(`@@state ${s}\n`)
          at.end = (r) => resolve({ code: 0, stdout: 'Done.', stderr: '', ...r })
        }),
    } as never,
    projects: { get: (id: string) => ({ id, name: 'Site', dir: '/x', commitMode: 'main' }) } as never,
    notifier: { alert: () => {} } as never,
    ready: () => true,
    commits: { snapshot: async () => snap, afterRun: () => new Promise((r) => (at.commit = () => r(null))), forget: () => {} } as never,
  })
  a.readyItems = () => [{ ref: 'n1:t1', text: 'Calendar' }] as never
  ;(a as unknown as { taskState: () => unknown }).taskState = () => ({ status, by: 'Claude' })
  return { a, at, started, settings }
}

describe('a server update while a run is going', () => {
  it('is held up only while the run starts and while it saves its work', async () => {
    const { a, at } = make()
    a.create({ projectId: 'p1', name: 'Work', onReady: true, permission: 'edit' })
    await a.tick()
    await settle()
    expect(a.busyNames()).toEqual(['Work'])
    at.state!('Starting Claude')
    expect(a.busyNames()).toEqual([])
    expect(a.runningNames()).toEqual(['Work'])
    at.end!({})
    await settle()
    // committing
    expect(a.busyNames()).toEqual(['Work'])
    at.commit!()
    await settle()
    expect(a.busyNames()).toEqual([])
    expect(a.runningNames()).toEqual([])
  })

  it('closing gives a run that saves its work time for it, and starts nothing new', async () => {
    const { a, at } = make()
    a.create({ projectId: 'p1', name: 'Work', onReady: true, permission: 'edit' })
    await a.tick()
    await settle()
    at.end!({})
    await settle()
    let closed = false
    const closing = a.settle(5_000).then(() => (closed = true))
    await settle()
    expect(closed).toBe(false)
    at.commit!()
    await closing
    expect(a.runningNames()).toEqual([])
    expect(await a.tick()).toEqual([])
    // one in the middle of its work isn't waited for, and a stuck one only so long
    const b = make()
    b.a.create({ projectId: 'p1', name: 'Work', onReady: true })
    await b.a.tick()
    await settle()
    const t = Date.now()
    await b.a.settle(150)
    expect(Date.now() - t).toBeLessThan(2_000)
  })

  it('a to-do whose run failed isn’t started over by the restart', async () => {
    const one = make(undefined, 'ready')
    one.a.create({ projectId: 'p1', name: 'Work', onReady: true })
    await one.a.tick()
    await settle()
    one.at.end!({ code: 1, stdout: '→ Bash ls\n✗ broke' })
    await settle()
    const two = make(one.settings, 'ready')
    expect(await two.a.tick()).toEqual([])
    // you ask for it: it starts
    expect(await two.a.tick(Date.now(), true)).toEqual(['Work'])
  })

  it('closed while it still reads git: the to-do starts again after', async () => {
    const one = make(undefined, 'ready')
    one.a.create({ projectId: 'p1', name: 'Work', onReady: true, permission: 'edit' })
    ;(one.a as unknown as { ctx: { commits: { snapshot: unknown } } }).ctx.commits.snapshot = () => new Promise(() => {})
    await one.a.tick()
    await settle()
    expect(one.started).toEqual([])
    const two = make(one.settings, 'ready')
    const looking = two.a.pickUp()
    await settle()
    two.at.end!({ stdout: '@@nothing-to-pick-up' })
    await looking
    expect(await two.a.tick()).toEqual(['Work'])
  })

  it('a to-do whose run never got to start starts again; one picked up doesn’t start twice', async () => {
    const one = make(undefined, 'ready')
    const auto = one.a.create({ projectId: 'p1', name: 'Work', onReady: true })
    await one.a.tick()
    await settle()
    expect(one.settings.get('automationMemory')).toMatchObject({ seen: { p1: ['n1:t1'] } })
    // restarted before its session was up
    const two = make(one.settings, 'ready')
    const looking = two.a.pickUp()
    await settle()
    expect(two.a.busyNames()).toEqual([])
    two.at.end!({ stdout: '@@nothing-to-pick-up' })
    await looking
    expect(await two.a.tick()).toEqual(['Work'])
    // restarted in the middle of it
    const three = make(one.settings, 'ready')
    three.settings.set('automationPending', { [auto.id]: { at: 1, id: 'r1', tasks: [{ ref: 'n1:t1', text: 'Calendar' }], before: saveSnapshot(snap) } })
    const again = three.a.pickUp()
    await settle()
    three.at.end!({ stdout: `${ADOPTED}\nStopped.` })
    await again
    expect(await three.a.tick()).toEqual([])
  })
})
