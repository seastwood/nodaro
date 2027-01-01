import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import * as Y from 'yjs'
import { findAiTasks, getContent, setAiAttrs, strongerListed } from '@nodaro/core'
import { validateAgent } from '../src/agents'
import { Automations, claudeCommand, runScript, type Engine } from '../src/automations'
import { planPrompt } from '../src/aiPlans'
import { EngineChecks, enginesOf, isLoopback, isPublic, outOfCredit } from '../src/engines'

const KEY = 'sk-or-very-secret'
const router: Engine = { id: 'or', name: 'OpenRouter', model: 'a/main', baseUrl: 'https://openrouter.ai/api', kind: 'openai', key: KEY, paid: true }
const LIST = [{ id: 'q/strong', size: 'strong' as const }, { id: 'q/mid', size: 'medium' as const }, { id: 'q/tiny:free', size: 'small' as const }]

/** Automations on one engine, with a to-do in a note. */
function make(engine: Engine, exec: () => { code: number; stdout: string } = () => ({ code: 0, stdout: 'ok' }), project: object = {}) {
  const settings = new Map<string, unknown>()
  const calls: { command: string; input?: string }[] = []
  const doc = new Y.Doc()
  const list = new Y.XmlElement('taskList')
  const item = new Y.XmlElement('taskItem')
  getContent(doc).insert(0, [list])
  list.insert(0, [item])
  const checked: string[] = []
  const a = new Automations({
    store: { getSetting: (k: string) => settings.get(k) ?? null, setSetting: (k: string, v: unknown) => settings.set(k, v) } as never,
    sync: { getDoc: () => doc, change: async (_n: string, fn: (d: Y.Doc) => void) => fn(doc), noteMeta: () => new Map(), hocuspocus: { documents: new Map() }, store: { db: { prepare: () => ({ all: () => [] }) } } } as never,
    keys: {} as never,
    ssh: { exec: async (command: string, o?: { input?: string }) => (calls.push({ command, input: o?.input }), command.includes('claude') ? { stderr: '', ...exec() } : { code: 0, stdout: '', stderr: '' }) } as never,
    projects: { get: (id: string) => ({ id, name: 'Site', dir: '/tmp/site', ...project }), list: () => [{ id: 'p1', keyId: 'k1' }], machineName: () => 'mac' } as never,
    notifier: { alert: () => {} } as never,
    ready: () => true,
    engines: () => [engine],
    checks: { check: async (_e, m) => (checked.push(m), { ok: true, message: '', context: 128_000 }), cost: async () => 0.42 },
    makePlan: async (_s, _f, at) => ({ noteId: `plan${at}`, title: 'Plan' }),
    keepPlan: async () => true,
  })
  a.readyItems = () => findAiTasks(doc).filter((t) => t.status === 'ready').map((t) => ({ ref: 'note0001:aitask1', text: 'x', at: t.at, model: t.model, pick: t.pick }))
  const runs = () => calls.filter((c) => c.command.includes('claude'))
  return { a, calls, runs, item, checked, settings }
}
const settle = () => new Promise((r) => setTimeout(r, 20))

