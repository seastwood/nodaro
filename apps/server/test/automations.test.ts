import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { spawn, spawnSync } from 'node:child_process'

function spawnAsync(cmd: string, args: string[], env: NodeJS.ProcessEnv): Promise<{ code: number | null; stdout: string }> {
  return new Promise((resolve) => {
    const c = spawn(cmd, args, { env })
    let stdout = ''
    c.stdout.on('data', (d) => (stdout += d))
    c.on('close', (code) => resolve({ code, stdout }))
  })
}
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { CODEX } from '../src/codingAgents'
import { notesConfig, ADOPTED, REVIEW_NOTE, TOKENS_NOTE, Automations, CHECKS_NOTE, COMMITS_NOTE, DEFAULT_PROMPT, aboutTodos, claudeStep, outcomeOf, FORMATTER, claudeCommand, contextModelName, didNothing, finalAnswer, localSteps, toolCallsAsText, withEngineContext, runScript, sessionLabel, signInHelp, signInProblem, takeUsage } from '../src/automations'
import * as Y from 'yjs'
import { findAiTasks, getContent, setAiAttrs } from '@nodaro/core'
import { limitsFrom } from '../src/claudeLimits'
import { OTHER_MACHINE } from '../src/userSsh'
import { STARTING_NOTE } from '../src/mcp'
import { attachRun, fitContext, recentMemory } from '../src/projects'
import { planStep, planTitle } from '../src/aiPlans'

function make(ready: string[][] = [], engines: { id: string; name: string; model: string; baseUrl: string }[] = [], gate?: Promise<void>, held?: () => boolean, more: { signedOut?: (where: string) => void; exec?: () => { code: number; stdout: string } } = {}) {
  const settings = new Map<string, unknown>()
  const commands: string[] = []
  const alerts: string[] = []
  let readyNow: string[] = []
  const exit = { code: 0 }
  const plan = { written: true }
  const a = new Automations({
    store: { getSetting: (k: string) => settings.get(k) ?? null, setSetting: (k: string, v: unknown) => settings.set(k, v) } as never,
    sync: { getDoc: () => null, noteMeta: () => new Map(), hocuspocus: { documents: new Map() }, store: { db: { prepare: () => ({ all: () => [] }) } } } as never,
    keys: {} as never,
    ssh: { exec: async (c: string) => (commands.push(c), await gate, { code: exit.code, stdout: 'Done: 1 to-do.', stderr: '', ...more.exec?.() }) } as never,
    projects: { get: (id: string) => ({ id, name: 'Site', dir: '/home/sam/projects/site' }) } as never,
    notifier: { alert: (n: { title: string }) => alerts.push(n.title) } as never,
    ready: () => true,
    engines: () => engines,
    engineContext: async (e) => ({ engine: e, note: null }),
    held,
    signedOut: more.signedOut,
    makePlan: async (_s, _f, at) => ({ noteId: `plan${at}`, title: 'Plan · test' }),
    keepPlan: async () => plan.written,
  })
  a.readyItems = () => readyNow.map((ref) => ({ ref, text: `to-do ${ref}` }))
  const setReady = (r: string[]) => (readyNow = r)
  void ready
  return { a, commands, alerts, setReady, engines, exit, settings, plan }
}
const limitsAt = (now: number, name: string) => ({ at: now, status: 'rejected', windows: [{ name, status: 'rejected', utilization: 1, resetsAt: Math.round(now / 1000) + 3600 }] })
const settle = () => new Promise((r) => setTimeout(r, 10))

