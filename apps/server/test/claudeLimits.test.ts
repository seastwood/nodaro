import { describe, expect, it } from 'vitest'
import { Automations } from '../src/automations'
import { blockedUntil, limitLine, limitsFrom, waitText, windowFromLine } from '../src/claudeLimits'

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
})
