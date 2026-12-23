import { describe, expect, it } from 'vitest'
import { Automations } from '../src/automations'
import { blockedUntil, limitLine, limitsFrom, spareLimit, waitText, windowFromLine } from '../src/claudeLimits'

const NOW = Date.UTC(2026, 11, 23, 6, 0)
const sec = (ms: number) => ms / 1000
const HOUR = 3_600_000
const HIT = '✗ You\'ve hit your 5-hour limit · resets 10:10pm (UTC) · out of usage credits'

describe('the Claude plan’s limits', () => {
  const lim = (windows: object, more = {}) => limitsFrom({ status: 'allowed', unifiedWindows: windows, ...more }, NOW)
  const five = (utilization: number, status = 'allowed', at = NOW + HOUR) => ({ five_hour: { utilization, status, resetsAt: sec(at) } })

  it('holds back until the reset of a window that’s used up, and no longer', () => {
    expect(blockedUntil(null, '', NOW)).toBeNull()
    expect(blockedUntil(lim(five(0.99)), '', NOW)).toBeNull()
    expect(blockedUntil(lim(five(1)), '', NOW)).toBe(NOW + HOUR + 30_000)
    expect(blockedUntil(lim(five(0.9, 'rejected')), '', NOW)).toBe(NOW + HOUR + 30_000)
    expect(blockedUntil(lim(five(1)), '', NOW + HOUR + 30_000)).toBeNull()
    // both used up: the later one
    expect(blockedUntil(lim({ ...five(1), seven_day: { utilization: 1, resetsAt: sec(NOW + 50 * HOUR) } }), '', NOW)).toBe(NOW + 50 * HOUR + 30_000)
    // paid extra usage carries on
    expect(blockedUntil(lim(five(1), { overageStatus: 'allowed' }), '', NOW)).toBeNull()
  })

  it('one model’s limit holds back only that model', () => {
    const l = lim({ seven_day_opus: { utilization: 1, resetsAt: sec(NOW + HOUR) } })
    expect(blockedUntil(l, 'opus', NOW)).not.toBeNull()
    expect(blockedUntil(l, 'sonnet', NOW)).toBeNull()
  })

  it('a refusal counts over the windows seen before it', () => {
    const l = lim(five(0.98), { status: 'rejected', rateLimitType: 'five_hour', resetsAt: sec(NOW + 2 * HOUR) })
    expect(blockedUntil(l, '', NOW)).toBe(NOW + 2 * HOUR + 30_000)
  })

  it('reads the line Claude Code ends with', () => {
    const at = (line: string) => windowFromLine(line, NOW).resetsAt! * 1000
    expect(limitLine(`Working\n${HIT}`)).toContain('5-hour limit')
    expect(limitLine('✗ You\'ve hit your monthly spend limit')).toBeNull()
    expect(limitLine('The to-do is about when you\'ve hit your limit')).toBeNull()
    expect(at(HIT)).toBe(Date.UTC(2026, 11, 23, 22, 10))
    expect(at('You\'ve hit your weekly limit · resets Dec 24, 3am (UTC)')).toBe(Date.UTC(2026, 11, 24, 3))
    expect(at('You\'ve hit your 5-hour limit · resets 12:10am (America/New_York)')).toBe(Date.UTC(2026, 11, 24, 5, 10))
    expect(windowFromLine('You\'ve hit your weekly limit · resets 3am (UTC)', NOW).name).toBe('seven_day')
    // no time to read: an hour
    expect(at('You\'ve hit your limit')).toBe(NOW + HOUR)
    expect(waitText(130 * 60_000)).toBe('2 h 10 min')
  })
})

