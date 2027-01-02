import { describe, expect, it } from 'vitest'
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Automations, runScript, takeUsage } from '../src/automations'
import { CODEX, CODEX_KEPT_CHECK, CODEX_MODELS, codexAnswer, codexAnswerCommand, codexCommand, codexOfSize, codexLimit, codexPrepare, codexSignInProblem, codexTabScript } from '../src/codingAgents'
import { CODEX_LIMITS_COMMAND, readCodexLimits } from '../src/codexLimits'
import { capUntil, readCap } from '../src/usageCaps'
import { CODEX_HOME_ENV } from '../src/userSsh'
import { CodexSignIn, deviceCodeIn, readCodexStatus } from '../src/codexSignIn'

const notes = { url: 'http://127.0.0.1:9/mcp', keyFile: '"$HOME/.config/nodaro/p1.key"' }
const LIMIT = 'You’ve hit your usage limit. Upgrade to Pro (https://chatgpt.com/explore/pro) or try again at 3:53 AM.'
const settle = () => new Promise((r) => setTimeout(r, 10))
const soon = (hours: number) => Math.round(Date.now() / 1000 + hours * 3600)
/** what Codex's app server says: signed in with a ChatGPT plan, this much (%) of its 5 hours and week used */
const told = (five: number, week: number, credits: unknown = { hasCredits: false, unlimited: false, balance: null }) =>
  [
    { id: 1, result: { userAgent: 'x' } },
    { method: 'remoteControl/status/changed', params: {} },
    { id: 3, result: { rateLimits: { primary: { usedPercent: five, windowDurationMins: 300, resetsAt: soon(2) }, secondary: { usedPercent: week, windowDurationMins: 10080, resetsAt: soon(50) }, credits, planType: 'plus', rateLimitReachedType: null } } },
    { id: 2, result: { account: { type: 'chatgpt', email: 'sam@example.com', planType: 'plus' } } },
  ].map((m) => JSON.stringify(m)).join('\n')
const API_KEY = JSON.stringify({ error: { code: -32600, message: 'chatgpt authentication required to read rate limits' }, id: 3 })

function make(answer: { code: number; stdout: string } = { code: 0, stdout: '✓ Done.' }) {
  const settings = new Map<string, unknown>()
  const commands: string[] = []
  const alerts: string[] = []
  const signedOut: string[] = []
  /** what Codex says of its limits (by default: none, an API key) */
  const limits = { said: API_KEY, asked: 0, signedIn: false }
  const a = new Automations({
    store: { getSetting: (k: string) => settings.get(k) ?? null, setSetting: (k: string, v: unknown) => settings.set(k, v) } as never,
    sync: { getDoc: () => null, noteMeta: () => new Map(), hocuspocus: { documents: new Map() }, store: { db: { prepare: () => ({ all: () => [] }) } } } as never,
    keys: {} as never,
    ssh: { exec: async (c: string) => (c === CODEX_LIMITS_COMMAND ? (limits.asked++, { stderr: '', code: 0, stdout: limits.said }) : (commands.push(c), { stderr: '', ...answer })) } as never,
    projects: { get: (id: string) => ({ id, name: 'Site', dir: '/srv/site' }), notesConnection: () => notes } as never,
    notifier: { alert: (n: { title: string }) => alerts.push(n.title) } as never,
    ready: () => true,
    signedInPlan: (where) => where === 'server' && limits.signedIn,
    signedOut: (where, agent) => signedOut.push(`${agent} ${where}`),
  })
  let ready: string[] = []
  const at: Record<string, number> = {}
  a.readyItems = () => ready.map((ref) => ({ ref, text: ref, model: 'opus' as const, at: at[ref] ?? 0 }))
  return { a, commands, alerts, signedOut, settings, answer, limits, at, setReady: (r: string[]) => (ready = r) }
}