describe('other providers for automations', () => {
  it('offers OpenAI-compatible agents that write text, at the address without /v1', () => {
    const agent = (o: object) => validateAgent({ kind: 'openai', name: 'x', model: 'm', ...o })
    const all = enginesOf([
      agent({ baseUrl: 'https://openrouter.ai/api/v1/', apiKey: KEY }),
      agent({ baseUrl: 'http://host.docker.internal:1234/v1' }),
      agent({ model: 'whisper-1' }),
      agent({ model: 'gpt-image-1' }),
      agent({ baseUrl: 'https://api.openai.com/v1' }),
      agent({ baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai' }),
      agent({ enabled: false }),
      validateAgent({ kind: 'ollama', baseUrl: 'http://ollama:11434', model: 'qwen3:8b' }),
      validateAgent({ kind: 'anthropic', apiKey: 'k' }),
    ])
    expect(all).toHaveLength(4)
    // a Claude API key: with its monthly limit (none here, so no automation may use it)
    expect(all[3]).toMatchObject({ kind: 'anthropic', key: 'k', paid: true, limitUsd: 0 })
    expect(all[0]).toMatchObject({ kind: 'openai', baseUrl: 'https://openrouter.ai/api', key: KEY, paid: true })
    expect(all[1]).toMatchObject({ baseUrl: 'http://127.0.0.1:1234', apiUrl: 'http://host.docker.internal:1234', paid: false })
    expect(all[2].kind).toBeUndefined()
    expect(isLoopback('http://localhost:1/v1')).toBe(true)
    expect(['http://192.168.1.2', 'http://box', 'http://a.local', 'http://100.101.1.1', 'http://[::1]:1'].some(isPublic)).toBe(false)
    expect(isPublic('https://openrouter.ai/api')).toBe(true)
  })

  it('uses DeepSeek’s own address for Claude Code, and its list for what fits', async () => {
    for (const baseUrl of ['https://api.deepseek.com', 'https://api.deepseek.com/v1/', 'https://api.deepseek.com/anthropic']) {
      const [e] = enginesOf([validateAgent({ kind: 'openai', name: 'DeepSeek', model: 'deepseek-flash', baseUrl, apiKey: KEY })])
      expect(e).toMatchObject({ baseUrl: 'https://api.deepseek.com/anthropic', paid: true })
      const asked: string[] = []
      const checks = new EngineChecks((async (url: string) => {
        asked.push(url)
        return url.endsWith('/models') ? Response.json({ data: [{ id: 'deepseek-flash', context_window: 1048576 }] }) : Response.json({ content: [{ type: 'tool_use' }] })
      }) as unknown as typeof fetch)
      expect(await checks.check(e, 'deepseek-flash')).toMatchObject({ ok: true, context: 1048576 })
      expect(asked).toEqual(['https://api.deepseek.com/models', 'https://api.deepseek.com/anthropic/v1/messages'])
    }
  })

  it('points every model name at the chosen one, and keeps the key out of the command', () => {
    const c = claudeCommand('x', 'edit', { ...router, context: 65536 }, '', { dirs: ['/b'] })
    expect(c).not.toContain(KEY)
    expect(c).toContain('ANTHROPIC_AUTH_TOKEN="$NODARO_ENGINE_KEY"')
    for (const n of ['OPUS', 'SONNET', 'HAIKU', 'FABLE']) expect(c).toContain(`ANTHROPIC_DEFAULT_${n}_MODEL='a/main'`)
    expect(c).toContain('CLAUDE_CODE_MAX_CONTEXT_TOKENS=65536 CLAUDE_CODE_MAX_OUTPUT_TOKENS=16384')
    expect(c).toContain(`'mcp__reconnotes__run_on_computer' 'WebSearch' --add-dir '/b'`)
    expect(claudeCommand('x', 'all', router)).toContain(`--dangerously-skip-permissions --disallowedTools 'WebSearch'`)
  })

  it('the run reads the key from its file, which is gone when the model starts', () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-key-'))
    try {
      fs.mkdirSync(path.join(home, 'bin'))
      fs.writeFileSync(path.join(home, 'run.key'), KEY)
      fs.writeFileSync(path.join(home, 'bin/claude'), '#!/bin/sh\necho "token=$ANTHROPIC_AUTH_TOKEN loose=[$NODARO_ENGINE_KEY] file=$(ls "$HOME" | grep -c key)"\n', { mode: 0o755 })
      // (no tmux: the run goes in the background with a log)
      for (const t of ['bash', 'sh', 'node', 'mktemp', 'mkdir', 'dirname', 'cat', 'rm', 'tee', 'sleep', 'tr', 'sed', 'ls', 'grep', 'touch', 'date']) {
        const at = t === 'node' ? process.execPath : spawnSync('which', [t], { encoding: 'utf8' }).stdout.trim()
        fs.symlinkSync(at, path.join(home, 'bin', t))
      }
      const script = runScript({ dir: home, command: claudeCommand('x', 'notes', router), session: 'auto-key', pull: false, title: 't', keyFile: '"$HOME/run.key"' })
      expect(script).not.toContain(KEY)
      const r = spawnSync(path.join(home, 'bin/bash'), ['-c', script], { env: { HOME: home, PATH: path.join(home, 'bin') }, encoding: 'utf8', timeout: 20_000 })
      expect(r.stdout).toContain(`token=${KEY} loose=[] file=0`)
    } finally {
      fs.rmSync(home, { recursive: true, force: true })
    }
  })

  it('takes a to-do’s model only from the automation’s list, else its own', () => {
    const { a } = make(router)
    const made = a.create({ projectId: 'p1', onReady: true, planFirst: true, autoModel: true, engine: 'or', models: LIST, engineModel: 'q/mid' })
    const on = (t?: object) => a.modelFor(a.get(made.id), t)
    expect(on()).toBe('q/mid')
    expect(on({ model: 'q/strong', pick: 'q/tiny:free' })).toBe('q/strong')
    expect(on({ pick: 'q/tiny:free' })).toBe('q/tiny:free')
    expect(on({ model: 'opus', pick: 'q/strong' })).toBe('q/strong')
    expect(on({ model: 'gone/model' })).toBe('q/mid')
    expect(a.modelsForKey('k1')).toEqual(LIST)
    a.update(made.id, { models: LIST.slice(0, 1) })
    expect(on()).toBe('a/main')
    // switched off for a while: still the list its to-dos are for
    a.update(made.id, { enabled: false })
    expect(a.modelsForKey('k1')).toEqual(LIST.slice(0, 1))
    // another AI starts without the list, and Claude ignores names that aren't its own
    a.update(made.id, { engine: 'claude', model: 'opus' })
    expect(a.get(made.id)).toMatchObject({ models: [], engineModel: '' })
    expect(on({ model: 'q/strong', pick: 'q/strong' })).toBe('opus')
    expect(a.modelsForKey('k1')).toBeNull()
    expect(() => a.create({ projectId: 'p1', engine: 'or', models: [{ id: 'a b', size: 'small' }] })).toThrow(/model’s name/)
  })

  it('hands the key over on stdin, says what the run cost, and tries a stronger one next', async () => {
    const { a, calls, runs, item, checked } = make(router, () => ({ code: 0, stdout: '→ Bash ls\n\n✓ I got stuck\n@@usage {"usage":{"model":"q","turns":3,"input":1,"output":1,"cacheRead":0,"cacheWrite":0,"costUsd":9}}' }))
    a.create({ projectId: 'p1', onReady: true, planFirst: true, autoModel: true, review: true, engine: 'or', models: LIST })
    setAiAttrs(item, { id: 'aitask1', status: 'ready', pick: 'q/tiny:free' })
    await a.tick()
    await settle()
    expect(checked).toEqual(['q/tiny:free'])
    expect(calls[0].input).toBe(KEY)
    expect(calls.some((c) => c.command.includes(KEY))).toBe(false)
    expect(runs()[0].command).toContain('q/tiny:free')
    expect(runs()[0].command).not.toContain('start one subagent')
    expect(runs()[0].command).toMatch(/--effort '\\''low/)
    expect(a.runs()[0]).toMatchObject({ agent: 'q/tiny:free', usage: { costUsd: null, price: 0.42 } })
    expect(a.runs()[0].output).toContain('tried once more on q/mid')
    expect(findAiTasks(item.doc!)[0].pick).toBe('q/mid')
    await a.tick()
    await settle()
    expect(runs()[1].command).toContain('start one subagent')
  })

  it('stops when the credit runs out, until you start it again', async () => {
    const { a, runs, item } = make(router, () => ({ code: 1, stdout: '✗ API Error: 402 {"error":{"message":"Insufficient credits"}}' }))
    const made = a.create({ projectId: 'p1', onReady: true, everyMinutes: 5, engine: 'or' })
    setAiAttrs(item, { id: 'aitask1', status: 'ready' })
    await a.tick()
    await settle()
    expect(runs()).toHaveLength(1)
    expect(a.list()[0]).toMatchObject({ creditOut: expect.any(Number), codexFull: null })
    expect(await a.tick(Date.now() + 3_600_000)).toEqual([])
    expect(await a.tick(Date.now(), true)).toHaveLength(1)
    await settle()
    a.update(made.id, { engine: 'claude' })
    expect(a.list()[0].creditOut).toBeNull()
    expect(outOfCredit('→ Read x: 402 insufficient credits\n✓ done')).toBe(false)
  })

  it('refuses localhost for a project on another computer', async () => {
    const { a, runs } = make({ ...router, baseUrl: 'http://127.0.0.1:1234' }, undefined, { machineId: 'm1' })
    const r = await a.run(a.create({ projectId: 'p1', prompt: 'x', engine: 'or' }).id)
    expect(r.output).toContain('means that computer itself')
    expect(runs()).toHaveLength(0)
  })

  it('plans with the list, by its marks', () => {
    const p = planPrompt([{ ref: 'n:1', text: 'x' }], { noteId: 'n', title: 'P' }, undefined, true, [], LIST)
    expect(p).toContain('"q/tiny:free" (small)')
    expect(p).not.toMatch(/haiku|sonnet/)
    expect(strongerListed('q/tiny:free', LIST)).toBe('q/mid')
    expect(strongerListed('q/tiny:free', [LIST[0], LIST[2]])).toBe('q/strong')
    expect(strongerListed('q/strong', LIST)).toBeNull()
  })

  describe('trying a model', () => {
    const server = (reply: () => Response, model: object = {}) => {
      const asked: string[] = []
      const f = (async (url: string, init?: { headers: Record<string, string> }) => {
        asked.push(`${url} ${init?.headers.Authorization}`)
        return url.endsWith('/models') ? Response.json({ data: [{ id: 'm', ...model }] }) : reply()
      }) as unknown as typeof fetch
      return { checks: new EngineChecks(f), asked }
    }
    it('passes one that calls the tool, and asks only once', async () => {
      const { checks, asked } = server(() => Response.json({ content: [{ type: 'thinking' }, { type: 'tool_use', name: 'report_ready' }] }), { context_length: 128000 })
      expect(await checks.check(router, 'm')).toMatchObject({ ok: true, context: 128000 })
      await checks.check(router, 'm')
      expect(asked).toEqual([`https://openrouter.ai/api/v1/models Bearer ${KEY}`, `https://openrouter.ai/api/v1/messages Bearer ${KEY}`])
    })
    it('says why another can’t', async () => {
      const why = async (reply: () => Response, model?: object, name = 'm') => (await server(reply, model).checks.check(router, name)).message
      const never = () => {
        throw new Error('not asked')
      }
      expect(await why(() => Response.json({ content: [{ type: 'text', text: 'Ready!' }] }))).toContain('in words')
      expect(await why(() => new Response('<html>', { status: 404 }))).toContain('/v1/messages')
      expect(await why(() => Response.json({ error: { message: 'No auth' } }, { status: 401 }))).toContain('refused the API key')
      expect(await why(() => Response.json({ error: { message: 'Insufficient credits' } }, { status: 402 }))).toContain('needs credit')
      expect(await why(() => Response.json({ error: { message: '"auto" tool choice requires --enable-auto-tool-choice' } }, { status: 400 }))).toContain('--tool-call-parser')
      expect(await why(never, { supported_parameters: ['temperature'] })).toContain('can’t call tools')
      expect(await why(never, { max_model_len: 8192 })).toContain('8k tokens')
      expect(await why(never)).toContain('can’t be reached')
    })
    it('asks LM Studio itself how much fits, once the model is loaded', async () => {
      let loaded = 0
      const f = (async (url: string) => {
        if (url.endsWith('/api/v0/models')) return Response.json({ data: [{ id: 'm', max_context_length: 131072, ...(loaded ? { loaded_context_length: loaded } : {}) }] })
        if (url.endsWith('/v1/models')) return Response.json({ data: [{ id: 'm' }] })
        loaded ||= 4096
        return Response.json({ content: [{ type: 'tool_use' }] })
      }) as unknown as typeof fetch
      const lm: Engine = { ...router, baseUrl: 'http://box:1234' }
      const checks = new EngineChecks(f)
      expect((await checks.check(lm, 'm')).message).toContain('4k tokens')
      loaded = 65536
      expect(await checks.check(lm, 'm')).toMatchObject({ ok: true, context: 65536 })
      // loaded again with less room
      loaded = 8192
      expect((await checks.check(lm, 'm')).ok).toBe(false)
    })
    it('counts the cost by OpenRouter’s prices only', async () => {
      const { checks } = server(() => new Response(), { pricing: { prompt: '0.000001', completion: '0.00001', input_cache_read: '0.0000001' } })
      const used = { input: 1e6, output: 1e5, cacheRead: 1e6, cacheWrite: 0 }
      expect(await checks.cost(router, 'm', used)).toBeCloseTo(2.1)
      expect(await checks.cost(router, 'other', used)).toBeNull()
      expect(await checks.cost({ ...router, baseUrl: 'https://x.example.com' }, 'm', used)).toBeNull()
    })
  })
})