describe('automations', () => {
  it('gives your Ollama model room for Claude Code’s instructions', async () => {
    expect(contextModelName('qwen3:8b')).toBe('qwen3:8b-ctx32k')
    expect(contextModelName('qwen3-coder')).toBe('qwen3-coder:latest-ctx32k')
    expect(contextModelName('host:5000/me/m:q4', 65536)).toBe('host:5000/me/m:q4-ctx64k')
    const e = { id: 'a', name: 'Ollama', model: 'qwen3:8b', baseUrl: 'http://127.0.0.1:11434', apiUrl: 'http://ollama:11434' }
    const calls: string[] = []
    const fake = (made: boolean, params = '') =>
      (async (url: string, init: { body: string }) => {
        const body = JSON.parse(init.body)
        calls.push(`${url} ${body.model}${body.parameters ? ` ${body.parameters.num_ctx}` : ''}`)
        if (url.endsWith('/api/show') && body.model.includes('ctx') && !made) return new Response('not found', { status: 404 })
        if (url.endsWith('/api/show')) return Response.json({ parameters: params, model_info: { 'qwen3.context_length': 40960 } })
        return Response.json({ status: 'success' })
      }) as unknown as typeof fetch
    const r = await withEngineContext(e, 32768, fake(false))
    expect(r.engine.model).toBe('qwen3:8b-ctx32k')
    expect(r.engine.baseUrl).toBe('http://127.0.0.1:11434')
    expect(calls).toEqual(['http://ollama:11434/api/show qwen3:8b', 'http://ollama:11434/api/show qwen3:8b-ctx32k', 'http://ollama:11434/api/create qwen3:8b-ctx32k 32768'])
    // made before: used as it is
    calls.length = 0
    expect((await withEngineContext(e, 32768, fake(true))).engine.model).toBe('qwen3:8b-ctx32k')
    expect(calls.some((c) => c.includes('/api/create'))).toBe(false)
    // the model has room already
    expect((await withEngineContext(e, 32768, fake(false, 'num_ctx                        65536'))).engine.model).toBe('qwen3:8b')
    // Ollama unreachable: runs as it is, and says why it may go wrong
    const down = (async () => {
      throw new Error('ECONNREFUSED')
    }) as unknown as typeof fetch
    const d = await withEngineContext(e, 32768, down)
    expect(d.engine.model).toBe('qwen3:8b')
    expect(d.note).toContain('OLLAMA_CONTEXT_LENGTH')
  })

  it('stops at a model that can’t use tools', async () => {
    const e = { id: 'a', name: 'Ollama', model: 'gemma3:4b', baseUrl: 'http://127.0.0.1:11434' }
    const f = (async () => Response.json({ parameters: '', capabilities: ['completion', 'vision'] })) as unknown as typeof fetch
    await expect(withEngineContext(e, 32768, f)).rejects.toThrow(/can’t use tools/)
  })

  it('sees tool calls written out as text (qwen2.5-coder)', () => {
    expect(toolCallsAsText('Claude Code 2.1 · qwen2.5-coder:14b\n\n```json\n{\n  "name": "Bash",\n  "arguments": {\n    "command": "ls"\n  }\n}\n```\n\n✓ {"name": "Bash"')).toBe(true)
    expect(toolCallsAsText('<tool_call>\n{"name": "Read", "arguments": {}}\n</tool_call>')).toBe(true)
    expect(toolCallsAsText('→ Bash ls\n\n✓ Done: {"name": "x", "arguments": 1}')).toBe(false)
    expect(toolCallsAsText('✓ Nothing was ready for AI.')).toBe(false)
  })

  it('sees a run that only thought (qwen3:8b with the tools hidden)', () => {
    expect(didNothing('▶ Qwen3:8b – run by hand\nClaude Code 2.1 · qwen3:8b-ctx32k\n\nUsed: 15k tokens in (+15k from the cache), 798 out, 2 turns\n\n✓ success')).toBe(true)
    expect(didNothing('→ nodaro: list_tasks {}\n\n✓ success')).toBe(false)
    expect(didNothing('Used: 1k tokens in\n\n✓ Nothing was ready for AI.')).toBe(false)
  })

  it('says what’s running, for the app’s spinners', async () => {
    let open!: () => void
    const { a } = make([], [], new Promise<void>((r) => (open = r)))
    const made = a.create({ projectId: 'p1', name: 'Work on to-dos', prompt: 'x', onReady: true, everyMinutes: null, permission: 'notes', engine: 'claude', pull: false } as never)
    expect(a.runningNow()).toEqual([])
    const run = a.run(made.id)
    await settle()
    expect(a.runningNow()).toMatchObject([{ id: made.id, name: 'Work on to-dos', projectId: 'p1', projectName: 'Site' }])
    open()
    await run
    expect(a.runningNow()).toEqual([])
  })

  it('builds the claude command for what it may do without asking', () => {
    expect(claudeCommand("it's", 'notes')).toBe(`claude -p 'it'\\''s' --allowedTools 'mcp__nodaro' 'mcp__reconnotes' --disallowedTools 'mcp__nodaro__run_on_computer' 'mcp__reconnotes__run_on_computer'`)
    expect(claudeCommand('x', 'edit')).toContain('--permission-mode acceptEdits')
    expect(claudeCommand('x', 'all')).toContain('--dangerously-skip-permissions')
    // on your own model: Claude Code sent to Ollama's Anthropic-compatible API
    const local = claudeCommand('x', 'notes', { id: 'a', name: 'Ollama', model: 'qwen3-coder', baseUrl: 'http://127.0.0.1:11434' })
    expect(local).toBe(`ANTHROPIC_BASE_URL='http://127.0.0.1:11434' ANTHROPIC_AUTH_TOKEN=ollama ANTHROPIC_API_KEY= ANTHROPIC_DEFAULT_HAIKU_MODEL='qwen3-coder' ENABLE_TOOL_SEARCH=false claude --model 'qwen3-coder' -p 'x' --allowedTools 'mcp__nodaro' 'mcp__reconnotes' --disallowedTools 'mcp__nodaro__run_on_computer' 'mcp__reconnotes__run_on_computer'`)
  })

  it('passes on effort and a backup model, and refuses ones there aren’t', () => {
    expect(claudeCommand('x', 'all', null, 'opus', { effort: 'high', fallback: 'sonnet' })).toBe(`claude --model 'opus' --effort 'high' --fallback-model 'sonnet' -p 'x' --dangerously-skip-permissions`)
    // the same model as its own backup is none
    expect(claudeCommand('x', 'all', null, 'opus', { fallback: 'opus' })).not.toContain('--fallback-model')
    expect(claudeCommand('x', 'all', { id: 'a', name: 'O', model: 'qwen3', baseUrl: 'http://x' }, '', { effort: 'high', fallback: 'sonnet' })).not.toMatch(/--effort|--fallback/)
    const { a } = make()
    const auto = a.create({ projectId: 'p1', effort: 'max', fallback: 'haiku' })
    expect(a.update(auto.id, { name: 'Renamed' })).toMatchObject({ effort: 'max', fallback: 'haiku', review: false, lowOnSpare: false })
    expect(() => a.update(auto.id, { effort: 'huge' as never })).toThrow(/effort/)
    expect(() => a.update(auto.id, { fallback: 'gpt; rm' as never })).toThrow(/backup/)
  })

  it('has its changes reviewed before the to-do is completed, when asked to and when it can change files', async () => {
    const start = REVIEW_NOTE.trim().slice(0, 60)
    for (const [o, says] of [[{ review: true }, true], [{}, false], [{ review: true, permission: 'notes' }, false]] as const) {
      const { a, commands, setReady } = make()
      a.create({ projectId: 'p1', onReady: true, ...o })
      setReady(['n1:t1'])
      await a.tick()
      await settle()
      expect(commands.some((c) => c.includes(start))).toBe(says)
    }
    // nothing the review finds may be dropped in silence
    expect(REVIEW_NOTE).toMatch(/every one an answer: fixed; not a problem, and why;/)
    // Codex starts its reviewer with a tool of its own
    expect(CODEX.reviewNote).toContain('spawn_agent')
    expect(CODEX.reviewNote).not.toContain('the Agent tool')
  })

  it('is told to keep its session lean, but never at the cost of checking', async () => {
    const { a, commands, setReady } = make()
    a.create({ projectId: 'p1', onReady: true })
    setReady(['n1:t1'])
    await a.tick()
    await settle()
    expect(commands.some((c) => c.includes(TOKENS_NOTE.trim().slice(0, 60)))).toBe(true)
    expect(TOKENS_NOTE).toMatch(/Never skip reading, testing or checking/)
  })

  it('is told to run the project’s CI checks itself, when its work gets pushed and it may run commands', async () => {
    const start = CHECKS_NOTE.trim().slice(0, 60)
    for (const [permission, commits, says] of [['all', true, true], ['edit', true, false], ['all', false, false]] as const) {
      const { a, commands, setReady } = make()
      if (commits) (a as unknown as { ctx: { commits: unknown } }).ctx.commits = { snapshot: async () => null, wrote: () => {}, forget: () => {}, notCommitted: async () => {} }
      a.create({ projectId: 'p1', onReady: true, permission })
      setReady(['n1:t1'])
      await a.tick()
      await settle()
      expect(commands.some((c) => c.includes('n1:t1'))).toBe(true)
      expect(commands.some((c) => c.includes(start))).toBe(says)
    }
  })

  it('won’t take an AI agent Claude Code can’t run on', () => {
    const { a } = make()
    expect(() => a.create({ projectId: 'p1', engine: 'nope' })).toThrow(/Ollama/)
  })

  it('can still be switched off and edited when its AI agent is gone, and waits meanwhile', async () => {
    const { a, engines, commands, setReady } = make([], [{ id: 'ol', name: 'Ollama', model: 'qwen3-coder', baseUrl: 'http://127.0.0.1:11434' }])
    const auto = a.create({ projectId: 'p1', engine: 'ol' })
    engines.length = 0
    setReady(['t1'])
    await a.tick()
    await settle()
    expect(commands).toEqual([])
    expect(a.update(auto.id, { name: 'Renamed' }).name).toBe('Renamed')
    expect(a.setEnabled(auto.id, false).enabled).toBe(false)
  })

  it('runs Claude when a to-do is marked Ready for AI – once per to-do – and tells the devices', async () => {
    const { a, commands, alerts, setReady } = make()
    a.create({ projectId: 'p1', onReady: true })
    await a.tick()
    expect(commands).toHaveLength(0)
    setReady(['n1:t1'])
    await a.tick()
    await settle()
    expect(commands).toHaveLength(1)
    expect(commands[0]).toContain("cd '/home/sam/projects/site'")
    expect(alerts[0]).toContain('Claude finished')
    // still ready: not again
    await a.tick()
    await settle()
    expect(commands).toHaveLength(1)
    // a new one: again
    setReady(['n1:t1', 'n2:t9'])
    await a.tick()
    await settle()
    expect(commands).toHaveLength(2)
    expect(a.runs()[0]).toMatchObject({ ok: true, why: '1 to-do marked Ready for AI', output: 'Done: 1 to-do.' })
  })

  it('starts no run while a server update waits to restart, and names the runs going', async () => {
    let held = true
    let open: () => void = () => {}
    const gate = new Promise<void>((r) => (open = r))
    const { a, commands, setReady } = make([], [], gate, () => held)
    a.create({ projectId: 'p1', onReady: true, name: 'Calendar' })
    setReady(['n1:t1'])
    expect(await a.tick()).toEqual([])
    expect(commands).toHaveLength(0)
    held = false
    expect(await a.tick()).toHaveLength(1)
    await settle()
    expect(a.busyNames()).toEqual(['Calendar'])
    open()
    await settle()
    expect(a.busyNames()).toEqual([])
  })

  it('one to-do per Claude session: a fresh run for each, one notification for the batch', async () => {
    const { a, commands, alerts, setReady } = make()
    a.create({ projectId: 'p1', onReady: true })
    setReady(['n1:t1', 'n1:t2', 'n1:t3'])
    expect(await a.tick()).toHaveLength(1)
    await settle()
    expect(commands[0]).toContain('This run is for to-do "n1:t1"')
    expect(a.runs()[0].tasks).toMatchObject([{ ref: 'n1:t1' }])
    expect(a.runs()[0].output).toContain('2 more to-dos are Ready for AI')
    expect(alerts).toEqual([])
    // Claude did t1: the next look starts a new run for t2, then t3
    setReady(['n1:t2', 'n1:t3'])
    expect(await a.tick()).toHaveLength(1)
    await settle()
    expect(commands[1]).toContain('This run is for to-do "n1:t2"')
    setReady(['n1:t3'])
    expect(await a.tick()).toHaveLength(1)
    await settle()
    expect(alerts).toHaveLength(1)
    setReady([])
    expect(await a.tick()).toEqual([])
    expect(commands).toHaveLength(3)
  })

  it('plan first: one session plans all the queued to-dos, then each gets its own run that reads the plan', async () => {
    const { a, commands, setReady } = make()
    a.create({ projectId: 'p1', onReady: true, planFirst: true })
    setReady(['n1:t1', 'n1:t2', 'n1:t3'])
    expect(await a.tick()).toHaveLength(1)
    await settle()
    expect(commands[0]).toContain('3 to-dos are Ready for AI')
    expect(commands[0]).toContain('to-do "n1:t3"')
    expect(commands[0]).not.toContain('This run is for to-do')
    expect(a.runs()[0].why).toContain('planning 3 to-dos')
    expect(a.runs()[0].tasks).toBeUndefined()
    // planned: the first to-do's run (no second plan), told to read the plan
    expect(await a.tick()).toHaveLength(1)
    await settle()
    expect(commands[1]).toContain('This run is for to-do "n1:t1"')
    expect(commands[1]).toContain('read the plan')
    // one more marked ready among planned ones: no new planning session
    setReady(['n1:t2', 'n1:t3', 'n2:t9'])
    expect(await a.tick()).toHaveLength(1)
    await settle()
    expect(commands[2]).toContain('This run is for to-do "n1:t2"')
  })

  it('a later plan covers only the new to-dos, builds on the earlier one, and leaves it its own', async () => {
    const { a, commands, setReady } = make()
    const auto = a.create({ projectId: 'p1', onReady: true, planFirst: true })
    setReady(['n1:t1', 'n1:t2'])
    await a.tick()
    await settle()
    const first = a.plans(auto.id)[0]
    await new Promise((r) => setTimeout(r, 2))
    setReady(['n1:t2', 'n1:t8', 'n1:t9'])
    await a.tick()
    await settle()
    expect(a.runs()[0].why).toContain('planning 2 to-dos')
    expect(commands[1]).toContain('1. to-do "n1:t8"')
    expect(commands[1]).toContain(`id: ${first.noteId}`)
    expect(commands[1]).toContain('- to-do "n1:t2"')
    expect(a.plans(auto.id).map((p) => p.refs)).toEqual([['n1:t8', 'n1:t9'], ['n1:t1', 'n1:t2']])
    // t2 still reads the plan written for it
    await a.tick()
    await settle()
    expect(commands[2]).toContain('This run is for to-do "n1:t2"')
    expect(commands[2]).toContain(`read_note "${first.noteId}"`)
  })

  it('lists the plans that ask you something, while one of their to-dos is open', () => {
    const doc = new Y.Doc()
    const el = (name: string, ...kids: (Y.XmlElement | string)[]) => {
      const e = new Y.XmlElement(name)
      e.insert(0, kids.map((k) => (typeof k === 'string' ? new Y.XmlText(k) : k)))
      return e
    }
    getContent(doc).insert(0, [el('heading', 'Plan · Thu'), el('heading', 'Questions for you'), el('bulletList', el('listItem', el('paragraph', 'Red?')))])
    const opened: string[] = []
    const plan = (noteId: string, ref: string) => ({ at: 1, noteId, title: 'Plan · Thu', refs: [ref] })
    const self = {
      list: () => [{ id: 'a1' }],
      plans: () => [plan('open', 'n1:t1'), plan('finished', 'n1:t2'), plan('locked', 'n1:t1'), plan('binned', 'n1:t1'), plan('', 'n1:t1')],
      ctx: { sync: { noteMeta: () => new Map([['open', { title: 'Plan · Thu' }], ['finished', {}], ['locked', {}], ['binned', { trashedAt: 1 }]]), getDoc: (n: string) => (opened.push(n), doc) } },
    }
    const ask = (open: string[]) => Automations.prototype.planQuestions.call(self as never, (id) => id !== 'locked', new Set(open))
    expect(ask(['t1'])).toEqual([{ noteId: 'open', title: 'Plan · Thu', count: 1, at: 1 }])
    expect(opened).toHaveLength(1)
    expect(ask([])).toEqual([])
  })

  it('waits for more to-dos before planning; the planned ones go on meanwhile, and Start now skips the wait', async () => {
    const { a, commands, setReady, settings } = make()
    const auto = a.create({ projectId: 'p1', onReady: true, planFirst: true })
    const now = Date.now()
    setReady(['n1:t1', 'n1:t2'])
    const items = a.readyItems
    a.readyItems = (p) => items(p).map((t) => ({ ...t, at: now }))
    expect(await a.tick(now + 60_000)).toEqual([])
    // the only plan of before (saved as one, not a list) still covers t2
    settings.set('automationPlans', { [auto.id]: { at: 1, noteId: 'old', title: 'Plan · old', refs: ['n1:t2'] } })
    expect(await a.tick(now + 60_000)).toHaveLength(1)
    await settle()
    expect(commands[0]).toContain('This run is for to-do "n1:t2"')
    expect(commands[0]).toContain('read_note "old"')
    settings.delete('automationPlans')
    expect(await a.tick(now + 60_000, true)).toHaveLength(1)
    await settle()
    expect(a.runs()[0].why).toContain('planning 2')
  })

  it('a session that wrote no plan: its to-dos start without one, and aren’t planned over and over', async () => {
    const { a, commands, setReady, plan } = make()
    a.create({ projectId: 'p1', onReady: true, planFirst: true })
    plan.written = false
    setReady(['n1:t1', 'n1:t2'])
    await a.tick()
    await settle()
    expect(a.runs()[0].output).toContain('No plan was written')
    await a.tick()
    await settle()
    expect(commands[1]).toContain('This run is for to-do "n1:t1"')
    expect(commands[1]).not.toContain('read the plan')
  })

  it('a planning session cut off counts only if its plan was written', async () => {
    const { a, setReady, plan, exit } = make()
    const auto = a.create({ projectId: 'p1', onReady: true, planFirst: true })
    exit.code = 1
    plan.written = false
    setReady(['n1:t1', 'n1:t2'])
    await a.tick()
    await settle()
    expect(a.plans(auto.id)).toEqual([])
    plan.written = true
    await a.tick(Date.now(), true)
    await settle()
    expect(a.plans(auto.id)).toHaveLength(1)
  })

  it('a planning session picked up after a restart still counts as its plan', async () => {
    const { a, settings } = make([], [], undefined, undefined, { exec: () => ({ code: 0, stdout: `${ADOPTED}\nPlanned.` }) })
    const auto = a.create({ projectId: 'p1', onReady: true, planFirst: true })
    const p = { at: 5, noteId: 'planx', title: 'Plan · x', refs: ['n1:t1', 'n1:t2'] }
    settings.set('automationPending', { [auto.id]: { at: 5, tasks: [], plan: p, before: null } })
    await a.run(auto.id, 'still going', [], { adoptOnly: true })
    expect(a.plans(auto.id)).toEqual([p])
  })

  it('when to plan, wait or start', () => {
    const t = (ref: string, at = 0, force = false) => ({ ref, text: ref, at, force })
    const old = [{ at: 0, noteId: 'x', title: '', refs: ['n:a', 'n:b'] }]
    const none = { plan: [], wait: [] }
    const now = 60 * 60_000
    expect(planStep([t('n:a')], [], now)).toEqual(none)
    expect(planStep([t('n:a'), t('n:b')], [], now).plan).toHaveLength(2)
    expect(planStep([t('n:a'), t('n:c')], old, now)).toEqual(none)
    // moved to another note: still planned
    expect(planStep([t('m:a'), t('m:b')], old, now)).toEqual(none)
    expect(planStep([t('n:a'), t('n:c'), t('n:d')], old, now).plan.map((x) => x.ref)).toEqual(['n:c', 'n:d'])
    // one just marked: more may come. Not for ever, not when forced, not on Start now
    expect(planStep([t('n:c', now - 1000)], [], now).wait).toHaveLength(1)
    expect(planStep([t('n:c', now - 16 * 60_000), t('n:d', now - 1000)], [], now).plan).toHaveLength(2)
    expect(planStep([t('n:c', now, true), t('n:d', now)], [], now)).toEqual(none)
    expect(planStep([t('n:c', now), t('n:d', now)], [], null).plan).toHaveLength(2)
    expect(planTitle(Date.UTC(2026, 11, 23, 12))).toMatch(/^Plan · Wed 23 Dec 2026, \d\d:\d\d$/)
  })

  it('after a failed run (limit hit, signed out), the other ready to-dos don’t each start one', async () => {
    const { a, commands, alerts, setReady, exit } = make()
    a.create({ projectId: 'p1', onReady: true })
    exit.code = 1
    setReady(['n1:t1', 'n1:t2'])
    await a.tick()
    await settle()
    expect(alerts[0]).toContain('couldn’t finish')
    expect(await a.tick()).toEqual([])
    expect(commands).toHaveLength(1)
    // a new one still starts a run, and "Start now" starts them again
    exit.code = 0
    expect(await a.tick(Date.now(), true)).toHaveLength(1)
  })

  it('saved automations on the old default prompt get the one-to-do prompt', () => {
    const { a } = make()
    const x = a.create({ projectId: 'p1', onReady: true, prompt: 'Work on the to-dos marked Ready for AI in this project’s Nodaro notes: list_tasks, then for each one claim_task, do it, and complete_task (or ask_user if it needs my decision). If nothing is ready, stop.' })
    expect(a.get(x.id).prompt).toBe(DEFAULT_PROMPT)
    const own = a.create({ projectId: 'p1', onReady: false, everyMinutes: 60, prompt: 'Check the build.' })
    expect(a.get(own.id).prompt).toBe('Check the build.')
  })

  it('“Start now” starts a to-do again that a run was started for but left ready (failed, hit a limit)', async () => {
    const { a, commands, setReady } = make()
    a.create({ projectId: 'p1', onReady: true })
    setReady(['n1:t1'])
    await a.tick()
    await settle()
    expect(commands).toHaveLength(1)
    // still ready: the minute's look leaves it alone…
    expect(await a.tick()).toEqual([])
    // …but asking for it starts it again
    expect(await a.tick(Date.now(), true)).toHaveLength(1)
    await settle()
    expect(commands).toHaveLength(2)
  })

  it('“Run now” says why it can’t start, and gives a to-do automation the ready to-dos', async () => {
    const { a, setReady } = make([], [{ id: 'ol', name: 'Ollama', model: 'qwen3-coder', baseUrl: 'http://127.0.0.1:11434' }])
    const claude = a.create({ projectId: 'p1', onReady: true })
    setReady(['n1:t1'])
    a.runByHand(claude.id)
    await settle()
    expect(a.runs()[0]).toMatchObject({ why: 'run by hand', tasks: [{ ref: 'n1:t1' }] })
    // it took them: the next look doesn't start another run for them
    expect(await a.tick()).toEqual([])
  })

  it('says what it started, so “Start now” on a to-do can tell you', async () => {
    let finish = () => {}
    const { a, setReady } = make([], [], new Promise<void>((r) => (finish = r)))
    a.create({ projectId: 'p1', onReady: true, name: 'Ready to-dos' })
    expect(await a.tick()).toEqual([])
    setReady(['n1:t1'])
    expect(await a.tick()).toEqual(['Ready to-dos'])
    // running: not started twice, and said to be busy
    expect(await a.tick()).toEqual([])
    expect(a.busyOnReady()).toEqual(['Ready to-dos'])
    finish()
    await settle()
    expect(a.busyOnReady()).toEqual([])
  })

  it.each([
    [{ model: 'sonnet' }, 'Claude Sonnet – Site'],
    [{ model: 'sonnet', prompt: 'Use list_tasks to compare the queue' }, 'Claude Sonnet – Site'],
    [{ engine: 'codex', codexModel: 'gpt-5' }, 'Codex gpt-5 – Site'],
  ] as const)('credits %s on its project connection', async (choice, author) => {
    let finish!: () => void
    const { a, setReady, commands } = make([], [], new Promise<void>((resolve) => (finish = resolve)))
    const ctx = (a as unknown as { ctx: { projects: { get: unknown; notesConnection: unknown } } }).ctx
    ctx.projects.get = () => ({ id: 'p1', name: 'Site', dir: '/x', keyId: 'k1' })
    ctx.projects.notesConnection = () => ({ url: 'http://x/mcp', keyFile: 'key' })
    a.setCap('codex', { fiveHour: null, week: null })
    a.checkCodexLimits = async () => null
    const automation = a.create({ projectId: 'p1', onReady: true, ...choice })
    setReady(['note0001:aitask1'])
    await a.tick()
    try {
      await settle()
      expect(commands.join(' ')).toContain(`http://x/mcp?automation=${automation.id}`)
      const marker = 'engine' in choice ? '/context?assigned=1' : 'NODARO_ASSIGNED=1 claude'
      expect(commands.join(' ').includes(marker)).toBe(!('prompt' in choice))
      expect(a.agentName('k1', 'note0001:aitask1')).toBe(author)
      expect(a.agentName('k1', null)).toBeNull()
      expect(a.agentName('k1', null, automation.id)).toBe(author)
      expect(a.agentName('k1', 'note0001:step', automation.id)).toBe(author)
      expect(a.agentName('k1', null, 'other')).toBeNull()
      // whose skills it uses: only a run's own connection can tell
      expect(a.taskOfRun('k1', automation.id)).toBe('note0001:aitask1')
      expect(a.taskOfRun('k1', null)).toBeNull()
      expect(a.taskOfRun('k2', automation.id)).toBeNull()
      expect(a.agentName('k2', null, automation.id)).toBeNull()
      expect(a.agentName('k2', null)).toBeNull()
      expect(a.agentName('k1', 'note0001:other')).toBeNull()
    } finally {
      finish()
      await settle()
    }
  })

  it('stops advertising a finished task while its terminal is still open', async () => {
    let finish = () => {}
    const { a, setReady } = make([], [], new Promise<void>((resolve) => (finish = resolve)))
    a.create({ projectId: 'p1', onReady: true })
    setReady(['note0001:aitask1'])
    await a.tick()
    const doc = new Y.Doc()
    const list = new Y.XmlElement('taskList')
    const item = new Y.XmlElement('taskItem')
    getContent(doc).insert(0, [list])
    list.insert(0, [item])
    const sync = (a as unknown as { ctx: { sync: Record<string, unknown> } }).ctx.sync
    sync.getDoc = () => doc
    setAiAttrs(item, { id: 'aitask1', status: 'ready' })
    expect(a.runningNow()).toMatchObject([{ step: 'Waiting to start', tasks: [], refs: [] }])
    setAiAttrs(item, { status: 'done' })
    list.delete(0, 1)
    expect(a.runs()[0].tasks?.[0].status).toBeNull()
    expect(a.runningNow()[0].refs).toEqual([])
    const restored = new Y.XmlElement('taskItem')
    list.insert(0, [restored])
    setAiAttrs(restored, { id: 'aitask1', status: 'done' })
    expect(a.runningNow()).toMatchObject([{ step: 'Finishing up', tasks: [], refs: [] }])
    expect(a.runs()[0].tasks).toMatchObject([{ ref: 'note0001:aitask1', status: 'done' }])
    finish()
    await settle()
    expect(a.runs()[0].tasks?.[0].status).toBe('done')
  })

  it('starts one automation per to-do – the first – and the others stand in while it’s off', async () => {
    let finish = () => {}
    const { a, setReady } = make([], [], new Promise<void>((r) => (finish = r)))
    const claude = a.create({ projectId: 'p1', onReady: true, name: 'Claude' })
    const qwen = a.create({ projectId: 'p1', onReady: true, name: 'Qwen' })
    expect(a.list().map((x) => x.todosGoTo)).toEqual([null, 'Claude'])
    setReady(['n1:t1'])
    expect(await a.tick()).toEqual(['Claude'])
    const doc = new Y.Doc()
    const list = new Y.XmlElement('taskList')
    const item = new Y.XmlElement('taskItem')
    getContent(doc).insert(0, [list])
    list.insert(0, [item])
    setAiAttrs(item, { id: 't1', status: 'working', lease: Date.now() + 60_000 })
    const sync = (a as unknown as { ctx: { sync: Record<string, unknown> } }).ctx.sync
    sync.getDoc = () => doc
    expect(a.runningNow()).toMatchObject([{ name: 'Claude', why: '1 to-do marked Ready for AI', tasks: ['to-do n1:t1'] }])
    // a new to-do while Claude is at work: nobody else starts (Claude may take it; else it starts once Claude ends)
    setReady(['n1:t1', 'n1:t2'])
    expect(await a.tick()).toEqual([])
    finish()
    await settle()
    expect(await a.tick()).toEqual(['Claude'])
    await settle()
    expect(a.runs()[0].tasks).toEqual([{ ref: 'n1:t2', text: 'to-do n1:t2', status: null, by: null }])
    // Claude off: Qwen takes them; "Take the to-dos" puts one first
    a.setEnabled(claude.id, false)
    expect(a.list().map((x) => x.todosGoTo)).toEqual(['Qwen', null])
    setReady(['n1:t3'])
    expect(await a.tick()).toEqual(['Qwen'])
    await settle()
    a.setEnabled(claude.id, true)
    a.update(qwen.id, { first: true } as never)
    expect(a.list().map((x) => [x.name, x.todosGoTo])).toEqual([['Qwen', null], ['Claude', 'Qwen']])
    setReady(['n1:t4'])
    expect(await a.tick()).toEqual(['Qwen'])
  })

  it('runs one at a time per project: a due timer waits, then takes its turn with a to-do of its own', async () => {
    let finish = () => {}
    const { a, setReady } = make([], [], new Promise<void>((r) => (finish = r)))
    const claude = a.create({ projectId: 'p1', onReady: true, name: 'Claude' })
    const hourly = a.create({ projectId: 'p1', onReady: false, everyMinutes: 60, name: 'Hourly' })
    const now = Date.now()
    // both could start: the timer is due, so it goes first and the other waits
    setReady(['n1:t1', 'n1:t2'])
    expect(await a.tick(now)).toEqual(['Hourly'])
    expect(a.runningNow()).toMatchObject([{ id: hourly.id }])
    // nor by asking for it
    expect(await a.tick(now, true)).toEqual([])
    finish()
    await settle()
    expect(a.runs()[0].tasks).toMatchObject([{ ref: 'n1:t1' }])
    setReady(['n1:t2'])
    expect(await a.tick(now + 60_000)).toEqual(['Claude'])
    // the timer comes due while that one is at work
    expect(await a.tick(now + 2 * 3600_000)).toEqual([])
    expect(a.runningNow()).toMatchObject([{ id: claude.id }])
    await settle()
  })

  it('a timer whose runs outlast it takes turns with the to-dos, and two timers take turns', async () => {
    const { a, setReady } = make()
    a.create({ projectId: 'p1', onReady: true, name: 'Claude' })
    a.create({ projectId: 'p1', onReady: false, everyMinutes: 5, name: 'A' })
    a.create({ projectId: 'p1', onReady: false, everyMinutes: 5, name: 'B' })
    let now = Date.now()
    const started: string[] = []
    for (let i = 0; i < 6; i++) {
      setReady([`n1:t${i}`])
      // (each run takes longer than the timers' five minutes)
      now += 10 * 60_000
      vi.setSystemTime(now)
      started.push(...(await a.tick(now)))
      await settle()
    }
    vi.useRealTimers()
    expect(started).toEqual(['A', 'B', 'Claude', 'A', 'B', 'Claude'])
  })

  it('names the AI of another run that’s on a to-do', async () => {
    let finish = () => {}
    const { a, setReady } = make([], [], new Promise<void>((r) => (finish = r)))
    const ctx = (a as unknown as { ctx: { projects: { get: unknown } } }).ctx
    ctx.projects.get = () => ({ id: 'p1', name: 'Site', dir: '/x', keyId: 'k1' })
    const made = a.create({ projectId: 'p1', onReady: true, model: 'opus' })
    setReady(['n1:t1'])
    await a.tick()
    expect(a.otherRunOn('k1', 'n1:t1', 'another')).toMatch(/Opus.* – Site/)
    // its own run, a terminal tab, another to-do, another project
    expect(a.otherRunOn('k1', 'n1:t1', made.id)).toBeNull()
    expect(a.otherRunOn('k1', 'n1:t1', null)).toBeNull()
    expect(a.otherRunOn('k1', 'n1:t2', 'another')).toBeNull()
    expect(a.otherRunOn('k2', 'n1:t1', 'another')).toBeNull()
    // a second run started by hand once the first one's claim ran out names it too: the newer one has it
    const later = a.create({ projectId: 'p1', onReady: false, everyMinutes: 60 })
    await new Promise((r) => setTimeout(r, 5))
    a.runByHand(later.id)
    expect(a.otherRunOn('k1', 'n1:t1', made.id)).not.toBeNull()
    expect(a.otherRunOn('k1', 'n1:t1', later.id)).toBeNull()
    expect(a.busyOnReady()).toHaveLength(2)
    finish()
    await settle()
  })

  it('runs on a timer, and not at all when switched off', async () => {
    const { a, commands } = make()
    const x = a.create({ projectId: 'p1', prompt: 'Update the dependencies and run the tests', onReady: false, everyMinutes: 30 })
    await a.tick(Date.now())
    await settle()
    expect(commands).toHaveLength(1)
    await a.tick(Date.now() + 10 * 60_000)
    await settle()
    expect(commands).toHaveLength(1)
    a.setEnabled(x.id, false)
    await a.tick(Date.now() + 60 * 60_000)
    await settle()
    expect(commands).toHaveLength(1)
  })

  it('on a timer, starts a to-do prompt only when something is Ready for AI (no tokens spent on nothing)', async () => {
    const { a, commands, setReady } = make()
    a.create({ projectId: 'p1', onReady: false, everyMinutes: 30 })
    await a.tick(Date.now())
    await settle()
    expect(commands).toHaveLength(0)
    setReady(['n1:t1'])
    await a.tick(Date.now())
    await settle()
    expect(commands).toHaveLength(1)
  })

  describe('at a set time', () => {
    beforeEach(() => void vi.useFakeTimers({ toFake: ['Date'] }))
    afterEach(() => void vi.useRealTimers())
    // (local time; 4 January 2027 is a Monday)
    const look = async (a: Automations, day: number, h: number, m = 0) => {
      vi.setSystemTime(new Date(2027, 0, day, h, m))
      await a.tick()
      await settle()
    }
    const prompt = 'Write the morning note'
    const weekdays = { days: [1, 2, 3, 4, 5], time: '07:00' }

    it('runs once on its days, not at once for a time already past', async () => {
      const { a, commands } = make()
      vi.setSystemTime(new Date(2027, 0, 4, 9))
      a.create({ projectId: 'p1', prompt, onReady: false, schedule: weekdays })
      await look(a, 4, 9, 1)
      await look(a, 5, 6, 59)
      expect(commands).toHaveLength(0)
      await look(a, 5, 7)
      await look(a, 5, 7, 1)
      await look(a, 5, 20)
      expect(commands).toHaveLength(1)
      expect(a.runs()[0].why).toBe('set for 07:00')
      await look(a, 8, 7)
      expect(commands).toHaveLength(2)
      // the weekend
      await look(a, 9, 8)
      await look(a, 10, 8)
      expect(commands).toHaveLength(2)
    })

    it('missed: runs late the same day, once, and not the day after', async () => {
      const { a, commands } = make()
      vi.setSystemTime(new Date(2027, 0, 4, 9))
      a.create({ projectId: 'p1', prompt, onReady: false, schedule: { days: [2], time: '07:00' } })
      await look(a, 6, 6)
      expect(commands).toHaveLength(0)
      await look(a, 12, 15)
      await look(a, 12, 16)
      expect(commands).toHaveLength(1)
      expect(a.runs()[0].why).toBe('set for 07:00, started late')
    })

    it('moved or switched on again: waits for the next time; another edit changes nothing', async () => {
      const { a, commands } = make()
      vi.setSystemTime(new Date(2027, 0, 4, 9))
      const x = a.create({ projectId: 'p1', prompt, onReady: false, schedule: weekdays })
      a.setEnabled(x.id, false)
      await look(a, 5, 8)
      a.setEnabled(x.id, true)
      await look(a, 5, 8, 1)
      a.update(x.id, { schedule: { days: [2], time: '08:00' } })
      await look(a, 5, 8, 2)
      expect(commands).toHaveLength(0)
      vi.setSystemTime(new Date(2027, 0, 12, 8, 30))
      a.update(x.id, { name: 'Other name' })
      await look(a, 12, 8, 31)
      expect(commands).toHaveLength(1)
    })

    it('a to-do prompt: a time with nothing ready is skipped, not kept for a to-do marked later', async () => {
      const { a, commands, setReady } = make()
      vi.setSystemTime(new Date(2027, 0, 4, 9))
      a.create({ projectId: 'p1', onReady: false, schedule: weekdays })
      await look(a, 5, 7)
      setReady(['n1:t1'])
      await look(a, 5, 11)
      expect(commands).toHaveLength(0)
      await look(a, 6, 7)
      expect(commands).toHaveLength(1)
    })

    it('a to-do that only waits (for its model’s limit, say) still starts later that day', async () => {
      const { a, commands, setReady } = make()
      vi.setSystemTime(new Date(2027, 0, 4, 9))
      a.create({ projectId: 'p1', onReady: false, schedule: weekdays })
      setReady(['n1:t1'])
      const inside = a as unknown as { unblocked: (...x: unknown[]) => unknown[] }
      const real = inside.unblocked
      inside.unblocked = () => []
      await look(a, 5, 7)
      expect(commands).toHaveLength(0)
      inside.unblocked = real
      await look(a, 5, 8)
      expect(commands).toHaveLength(1)
    })

    it('work of its own goes before the to-dos it also takes, and doesn’t use them up', async () => {
      const { a, commands, setReady } = make()
      vi.setSystemTime(new Date(2027, 0, 4, 9))
      a.create({ projectId: 'p1', prompt, onReady: true, schedule: weekdays })
      setReady(['n1:t1'])
      await look(a, 5, 7)
      await look(a, 5, 7, 1)
      await look(a, 5, 7, 2)
      expect(commands).toHaveLength(2)
      expect(a.runs().map((r) => r.why)).toEqual(['1 to-do marked Ready for AI', 'set for 07:00'])
    })

    it('picked up after a restart: still a timed run, and a try is still a try', async () => {
      const { a, settings } = make([], [], undefined, undefined, { exec: () => ({ code: 1, stdout: `✗ You've hit your 5-hour limit · resets ${new Date(2027, 0, 5, 9).getUTCHours() % 12 || 12}${new Date(2027, 0, 5, 9).getUTCHours() < 12 ? 'am' : 'pm'} (UTC)` }) })
      vi.setSystemTime(new Date(2027, 0, 4, 9))
      const x = a.create({ projectId: 'p1', prompt, onReady: false, schedule: weekdays })
      let pending: Record<string, unknown> = {}
      const inside = a as unknown as { setPending: (id: string, v: Record<string, unknown> | null) => void }
      const real = inside.setPending.bind(a)
      inside.setPending = (id, v) => (v && (pending = v), real(id, v))
      await look(a, 5, 7)
      const before = new Date(2027, 0, 4, 9).getTime()
      expect(pending).toMatchObject({ timed: before })
      // as it was while it ran
      const ran = new Date(2027, 0, 5, 7).getTime()
      settings.set('automations', (settings.get('automations') as { id: string }[]).map((v) => ({ ...v, timed: ran })))
      inside.setPending(x.id, { ...pending, at: ran, counted: false })
      await a.run(x.id, 'still going', [], { adoptOnly: true })
      expect(a.get(x.id).timed).toBe(before)
      a.runByHand(x.id, true)
      await settle()
      expect(pending).toMatchObject({ trial: true })
    })

    it('cut off by the plan’s limit: starts again the same day once it resets', async () => {
      const hour = new Date(2027, 0, 5, 8).getUTCHours()
      const { a, commands } = make([], [], undefined, undefined, { exec: () => (commands.length > 1 ? { code: 0, stdout: 'Done' } : { code: 1, stdout: `✗ You've hit your 5-hour limit · resets ${hour % 12 || 12}${hour < 12 ? 'am' : 'pm'} (UTC)` }) })
      vi.setSystemTime(new Date(2027, 0, 4, 9))
      a.create({ projectId: 'p1', prompt, onReady: false, schedule: weekdays })
      await look(a, 5, 7)
      await look(a, 5, 7, 30)
      expect(commands).toHaveLength(1)
      await look(a, 5, 9)
      await look(a, 5, 10)
      expect(commands).toHaveLength(2)
    })

    it('refuses no days, or a time there isn’t', () => {
      const { a } = make()
      for (const schedule of [{ days: [], time: '07:00' }, { days: [1], time: '24:00' }, { days: [9], time: '07:00' }]) expect(() => a.create({ projectId: 'p1', onReady: false, schedule })).toThrow(/one day/)
    })
  })

  it('a try: only your notes, told to change nothing, and its timer and to-dos stay as they were', async () => {
    const { a, commands, setReady } = make()
    setReady(['n1:t1'])
    const x = a.create({ projectId: 'p1', onReady: true, permission: 'all', enabled: false })
    a.runByHand(x.id, true)
    await settle()
    expect(commands[0]).toContain('This is only a try')
    expect(commands[0]).not.toContain('--dangerously-skip-permissions')
    expect(commands[0]).not.toContain('This run is for to-do')
    expect(a.get(x.id)).toMatchObject({ lastRun: null, permission: 'all', onReady: true, enabled: false })
    expect(a.runs()[0].tasks).toBeUndefined()
    a.setEnabled(x.id, true)
    await a.tick()
    await settle()
    expect(commands).toHaveLength(2)
    expect(commands[1]).toContain('--dangerously-skip-permissions')
  })

  it('tells a to-do prompt from others', () => {
    expect(aboutTodos(DEFAULT_PROMPT)).toBe(true)
    expect(aboutTodos('Do the to-dos marked ready for AI')).toBe(true)
    expect(aboutTodos('Update the dependencies and run the tests')).toBe(false)
  })

  it('needs a when, and keeps timers to 5 minutes or more', () => {
    const { a } = make()
    expect(() => a.create({ projectId: 'p1', onReady: false, everyMinutes: null })).toThrow(/when it runs/)
    expect(a.create({ projectId: 'p1', onReady: false, everyMinutes: 1 }).everyMinutes).toBe(5)
  })

  const hasTmux = spawnSync('bash', ['-c', 'command -v tmux']).status === 0
  it.skipIf(hasTmux)('shows Claude’s steps as they happen, and ends as Claude did', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-run-'))
    const bin = path.join(dir, 'bin')
    fs.mkdirSync(bin)
    // a stand-in for claude -p --output-format stream-json
    fs.writeFileSync(
      path.join(bin, 'claude'),
      `#!/bin/bash
echo '{"type":"system","subtype":"init","model":"opus","claude_code_version":"9.0"}'
echo '{"type":"assistant","message":{"content":[{"type":"text","text":"Looking at the to-dos."},{"type":"tool_use","name":"mcp__nodaro__list_tasks","input":{}}]}}'
echo '{"type":"user","message":{"content":[{"type":"tool_result","is_error":true,"content":"no such note"}]}}'
echo '{"type":"assistant","message":{"content":[{"type":"tool_use","id":"s1","name":"Skill","input":{"skill":"pdf"}},{"type":"tool_use","id":"s2","name":"mcp__nodaro__use_skill","input":{"skill":"gone"}}]}}'
echo '{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"s1","content":"ok"},{"type":"tool_result","tool_use_id":"s2","is_error":true,"content":"No skill"}]}}'
echo '{"type":"rate_limit_event","rate_limit_info":{"status":"allowed","unifiedWindows":{"five_hour":{"utilization":0.25,"resetsAt":1796958600,"status":"allowed"}}}}'
echo '{"type":"result","subtype":"success","is_error":false,"result":"Done: 1 to-do.","num_turns":3,"total_cost_usd":0.5,"usage":{"input_tokens":10,"output_tokens":2000,"cache_read_input_tokens":50000,"cache_creation_input_tokens":12000},"modelUsage":{"claude-sonnet-5-5":{}}}'
exit 4
`,
      { mode: 0o755 },
    )
    const script = runScript({ dir, command: claudeCommand('go', 'notes'), session: 'rn-site-auto-x', pull: true, title: 'Work – a test' })
    const r = spawnSync('bash', ['-c', script], { env: { ...process.env, PATH: `${bin}:${path.dirname(process.execPath)}:/usr/bin:/bin` }, encoding: 'utf8' })
    expect(r.status).toBe(4)
    expect(r.stdout).toContain('▶ Work – a test')
    expect(r.stdout).toContain('Claude Code 9.0 · opus')
    expect(r.stdout).toContain('→ nodaro: list_tasks')
    expect(r.stdout).toContain('✗ no such note')
    expect(r.stdout).toContain('Used: 12k tokens in (+50k from the cache), 2000 out, 3 turns')
    const used = takeUsage(r.stdout)
    expect(used.output.split('\n').pop()).toBe('✓ Done: 1 to-do.')
    expect(used.activity?.['Reading tasks']).toBeGreaterThan(0)
    expect(used.skills).toEqual(['pdf'])
    expect(used.usage).toEqual({ model: 'claude-sonnet-5-5', turns: 3, input: 10, output: 2000, cacheRead: 50000, cacheWrite: 12000, costUsd: 0.5 })
    expect(limitsFrom(used.limits, 1)).toEqual({ at: 1, status: 'allowed', windows: [{ name: 'five_hour', utilization: 0.25, resetsAt: 1796958600, status: 'allowed' }] })
    fs.rmSync(dir, { recursive: true, force: true })
  })

  // the server restarted mid-run (its ssh to the run died; Claude didn't): the next run picks it up instead of starting over
  for (const withTmux of [false, true]) {
    it.skipIf(withTmux && !hasTmux)(`picks up a run still going from before a restart${withTmux ? ' (tmux)' : ' (no tmux)'}`, async () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-pickup-'))
      const bin = path.join(dir, 'bin')
      const sys = path.join(dir, 'sys')
      fs.mkdirSync(bin)
      fs.mkdirSync(sys)
      // the system's commands, without tmux unless wanted
      // (a Set, not existsSync: /bin is often /usr/bin, and existsSync is false for a link to a missing file)
      const linked = new Set<string>()
      for (const d of ['/usr/bin', '/bin'])
        for (const f of fs.readdirSync(d))
          if ((withTmux || f !== 'tmux') && !linked.has(f)) {
            linked.add(f)
            fs.symlinkSync(path.join(d, f), path.join(sys, f))
          }
      fs.writeFileSync(
        path.join(bin, 'claude'),
        `#!/bin/bash
echo x >> ${dir}/started
echo '{"type":"system","subtype":"init","model":"opus","claude_code_version":"9.0"}'
while [ ! -f ${dir}/release ]; do sleep 0.2; done
echo '{"type":"result","subtype":"success","is_error":false,"result":"Done: 1 to-do.","num_turns":1}'
`,
        { mode: 0o755 },
      )
      // node by itself (its folder may be /usr/bin, which has tmux: the "no tmux" run would use it and leave it running)
      fs.symlinkSync(process.execPath, path.join(bin, 'node'))
      const env = { PATH: `${bin}:${sys}`, HOME: dir, TMUX_TMPDIR: dir }
      const script = (adoptOnly = false) => runScript({ dir, command: claudeCommand('go', 'notes'), session: 'rn-site-auto-x', pull: false, title: 'Work', adoptOnly })
      const started = () => (fs.existsSync(path.join(dir, 'started')) ? fs.readFileSync(path.join(dir, 'started'), 'utf8').split('\n').filter(Boolean).length : 0)
      const until = async (ok: () => boolean) => {
        for (let i = 0; i < 100 && !ok(); i++) await new Promise((r) => setTimeout(r, 100))
      }
      try {
        // the first run, whose server goes away
        const first = spawn('bash', ['-c', script()], { env, stdio: 'ignore' })
        await until(() => started() === 1)
        first.kill('SIGKILL')
        await new Promise((r) => setTimeout(r, 300))
        // after the restart: picked up, not started again
        const again = spawnAsync('bash', ['-c', script()], env)
        await new Promise((r) => setTimeout(r, 1500))
        expect(started()).toBe(1)
        fs.writeFileSync(path.join(dir, 'release'), '')
        const r = await again
        expect(r.stdout).toContain(ADOPTED)
        expect(r.stdout).toContain('✓ Done: 1 to-do.')
        expect(r.code).toBe(0)
        expect(started()).toBe(1)
        // looking for one with none going: nothing is started
        const look = spawnSync('bash', ['-c', script(true)], { env, encoding: 'utf8' })
        expect(look.stdout).not.toContain(ADOPTED)
        expect(started()).toBe(1)
        // one that ended while the connection was down: what it said is still there, for the run that's looked for by its id
        const ended = runScript({ dir, command: claudeCommand('go', 'notes'), session: 'rn-site-auto-x', pull: false, title: 'Work', id: 'run2' })
        spawnSync('bash', ['-c', ended], { env, encoding: 'utf8' })
        expect(started()).toBe(2)
        const find = (id: string) => spawnSync('bash', ['-c', runScript({ dir, command: 'false', session: 'rn-site-auto-x', pull: false, title: 'Work', adoptOnly: true, wanted: [id] })], { env, encoding: 'utf8' })
        expect(find('other').stdout).not.toContain('Done: 1 to-do.')
        const got = find('run2')
        expect(got.stdout).toContain('✓ Done: 1 to-do.')
        expect(got.status).toBe(0)
        expect(started()).toBe(2)
        if (withTmux) {
          // its tab, once its terminal is gone: what it showed, never a new empty shell
          spawnSync('tmux', ['kill-server'], { env })
          const tab = spawnSync('bash', ['-c', attachRun('rn-site-auto-x', false)], { env, encoding: 'utf8' })
          expect(tab.stdout).toContain('✓ Done: 1 to-do.')
          expect(tab.stdout).toContain('This run has ended')
          expect(spawnSync('tmux', ['has-session'], { env }).status).not.toBe(0)
        }
      } finally {
        if (withTmux) spawnSync('tmux', ['kill-server'], { env })
        fs.rmSync(dir, { recursive: true, force: true })
      }
    }, 20_000)
  }

  it('runs on the Claude model chosen', () => {
    expect(claudeCommand('x', 'notes', null, 'sonnet')).toBe(`claude --model 'sonnet' -p 'x' --allowedTools 'mcp__nodaro' 'mcp__reconnotes' --disallowedTools 'mcp__nodaro__run_on_computer' 'mcp__reconnotes__run_on_computer'`)
    const { a } = make()
    expect(() => a.create({ projectId: 'p1', model: 'gpt' as never })).toThrow(/Opus, Sonnet or Haiku/)
    expect(a.create({ projectId: 'p1', model: 'haiku' }).model).toBe('haiku')
  })

  it('runs each to-do on its own model: yours first, the planned one only when Claude may choose', async () => {
    const { a, commands } = make()
    const auto = a.create({ projectId: 'p1', onReady: true, model: 'opus' })
    let ready: { ref: string; text: string; model?: 'haiku'; pick?: 'sonnet' }[] = [{ ref: 'n1:t1', text: 'x', pick: 'sonnet' }]
    a.readyItems = () => ready
    await a.tick(Date.now(), true)
    await settle()
    expect(commands[0]).toMatch(/--model '\\''opus/)
    a.update(auto.id, { planFirst: true, autoModel: true })
    await a.tick(Date.now(), true)
    await settle()
    expect(commands[1]).toMatch(/--model '\\''sonnet/)
    expect(a.runs()[0].agent).toBe('Claude Sonnet')
    ready = [{ ref: 'n1:t2', text: 'x', model: 'haiku', pick: 'sonnet' }]
    await a.tick(Date.now(), true)
    await settle()
    expect(commands[2]).toMatch(/--model '\\''haiku/)
    // the planning session is asked to choose, on the automation's own model
    ready = [{ ref: 'n1:t3', text: 'x' }, { ref: 'n1:t4', text: 'y' }]
    await a.tick(Date.now(), true)
    await settle()
    expect(commands[3]).toContain('Choose the Claude model for each to-do')
    expect(commands[3]).toMatch(/--model '\\''opus/)
  })

  it('never runs a planned to-do on a model you switched off, but does on one you chose yourself', async () => {
    const { a, commands, settings } = make()
    const auto = a.create({ projectId: 'p1', onReady: true, planFirst: true, autoModel: true, model: 'sonnet', skipModels: ['fable'] })
    const on = (t: { model?: 'fable'; pick?: 'fable' | 'opus' | 'haiku' }) => a.modelFor(a.get(auto.id), t)
    expect(on({ pick: 'fable' })).toBe('opus')
    expect(on({ pick: 'opus' })).toBe('opus')
    expect(on({ model: 'fable', pick: 'opus' })).toBe('fable')
    // the planning session is told
    a.readyItems = () => [{ ref: 'n1:t3', text: 'x' }, { ref: 'n1:t4', text: 'y' }]
    await a.tick(Date.now(), true)
    await settle()
    expect(commands[0]).toContain('switched off fable')
    expect(commands[0]).not.toContain('fable: only')
    // kept by other edits; the next smaller one, else the next stronger; also when credits ran out
    a.update(auto.id, { enabled: false })
    expect(a.get(auto.id).skipModels).toEqual(['fable'])
    a.update(auto.id, { skipModels: ['fable', 'opus', 'haiku'] })
    expect(on({ pick: 'fable' })).toBe('sonnet')
    expect(on({ pick: 'haiku' })).toBe('sonnet')
    a.update(auto.id, { skipModels: ['opus'] })
    settings.set('claudeNoCredits', { server: { fable: Date.now() } })
    expect(on({ pick: 'fable' })).toBe('sonnet')
    expect(() => a.update(auto.id, { skipModels: ['fable', 'opus', 'sonnet', 'haiku'] })).toThrow(/at least one/)
  })

  it('a timed run is for the first to-do when that one has a model of its own', async () => {
    const { a, commands } = make()
    a.create({ projectId: 'p1', onReady: false, everyMinutes: 5, model: 'opus' })
    a.readyItems = () => [{ ref: 'n1:t1', text: 'x', model: 'haiku' }, { ref: 'n1:t2', text: 'y' }]
    await a.tick()
    await settle()
    expect(commands[0]).toMatch(/--model '\\''haiku/)
    expect(commands[0]).toContain('This run is for to-do "n1:t1"')
  })

  it('a model’s own limit holds back only the to-dos that run on it', async () => {
    const { a, commands, settings } = make()
    a.create({ projectId: 'p1', onReady: true, model: 'opus' })
    const now = Date.now()
    settings.set('claudeLimits', limitsAt(now, 'seven_day_opus'))
    a.readyItems = () => [{ ref: 'n1:t1', text: 'x' }, { ref: 'n1:t2', text: 'y', model: 'sonnet' }]
    await a.tick(now)
    await settle()
    expect(commands).toHaveLength(1)
    expect(commands[0]).toMatch(/--model '\\''sonnet/)
    expect(commands[0]).toContain('This run is for to-do "n1:t2"')
    // and the other way round
    settings.set('claudeLimits', limitsAt(now, 'seven_day_sonnet'))
    await a.tick(now)
    await settle()
    expect(commands[1]).toContain('This run is for to-do "n1:t1"')
    // the limit for all of them holds everything
    settings.set('claudeLimits', limitsAt(now, 'five_hour'))
    a.readyItems = () => [{ ref: 'n1:t5', text: 'x', model: 'sonnet' }]
    expect(await a.tick(now)).toEqual([])
  })

  it('tries a to-do once more on a stronger model when the smaller one didn’t finish it', async () => {
    const usage = '@@usage {"usage":{"model":"claude-haiku","turns":3}}'
    const doc = new Y.Doc()
    const list = new Y.XmlElement('taskList')
    const item = new Y.XmlElement('taskItem')
    getContent(doc).insert(0, [list])
    list.insert(0, [item])
    setAiAttrs(item, { id: 'aitask1', status: 'ready', pick: 'haiku' })
    const { a, commands } = make([], [], undefined, undefined, { exec: () => ({ code: 1, stdout: `✗ gave up\n${usage}` }) })
    const sync = (a as unknown as { ctx: { sync: Record<string, unknown> } }).ctx.sync
    sync.getDoc = () => doc
    sync.change = async (_n: string, fn: (d: Y.Doc) => void) => fn(doc)
    a.create({ projectId: 'p1', onReady: true, planFirst: true, autoModel: true, model: 'opus' })
    const items = () => findAiTasks(doc).filter((t) => t.status === 'ready').map((t) => ({ ref: 'note0001:aitask1', text: 'x', model: t.model, pick: t.pick }))
    a.readyItems = items
    await a.tick()
    await settle()
    expect(commands[0]).toMatch(/--model '\\''haiku/)
    expect(items()[0].pick).toBe('sonnet')
    expect(a.runs()[0].output).toContain('tried once more on Claude Sonnet')
    await a.tick()
    await settle()
    expect(commands[1]).toMatch(/--model '\\''sonnet/)
    expect(commands[1]).toContain('An earlier session on a smaller model')
    // once: it isn't tried on Opus after that
    expect(await a.tick()).toEqual([])
    expect(items()[0].pick).toBe('sonnet')
  })

  it('the stronger second try skips models you switched off', async () => {
    const doc = new Y.Doc()
    const list = new Y.XmlElement('taskList')
    const item = new Y.XmlElement('taskItem')
    getContent(doc).insert(0, [list])
    list.insert(0, [item])
    setAiAttrs(item, { id: 'aitask1', status: 'ready', pick: 'haiku' })
    const { a, commands } = make([], [], undefined, undefined, { exec: () => ({ code: 1, stdout: '✗ gave up\n@@usage {"usage":{"model":"claude-haiku","turns":3}}' }) })
    const sync = (a as unknown as { ctx: { sync: Record<string, unknown> } }).ctx.sync
    sync.getDoc = () => doc
    sync.change = async (_n: string, fn: (d: Y.Doc) => void) => fn(doc)
    const auto = a.create({ projectId: 'p1', onReady: true, planFirst: true, autoModel: true, model: 'opus', skipModels: ['sonnet'] })
    a.readyItems = () => findAiTasks(doc).filter((t) => t.status === 'ready').map((t) => ({ ref: 'note0001:aitask1', text: 'x', model: t.model, pick: t.pick }))
    await a.tick()
    await settle()
    expect(commands[0]).toMatch(/--model '\\''haiku/)
    expect(findAiTasks(doc)[0].pick).toBe('opus')
    // picked haiku, but run on sonnet as haiku is off: it still gets its second try
    ;(a as unknown as { retries: Map<string, unknown> }).retries.clear()
    a.update(auto.id, { skipModels: ['haiku'] })
    setAiAttrs(item, { status: 'ready', pick: 'haiku' })
    await a.tick(Date.now(), true)
    await settle()
    expect(commands[1]).toMatch(/--model '\\''sonnet/)
    expect(findAiTasks(doc)[0].pick).toBe('opus')
  })

  it('a claimed to-do whose run failed is Ready for AI again at once, and goes on on the next model when credits ran out', async () => {
    const doc = new Y.Doc()
    const list = new Y.XmlElement('taskList')
    const item = new Y.XmlElement('taskItem')
    getContent(doc).insert(0, [list])
    list.insert(0, [item])
    setAiAttrs(item, { id: 'aitask1', status: 'ready', pick: null })
    const claim = () => setAiAttrs(item, { status: 'working', key: 'k1', lease: Date.now() + 1_800_000, note: null })
    let stdout = '→ Edit x.ts\n\n✗ You’re out of usage credits. Switch to another model.'
    const { a, commands } = make([], [], undefined, undefined, { exec: () => (claim(), { code: 1, stdout }) })
    const ctx = (a as unknown as { ctx: { sync: Record<string, unknown>; projects: Record<string, unknown> } }).ctx
    ctx.sync.getDoc = () => doc
    ctx.sync.change = async (_n: string, fn: (d: Y.Doc) => void) => fn(doc)
    ctx.projects.get = (id: string) => ({ id, name: 'Site', dir: '/x', keyId: 'k1' })
    a.create({ projectId: 'p1', onReady: true, model: 'fable' })
    a.readyItems = () => findAiTasks(doc).filter((t) => t.status === 'ready').map(() => ({ ref: 'note0001:aitask1', text: 'x' }))
    await a.tick()
    await settle()
    expect(a.readyItems('p1')).toHaveLength(1)
    stdout = '→ Bash x\n\n✗ gave up'
    expect(await a.tick()).toHaveLength(1)
    await settle()
    expect(commands[1]).toMatch(/--model '\\''opus/)
    expect(commands[1]).toContain('An earlier session started this to-do and didn’t finish it')
    // failed: ready again, but it doesn't start over by itself
    expect(a.readyItems('p1')).toHaveLength(1)
    expect(await a.tick()).toEqual([])
  })

  it('a claimed to-do whose run was cut off by the limit is Ready for AI again at once, and starts after the reset', async () => {
    const doc = new Y.Doc()
    const list = new Y.XmlElement('taskList')
    const item = new Y.XmlElement('taskItem')
    getContent(doc).insert(0, [list])
    list.insert(0, [item])
    setAiAttrs(item, { id: 'aitask1', status: 'ready' })
    const claim = () => setAiAttrs(item, { status: 'working', key: 'k1', lease: Date.now() + 1_800_000, note: null })
    const { a, commands } = make([], [], undefined, undefined, { exec: () => (claim(), { code: 1, stdout: '→ Edit x.ts\n\n✗ You\'ve hit your 5-hour limit · resets 6pm (UTC) · out of usage credits' }) })
    const ctx = (a as unknown as { ctx: { sync: Record<string, unknown>; projects: Record<string, unknown> } }).ctx
    ctx.sync.getDoc = () => doc
    ctx.sync.change = async (_n: string, fn: (d: Y.Doc) => void) => fn(doc)
    ctx.projects.get = (id: string) => ({ id, name: 'Site', dir: '/x', keyId: 'k1' })
    const auto = a.create({ projectId: 'p1', onReady: true })
    a.readyItems = () => findAiTasks(doc).filter((t) => t.status === 'ready').map(() => ({ ref: 'note0001:aitask1', text: 'x' }))
    await a.tick()
    await settle()
    expect(findAiTasks(doc)[0]).toMatchObject({ status: 'ready', lease: null })
    expect(a.runs()[0].tasks![0].status).toBe('ready')
    const until = a.limitUntil(auto)!
    expect(a.runs()[0].limitUntil).toBe(until)
    expect(await a.tick(until - 1000)).toEqual([])
    expect(commands).toHaveLength(1)
    expect(await a.tick(until)).toHaveLength(1)
  })

  it('shows a to-do as being worked on from the start of its run, and Ready again if the run never claims it', async () => {
    const doc = new Y.Doc()
    const list = new Y.XmlElement('taskList')
    const item = new Y.XmlElement('taskItem')
    getContent(doc).insert(0, [list])
    list.insert(0, [item])
    setAiAttrs(item, { id: 'aitask1', status: 'ready', at: 1000 })
    let during: ReturnType<typeof findAiTasks>[number] | undefined
    const { a } = make([], [], undefined, undefined, { exec: () => ((during = findAiTasks(doc)[0]), { code: 1, stdout: '✗ gave up' }) })
    const ctx = (a as unknown as { ctx: { sync: Record<string, unknown>; projects: Record<string, unknown> } }).ctx
    ctx.sync.getDoc = () => doc
    ctx.sync.change = async (_n: string, fn: (d: Y.Doc) => void) => fn(doc)
    ctx.projects.get = (id: string) => ({ id, name: 'Site', dir: '/x', keyId: 'k1' })
    ;(ctx as unknown as { keys: unknown }).keys = { get: () => ({ id: 'k1', name: 'Claude – Site' }) }
    a.create({ projectId: 'p1', onReady: true })
    a.readyItems = () => findAiTasks(doc).filter((t) => t.status === 'ready').map(() => ({ ref: 'note0001:aitask1', text: 'x' }))
    await a.tick()
    await settle()
    expect(during).toMatchObject({ status: 'working', key: 'k1', note: STARTING_NOTE })
    expect(findAiTasks(doc)[0]).toMatchObject({ status: 'ready', key: null, note: null, at: 1000 })
    // it failed: it doesn't start over by itself
    expect(await a.tick()).toEqual([])
  })

  it('leaves output without a usage line as it was', () => {
    expect(takeUsage('just text\n✓ done')).toEqual({ output: 'just text\n✓ done' })
  })

  it('starts sessions with only the newest memory entries, cut between entries', () => {
    const md = '# p – memory\n\nIntro.\n\n## 2026-12-10\n\n' + Array.from({ length: 50 }, (_, i) => `- Entry ${i} ${'x'.repeat(80)}\n  more of ${i}`).join('\n')
    const out = recentMemory(md, 1000)
    expect(out.startsWith('# p – memory\n\nIntro.')).toBe(true)
    expect(out).toContain('older entries left out')
    expect(out).toContain('- Entry 49')
    expect(out).not.toContain('- Entry 1 ')
    expect(out.split('left out: read_note has them all)\n\n')[1].startsWith('- Entry')).toBe(true)
    expect(recentMemory('short', 1000)).toBe('short')
    // one entry longer than all there's room for: its start
    const long = recentMemory('- Old\n- Newest ' + 'y'.repeat(5000), 1000)
    expect(long).toContain('- Newest yyy')
    expect(long.length).toBeLessThanOrEqual(1000)
    // also when it has several lines, and when what's above the entries is long
    const lines = recentMemory(`${'intro '.repeat(700)}\n\n## 2026-12-09\n\n- Old\n\n## 2027-01-01\n\n${'word word\n'.repeat(400)}`, 1000)
    expect(lines).toContain('## 2027-01-01')
    expect(lines.length).toBeLessThanOrEqual(1000)
  })

  it('fits the context notes in the room there is: cut, then named', () => {
    const note = (id: string, size: number) => ({ note: { id, title: `T ${id}` } as never, folderId: null, scope: 'everything', text: id + 'x'.repeat(size) })
    expect(fitContext([], 1000)).toBe('')
    expect(fitContext([note('a', 3000)], 3200)).not.toContain('cut here')
    const cut = fitContext([note('a', 3000), ...Array.from({ length: 20 }, (_, i) => note(`n${i}`, 900))], 2000)
    expect(cut).toContain('cut here')
    expect(cut).toContain('T n0 (id: n0)')
    expect(cut).toContain('and 15 more')
    expect(cut.length).toBeLessThanOrEqual(2000)
  })

  it('tells a run that failed for want of a Claude sign-in, with the fix for a Mac', () => {
    expect(signInProblem('Not logged in · Please run /login')).toBe(true)
    expect(signInProblem('Invalid API key · Please run /login')).toBe(true)
    expect(signInProblem('▶ Work\nClaude Code 9.0 · opus\n\nNot logged in · Please run /login\n\n✗ Not logged in · Please run /login')).toBe(true)
    expect(signInProblem('Claude Code 9.0\n\n✗ API Error: 401 {"type":"error","error":{"type":"authentication_error","message":"OAuth token has expired."}}')).toBe(true)
    expect(signInProblem('Claude Code 9.0\n\n✗ Failed to authenticate. API Error: 401 Invalid authentication credentials')).toBe(true)
    expect(signInProblem('✓ Done: 1 to-do.')).toBe(false)
    // only mentioned: in what it read, wrote or ran, or in how it ended
    expect(signInProblem('→ Bash grep "Not logged in"\n  ✗ Not logged in · Please run /login\n\n✓ Fixed the “Not logged in” message.')).toBe(false)
    expect(signInProblem('Not logged in · Please run /login\n\n✗ error_max_turns')).toBe(false)
    expect(signInProblem('The app says “Not logged in · Please run /login”\nConnection closed')).toBe(false)
    const mac = signInHelp('MacBook')
    expect(mac).toContain('sign in to Claude on MacBook')
    expect(mac.split('\n').pop()).toContain('MacBook isn’t signed in')
    expect(signInHelp(null)).toContain('on the server')
  })

  it('a run that only mentions a sign-in error succeeds, and Claude isn’t shown as signed out', async () => {
    const out: string[] = []
    const said = { code: 0, stdout: '' }
    const { a } = make([], [], undefined, undefined, { signedOut: (w) => out.push(w), exec: () => said })
    const auto = a.create({ projectId: 'p1' })
    said.stdout = 'Not logged in · Please run /login\n\n✓ Explained what “Not logged in · Please run /login” means.'
    expect((await a.run(auto.id, 'test')).ok).toBe(true)
    said.code = 1
    expect((await a.run(auto.id, 'test')).ok).toBe(false)
    expect(out).toEqual([])
    said.stdout = '✗ Not logged in · Please run /login'
    const r = await a.run(auto.id, 'test')
    expect(r.ok).toBe(false)
    expect(r.output).toContain('isn’t signed in on the server')
    expect(out).toEqual(['server'])
  })

  it('on another computer, uses a saved Claude token (a Mac’s Keychain is shut over SSH)', () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'rn-home-'))
    const show = () => spawnSync('bash', ['-c', `${OTHER_MACHINE}printf '%s' "$CLAUDE_CODE_OAUTH_TOKEN"`], { env: { PATH: process.env.PATH, HOME: home }, encoding: 'utf8' }).stdout
    expect(show()).toBe('')
    fs.mkdirSync(path.join(home, '.config/nodaro'), { recursive: true })
    fs.writeFileSync(path.join(home, '.config/nodaro/claude-token'), 'sk-ant-oat01-abc\n')
    expect(show()).toBe('sk-ant-oat01-abc')
    fs.rmSync(home, { recursive: true, force: true })
  })

  it('keeps the claim on its to-do while a long run goes', async () => {
    const doc = new Y.Doc()
    const list = new Y.XmlElement('taskList')
    const item = new Y.XmlElement('taskItem')
    getContent(doc).insert(0, [list])
    list.insert(0, [item])
    setAiAttrs(item, { id: 'aitask1', status: 'ready' })
    let finish!: () => void
    const gate = new Promise<void>((r) => (finish = r))
    const { a } = make([], [], gate)
    const ctx = (a as unknown as { ctx: { sync: Record<string, unknown>; projects: Record<string, unknown> } }).ctx
    ctx.sync.getDoc = () => doc
    ctx.sync.change = async (_n: string, fn: (d: Y.Doc) => void) => fn(doc)
    ctx.projects.get = (id: string) => ({ id, name: 'Site', dir: '/x', keyId: 'k1' })
    a.create({ projectId: 'p1', onReady: true })
    a.readyItems = () => findAiTasks(doc).filter((t) => t.status === 'ready').map(() => ({ ref: 'note0001:aitask1', text: 'x' }))
    await a.tick()
    await settle()
    setAiAttrs(item, { status: 'working', key: 'k1', lease: Date.now() + 1_800_000 })
    const later = Date.now() + 2 * 3_600_000
    await a.tick(later)
    expect(findAiTasks(doc)[0]).toMatchObject({ status: 'working', lease: later + 1_800_000 })
    finish()
    await settle()
  })

  it('keeps the claim a timed run made itself, but not one from before it', async () => {
    const doc = new Y.Doc()
    const list = new Y.XmlElement('taskList')
    const mine = new Y.XmlElement('taskItem')
    const older = new Y.XmlElement('taskItem')
    getContent(doc).insert(0, [list])
    list.insert(0, [mine, older])
    let finish!: () => void
    const gate = new Promise<void>((r) => (finish = r))
    const { a } = make([], [], gate)
    const ctx = (a as unknown as { ctx: { sync: Record<string, unknown>; projects: Record<string, unknown>; keys: Record<string, unknown> } }).ctx
    ctx.sync.getDoc = (name: string) => (name.includes('note0001') ? doc : null)
    ctx.sync.noteMeta = () => new Map([['note0001', { id: 'note0001' }]])
    ctx.sync.change = async (_n: string, fn: (d: Y.Doc) => void) => fn(doc)
    ctx.keys.get = () => ({ id: 'k1', all: true, folders: [] })
    ctx.projects.get = (id: string) => ({ id, name: 'Site', dir: '/x', keyId: 'k1' })
    const made = a.create({ projectId: 'p1', everyMinutes: 60 })
    void a.run(made.id, 'run by hand', [])
    await settle()
    const lease = Date.now() + 1_800_000
    setAiAttrs(mine, { id: 'aitask1', status: 'working', key: 'k1', at: Date.now(), lease })
    setAiAttrs(older, { id: 'aitask2', status: 'working', key: 'k1', at: Date.now() - 3_600_000, lease })
    const later = lease - 60_000
    await a.tick(later)
    expect(findAiTasks(doc).map((t) => t.lease)).toEqual([later + 1_800_000, lease])
    finish()
    await settle()
  })

  it('counts a run that never took its to-do as failed, not done', async () => {
    const { a } = make([], [], undefined, undefined, { exec: (async () => ({ code: 0, stdout: '✓ done', stderr: '' })) as never })
    const made = a.create({ projectId: 'p1', onReady: true })
    a.readyItems = () => [{ ref: 'note0001:aitask1', text: 'x' }] as never
    ;(a as unknown as { taskState: () => object }).taskState = () => ({ status: 'ready' })
    await a.tick()
    await settle()
    const trouble = (a as unknown as { trouble: Map<string, { failed: number; reason: string }> }).trouble.get('p1')
    expect(trouble).toMatchObject({ failed: 1, reason: 'the last run ended without taking its to-do' })
  })

  it('names the terminal tab each automation runs in', () => {
    expect(sessionLabel('Work on Ready for AI to-dos!')).toBe('auto-work-on-ready-for-ai-to-dos')
  })
})

describe('who does what', () => {
  function setup(kinds: object[]) {
    const m = make()
    // (a run that doesn't end: what it was started as is what's looked at)
    const ctx = (m.a as unknown as { ctx: { ssh: { exec: (c: string) => Promise<unknown> }; signedInPlan?: () => boolean } }).ctx
    ctx.ssh.exec = (c: string) => (m.commands.push(c), new Promise(() => {}))
    ctx.signedInPlan = () => true
    ;(ctx as unknown as { projects: { notesConnection: unknown } }).projects.notesConnection = () => ({ url: 'http://x/mcp', keyFile: 'key' })
    m.a.setCap('codex', { fiveHour: null, week: null })
    m.a.checkCodexLimits = async () => null
    const auto = m.a.create({ projectId: 'p1', onReady: true, model: 'sonnet' })
    const saved = m.a.setKinds('p1', kinds)
    const ready = (kind: string | null) => (m.a.readyItems = () => [{ ref: 'n1:t1', text: 'a to-do', kind }])
    return { ...m, auto, kinds: saved, ready }
  }
  const models = { name: '3D models', about: '', first: { engine: 'codex', model: 'gpt-6.3-astra' }, backup: null }

  it('runs a to-do on its kind’s AI and model, and leaves the automation as it was', async () => {
    const { a, ready, kinds, auto, commands } = setup([models])
    ready(kinds[0].id)
    await a.tick()
    await settle()
    expect(a.runs()[0]).toMatchObject({ agent: 'Codex gpt-6.3-astra', why: '3D models · 1 to-do marked Ready for AI' })
    expect(commands.join(' ')).toContain('gpt-6.3-astra')
    expect(a.get(auto.id)).toMatchObject({ engine: 'claude', model: 'sonnet' })
    expect(a.get(auto.id).stand).toBeUndefined()
  })

  it('runs the rest, and a to-do whose kind is gone, on the automation’s own AI', async () => {
    const { a, ready } = setup([models])
    ready('gone')
    await a.tick()
    await settle()
    expect(a.runs()[0].agent).toBe('Claude Sonnet')
  })

  it('keeps Auto on the automation’s own AI at the automation’s model', async () => {
    const { a, ready, kinds } = setup([{ name: 'Writing', first: { engine: 'claude', model: '' } }])
    ready(kinds[0].id)
    await a.tick()
    await settle()
    expect(a.runs()[0].agent).toBe('Claude Sonnet')
  })

  it('waits when its AI is at the limit, or hands it to the other choice', async () => {
    const now = Date.now()
    const waiting = setup([{ ...models, first: { engine: 'claude', model: 'opus' } }])
    waiting.settings.set('claudeLimits', limitsAt(now, 'five_hour'))
    waiting.ready(waiting.kinds[0].id)
    expect(await waiting.a.tick(now)).toEqual([])

    const switching = setup([{ ...models, first: { engine: 'claude', model: 'opus' }, backup: { engine: 'codex', model: '' } }])
    switching.settings.set('claudeLimits', limitsAt(now, 'five_hour'))
    const ctx = switching.a as unknown as { codexSeen: () => boolean; codexLimits: () => unknown }
    ctx.codexSeen = () => true
    ctx.codexLimits = () => ({ at: now, windows: [{ name: 'five_hour', utilization: 0, resetsAt: null }] })
    switching.ready(switching.kinds[0].id)
    await switching.a.tick(now)
    await settle()
    expect(switching.a.runs()[0].agent).toMatch(/^Codex/)
    expect(switching.a.runs()[0].why).toContain('because Claude reached its plan limit')
  })

  it('starts another AI’s kind while the automation’s own is at its limit', async () => {
    const now = Date.now()
    const { a, ready, kinds, settings } = setup([models])
    settings.set('claudeLimits', limitsAt(now, 'five_hour'))
    ready(kinds[0].id)
    await a.tick(now)
    await settle()
    expect(a.runs()[0].agent).toBe('Codex gpt-6.3-astra')
  })

  it('keeps the other to-dos going when a kind’s own AI can’t sign in', async () => {
    const m = setup([models])
    const ctx = (m.a as unknown as { ctx: { ssh: { exec: (c: string) => Promise<unknown> } } }).ctx
    ctx.ssh.exec = async () => ({ code: 1, stdout: 'ERROR: Not logged in. Please run codex login.', stderr: '' })
    m.a.readyItems = () => [{ ref: 'n1:t1', text: 'a model', kind: m.kinds[0].id }, { ref: 'n1:t2', text: 'the rest' }]
    await m.a.tick()
    await new Promise((r) => setTimeout(r, 50))
    expect(m.a.runs()[0]).toMatchObject({ ok: false })
    ctx.ssh.exec = () => new Promise(() => {})
    await m.a.tick()
    await settle()
    expect(m.a.runs()[0].tasks).toMatchObject([{ ref: 'n1:t2' }])
  })

  it('says so when a kind’s AI is gone and you start it by hand', () => {
    const m = setup([])
    m.engines.push({ id: 'local', name: 'Ollama', model: 'qwen3', baseUrl: 'http://x' })
    const [kind] = m.a.setKinds('p1', [{ name: 'Notes', first: { engine: 'local', model: '' } }])
    m.engines.length = 0
    m.ready(kind.id)
    expect(() => m.a.runByHand(m.auto.id)).toThrow('The AI for “Notes” is gone')
  })

  it('checks the list as it’s saved, and forgets it with the project', () => {
    const { a, kinds } = setup([models])
    expect(() => a.setKinds('p1', [{ name: '', first: { engine: 'claude', model: '' } }])).toThrow('Name each kind')
    expect(() => a.setKinds('p1', [models, models])).toThrow('already a kind')
    expect(() => a.setKinds('p1', [{ name: 'x', first: { engine: 'nobody', model: '' } }])).toThrow('isn’t one of yours')
    expect(() => a.setKinds('p1', [{ name: 'x', first: { engine: 'claude', model: 'gpt-5' } }])).toThrow('Choose Fable')
    expect(a.setKinds('p1', [{ ...kinds[0], name: 'Models' }])[0].id).toBe(kinds[0].id)
    a.removeProject('p1')
    expect(a.kinds('p1')).toEqual([])
  })
})

describe('runs on your own model', () => {
  it('says where the run is (thinking, a tool) and keeps the steps in the output file', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-fmt-'))
    fs.writeFileSync(path.join(dir, 'fmt.js'), FORMATTER)
    const lines = [
      { type: 'system', subtype: 'init', model: 'qwen3:8b', claude_code_version: '2' },
      { type: 'stream_event', event: { type: 'content_block_start', content_block: { type: 'thinking' } } },
      { type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'thinking_delta', thinking: 'hmm' } } },
      { type: 'assistant', message: { content: [{ type: 'thinking', thinking: 'Call list_tasks.' }, { type: 'tool_use', name: 'mcp__nodaro__list_tasks', input: {} }] } },
    ]
    const r = spawnSync(process.execPath, [path.join(dir, 'fmt.js'), path.join(dir, 'u.json'), path.join(dir, 'out'), path.join(dir, 'state')], { input: lines.map((l) => JSON.stringify(l)).join('\n') + '\n', encoding: 'utf8' })
    expect(r.stdout).toContain('💭 Call list_tasks.')
    expect(fs.readFileSync(path.join(dir, 'out'), 'utf8')).toBe('Claude Code 2 · qwen3:8b\n💭 Call list_tasks.\n→ nodaro: list_tasks {}\n')
    expect(fs.readFileSync(path.join(dir, 'state'), 'utf8')).toMatch(/^(Waiting for qwen3:8b|Thinking|Running nodaro: list_tasks)/)
    fs.rmSync(dir, { recursive: true, force: true })
  })

  it('stops a silent model, but not while a tool is at work', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-fmt-'))
    let n = 0
    /** was the model stopped after these lines, and what was said? (its minutes as fractions of a second) */
    const run = async (short: [string, string], lines: object[]) => {
      const dir = path.join(root, String(n++))
      fs.mkdirSync(dir)
      expect(FORMATTER).toContain(short[0])
      fs.writeFileSync(path.join(dir, 'fmt.cjs'), FORMATTER.replace(...short))
      const model = spawn('sleep', ['30'])
      fs.writeFileSync(path.join(dir, 'pid'), String(model.pid))
      const fmt = spawn(process.execPath, [path.join(dir, 'fmt.cjs'), path.join(dir, 'u.json'), path.join(dir, 'out'), path.join(dir, 'state'), path.join(dir, 'pid')], { stdio: ['pipe', 'ignore', 'ignore'] })
      for (const l of lines) fmt.stdin!.write(JSON.stringify(l) + '\n')
      await new Promise((r) => setTimeout(r, 4000))
      const stopped = model.signalCode !== null
      model.kill()
      fmt.stdin!.end()
      return { stopped, out: fs.existsSync(path.join(dir, 'out')) ? fs.readFileSync(path.join(dir, 'out'), 'utf8') : '' }
    }
    const QUIET: [string, string] = ['QUIET = 10 * 60000', 'QUIET = 500']
    const TOOL: [string, string] = ['TOOL_QUIET = 60 * 60000', 'TOOL_QUIET = 500']
    const OVER: [string, string] = ['QUIET_OVER = 60000', 'QUIET_OVER = 500']
    const call = { type: 'assistant', message: { content: [{ type: 'tool_use', id: 't1', name: 'Bash', input: {} }] } }
    const result = { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't1' }] } }
    const refused = (more = {}) => ({ type: 'rate_limit_event', rate_limit_info: { status: 'rejected', rateLimitType: 'five_hour', resetsAt: 1798740000, overageStatus: 'rejected', ...more } })
    const [atWork, silent, never, limit, answered, oneModel, extra, failed] = await Promise.all([
      run(QUIET, [call]),
      run(QUIET, [call, result]),
      // one that never comes back is stopped too, in the end, and the run says it was the tool
      run(TOOL, [call]),
      // refused by the plan's limit: not waited for, whatever is at work
      run(OVER, [call, refused()]),
      // …unless it answers after all, or it's one model's limit, or paid extra usage carries on
      run(OVER, [call, refused(), { type: 'stream_event', event: { type: 'message_start' } }]),
      run(OVER, [call, refused({ rateLimitType: 'seven_day_opus' })]),
      run(OVER, [call, refused({ overageStatus: 'allowed' })]),
      // ended with an error, but doesn't exit
      run(OVER, [{ type: 'result', is_error: true, result: 'You\'ve hit your 5-hour limit' }]),
    ])
    expect([atWork, silent, never, limit, answered, oneModel, extra, failed].map((x) => x.stopped)).toEqual([false, true, true, true, false, false, false, true])
    expect(never.out).toContain('✗ A tool ran for')
    expect(limit.out).toContain('✗ Your Claude plan’s limit is reached')
    fs.rmSync(root, { recursive: true, force: true })
  }, 20_000)

  it('stops a model that gave its result but doesn’t exit, by force if it must', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-fmt-'))
    fs.writeFileSync(path.join(dir, 'fmt.cjs'), FORMATTER.replace('QUIET = 10 * 60000', 'QUIET = 500').replace('KILL_AFTER = 30000', 'KILL_AFTER = 500'))
    // deaf to being asked
    const model = spawn(process.execPath, ['-e', 'process.on("SIGTERM", () => {}); setTimeout(() => {}, 30000)'])
    const gone = new Promise((r) => model.on('exit', (_c, signal) => r(signal)))
    fs.writeFileSync(path.join(dir, 'pid'), String(model.pid))
    await new Promise((r) => setTimeout(r, 500))
    // its output is left open, as by something it started
    const fmt = spawn(process.execPath, [path.join(dir, 'fmt.cjs'), path.join(dir, 'u.json'), path.join(dir, 'out'), path.join(dir, 'state'), path.join(dir, 'pid')], { stdio: ['pipe', 'ignore', 'ignore'] })
    const over = new Promise((r) => fmt.on('exit', r))
    fmt.stdin!.write(JSON.stringify({ type: 'result', result: 'All done' }) + '\n')
    expect(await gone).toBe('SIGKILL')
    await over
    expect(fs.existsSync(path.join(dir, 'done-stopped'))).toBe(true)
    fs.rmSync(dir, { recursive: true, force: true })
  }, 15_000)

  it('stops a run that can’t connect to its notes, and says why', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-fmt-'))
    fs.writeFileSync(path.join(dir, 'fmt.cjs'), FORMATTER)
    const model = spawn('sleep', ['30'])
    fs.writeFileSync(path.join(dir, 'pid'), String(model.pid))
    const fmt = spawn(process.execPath, [path.join(dir, 'fmt.cjs'), path.join(dir, 'u.json'), path.join(dir, 'out'), path.join(dir, 'state'), path.join(dir, 'pid')], { stdio: ['pipe', 'ignore', 'ignore'] })
    fmt.stdin!.write(JSON.stringify({ type: 'system', subtype: 'init', mcp_servers: [{ name: 'nodaro', status: 'failed' }] }) + '\n')
    await new Promise((r) => setTimeout(r, 1500))
    expect(model.signalCode).toBe('SIGTERM')
    expect(fs.readFileSync(path.join(dir, 'out'), 'utf8')).toContain('✗ Claude couldn’t connect')
    fmt.stdin!.end()
    fs.rmSync(dir, { recursive: true, force: true })
  })

  it('gives a run its notes from the project’s key file', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-mcp-'))
    fs.writeFileSync(path.join(dir, 'key'), 'rna_abc\n')
    spawnSync('bash', ['-c', `d=${dir}; ${notesConfig({ url: 'http://x/mcp', keyFile: `${dir}/key` })}`])
    expect(JSON.parse(fs.readFileSync(path.join(dir, 'mcp.json'), 'utf8')).mcpServers.nodaro).toEqual({ type: 'http', url: 'http://x/mcp', headers: { Authorization: 'Bearer rna_abc' } })
    expect(claudeCommand('hi', 'all', null, '', { ownNotes: true })).toContain('--mcp-config "$d/mcp.json"')
    fs.rmSync(dir, { recursive: true, force: true })
  })

  it('spells out claim_task and complete_task with the to-do ids', () => {
    expect(localSteps([])).toBe('')
    const s = localSteps([{ ref: 'n1:a1', text: 'Check if we’re pushed' }])
    expect(s).toContain('task "n1:a1": Check if we’re pushed')
    expect(s).toMatch(/claim_task.*complete_task/s)
  })

  it('tells a run when Nodaro commits for it, so it doesn’t ask you to commit', () => {
    const t = [{ ref: 'n1:a1', text: 'Fix it' }]
    expect(claudeStep(DEFAULT_PROMPT, t)).not.toContain(COMMITS_NOTE)
    expect(claudeStep(DEFAULT_PROMPT, t, true)).toContain(COMMITS_NOTE)
    expect(localSteps(t)).not.toContain(COMMITS_NOTE)
    expect(localSteps(t, true)).toContain(COMMITS_NOTE)
  })

  it('finds the final answer', () => {
    expect(finalAnswer('→ Bash git status\n\nAll pushed.\n\nUsed: 1k\n\n✓ All pushed.\nClean tree.')).toBe('All pushed.\nClean tree.')
    expect(finalAnswer('→ Bash x\n\n✓ success')).toBe('')
    expect(finalAnswer('✗ error_max_turns')).toBe('')
  })
})

describe('outcomeOf', () => {
  it('says what came of a run: its commit and problems, else its last line', () => {
    expect(outcomeOf('Working…\nDone it.\n\n🔀 Committed abc1234 (2 files) and pushed to main.')).toBe('🔀 Committed abc1234 (2 files) and pushed to main.')
    expect(outcomeOf('a\n⚠ Couldn’t push\nb\n🔀 Committed x')).toBe('⚠ Couldn’t push 🔀 Committed x')
    expect(outcomeOf('step 1\nAll finished.')).toBe('All finished.')
    expect(outcomeOf('')).toBeNull()
  })
})