describe('automations on Codex', () => {
  it('matches what it may do to Codex’s sandbox, and gives run_on_computer only with “Anything”', () => {
    const n = codexCommand('notes', notes, { dirs: ['/srv/api'] })
    expect(n).toContain('--sandbox read-only')
    expect(n).not.toContain('--add-dir')
    const e = codexCommand('edit', notes, { dirs: ['/srv/api'], model: 'gpt-6.2-sol', effort: 'high' })
    expect(e).toContain(`--sandbox workspace-write --add-dir '/srv/api' --add-dir "$HOME/.cache/nodaro/codex-tmp"`)
    expect(e).toContain(`--model 'gpt-6.2-sol'`)
    expect(e).toContain('exclude_slash_tmp=true')
    expect(e).toContain(`'sandbox_workspace_write.network_access=false'`)
    expect(e).toContain(`'model_reasoning_effort="high"'`)
    for (const c of [n, e]) {
      expect(c).toContain('--ignore-rules')
      expect(c).toContain(`'mcp_servers.nodaro.disabled_tools=["run_on_computer"]'`)
      expect(c).not.toContain('--dangerously')
    }
    const all = codexCommand('all', notes)
    expect(all).toContain('--dangerously-bypass-approvals-and-sandbox')
    expect(all).not.toContain('disabled_tools')
  })

  it('runs with the notes’ key and the context, shows its steps, and says what it used', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-codex-'))
    const bin = path.join(dir, 'bin')
    fs.mkdirSync(bin)
    fs.mkdirSync(path.join(dir, '.config/nodaro'), { recursive: true })
    fs.writeFileSync(path.join(dir, '.config/nodaro/p1.key'), 'sekret')
    fs.writeFileSync(path.join(bin, 'curl'), `#!/bin/bash\n[ "$(cat)" = 'Authorization: Bearer sekret' ] && echo 'CONTEXT' || exit 22\n`, { mode: 0o755 })
    const events = [
      { type: 'thread.started', thread_id: 'x' },
      { type: 'item.completed', item: { type: 'agent_message', text: 'Looking.' } },
      { type: 'item.started', item: { type: 'command_execution', command: "/bin/bash -lc 'npm test'" } },
      { type: 'item.completed', item: { type: 'command_execution', command: 'x', aggregated_output: 'no such script', exit_code: 1, status: 'failed' } },
      { type: 'item.started', item: { type: 'mcp_tool_call', server: 'nodaro', tool: 'claim_task', arguments: { task: 'n:1' } } },
      { type: 'item.completed', item: { type: 'mcp_tool_call', server: 'nodaro', tool: 'claim_task', result: { content: [{ text: 'private brief' }] } } },
      { type: 'item.completed', item: { type: 'mcp_tool_call', server: 'nodaro', tool: 'use_skill', arguments: { skill: 'Ship it' }, result: {} } },
      { type: 'item.completed', item: { type: 'file_change', changes: [{ path: 'a.ts' }], status: 'completed' } },
      { type: 'item.completed', item: { type: 'agent_message', text: 'All done.' } },
      { type: 'turn.completed', usage: { input_tokens: 5000, cached_input_tokens: 3000, output_tokens: 250 } },
    ]
    fs.writeFileSync(path.join(bin, 'codex'), `#!/bin/bash\ncat > "$HOME/told"; printf '%s' "$NODARO_NOTES_KEY" > "$HOME/key"\ncat <<'X'\n${events.map((e) => JSON.stringify(e)).join('\n')}\nX\n`, { mode: 0o755 })
    // (no tmux on this PATH: the plain way)
    for (const c of ['bash', 'cat', 'mktemp', 'mkdir', 'dirname', 'tee', 'sleep', 'touch', 'rm', 'tr', 'sed', 'find']) fs.symlinkSync(spawnSync('which', [c], { encoding: 'utf8' }).stdout.trim(), path.join(bin, c))
    fs.symlinkSync(process.execPath, path.join(bin, 'node'))
    const script = runScript({ dir, session: 's', pull: false, title: 'T', agent: CODEX, prepare: codexPrepare("it's this", notes), command: codexCommand('edit', notes) })
    const r = spawnSync('/bin/bash', ['-c', script], { env: { HOME: dir, PATH: bin }, encoding: 'utf8' })
    expect(r.status).toBe(0)
    expect(fs.readFileSync(path.join(dir, 'key'), 'utf8')).toBe('sekret')
    expect(fs.readFileSync(path.join(dir, 'told'), 'utf8')).toMatch(/^CONTEXT\n[^]*it's this$/)
    const used = takeUsage(r.stdout)
    expect(used.output).toBe('▶ T\nCodex\n\nLooking.\n→ $ npm test\n  ✗ exit 1 no such script\n→ nodaro: claim_task n:1\n→ Changed a.ts\n\nUsed: 2000 tokens in (+3000 from the cache), 250 out\n\n✓ All done.')
    expect(used.activity?.['Reading tasks']).toBeGreaterThan(12)
    expect(used.skills).toEqual(['Ship it'])
    expect(used.activity?.['Editing files']).toBeUndefined()
    expect(r.stdout).not.toContain('private brief')
    expect(used.activity?.['Tests and builds']).toBeGreaterThan(0)
    expect(used.usage).toMatchObject({ input: 2000, cacheRead: 3000, output: 250 })
    expect(r.stdout + r.stderr).not.toContain('sekret')
    fs.rmSync(dir, { recursive: true, force: true })
  }, 20_000)

  it('tells a missing sign-in and a reached limit from other failures', () => {
    expect(codexSignInProblem('▶ T\nError: Not logged in. Run `codex login` or set CODEX_API_KEY.')).toBe(true)
    expect(codexSignInProblem('Codex\n\n✗ unexpected status 401 Unauthorized: Incorrect API key provided')).toBe(true)
    expect(codexSignInProblem('✗ Your access token could not be refreshed. Please log out and sign in again.')).toBe(true)
    expect(codexSignInProblem('→ $ x\n  ✗ exit 1 Not logged in\n\n✗ stream disconnected')).toBe(false)
    expect(codexLimit(`Codex\n\n✗ ${LIMIT}`)).toBe(LIMIT)
    expect(codexLimit(`✓ ${LIMIT}`)).toBe(null)
  })

  it('takes one to-do per run, without Claude models or Claude’s limits', async () => {
    const { a, commands, alerts, setReady, settings } = make()
    settings.set('claudeLimits', { at: Date.now(), status: 'rejected', windows: [{ name: 'five_hour', status: 'rejected', utilization: 1, resetsAt: Math.round(Date.now() / 1000) + 3600 }] })
    a.create({ projectId: 'p1', engine: 'codex', codexModel: 'gpt-6.2-sol', model: 'haiku', autoModel: true, review: true, lowOnSpare: true })
    setReady(['n1:t1', 'n1:t2'])
    await a.tick()
    await settle()
    expect(commands).toHaveLength(1)
    expect(commands[0]).toContain('command -v codex')
    expect(commands[0]).toContain('gpt-6.2-sol')
    expect(commands[0]).toContain('This run is for to-do "n1:t1"')
    expect(commands[0]).toContain('spawn_agent')
    expect(commands[0]).not.toMatch(/claude -p|haiku|--model '?opus/)
    expect(a.runs()[0]).toMatchObject({ ok: true, agent: 'Codex gpt-6.2-sol' })
    setReady(['n1:t2'])
    await a.tick()
    await settle()
    expect(alerts).toEqual(['Codex finished: Work on Ready for AI to-dos'])
  })

  it('runs a to-do on its own model from the list, and the others on the automation’s', async () => {
    const { a, commands, setReady } = make()
    const x = a.create({ projectId: 'p1', engine: 'codex', codexModel: 'gpt-6.2-sol', models: [...CODEX_MODELS] })
    expect(x.models).toEqual(CODEX_MODELS)
    const on = { projectId: 'p1', engine: 'codex', models: x.models, codexModel: 'gpt-6.2-sol' }
    expect(a.modelFor(on, { model: 'gpt-6.3-astra' })).toBe('gpt-6.3-astra')
    // (Claude's, or one that isn't on the list: Auto)
    expect(a.modelFor(on, { model: 'opus' })).toBe('gpt-6.2-sol')
    expect(a.modelFor(on, { model: null, pick: 'gpt-6-luna' })).toBe('gpt-6.2-sol')
    expect(a.modelFor({ ...on, autoModel: true, planFirst: true }, { model: null, pick: 'gpt-6-luna' })).toBe('gpt-6-luna')
    expect(a.modelFor({ ...on, models: [] }, { model: 'gpt-6.3-astra' })).toBe('gpt-6.2-sol')
    a.readyItems = () => [{ ref: 'n1:t1', text: 't', model: 'gpt-6.3-astra', at: 0 }] as never
    await a.tick()
    await settle()
    expect(commands[0]).toMatch(/--model '\\''gpt-6\.3-astra'/)
    expect(a.runs()[0].agent).toBe('Codex gpt-6.3-astra')
    setReady([])
    expect(() => a.update(x.id, { models: [{ id: '~x', size: 'small' }] })).toThrow(/model’s name/)
    // (another AI starts without the list)
    expect(a.update(x.id, { engine: 'claude' }).models).toEqual([])
  })

  it('lets the planning session choose from the list', async () => {
    const { a, commands, setReady } = make()
    ;(a as unknown as { ctx: { makePlan: unknown } }).ctx.makePlan = async () => ({ noteId: 'plan1', title: 'Plan · today' })
    a.create({ projectId: 'p1', engine: 'codex', planFirst: true, autoModel: true, models: [...CODEX_MODELS] })
    setReady(['n1:t1', 'n1:t2'])
    await a.tick()
    await settle()
    expect(commands[0]).toContain('"gpt-6.3-astra" (strong), "gpt-6.2-sol" (medium)')
    expect(commands[0]).not.toContain('Choose the Claude model')
  })

  it('tells a session outside the automations whether the plan’s limit or your cap holds it back', async () => {
    const { a, limits } = make()
    limits.said = told(10, 10)
    expect(await a.sessionLimit('p1', 'codex', 'm')).toBe(null)
    expect(await a.sessionLimit('p1', 'codex', 'm')).toBe(null)
    expect(limits.asked).toBe(1)
    // used since: asked again
    limits.said = told(100, 10)
    await settle()
    a.countSession('p1', 'Judging', { model: 'm', input: 1, output: 1, cacheRead: 0, cacheWrite: 0 }, 'codex')
    await settle()
    expect(await a.sessionLimit('p1', 'codex', 'm')).toBeGreaterThan(Date.now())
    expect(await a.sessionLimit('p1', 'claude', 'sonnet')).toBe(null)
    const b = make()
    b.limits.said = 'nonsense'
    await expect(b.a.sessionLimit('p1', 'codex', 'm')).rejects.toThrow(/cap can’t be kept/)
  })

  it('plans the to-dos first when asked to, without choosing Claude models for them', async () => {
    const { a, commands, setReady } = make()
    const planned: string[][] = []
    ;(a as unknown as { ctx: { makePlan: unknown } }).ctx.makePlan = async (_s: unknown, _f: unknown, _at: number, tasks: { ref: string }[]) => (planned.push(tasks.map((t) => t.ref)), { noteId: 'plan1', title: 'Plan · today' })
    a.create({ projectId: 'p1', engine: 'codex', planFirst: true, autoModel: true })
    setReady(['n1:t1', 'n1:t2'])
    await a.tick()
    await settle()
    expect(planned).toEqual([['n1:t1', 'n1:t2']])
    expect(commands[0]).toContain('2 to-dos are Ready for AI')
    expect(commands[0]).toContain('codex exec')
    expect(commands[0]).not.toContain('Choose the Claude model')
  })

  it('says a reached limit plainly and doesn’t try again by itself', async () => {
    const { a, commands, alerts, setReady, answer, at } = make({ code: 1, stdout: `Codex\n\n✗ ${LIMIT}` })
    a.create({ projectId: 'p1', engine: 'codex', everyMinutes: 5 })
    setReady(['n1:t1', 'n1:t2'])
    await a.tick()
    await settle()
    expect(a.runs()[0].output).toContain('Your ChatGPT plan’s limit for Codex is reached')
    expect(a.runs()[0].limitUntil).toBeUndefined()
    expect(alerts[0]).toContain('Codex’s limit is reached')
    // not by its timer, nor when the claim runs out and the to-do is ready once more
    const later = Date.now() + 60 * 60_000
    setReady([])
    expect(await a.tick(later)).toEqual([])
    setReady(['n1:t1', 'n1:t2'])
    expect(await a.tick(later)).toEqual([])
    expect(commands).toHaveLength(1)
    expect(a.list()[0].codexFull).toBeTruthy()
    // a to-do marked since is tried; it works again, so the others go on too
    Object.assign(answer, { code: 0, stdout: '✓ Done.' })
    at['n1:t3'] = later
    setReady(['n1:t1', 'n1:t3'])
    await a.tick(later)
    await settle()
    expect(commands[1]).toContain('"n1:t3"')
    expect(a.list()[0].codexFull).toBeNull()
  })

  it('goes on by itself after a reached limit when Codex tells the reset', async () => {
    const { a, commands, alerts, setReady, limits, answer } = make({ code: 1, stdout: `Codex\n\n✗ ${LIMIT}` })
    a.setCap('codex', { fiveHour: null, week: null })
    a.create({ projectId: 'p1', engine: 'codex' })
    limits.said = told(100, 30)
    setReady(['n1:t1'])
    await a.tick()
    await settle()
    expect(a.runs()[0].output).toContain('⏸ Codex’s limit is reached. This goes on by itself once it resets.')
    expect(alerts).toEqual(['Codex’s limit is reached: Work on Ready for AI to-dos'])
    expect(a.list()[0]).toMatchObject({ codexFull: null, capped: false })
    expect(await a.tick()).toEqual([])
    Object.assign(answer, { code: 0, stdout: '✓ Done.' })
    await a.tick(Date.now() + 3 * 3600_000)
    await settle()
    expect(commands).toHaveLength(2)
  })

  it('starts nothing by itself past its cap (half, unless you choose otherwise), and looks at the limits before each run', async () => {
    const { a, commands, alerts, setReady, limits } = make()
    a.create({ projectId: 'p1', engine: 'codex' })
    limits.said = told(20, 50)
    setReady(['n1:t1'])
    await a.tick()
    await settle()
    expect(commands).toEqual([])
    expect(a.list()[0].capped).toBe(true)
    expect(alerts).toEqual(['Your cap for Codex is reached: Work on Ready for AI to-dos'])
    expect(a.list()[0].limitUntil).toBeGreaterThan(Date.now() + 49 * 3600_000)
    // more allowed: it starts, on what was seen a moment ago
    a.setCap('codex', { fiveHour: 50, week: 75 })
    await a.tick()
    await settle()
    expect(commands).toHaveLength(1)
    expect(limits.asked).toBe(1)
    // the run used some: looked at again before the next one
    limits.said = told(55, 60)
    setReady(['n1:t2'])
    await a.tick()
    await settle()
    expect(limits.asked).toBe(2)
    expect(commands).toHaveLength(1)
    // you ask for it: it goes past the cap
    expect(await a.tick(Date.now(), true)).toHaveLength(1)
    await settle()
    expect(commands).toHaveLength(2)
  })

  it('doesn’t start by itself when the limits can’t be read, and says so; without a cap it does', async () => {
    const { a, commands, setReady, limits } = make()
    a.create({ projectId: 'p1', engine: 'codex' })
    limits.said = ''
    setReady(['n1:t1'])
    await a.tick()
    await settle()
    await a.tick()
    await settle()
    expect(commands).toEqual([])
    expect(limits.asked).toBe(1)
    expect(a.list()[0].capTrouble).toContain('your cap can’t be kept')
    expect(a.jobsOf('p1').stopped?.reason).toContain('your cap can’t be kept')
    a.setCap('codex', { fiveHour: null, week: null })
    await a.tick()
    await settle()
    expect(commands).toHaveLength(1)
  })

  it('forgets the limits of the account before when another one signs in, also those being asked for', async () => {
    const { a, limits } = make()
    limits.said = told(10, 20)
    await a.checkCodexLimits('p1')
    expect(a.codexLimits()).toMatchObject({ account: 'sam@example.com' })
    await new Promise((r) => setTimeout(r, 2))
    const going = a.checkCodexLimits('p1')
    await new Promise((r) => setTimeout(r, 0))
    a.forgetCodexLimits('server')
    await going
    expect(a.codexLimits()).toBeNull()
  })

  it('uses a signed-in Codex only with consent and room, then returns to Claude', async () => {
    const { a, commands, settings, setReady, limits, alerts } = make()
    settings.set('claudeLimits', { at: Date.now(), status: 'allowed', windows: [{ name: 'five_hour', status: 'allowed', utilization: 0.4, resetsAt: soon(2) }] })
    a.setCap('claude', { fiveHour: 40, week: null })
    const x = a.create({ projectId: 'p1', engine: 'claude' })
    setReady(['n1:t1'])
    limits.said = told(5, 10)
    await a.checkCodexLimits('p1')
    expect(await a.tick()).toEqual([])
    a.update(x.id, { switchAtLimit: true })
    expect(await a.tick()).toEqual([])
    limits.signedIn = true
    limits.said = told(100, 10)
    await a.checkCodexLimits('p1')
    expect(await a.tick()).toEqual([])
    limits.said = told(5, 10)
    await a.checkCodexLimits('p1')
    await a.tick()
    await settle()
    expect(commands[0]).toContain('gpt-6.3-astra')
    expect(a.runs()[0].why).toContain('Codex because Claude reached your cap')
    expect(alerts[0]).toContain('Codex')
    expect(a.get(x.id).engine).toBe('claude')
    setReady(['n1:t2'])
    await a.tick(Date.now() + 3 * 3600_000)
    await settle()
    expect(commands[1]).toContain('opus')
  })

  it('keeps the task available to Claude when backup Codex reports no reset time', async () => {
    const { a, commands, settings, limits, setReady } = make({ code: 1, stdout: `Codex\n\n✗ ${LIMIT}` })
    a.create({ projectId: 'p1', engine: 'claude', switchAtLimit: true })
    settings.set('claudeLimits', { at: Date.now(), status: 'rejected', windows: [{ name: 'five_hour', status: 'rejected', utilization: 1, resetsAt: soon(2) }] })
    limits.signedIn = true
    limits.said = told(5, 10)
    await a.checkCodexLimits('p1')
    setReady(['n1:t1'])
    await a.tick()
    await settle()
    expect(a.runs()[0].output).toContain('Nodaro will check again')
    expect(await a.tick()).toEqual([])
    await a.tick(Date.now() + 3 * 3600_000)
    await settle()
    expect(commands[1]).toContain('opus')
  })

  it('uses Claude at a Codex limit and maps the chosen model by size', async () => {
    const { a, commands, limits, settings } = make()
    limits.signedIn = true
    limits.said = told(100, 10)
    await a.checkCodexLimits('p1')
    const x = a.create({ projectId: 'p1', switchAtLimit: true, engine: 'codex', models: [{ id: 'gpt-5', size: 'small' }] })
    a.readyItems = () => [{ ref: 'n1:t1', text: 't', model: 'gpt-5', at: 0 }] as never
    a.setCap('claude', { fiveHour: 40, week: null })
    a.checkLimits = async () => null
    expect(await a.tick()).toEqual([])
    settings.set('claudeLimits', { at: Date.now(), status: 'allowed', windows: [{ name: 'five_hour', status: 'allowed', utilization: 0.1, resetsAt: soon(2) }] })
    await a.tick()
    await settle()
    expect(a.runs()[0].why).toContain('Claude because Codex reached its plan limit')
    expect(commands[0]).toContain('haiku')
    expect(a.get(x.id).engine).toBe('codex')
  })

  it('a cap on Claude holds it back too, without taking a failed run for a reached limit', async () => {
    const { a, commands, setReady, settings } = make({ code: 1, stdout: 'Claude Code 2\n→ Bash x\n✗ it broke' })
    settings.set('claudeLimits', { at: Date.now(), status: 'allowed', windows: [{ name: 'five_hour', status: 'allowed', utilization: 0.4, resetsAt: soon(2) }] })
    const x = a.create({ projectId: 'p1', engine: 'claude' })
    a.setCap('claude', { fiveHour: 40, week: null })
    setReady(['n1:t1'])
    expect(await a.tick()).toEqual([])
    expect(commands).toEqual([])
    await a.run(x.id)
    expect(a.runs()[0].limitUntil).toBeUndefined()
  })

  it('picks a run up as what it was started on, also when you chose another AI since', async () => {
    const { a, commands, settings } = make({ code: 1, stdout: `↻ This run was still going from before Nodaro restarted: picked up where it was.\n✗ ${LIMIT}` })
    const x = a.create({ projectId: 'p1', engine: 'claude' })
    settings.set('automationPending', { [x.id]: { at: 5, id: 'r', engine: 'codex', tasks: [], before: null } })
    await a.run(x.id, 'still going', [], { adoptOnly: true })
    expect(commands[0]).toContain('command -v codex')
    // Codex's limit isn't taken for Claude's
    expect(a.limits()).toBeNull()
  })

  it('says so when Codex isn’t signed in there', async () => {
    const { a, signedOut } = make({ code: 1, stdout: 'Error: Not logged in. Run `codex login` or set CODEX_API_KEY.' })
    const x = a.create({ projectId: 'p1', engine: 'codex' })
    await a.run(x.id)
    expect(signedOut).toEqual(['codex server'])
    expect(a.runs()[0].output).toContain('Codex isn’t signed in on the server')
  })

  it('refuses a model name that could be anything else', () => {
    const { a } = make()
    expect(() => a.create({ projectId: 'p1', engine: 'codex', codexModel: '--oss' })).toThrow(/Codex model/)
    expect(() => a.create({ projectId: 'p1', engine: 'codex', codexModel: "x'; rm" })).toThrow(/Codex model/)
  })
})

describe('Codex’s limits and caps', () => {
  it('reads the limits, the account and the credits', () => {
    expect(readCodexLimits({ stdout: told(12, 34), stderr: '' }, 5)).toMatchObject({ at: 5, account: 'sam@example.com', plan: 'plus', credits: { has: false }, windows: [{ name: 'five_hour', utilization: 0.12 }, { name: 'seven_day', utilization: 0.34 }] })
    expect(readCodexLimits({ stdout: told(100, 34, { hasCredits: true, unlimited: false, balance: '12.5' }), stderr: '' }, 5)).toMatchObject({ extra: true, credits: { balance: '12.5' } })
    expect(readCodexLimits({ stdout: API_KEY, stderr: '' }, 5)).toBeNull()
    expect(readCodexLimits({ stdout: 'NO-CODEX\n', stderr: '' }, 5)).toBeNull()
    // an expired sign-in isn't a cap that can't be kept: the run says to sign in again
    expect(readCodexLimits({ stdout: '{"id":3,"error":{"message":"unexpected status 401 Unauthorized"}}', stderr: '' }, 5)).toBeNull()
    expect(() => readCodexLimits({ stdout: '{"id":3,"error":{"message":"unknown method"}}', stderr: '' }, 5)).toThrow('unknown method')
    expect(() => readCodexLimits({ stdout: '', stderr: '' }, 5)).toThrow(/didn’t answer/)
  })

  it('asks Codex’s app server, and stops as soon as both answers are there', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rn-codex-limits-'))
    fs.writeFileSync(`${dir}/codex`, `#!/bin/bash\n[ "$1" = app-server ] || exit 9\nwhile read -r l; do case "$l" in *account/read*) echo '{"id":2,"result":{"account":null}}';; *rateLimits/read*) echo '{"id":3,"result":{"rateLimits":{"primary":{"usedPercent":7,"windowDurationMins":300,"resetsAt":9}}}}';; esac; done\n`, { mode: 0o755 })
    const started = Date.now()
    const r = spawnSync('bash', ['-c', CODEX_LIMITS_COMMAND], { env: { HOME: dir, PATH: `${dir}:/usr/bin:/bin` }, encoding: 'utf8' })
    expect(readCodexLimits(r, 1)?.windows).toEqual([{ name: 'five_hour', utilization: 0.07, resetsAt: 9, status: 'allowed' }])
    expect(Date.now() - started).toBeLessThan(10_000)
    fs.rmSync(dir, { recursive: true, force: true })
  }, 20_000)

  it('a cap holds until the window it’s about resets', () => {
    const l = { at: 0, status: null, windows: [{ name: 'five_hour', utilization: 0.5, resetsAt: 100, status: null }, { name: 'seven_day_opus', utilization: 0.9, resetsAt: 900, status: null }] }
    expect(capUntil(l, { fiveHour: 50, week: 50 }, 0)).toBe(130_000)
    expect(capUntil(l, { fiveHour: 51, week: 50 }, 0)).toBeNull()
    expect(capUntil(l, { fiveHour: 50, week: 50 }, 130_000)).toBeNull()
    // no reset told, or not which limit it is
    expect(capUntil({ at: 0, status: null, windows: [{ name: 'limit', utilization: 0.5, resetsAt: null, status: null }] }, { fiveHour: 50, week: 80 }, 0)).toBe(3_600_000)
    expect(readCap({ fiveHour: 50, week: null })).toEqual({ fiveHour: 50, week: null })
    for (const bad of [null, {}, { fiveHour: 0, week: 1 }, { fiveHour: '50', week: null }, { fiveHour: 101, week: null }]) expect(readCap(bad)).toBeNull()
  })
})

