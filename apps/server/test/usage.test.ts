import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import * as Y from 'yjs'
import { findAiTasks, getContent, setAiAttrs } from '@nodaro/core'
import { Automations, claudeCommand, runScript, type Engine } from '../src/automations'
import { sessionUsage } from '../src/githubWatch'
import { UsageLog, usageText, type UsageRow } from '../src/usage'

const KEY = 'sk-ant-very-secret'
const claude: Engine = { id: 'cl', name: 'My Claude key', model: 'claude-sonnet-5-6', baseUrl: 'https://api.anthropic.com', kind: 'anthropic', key: KEY, paid: true, limitUsd: 10 }
const memory = (m = new Map<string, unknown>()) => ({ map: m, getSetting: (k: string) => (m.get(k) ?? null) as never, setSetting: (k: string, v: unknown) => void m.set(k, v) })
const row = (o: Partial<UsageRow> = {}): UsageRow => ({ automationId: 'a1', projectId: 'p1', name: 'Work', project: 'Site', model: 'claude-opus-5-6', payer: 'claude', runs: 1, input: 1000, output: 200, cacheRead: 5000, cacheWrite: 300, spentUsd: 0, unpriced: 0, ...o })
const at = (d: string) => new Date(`${d}T12:00:00`).getTime()

describe('counting what automations used', () => {
  it('adds up by day, week and month, apart by model and payer', () => {
    const log = new UsageLog(memory())
    const now = at('2026-12-31')
    log.add(row(), at('2026-11-30'), now)
    log.add(row(), at('2026-12-02'), now)
    log.add(row(), at('2026-12-25'), now)
    log.add(row({ name: 'Renamed' }), now)
    log.add(row({ payer: 'api', spentUsd: 0.5 }), now)
    log.add(row({ projectId: 'p2', automationId: 'a2' }), now)
    const s = log.summary(undefined, now)
    expect([s.today.runs, s.week.runs, s.month.runs]).toEqual([3, 4, 5])
    expect(s.today.spentUsd).toBe(0.5)
    const one = log.summary(['p1'], now)
    expect(one.month.rows).toHaveLength(2)
    expect(one.month.rows[0]).toMatchObject({ name: 'Renamed', payer: 'claude', runs: 3, input: 3000 })
  })

  it('drops days that are long past, and takes the run history over only once', () => {
    const m = memory()
    const log = new UsageLog(m)
    log.seed([{ at: at('2026-06-01'), row: row() }], at('2026-06-01'))
    log.seed([{ at: at('2026-06-01'), row: row() }], at('2026-06-01'))
    expect(log.summary(undefined, at('2026-06-01')).month.runs).toBe(1)
    log.add(row(), at('2026-12-31'))
    expect(Object.keys((m.map.get('automationUsage') as { days: object }).days)).toEqual(['2026-12-31'])
  })

  it('says it in Markdown, with names that can’t break the table', () => {
    const now = at('2026-12-31')
    const log = new UsageLog(memory())
    log.add(row({ name: 'A|B', payer: 'api', spentUsd: 1.25 }), now)
    const usage = log.summary(undefined, now)
    const t = usageText({ of: 'project Site', usage, plans: [{ computer: 'the server', limits: { at: now, status: null, extra: false, windows: [{ name: 'five_hour', utilization: 0.4, resetsAt: now / 1000 + 3600, status: null }] } as never }], api: [{ id: 'cl', name: 'My key', spentUsd: 2, limitUsd: 10 }] }, now)
    expect(t).toContain('| A B | Site | claude-opus-5-6 | Claude API key (paid) | 1 | 1k | 200 | $1.25 |')
    expect(t).toContain('5 hours: 40% used, resets 2026-12-31 13:00')
    expect(t).toContain('My key: about $2.00 of its $10.00 limit')
  })

  it('reads what a GitHub judging session used', () => {
    expect(sessionUsage('{"modelUsage":{"haiku":{"inputTokens":1,"costUSD":0.01},"sonnet":{"inputTokens":5,"outputTokens":2,"cacheReadInputTokens":3,"cacheCreationInputTokens":4,"costUSD":1}}}')).toEqual({ model: 'sonnet', input: 6, output: 2, cacheRead: 3, cacheWrite: 4 })
    expect(sessionUsage('nonsense')).toBeNull()
  })
})