describe('spare limit for low-priority work', () => {
  const MIN = 60_000
  const seen = (used: number, reset: number, week?: [number, number], at = NOW) =>
    limitsFrom({ status: 'allowed', unifiedWindows: { five_hour: { utilization: used, resetsAt: sec(reset) }, ...(week ? { seven_day: { utilization: week[0], resetsAt: sec(week[1]) } } : {}) } }, at)
  const state = (...a: Parameters<typeof seen>) => spareLimit(seen(...a), '', NOW)

  it('is the last hour before the reset, with room left in it', () => {
    expect(state(0.3, NOW + 30 * MIN)).toEqual({ state: 'now', from: null })
    expect(state(0.3, NOW + 3 * HOUR)).toEqual({ state: 'wait', from: NOW + 2 * HOUR })
    expect(state(0.8, NOW + 30 * MIN)).toEqual({ state: 'wait', from: NOW + 30 * MIN + 30_000 })
  })

  it('asks when what was seen is too old to say', () => {
    expect(spareLimit(null, '', NOW).state).toBe('look')
    expect(state(0.3, NOW - MIN).state).toBe('look')
    expect(state(0.3, NOW + 30 * MIN, undefined, NOW - 20 * MIN).state).toBe('look')
    // not before that matters
    expect(state(0.3, NOW + 3 * HOUR, undefined, NOW - 60 * MIN).state).toBe('wait')
    expect(state(0.8, NOW + 30 * MIN, undefined, NOW - 20 * MIN).state).toBe('wait')
  })

  it('keeps the end of the week for you, until its last day', () => {
    const week = NOW + 72 * HOUR
    expect(state(0.3, NOW + 30 * MIN, [0.85, week])).toEqual({ state: 'wait', from: week - 24 * HOUR })
    expect(state(0.3, NOW + 30 * MIN, [0.97, week])).toEqual({ state: 'wait', from: week + 30_000 })
    expect(state(0.3, NOW + 30 * MIN, [0.85, NOW + 10 * HOUR]).state).toBe('now')
    expect(state(0.3, NOW + 30 * MIN, [0.5, week]).state).toBe('now')
    // another model's week says nothing about this one
    const l = limitsFrom({ unifiedWindows: { five_hour: { utilization: 0.1, resetsAt: sec(NOW + 30 * MIN) }, seven_day_opus: { utilization: 0.9, resetsAt: sec(week) } } }, NOW)
    expect(spareLimit(l, 'sonnet', NOW).state).toBe('now')
    expect(spareLimit(l, 'opus', NOW).state).toBe('wait')
  })
})