describe('signing Codex in on a computer', () => {
  const SHOWN = '1. Open this link\r\n   \x1b[94mhttps://auth.openai.com/codex/device\x1b[0m\r\n2. Enter this one-time code \x1b[90m(expires in 15 minutes)\x1b[0m\r\n   \x1b[94mJ2NB-WDJVG\x1b[0m\r\n'
  function computer(login: string) {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'rn-codex-'))
    fs.writeFileSync(`${home}/codex`, `#!/bin/bash\nif [ "$2" = status ]; then if [ -f "$HOME/in" ]; then cat "$HOME/in"; else echo 'Not logged in'; exit 1; fi; exit; fi\nif [ "$2" = --with-api-key ]; then read k; [ "$k" = sk-good567890123456789012 ] || { echo "bad key $k"; exit 1; }; echo 'API key configured' | tee "$HOME/in" > "$CODEX_HOME/auth.json"; exit; fi\n${login}\n`, { mode: 0o755 })
    const env = { HOME: home, PATH: `${home}:/usr/bin:/bin` }
    return {
      exec: async (c: string, o: { input?: string } = {}) => {
        const r = spawnSync('bash', ['-c', c], { input: o.input ?? '', env, encoding: 'utf8' })
        return { code: r.status ?? 1, stdout: r.stdout, stderr: r.stderr }
      },
      pty: async (c: string) => {
        const p = spawn('bash', ['-c', c], { env })
        return { onData: (fn: (s: string) => void) => void p.stdout.on('data', (d) => fn(String(d))), onClose: (fn: () => void) => void p.on('close', fn), write: () => {}, close: () => void p.kill() }
      },
    }
  }

  it('reads the link, the code and the status', () => {
    expect(deviceCodeIn(SHOWN)).toEqual({ url: 'https://auth.openai.com/codex/device', userCode: 'J2NB-WDJVG' })
    expect(deviceCodeIn(SHOWN.slice(0, 60))).toBe(null)
    expect(readCodexStatus({ code: 0, stdout: 'NO-CODEX', stderr: '' })).toMatchObject({ installed: false })
    expect(readCodexStatus({ code: 1, stdout: 'Not logged in', stderr: '' })).toMatchObject({ installed: true, loggedIn: false, error: null })
    expect(readCodexStatus({ code: 0, stdout: 'Logged in using ChatGPT', stderr: '' })).toMatchObject({ loggedIn: true, method: 'chatgpt' })
  })

  it('shows the code, and is done once you entered it', async () => {
    const c = computer(`printf '${SHOWN.replace(/\x1b/g, '\\e').replace(/\r\n/g, '\\r\\n')}'; sleep 0.4; echo 'Logged in using ChatGPT' | tee "$HOME/in" > "$CODEX_HOME/auth.json"`)
    const s = new CodexSignIn(() => c)
    s.signedOut('server')
    expect(await s.start('server')).toMatchObject({ state: 'waiting', userCode: 'J2NB-WDJVG' })
    for (let i = 0; i < 40 && s.login('server').state !== 'done'; i++) await new Promise((r) => setTimeout(r, 50))
    expect(s.login('server')).toEqual({ state: 'done', method: 'chatgpt' })
  })

  it('says why when the code was refused', async () => {
    const c = computer('echo "device code login is disabled"; exit 1')
    expect(await new CodexSignIn(() => c).start('server')).toMatchObject({ state: 'failed', error: expect.stringContaining('disabled') })
  })

  it('keeps its sign-in apart from the one in ~/.codex, which is used until then', async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'rn-codex-home-'))
    fs.writeFileSync(`${home}/codex`, `#!/bin/bash\nh="\${CODEX_HOME:-$HOME/.codex}"\nif [ "$2" = status ]; then [ -s "$h/auth.json" ] && cat "$h/auth.json" && exit; echo 'Not logged in'; exit 1; fi\nread k; echo 'API key configured' > "$h/auth.json"\n`, { mode: 0o755 })
    fs.mkdirSync(`${home}/.codex`)
    fs.writeFileSync(`${home}/.codex/auth.json`, 'Logged in using ChatGPT')
    const env = { HOME: home, PATH: `${home}:/usr/bin:/bin` }
    const exec = async (c: string, o: { input?: string } = {}) => {
      const r = spawnSync('bash', ['-c', CODEX_HOME_ENV + c], { input: o.input ?? '', env, encoding: 'utf8' })
      return { code: r.status ?? 1, stdout: r.stdout, stderr: r.stderr }
    }
    const s = new CodexSignIn(() => ({ exec, pty: async () => { throw new Error('no pty') } }))
    const anew: string[] = []
    s.onSignedIn = (w) => anew.push(w)
    expect(await s.check('server')).toMatchObject({ loggedIn: true, method: 'chatgpt', on: expect.stringContaining('@') })
    expect(await s.code('server', 'sk-good567890123456789012')).toEqual({ state: 'done', method: 'api_key' })
    // one that fails leaves the sign-in there alone (codex itself throws it away as it starts)
    fs.writeFileSync(`${home}/codex`, fs.readFileSync(`${home}/codex`, 'utf8').replace('read k;', 'rm -f "$h/auth.json"; echo refused; exit 1;'))
    expect(await s.code('server', 'sk-other67890123456789012')).toMatchObject({ state: 'failed' })
    expect(await s.check('server')).toMatchObject({ loggedIn: true, method: 'api_key' })
    expect(anew).toEqual(['server'])
    expect(fs.readFileSync(`${home}/.codex/auth.json`, 'utf8')).toBe('Logged in using ChatGPT')
    expect(fs.statSync(`${home}/.config/nodaro/codex`).mode & 0o777).toBe(0o700)
    fs.rmSync(home, { recursive: true, force: true })
  })

  it('takes an API key, and never repeats one it refused', async () => {
    const c = computer('')
    const s = new CodexSignIn(() => c)
    await expect(s.code('server', 'hello')).rejects.toThrow(/sk-/)
    const bad = await s.code('server', 'sk-bad4567890123456789012')
    expect(bad).toMatchObject({ state: 'failed' })
    expect(JSON.stringify(bad)).not.toContain('sk-bad')
    expect(await s.code('server', 'sk-good567890123456789012')).toEqual({ state: 'done', method: 'api_key' })
  })
})

