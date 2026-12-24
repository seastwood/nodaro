import { describe, expect, it } from 'vitest'
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Automations, runScript, takeUsage } from '../src/automations'
import { CODEX, codexCommand, codexLimit, codexPrepare, codexSignInProblem } from '../src/codingAgents'
import { CodexSignIn, deviceCodeIn, readCodexStatus } from '../src/codexSignIn'

const notes = { url: 'http://127.0.0.1:9/mcp', keyFile: '"$HOME/.config/nodaro/p1.key"' }
const LIMIT = 'You’ve hit your usage limit. Upgrade to Pro (https://chatgpt.com/explore/pro) or try again at 3:53 AM.'
const settle = () => new Promise((r) => setTimeout(r, 10))

function make(answer: { code: number; stdout: string } = { code: 0, stdout: '✓ Done.' }) {
  const settings = new Map<string, unknown>()
  const commands: string[] = []
  const alerts: string[] = []
  const signedOut: string[] = []
  const a = new Automations({
    store: { getSetting: (k: string) => settings.get(k) ?? null, setSetting: (k: string, v: unknown) => settings.set(k, v) } as never,
    sync: { getDoc: () => null, noteMeta: () => new Map(), hocuspocus: { documents: new Map() }, store: { db: { prepare: () => ({ all: () => [] }) } } } as never,
    keys: {} as never,
    ssh: { exec: async (c: string) => (commands.push(c), { stderr: '', ...answer }) } as never,
    projects: { get: (id: string) => ({ id, name: 'Site', dir: '/srv/site' }), notesConnection: () => notes } as never,
    notifier: { alert: (n: { title: string }) => alerts.push(n.title) } as never,
    ready: () => true,
    signedOut: (where, agent) => signedOut.push(`${agent} ${where}`),
  })
  let ready: string[] = []
  const at: Record<string, number> = {}
  a.readyItems = () => ready.map((ref) => ({ ref, text: ref, model: 'opus' as const, at: at[ref] ?? 0 }))
  return { a, commands, alerts, signedOut, settings, answer, at, setReady: (r: string[]) => (ready = r) }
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

  it('takes one to-do per run, without plans, Claude models or Claude’s limits', async () => {
    const { a, commands, alerts, setReady, settings } = make()
    settings.set('claudeLimits', { at: Date.now(), status: 'rejected', windows: [{ name: 'five_hour', status: 'rejected', utilization: 1, resetsAt: Math.round(Date.now() / 1000) + 3600 }] })
    a.create({ projectId: 'p1', engine: 'codex', codexModel: 'gpt-6.2-sol', model: 'haiku', planFirst: true, autoModel: true, review: true, lowOnSpare: true })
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

describe('signing Codex in on a computer', () => {
  const SHOWN = '1. Open this link\r\n   \x1b[94mhttps://auth.openai.com/codex/device\x1b[0m\r\n2. Enter this one-time code \x1b[90m(expires in 15 minutes)\x1b[0m\r\n   \x1b[94mJ2NB-WDJVG\x1b[0m\r\n'
  function computer(login: string) {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'rn-codex-'))
    fs.writeFileSync(`${home}/codex`, `#!/bin/bash\nif [ "$2" = status ]; then if [ -f "$HOME/in" ]; then cat "$HOME/in"; else echo 'Not logged in'; exit 1; fi; exit; fi\nif [ "$2" = --with-api-key ]; then read k; [ "$k" = sk-good567890123456789012 ] || { echo "bad key $k"; exit 1; }; echo 'API key configured' > "$HOME/in"; exit; fi\n${login}\n`, { mode: 0o755 })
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
    const c = computer(`printf '${SHOWN.replace(/\x1b/g, '\\e').replace(/\r\n/g, '\\r\\n')}'; sleep 0.4; echo 'Logged in using ChatGPT' > "$HOME/in"`)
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