const line = (cost: number | null) => `@@usage ${JSON.stringify({ usage: { model: 'claude-sonnet-5-6', turns: 3, input: 100, output: 50, cacheRead: 10, cacheWrite: 20, costUsd: cost } })}`

function make(exec: () => { code: number; stdout: string }, engine: Engine = claude) {
  const store = memory()
  const calls: { command: string; input?: string }[] = []
  const spent: Record<string, number> = {}
  const doc = new Y.Doc()
  const list = new Y.XmlElement('taskList')
  const item = new Y.XmlElement('taskItem')
  getContent(doc).insert(0, [list])
  list.insert(0, [item])
  const project = { id: 'p1', name: 'Site', dir: '/tmp/site', keyId: 'k1' }
  const a = new Automations({
    store: store as never,
    sync: { getDoc: () => doc, change: async (_n: string, fn: (d: Y.Doc) => void) => fn(doc), noteMeta: () => new Map(), hocuspocus: { documents: new Map() }, store: { db: { prepare: () => ({ all: () => [] }) } } } as never,
    keys: {} as never,
    ssh: { exec: async (command: string, o?: { input?: string }) => (calls.push({ command, input: o?.input }), command.includes('claude') ? { stderr: '', ...exec() } : { code: 0, stdout: '', stderr: '' }) } as never,
    projects: { get: () => project, list: () => [project, { id: 'p2', name: 'Private', keyId: 'k2' }], machineName: () => null } as never,
    notifier: { alert: () => {} } as never,
    ready: () => true,
    engines: () => [engine],
    spend: { spent: (id) => spent[id] ?? 0, record: (id, usd) => void (spent[id] = (spent[id] ?? 0) + usd) },
  })
  a.readyItems = () => findAiTasks(doc).filter((t) => t.status === 'ready').map((t) => ({ ref: 'note0001:aitask1', text: 'x', at: t.at, model: t.model, pick: t.pick }))
  return { a, calls, spent, item, store, runs: () => calls.filter((c) => c.command.includes('claude')) }
}