describe('Codex in a terminal tab', () => {
  /** runs the tab's script with a stand-in for codex and curl, and says what codex was given */
  const open = (o: { context?: string; key?: string; args?: string[] } = {}) => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-tab-'))
    const bin = path.join(home, '.local/bin')
    fs.mkdirSync(bin, { recursive: true })
    fs.mkdirSync(path.join(home, '.config/nodaro'), { recursive: true })
    if (o.key) fs.writeFileSync(path.join(home, '.config/nodaro/p1.key'), o.key)
    fs.writeFileSync(path.join(bin, 'codex'), `#!/bin/bash\numask > "$HOME/umask"\nprintf '%s' "$NODARO_NOTES_KEY" > "$HOME/key"\nprintf '%s\\n' "$@" > "$HOME/args"\n`, { mode: 0o755 })
    fs.writeFileSync(path.join(bin, 'curl'), o.context ? `#!/bin/bash\ncat > "$HOME/auth"\nprintf '%s' '${o.context}'\n` : '#!/bin/bash\nexit 22\n', { mode: 0o755 })
    const file = path.join(home, 'tab.sh')
    fs.writeFileSync(file, codexTabScript(notes, 'p1', ['/srv/the api']))
    const r = spawnSync('bash', ['-c', `umask 027; bash "$0" "$@"`, file, ...(o.args ?? [])], { env: { HOME: home, PATH: process.env.PATH }, encoding: 'utf8' })
    const read = (f: string) => (fs.existsSync(path.join(home, f)) ? fs.readFileSync(path.join(home, f), 'utf8') : null)
    return { home, out: r.stdout + r.stderr, args: (read('args') ?? '').trimEnd().split('\n'), read }
  }

  it('starts it with the project’s notes, without the key or the context in its command', () => {
    const t = open({ key: 'rn-secret', context: 'Sam likes tests', args: ["take the user's to-dos"] })
    expect(t.out).toBe('')
    expect(t.args).toContain('mcp_servers.nodaro.url="http://127.0.0.1:9/mcp"')
    expect(t.args).toContain('mcp_servers.nodaro.tools.run_on_computer.approval_mode="prompt"')
    expect(t.args).toContain('sandbox_workspace_write.writable_roots=["/srv/the api"]')
    expect(t.args).not.toContain('--add-dir')
    expect(t.args.slice(-2)).toEqual(['--', "take the user's to-dos"])
    expect(t.args.join('\n')).toContain(`read the file ${t.home}/.config/nodaro/p1-context.md`)
    expect(t.args.join('\n')).not.toMatch(/rn-secret|Sam likes/)
    expect(t.read('key')).toBe('rn-secret')
    expect(t.read('auth')).toContain('rn-secret')
    // only you can read the context; files Codex makes get the permissions they'd have had
    expect(fs.statSync(path.join(t.home, '.config/nodaro/p1-context.md')).mode & 0o077).toBe(0)
    expect(t.read('umask')?.trim()).toBe('0027')
  })

  it('starts without the context when Nodaro doesn’t answer, and says so', () => {
    const t = open({ key: 'k' })
    expect(t.out).toContain('Couldn’t get the project’s context')
    expect(t.args.join('\n')).not.toContain('developer_instructions')
    expect(t.args.at(-1)).toBe('--')
  })
})