describe('automations at the limit', () => {
  function make(settings = new Map<string, unknown>()) {
    const commands: string[] = []
    const alerts: { title: string; failed: boolean }[] = []
    const out = { code: 0, stdout: '✓ Done.' }
    const a = new Automations({
      store: { getSetting: (k: string) => settings.get(k) ?? null, setSetting: (k: string, v: unknown) => settings.set(k, v) } as never,
      sync: { getDoc: () => null, noteMeta: () => new Map(), hocuspocus: { documents: new Map() }, store: { db: { prepare: () => ({ all: () => [] }) } } } as never,
      keys: {} as never,
      ssh: { exec: async (c: string) => (commands.push(c), { ...out, stderr: '' }) } as never,
      projects: { get: (id: string) => ({ id, name: id, dir: '/x', machineId: id === 'mac' ? 'm1' : null }) } as never,
      notifier: { alert: (n: { title: string; failed: boolean }) => alerts.push(n) } as never,
      ready: () => true,
      engines: () => [{ id: 'ol', name: 'Ollama', model: 'qwen3', baseUrl: 'http://127.0.0.1:11434' }],
      engineContext: async (e) => ({ engine: e, note: null }),
    })
    a.readyItems = () => ['n1:t1', 'n1:t2'].map((ref) => ({ ref, text: ref }))
    return { a, commands, alerts, out, settings }
  }
  const settle = () => new Promise((r) => setTimeout(r, 60))

  it('a run cut off isn’t a failure: it waits, then starts by itself after the reset, also after a restart', async () => {
    const { a, commands, alerts, out, settings } = make()
    const auto = a.create({ projectId: 'p1', onReady: true })
    Object.assign(out, { code: 1, stdout: HIT })
    await a.tick()
    await settle()
    const until = a.limitUntil(auto)!
    expect(until).toBeGreaterThan(Date.now())
    expect(a.runs()[0]).toMatchObject({ ok: false, limitUntil: until })
    expect(alerts).toMatchObject([{ title: expect.stringContaining('limit is reached'), failed: false }])
    expect(await a.tick(until - 1000)).toEqual([])
    expect(commands).toHaveLength(1)
    // what's saved doesn't carry it: it's worked out from the limits
    expect(JSON.stringify(settings.get('automations'))).not.toContain('limitUntil')
    const restarted = make(settings)
    expect(await restarted.a.tick(until - 1000)).toEqual([])
    expect(await restarted.a.tick(until)).toHaveLength(1)
    out.code = 0
    expect(await a.tick(until)).toHaveLength(1)
    await settle()
    expect(commands[1]).toContain('This run is for to-do "n1:t1"')
  })

  it('“Start now” starts anyway; your own model and another computer aren’t held back', async () => {
    const settings = new Map<string, unknown>([['claudeLimits', limitsFrom({ unifiedWindows: { five_hour: { utilization: 1, resetsAt: sec(Date.now() + HOUR) } } }, Date.now())]])
    const { a } = make(settings)
    a.create({ projectId: 'p1', onReady: true, name: 'Claude' })
    a.create({ projectId: 'p2', onReady: true, name: 'Qwen', engine: 'ol' })
    a.create({ projectId: 'mac', onReady: true, name: 'Mac' })
    expect(await a.tick()).toEqual(['Qwen', 'Mac'])
    await settle()
    expect(await a.tick(Date.now(), true)).toContain('Claude')
  })

  it('a timed one waits too', async () => {
    const { a, settings } = make()
    a.create({ projectId: 'p1', onReady: false, everyMinutes: 5, prompt: 'Check the build' })
    const reset = Date.now() + HOUR
    settings.set('claudeLimits', limitsFrom({ unifiedWindows: { seven_day: { utilization: 1, resetsAt: sec(reset) } } }, Date.now()))
    expect(await a.tick()).toEqual([])
    expect(await a.tick(reset + 31_000)).toHaveLength(1)
  })

  it('low priority waits for spare limit when it’s set to; the others, Start now and your own model don’t', async () => {
    const { a, commands, settings } = make()
    a.readyItems = () => [{ ref: 'n1:lo', text: 'lo', low: true }]
    const auto = a.create({ projectId: 'p1', onReady: true, lowOnSpare: true })
    const reset = Date.now() + 3 * HOUR
    const see = (used: number, at = Date.now()) => settings.set('claudeLimits', limitsFrom({ unifiedWindows: { five_hour: { utilization: used, resetsAt: sec(reset) } } }, at))
    see(0.2)
    expect(await a.tick()).toEqual([])
    expect(commands).toHaveLength(0)
    expect(a.jobsOf('p1').spareWait).toEqual({ count: 1, from: reset - HOUR })
    // the last hour, but seen long ago: one small question first, not one a minute
    const late = reset - 30 * 60_000
    expect(await a.tick(late)).toEqual([])
    expect(await a.tick(late + 60_000)).toEqual([])
    await settle()
    expect(commands).toHaveLength(1)
    expect(commands[0]).toContain('Reply with just: ok')
    see(0.2, late)
    expect(await a.tick(late + 120_000)).toHaveLength(1)
    await settle()
    expect(commands[1]).toContain('This run is for to-do "n1:lo"')
    // a normal one goes first, and doesn't wait
    see(0.2)
    a.readyItems = () => [{ ref: 'n1:t1', text: 't1' }, { ref: 'n1:lo2', text: 'lo2', low: true }]
    expect(await a.tick()).toHaveLength(1)
    await settle()
    expect(commands[2]).toContain('This run is for to-do "n1:t1"')
    // the one left waits: no new run is promised
    expect(a.runs()[0].output).not.toContain('a new run starts')
    a.readyItems = () => [{ ref: 'n1:lo2', text: 'lo2', low: true }]
    expect(await a.tick()).toEqual([])
    expect(await a.tick(Date.now(), true)).toHaveLength(1)
    await settle()
    a.update(auto.id, { engine: 'ol' })
    a.readyItems = () => [{ ref: 'n1:lo3', text: 'lo3', low: true }]
    expect(await a.tick()).toHaveLength(1)
    await settle()
  })
})