describe('automations on a Claude API key', () => {
  it('runs within its budget, and counts the cost for the month and the usage', async () => {
    const { a, calls, runs, spent } = make(() => ({ code: 0, stdout: `✓ Done\n${line(0.75)}` }))
    const made = a.create({ projectId: 'p1', prompt: 'x', engine: 'cl', model: 'opus', runBudget: 2 })
    const r = await a.run(made.id)
    expect(calls[0].input).toBe(KEY)
    expect(calls.some((c) => c.command.includes(KEY))).toBe(false)
    expect(runs()[0].command).toContain('--max-budget-usd 2.00')
    expect(runs()[0].command).toContain('opus')
    expect(r).toMatchObject({ ok: true, usage: { price: 0.75 } })
    expect(spent.cl).toBe(0.75)
    expect(a.usage().today.rows).toMatchObject([{ payer: 'api', spentUsd: 0.75, input: 100 }])
    expect(a.usage().api).toEqual([{ id: 'cl', name: 'My Claude key', spentUsd: 0.75, limitUsd: 10 }])
  })

  it('never may cost more than what’s left of the month, and doesn’t start with nothing left', async () => {
    const { a, runs, spent } = make(() => ({ code: 0, stdout: `✓ Done\n${line(0.4)}` }))
    const made = a.create({ projectId: 'p1', prompt: 'x', engine: 'cl' })
    spent.cl = 9.5
    await a.run(made.id)
    expect(runs()[0].command).toContain('--max-budget-usd 0.50')
    spent.cl = 10
    const r = await a.run(made.id)
    expect(runs()).toHaveLength(1)
    expect(r.ok).toBe(false)
    expect(r.output).toContain('nothing left of its $10.00 for this month')
    expect(spent.cl).toBe(10)
  })

  it('needs a monthly limit', () => {
    const { a } = make(() => ({ code: 0, stdout: '' }), { ...claude, limitUsd: 0 })
    expect(() => a.create({ projectId: 'p1', engine: 'cl' })).toThrow(/no monthly spending limit/)
    expect(() => make(() => ({ code: 0, stdout: '' })).a.create({ projectId: 'p1', engine: 'cl', runBudget: 0 })).toThrow(/between/)
  })

  it('counts all it might have cost when the cost isn’t known, and says when the budget stopped it', async () => {
    const cut = make(() => ({ code: 1, stdout: 'It was stopped before it finished' }))
    await cut.a.run(cut.a.create({ projectId: 'p1', prompt: 'x', engine: 'cl', runBudget: 3 }).id)
    expect(cut.spent.cl).toBe(3)
    const full = make(() => ({ code: 1, stdout: `✗ error_max_budget_usd\n${line(3.02)}` }))
    const r = await full.a.run(full.a.create({ projectId: 'p1', prompt: 'x', engine: 'cl', runBudget: 3 }).id)
    expect(r.output).toContain('reached what one run may cost ($3.00)')
    expect(full.spent.cl).toBe(3.02)
  })

  it('doesn’t charge for a Claude Code that refused the command, and lists a run that was cut off', async () => {
    const old = make(() => ({ code: 1, stdout: "▶ x\nerror: unknown option '--max-budget-usd'" }))
    await old.a.run(old.a.create({ projectId: 'p1', prompt: 'x', engine: 'cl' }).id)
    expect(old.spent.cl).toBeUndefined()
    expect(old.a.usage().today.runs).toBe(0)
    const cut = make(() => ({ code: 1, stdout: 'Claude Code 2 · x\n→ Bash ls' }))
    await cut.a.run(cut.a.create({ projectId: 'p1', prompt: 'x', engine: 'cl', runBudget: 2 }).id)
    expect(cut.a.usage().today).toMatchObject({ runs: 1, input: 0, spentUsd: 2 })
  })

  it('waits while another run may still need the rest of the month, without giving up', async () => {
    const { a, runs, store, spent } = make(() => ({ code: 0, stdout: `✓ Done\n${line(0.3)}` }))
    const made = a.create({ projectId: 'p1', prompt: 'x', engine: 'cl', everyMinutes: 5 })
    spent.cl = 5
    const pending = (v: object) => store.setSetting('automationPending', v)
    pending({ other: { at: 1, engine: 'cl', tasks: [], before: null, budget: 5, sent: true } })
    expect(await a.tick()).toEqual([])
    await expect(a.run(made.id)).rejects.toThrow(/Runs going now/)
    expect(a.list()[0].creditOut).toBeNull()
    pending({})
    expect(await a.tick()).toHaveLength(1)
    await new Promise((r) => setTimeout(r, 20))
    expect(runs()).toHaveLength(1)
    expect(spent.cl).toBeCloseTo(5.3)
  })

  it('charges once for a run nobody can follow any more, and not again for one that was counted', async () => {
    const { a, store, spent } = make(() => ({ code: 0, stdout: `↻\n✓ Done\n${line(0.3)}` }))
    const lost = { at: 1, engine: 'cl', tasks: [], before: null, budget: 4 }
    store.setSetting('automationPending', { gone: { ...lost, sent: true }, never: lost, done: { ...lost, sent: true, counted: true } })
    await a.pickUp()
    expect(spent.cl).toBe(4)
    expect(store.getSetting('automationPending')).toEqual({})
    await a.pickUp()
    expect(spent.cl).toBe(4)
  })

  it('counts a run that was only wrapping up when Nodaro restarted once', async () => {
    const { a, store, spent } = make(() => ({ code: 0, stdout: `↻ This run was still going from before Nodaro restarted: picked up where it was.\n✓ Done\n${line(0.3)}` }))
    const made = a.create({ projectId: 'p1', prompt: 'x', engine: 'cl' })
    const v = { at: 1, id: 'r1', engine: 'cl', model: '', tasks: [], before: null, sent: true }
    store.setSetting('automationPending', { [made.id]: { ...v, counted: true } })
    await a.pickUp()
    expect(a.runs()[0].usage).toMatchObject({ price: 0.3 })
    expect(spent.cl).toBeUndefined()
    expect(a.usage().today.runs).toBe(0)
    store.setSetting('automationPending', { [made.id]: { ...v, budget: 5 } })
    await a.pickUp()
    expect(spent.cl).toBe(0.3)
    expect(a.usage().today.runs).toBe(1)
  })

  it('takes a to-do’s own Claude model', async () => {
    const { a, runs, item } = make(() => ({ code: 0, stdout: `✓ Done\n${line(0.1)}` }))
    a.create({ projectId: 'p1', onReady: true, engine: 'cl' })
    setAiAttrs(item, { id: 'aitask1', status: 'ready', model: 'haiku' })
    await a.tick()
    await new Promise((r) => setTimeout(r, 20))
    expect(runs()[0].command).toContain('haiku')
  })

  it('tells an AI app only about what its key may know of', async () => {
    const { a } = make(() => ({ code: 0, stdout: `✓ Done\n${line(0.1)}` }))
    await a.run(a.create({ projectId: 'p1', name: 'Calendar', prompt: 'x', engine: 'cl' }).id)
    expect(a.usageFor({ id: 'k1', all: false })).toContain('| Calendar | Site |')
    const other = a.usageFor({ id: 'k2', all: false })!
    expect(other).not.toMatch(/Calendar|My Claude key/)
    expect(a.usageFor({ id: 'elsewhere', all: false })).toBeNull()
    expect(a.usageFor({ id: 'elsewhere', all: true })).toContain('all projects')
    expect(a.usageFor({ id: 'k1', all: false })).not.toContain(KEY)
  })

  it('gives Claude the key, and takes it away from the commands Claude runs', () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-api-'))
    try {
      fs.mkdirSync(path.join(home, '.local/bin'), { recursive: true })
      fs.writeFileSync(path.join(home, 'run.key'), KEY)
      const bin = path.join(home, '.local/bin')
      fs.writeFileSync(path.join(bin, 'claude'), '#!/bin/bash\necho "key=$ANTHROPIC_API_KEY loose=[$NODARO_ENGINE_KEY]"\n. "$CLAUDE_ENV_FILE"; echo "after=[$ANTHROPIC_API_KEY]"\n', { mode: 0o755 })
      for (const t of ['bash', 'sh', 'node', 'mktemp', 'mkdir', 'dirname', 'cat', 'rm', 'tee', 'sleep', 'tr', 'sed', 'ls', 'grep', 'touch', 'date']) fs.symlinkSync(t === 'node' ? process.execPath : spawnSync('which', [t], { encoding: 'utf8' }).stdout.trim(), path.join(bin, t))
      const script = runScript({ dir: home, command: claudeCommand('x', 'notes', claude, '', { budget: 1 }), session: 'auto-api', pull: false, title: 't', keyFile: '"$HOME/run.key"', prepare: `echo 'unset ANTHROPIC_API_KEY' > "$d/env.sh"` })
      expect(script).not.toContain(KEY)
      const r = spawnSync(path.join(bin, 'bash'), ['-c', script], { env: { HOME: home, PATH: bin }, encoding: 'utf8', timeout: 20_000 })
      expect(r.stdout).toContain(`key=${KEY} loose=[]`)
      expect(r.stdout).toContain('after=[]')
    } finally {
      fs.rmSync(home, { recursive: true, force: true })
    }
  })
})