describe('Codex asked one thing', () => {
  /** a computer with this program as its codex; runs the check or the session there */
  const at = (codex: string, script: string, input = '') => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-kept-'))
    try {
      const bin = path.join(home, '.local/bin')
      const project = path.join(home, 'project')
      fs.mkdirSync(bin, { recursive: true })
      fs.mkdirSync(project)
      fs.writeFileSync(path.join(bin, 'codex'), `#!/bin/sh\n[ "$1 $2" = 'exec --help' ] && { echo '--ignore-user-config --ignore-rules --ephemeral'; exit 0; }\n${codex}\n`, { mode: 0o755 })
      const r = spawnSync('/bin/sh', ['-c', script], { cwd: project, env: { HOME: home, PATH: `${bin}:${process.env.PATH}` }, input, encoding: 'utf8' })
      return { out: r.stdout, left: [...fs.readdirSync(project), ...fs.readdirSync(path.join(home, '.cache/nodaro'), { recursive: false }).filter((f) => String(f).startsWith('kept'))] }
    } finally {
      fs.rmSync(home, { recursive: true, force: true })
    }
  }
  const afterDashes = 'while [ "$1" != -- ]; do shift; done; shift'

  it('is used only where its sandbox really keeps it to the folder', () => {
    // a sandbox that keeps nothing in, as an older Codex that doesn't know the setting
    expect(at(`${afterDashes}; exec "$@"`, CODEX_KEPT_CHECK)).toEqual({ out: '', left: [] })
    // or only keeps your own files from it
    expect(at(`${afterDashes}; rm "$5"; mkdir "$6"; "$@"; rmdir "$6"`, CODEX_KEPT_CHECK)).toEqual({ out: '', left: [] })
    // one that doesn't work there
    expect(at('echo no >&2; exit 1', CODEX_KEPT_CHECK)).toEqual({ out: '', left: [] })
    // one that does: nothing outside can be read, and nothing written
    if (!fs.existsSync('/etc/codex')) expect(at(`${afterDashes}; rm "$5"; mkdir "$6"; "$1" "$2" "$(printf %s "$3" | sed 's#/etc/passwd#/etc/none#')" "$4" "$5" "$6"; rmdir "$6"`, CODEX_KEPT_CHECK)).toEqual({ out: 'KEPT\n', left: [] })
  })

  it('gives it no tools, settings or web, and prints only its answer', () => {
    const c = codexAnswerCommand(codexOfSize('medium'), 'medium', 20)
    for (const x of ['--ignore-user-config', '--ignore-rules', '--ephemeral', 'web_search="disabled"', 'features.apps=false', 'features.hooks=false', 'agents.enabled=false', `':workspace_roots'={'.'='read'}`, 'network={enabled=false}']) expect(c).toContain(x)
    // (either of these would switch its permission profile off)
    expect(c).not.toMatch(/--sandbox|sandbox_mode|--dangerously/)
    const said = [
      { type: 'item.completed', item: { type: 'command_execution', aggregated_output: '{"type":"agent_message"}' } },
      { type: 'item.completed', item: { type: 'agent_message', text: 'Looking.' } },
      { type: 'item.completed', item: { type: 'agent_message', text: 'Yes.' } },
      { type: 'turn.completed', usage: { input_tokens: 50, cached_input_tokens: 30, output_tokens: 5 } },
    ]
    const r = at(`cat >/dev/null; cat <<'X'\n${said.map((x) => JSON.stringify(x)).join('\n')}\nX`, `mkdir -p "$HOME/.cache/nodaro"; ${c}`, 'hi')
    expect(r.out.trim().split('\n')).toHaveLength(3)
    expect(codexAnswer(r.out)).toEqual({ text: 'Yes.', error: null, usage: { input: 20, output: 5, cacheRead: 30, cacheWrite: 0 } })
    // stopped there when it takes too long
    const slow = Date.now()
    expect(at('cat >/dev/null; exec sleep 15', `mkdir -p "$HOME/.cache/nodaro"; ${codexAnswerCommand('', 'low', 1)}`, 'hi').out).toBe('')
    expect(Date.now() - slow).toBeLessThan(10_000)
    expect(codexAnswer('{"type":"turn.failed","error":{"message":"no"}}')).toEqual({ text: '', error: 'no', usage: null })
  })
})
