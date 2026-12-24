import { describe, expect, it } from 'vitest'
import { ADOPTED, Automations, REJOINED } from '../src/automations'
import { ExecTimeout, SshError, type ExecResult } from '../src/userSsh'

type Step = ExecResult | Error | (() => Promise<ExecResult>)
const ok = (stdout: string): ExecResult => ({ code: 0, stdout, stderr: '' })
const LOST: ExecResult = { code: 1, stdout: '', stderr: '', lost: true }
const offline = () => new SshError('MacBook is offline')

/** An automation on a computer whose answers are given one by one. */
function make(steps: Step[], pending?: Record<string, unknown>) {
  const settings = new Map<string, unknown>()
  const commands: string[] = []
  const alerts: string[] = []
  const a = new Automations({
    store: { getSetting: (k: string) => settings.get(k) ?? null, setSetting: (k: string, v: unknown) => settings.set(k, v) } as never,
    sync: { getDoc: () => null, noteMeta: () => new Map(), hocuspocus: { documents: new Map() }, store: { db: { prepare: () => ({ all: () => [] }) } } } as never,
    keys: {} as never,
    ssh: {
      exec: async (c: string) => {
        commands.push(c)
        const s = steps.shift() ?? ok('')
        if (s instanceof Error) throw s
        return typeof s === 'function' ? s() : s
      },
    } as never,
    projects: { get: (id: string) => ({ id, name: 'Nokcandu', dir: '/x' }), machineName: () => 'MacBook' } as never,
    notifier: { alert: (n: { title: string }) => alerts.push(n.title) } as never,
    ready: () => true,
    rejoinWait: () => 1,
  })
  a.readyItems = () => []
  const auto = a.create({ projectId: 'p1', name: 'Work', prompt: 'x' })
  if (pending) settings.set('automationPending', { [auto.id]: pending })
  const kept = () => (settings.get('automationPending') as Record<string, { id: string }> | undefined)?.[auto.id]
  return { a, auto, commands, alerts, kept }
}
const starts = (c: string) => c.includes('new-session -d')
const kills = (c: string) => c.startsWith('tmux kill-session')

describe('a run whose computer goes out of reach', () => {
  it('is followed again when the connection drops, without starting or killing anything', async () => {
    const { a, auto, commands, alerts, kept } = make([LOST, offline(), offline(), ok(`${ADOPTED}\nAll done.`)])
    const run = await a.run(auto.id)
    expect(run.ok).toBe(true)
    expect(run.output).toContain(REJOINED)
    expect(run.output).toContain('All done.')
    expect(commands.filter(starts)).toHaveLength(1)
    expect(commands.filter(kills)).toHaveLength(0)
    expect(commands).toHaveLength(4)
    expect(alerts).toEqual(['Claude finished: Work'])
    expect(kept()).toBeUndefined()
  })

  it('counts as running meanwhile, without holding up an update, and Run now looks again instead of starting a second', async () => {
    let answer!: (r: ExecResult) => void
    const { a, auto, commands } = make([LOST, offline(), () => new Promise((r) => (answer = r))])
    const going = a.run(auto.id)
    await new Promise((r) => setTimeout(r, 0))
    expect(a.runningNames()).toEqual(['Work'])
    expect(a.busyNames()).toEqual([])
    expect(a.runningNow()[0].step).toBe('Reconnecting to MacBook')
    expect(() => a.runByHand(auto.id)).toThrow(/looking for it again/)
    for (let i = 0; i < 100 && !answer; i++) await new Promise((r) => setTimeout(r, 5))
    answer(ok(ADOPTED))
    await going
    expect(a.runningNames()).toEqual([])
    expect(a.busyNames()).toEqual([])
    expect(commands.filter(starts)).toHaveLength(1)
  })

  it('offline when Nodaro starts: looked for until it answers, not forgotten', async () => {
    const { a, auto, commands, kept } = make([offline(), offline(), ok(`${ADOPTED}\nDone late.`)], { at: 5, id: 'r1', tasks: [{ ref: 'n1:t1', text: 'Calendar' }], before: null })
    await a.pickUp()
    const [run] = a.runs(auto.id)
    expect(run).toMatchObject({ id: 'r1', at: 5, ok: true })
    expect(run.tasks?.map((t) => t.ref)).toEqual(['n1:t1'])
    expect(commands.filter(starts)).toHaveLength(0)
    expect(kept()).toBeUndefined()
  })

  it('says so when the run is gone once its computer answers', async () => {
    const { a, auto } = make([LOST, ok('@@nothing-to-pick-up')])
    const run = await a.run(auto.id)
    expect(run.ok).toBe(false)
    expect(run.output).toContain('the run was gone')
    expect(a.busyNames()).toEqual([])
  })

  it('one cut off by Nodaro closing isn’t over: it’s kept for the next start', async () => {
    let drop!: (r: ExecResult) => void
    const { a, auto, alerts, kept } = make([() => new Promise((r) => (drop = r))])
    const going = a.run(auto.id)
    await new Promise((r) => setTimeout(r, 0))
    a.stop()
    drop(LOST)
    const run = await going
    expect(kept()?.id).toBe(run.id)
    expect(alerts).toEqual([])
  })

  it('kills its terminal only after a real time-out, and fails at once when it never started', async () => {
    const slow = make([new ExecTimeout('took longer than 1800 seconds')])
    expect((await slow.a.run(slow.auto.id)).ok).toBe(false)
    expect(slow.commands.filter(kills)).toHaveLength(1)
    const off = make([offline()])
    expect((await off.a.run(off.auto.id)).output).toContain('MacBook is offline')
    expect(off.commands).toHaveLength(1)
  })
})
