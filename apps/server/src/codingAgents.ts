import type { ListedModel, ModelSize } from '@nodaro/core'
import { CODEX_HOME_ENV, sh } from './userSsh'
import type { Effort, Permission } from './automations'

/**
 * The programs an automation can run on: Claude Code, and Codex (ChatGPT)
 * ======================================================================
 *
 * What differs between them, in one place: how their steps are read, how the
 * script starts them, and how they say that they aren't signed in. What only
 * Claude Code has (other providers' models) stays in automations.ts.
 */
export interface CodingAgent {
  id: 'claude' | 'codex'
  /** in sentences: "Claude finished", "Codex isn't signed in" */
  name: string
  /** the program's name, and its command */
  title: string
  program: string
  /** added to its command so it tells its steps, one JSON object per line */
  stream: string
  /** node script that makes those readable (see formatter) */
  formatter: string
  /** what it reads on stdin (a shell word; $d is the run's folder) */
  stdin: string
  /** did a failed run end for want of a sign-in? */
  signInProblem: (output: string) => boolean
  signInHelp: (machine: string | null) => string
  /** said to a run that is to have its changes reviewed */
  reviewNote: string
}

/**
 * The program's steps as it goes (one JSON object per line), readable: what it
 * says, the tools it uses, how it ended. Each line goes to the terminal and to the run's output file
 * (argv[3]). While the model is busy, a live line at the bottom (terminal only, redrawn every second)
 * says what it's doing and for how long – waiting for its first word, thinking, writing, a tool
 * running – so a slow local model never looks stuck. Where it is goes to a state file (argv[4]),
 * "step|detail", which the server reads for the app's "AI working" signs.
 */
const formatter = (quietMinutes: number, events: string) => `const fs = require('fs')
const [usageFile, outFile, stateFile, pidFile] = process.argv.slice(2)
const rl = require('readline').createInterface({ input: process.stdin })
const tty = process.stdout.isTTY
const seen = {}
// Only fixed labels, character counts and the names of skills leave the formatter. No tool payloads.
const calls = new Map()
const activity = {}
const skills = []
const skill = (name, args) => { const s = /(^Skill|use_skill)$/.test(name || '') && args && args.skill; if (typeof s === 'string' && s && skills.length < 20 && !skills.includes(s.slice(0, 80))) skills.push(s.slice(0, 80)) }
const size = v => typeof v === 'string' ? v.length : (JSON.stringify(v) || '').length
function count(name, args, result) {
  const command = String(args && args.command || '')
  const label = /claim_task|list_tasks/.test(name) ? 'Reading tasks'
    : /Plan|TodoWrite|update_plan/.test(name) ? 'Planning'
    : /^(Agent|Task|collab_tool_call)$/.test(name) ? 'Subagents (including reviews)'
    : /Edit|Write|apply_patch/.test(name) ? 'Editing files'
    : /\\b(vitest|pytest|typecheck|test|build|check|lint|playwright)\\b/.test(command) ? 'Tests and builds'
    : /Bash|command_execution|Read|Grep|Glob/.test(name) ? 'Files and commands'
    : 'Other tools'
  activity[label] = (activity[label] || 0) + size(args) + size(result)
}
const k = (n) => (n >= 10000 ? Math.round(n / 1000) + 'k' : String(n || 0))
const short = (v, n = 160) => { let s = typeof v === 'string' ? v : JSON.stringify(v); s = String(s).replace(/\\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n) + '…' : s }
const tool = (n) => String(n).replace(/^mcp__(nodaro|reconnotes)__/, 'nodaro: ')
let model = 'the model', step = '', detail = '', since = Date.now(), last = Date.now(), chars = 0, liveOn = false, wrote = 0, finished = false, stopped = false, failed = false, refused = false
// how long it may say nothing at all before it counts as stuck (shorter once its to-do is finished)
const QUIET = ${quietMinutes} * 60000, QUIET_AFTER = 3 * 60000
// a tool at work says nothing until it's done (a build, a command on another computer): that isn't stuck
const TOOL_QUIET = 60 * 60000, busy = new Set()
// refused by the plan's limit, or ended with an error: there's nothing to wait for, also while a tool or subagent is at work
const QUIET_OVER = 60000
// one that doesn't go when asked (or left something holding its output open) is made to after this long
const KILL_AFTER = 30000
const state = (s, d = '') => {
  if (s !== step) { step = s; since = Date.now() }
  detail = d
  if (stateFile && Date.now() - wrote > 1500) { wrote = Date.now(); try { fs.writeFileSync(stateFile, (step + '|' + detail).replace(/\\n/g, ' ')) } catch {} }
}
const secs = (t) => { const s = Math.round((Date.now() - t) / 1000); return s < 60 ? s + ' s' : Math.floor(s / 60) + ' min ' + (s % 60) + ' s' }
const clear = () => { if (liveOn) { process.stdout.write('\\r\\x1b[K'); liveOn = false } }
const say = (t) => { clear(); console.log(t); if (outFile) try { fs.appendFileSync(outFile, t + '\\n') } catch {} }
const live = () => {
  if (!tty || !step || step === 'Finished') return
  const quiet = Date.now() - last > 20000 ? ' · no word for ' + secs(last) : ''
  let t = '⋯ ' + step + (detail ? ' (' + detail + ')' : '') + ' · ' + secs(since) + quiet
  // one row, never wider than the terminal: a wrapped line can't be redrawn in place, so each second would add a line
  const w = Math.max(10, (process.stdout.columns || 80) - 1)
  if ([...t].length > w) t = [...t].slice(0, w - 1).join('') + '…'
  process.stdout.write('\\r\\x1b[K\\x1b[2m' + t + '\\x1b[0m')
  liveOn = true
}
// asked to stop, then made to if it doesn't
const end = (pid) => {
  try { process.kill(pid, 'SIGTERM') } catch {}
  setTimeout(() => { try { process.kill(pid, 'SIGKILL') } catch {}; process.stdin.destroy(); rl.close() }, KILL_AFTER).unref()
}
// stuck (the model stopped answering): it is stopped, so the run ends instead of waiting for its time limit
const stuck = () => {
  // (after its closing words too: one that then doesn't exit would hold the run)
  const done = step === 'Finished'
  const atWork = !done && (busy.size > 0 || step.startsWith('Running '))
  const over = done ? failed : refused
  const limit = over ? QUIET_OVER : atWork ? TOOL_QUIET : finished ? QUIET_AFTER : QUIET
  if (stopped || !pidFile || Date.now() - last < limit) return
  let pid = 0
  try { pid = Number(fs.readFileSync(pidFile, 'utf8')) } catch {}
  if (!pid) return
  stopped = true
  // (after its closing words, no ✓ or ✗: the line above is the one that says how it went)
  say('\\n' + (done ? model + ' was done but didn’t exit, so it was stopped here.' : finished ? '✓ Its to-do is finished, but ' + model + ' then said nothing for ' + secs(last) + ', so it was stopped here.' : refused ? '✗ Your Claude plan’s limit is reached, so ' + model + ' was stopped here.' : atWork ? '✗ A tool ran for ' + secs(last) + ' with nothing back, so the run was stopped: it seems stuck.' : '✗ ' + model + ' said nothing for ' + secs(last) + ', so it was stopped: it seems stuck. Try again, or choose a bigger model.'))
  if ((done ? !failed : finished) && stateFile) try { fs.writeFileSync(require('path').join(require('path').dirname(stateFile), 'done-stopped'), '1') } catch {}
  end(pid)
}
const tick = setInterval(() => { live(); stuck(); if (stateFile && step) { wrote = 0; state(step, detail) } }, 1000)
rl.on('line', (l) => {
  last = Date.now()
  let m
  try { m = JSON.parse(l) } catch { if (l.trim() && !/^Warning: -c\\/--config/.test(l)) say(l); return }
${events}})
rl.on('close', () => { clearInterval(tick); clear(); if (usageFile && (seen.usage || seen.limits)) fs.writeFileSync(usageFile, JSON.stringify({ ...seen, activity, ...(skills.length ? { skills } : {}) })) })
`

/** How a run that couldn't connect to its notes ends (FORMATTER): that's not its to-do's fault (see Automations.run). */
export const NO_NOTES = '✗ Claude couldn’t connect to your Nodaro notes'

/** Claude Code's stream-json, with --include-partial-messages. */
export const FORMATTER = formatter(
  10,
  `  const waiting = (after) => state('Waiting for ' + model + (after ? ' (after ' + after + ')' : '’s first word'), after ? '' : 'it reads Claude Code’s instructions first')
  if (m.type === 'system' && m.subtype === 'init') {
    if (m.model) model = m.model
    say('Claude Code ' + (m.claude_code_version || '') + (m.model ? ' · ' + m.model : ''))
    waiting()
    // without its notes a run can't claim or finish its to-do: better to stop than to work unseen
    if (pidFile && (m.mcp_servers || []).some((x) => /^(nodaro|reconnotes)$/.test(x.name) && /^(failed|needs-auth)$/.test(x.status))) {
      failed = stopped = true
      say('${NO_NOTES}, so it was stopped before doing anything. In the Workspace, choose ⋯ › Connect AI to its notes again, then Start now.')
      let pid = 0
      try { pid = Number(fs.readFileSync(pidFile, 'utf8')) } catch {}
      if (pid) end(pid)
    }
  } else if (m.type === 'stream_event' && m.event) {
    // (an answer after all: it goes on)
    refused = false
    const e = m.event
    if (e.type === 'content_block_start') {
      chars = 0
      const t = e.content_block && e.content_block.type
      if (t === 'thinking') state('Thinking')
      else if (t === 'text') state('Writing')
      else if (t === 'tool_use') state('Choosing what to run', tool(e.content_block.name))
    } else if (e.type === 'content_block_delta' && e.delta) {
      chars += (e.delta.thinking || e.delta.text || e.delta.partial_json || '').length
      state(step, (step === 'Choosing what to run' ? detail.split(' · ')[0] + ' · ' : '') + k(chars) + ' characters')
    }
  } else if (m.type === 'assistant') {
    for (const c of (m.message && m.message.content) || []) {
      if (c.type === 'thinking' && c.thinking && c.thinking.trim()) say('💭 ' + short(c.thinking, 220))
      else if (c.type === 'text' && c.text.trim()) say('\\n' + c.text.trim())
      else if (c.type === 'tool_use') { calls.set(c.id, [c.name, c.input]); busy.add(c.id); const i = c.input || {}; say('→ ' + tool(c.name) + ' ' + short(i.command || i.file_path || i.path || i.pattern || i.query || i.task || i)); state('Running ' + tool(c.name)) }
    }
  } else if (m.type === 'user') {
    let name = step.startsWith('Running ') ? step.slice(8) : ''
    for (const c of (m.message && m.message.content) || []) {
      if (c.type === 'tool_result') {
        busy.delete(c.tool_use_id)
        const call = calls.get(c.tool_use_id)
        if (call) count(call[0], call[1], c.content)
        if (call && !c.is_error) skill(call[0], call[1])
        calls.delete(c.tool_use_id)
      }
      if (c.type === 'tool_result' && !c.is_error && /^nodaro: (complete_task|ask_user|drop_task)$/.test(name)) finished = true
      if (c.type === 'tool_result' && c.is_error) say('  ✗ ' + short(Array.isArray(c.content) ? c.content.map((x) => x.text || '').join(' ') : c.content, 300))
    }
    waiting(name || 'a tool')
  } else if (m.type === 'rate_limit_event' && m.rate_limit_info) {
    const i = seen.limits = m.rate_limit_info
    // the whole plan's limit, not one model's (a subagent may run on that one), and no paid extra usage that carries on
    refused = i.status === 'rejected' && /^(five_hour|seven_day)$/.test(i.rateLimitType || '') && !i.isUsingOverage && !/^allowed/.test(i.overageStatus || '')
  } else if (m.type === 'result') {
    const u = m.usage || {}
    seen.usage = { model: Object.keys(m.modelUsage || {}).join(', ') || null, turns: m.num_turns ?? null, input: u.input_tokens || 0, output: u.output_tokens || 0, cacheRead: u.cache_read_input_tokens || 0, cacheWrite: u.cache_creation_input_tokens || 0, costUsd: typeof m.total_cost_usd === 'number' ? m.total_cost_usd : null }
    // its subagents too (what a provider charges for)
    const all = Object.values(m.modelUsage || {}), sum = (k) => all.reduce((n, x) => n + (Number(x && x[k]) || 0), 0)
    if (all.length) seen.all = { input: sum('inputTokens'), output: sum('outputTokens'), cacheRead: sum('cacheReadInputTokens'), cacheWrite: sum('cacheCreationInputTokens'), main: Object.entries(m.modelUsage).sort((a, b) => (Number(b[1] && b[1].costUSD) || 0) - (Number(a[1] && a[1].costUSD) || 0))[0][0] }
    if (m.usage) say('\\nUsed: ' + k(seen.usage.input + seen.usage.cacheWrite) + ' tokens in (+' + k(seen.usage.cacheRead) + ' from the cache), ' + k(seen.usage.output) + ' out' + (seen.usage.turns ? ', ' + seen.usage.turns + ' turns' : ''))
    say('\\n' + (m.is_error ? '✗ ' : '✓ ') + (m.result || m.subtype || ''))
    failed = Boolean(m.is_error)
    wrote = 0
    state('Finished')
  }
`,
)

/**
 * A failed run's output (without its usage line): did Claude Code itself end for want of a sign-in ("Not logged in ·
 * Please run /login", "Invalid API key", an expired token)? Only its own words count: the closing "✗ …" line
 * (FORMATTER), or, when it never got that far, a last line that starts with the error. Anything else that mentions
 * one (a to-do about signing in, code, a tool's output) says nothing about Claude's sign-in here.
 */
export function signInProblem(output: string): boolean {
  const closing = [...output.matchAll(/^[✓✗] /gm)].pop()
  if (closing) return output[closing.index] === '✗' && SIGN_IN_ERROR.test(output.slice(closing.index + 2, closing.index + 500))
  return output
    .trim()
    .split('\n')
    .slice(-3)
    .some((l) => SIGN_IN_ERROR.test(l))
}
const SIGN_IN_ERROR = /^\s*(?:error: )?(?:(?:failed to authenticate\b|api error: 401\b)|(?:not logged in|invalid api key|please run \/login|(?:your )?oauth token (?:has |is )?(?:been )?(?:expired|revoked))\b)/i

/** What to do about it: the Workspace has a button that signs Claude in there (claudeSignIn.ts). */
export function signInHelp(machine: string | null): string {
  if (!machine) return '✗ Claude Code isn’t signed in on the server: in the Workspace, tap “Sign in” on the warning (or ⋯ › Claude’s sign-in), then Start now again.'
  return [
    `Why: on a Mac, Claude keeps its sign-in in the Keychain, which an SSH login can’t open, so it works when you sit at the Mac but not from Nodaro.`,
    `Fix it once: in the Workspace, tap “Sign in” on the warning (or ⋯ › Claude’s sign-in) to sign in to Claude on ${machine}. Nodaro makes a long-lived sign-in there and keeps it for its runs and terminal tabs.`,
    `✗ Claude Code on ${machine} isn’t signed in over SSH: sign in to Claude in the Workspace, then Start now again.`,
  ].join('\n')
}

/** Said to a run that is to have its changes reviewed: complete_task is what the commit waits for, so it comes before that. */
export const REVIEW_NOTE =
  '\n\nBefore complete_task, if you changed any files, have the changes reviewed (not when all you changed is documentation or the wording of texts people read: then reread it yourself): start one subagent (the Agent tool, general-purpose, not in the background), with fresh eyes. Tell it what the to-do asks for and which files you changed, and to read the changes (git diff, and new files in full) and the code around them, looking for bugs, broken existing behaviour, security problems, parts of the to-do that were missed, new parts that nothing in the real app reaches, and tests that were weakened or removed to make them pass. It reports only real problems, each with its file and line, and changes nothing. Check each one yourself and give every one an answer: fixed; not a problem, and why; or, only if it was there before your change and is outside this to-do, filed with create_task (found_while: this to-do, ready: false, so the user decides). What your change broke is always fixed or taken back. Run the tests again if you can. End your complete_task summary with what the review found, in a few words, naming each finding you didn\'t fix and why. One review is enough: don\'t review the fixes again.'


export const CLAUDE: CodingAgent = {
  id: 'claude',
  name: 'Claude',
  title: 'Claude Code',
  program: 'claude',
  stream: '--output-format stream-json --verbose --include-partial-messages',
  formatter: FORMATTER,
  stdin: '/dev/null',
  signInProblem,
  signInHelp,
  reviewNote: REVIEW_NOTE,
}

// ---- Codex -----------------------------------------------------------------------------------------------

/**
 * `codex exec --json`: thread.started, turn.started, item.started / item.completed (a message, a command, a tool of the
 * notes, changed files…), then turn.completed or turn.failed. It says nothing while it thinks or while a command runs,
 * so it counts as stuck later than Claude Code.
 * Its last message is its answer: each is kept until the next event shows it wasn't the last.
 */
export const CODEX_FORMATTER = formatter(
  20,
  `  const waiting = (after) => state('Waiting for Codex' + (after ? ' (after ' + after + ')' : '’s first word'))
  const flush = () => { if (seen.said) say('\\n' + seen.said); delete seen.said }
  const i = m.item || {}
  const name = i.type === 'mcp_tool_call' ? (/^(nodaro|reconnotes)$/.test(i.server) ? 'nodaro: ' : i.server + ': ') + i.tool : 'a command'
  if (m.type === 'thread.started') {
    model = 'Codex'
    say('Codex')
    waiting()
  } else if (m.type === 'item.started') {
    if (i.type === 'command_execution' || i.type === 'mcp_tool_call') {
      calls.set(i.id, { command: i.command, tool: i.tool, arguments: i.arguments })
      busy.add(i.id)
      flush()
      say('→ ' + (i.type === 'mcp_tool_call' ? name + ' ' + short((i.arguments || {}).task || i.arguments || '') : '$ ' + short(String(i.command || '').replace(/^\\S*sh -l?c (['"]?)([^]*)\\1$/, '$2'))))
      state('Running ' + name)
    } else if (i.type === 'web_search') state('Searching the web')
  } else if (m.type === 'item.completed') {
    busy.delete(i.id)
    const start = calls.get(i.id) || i
    calls.delete(i.id)
    if (i.type === 'command_execution') count(i.type, { command: start.command }, i.aggregated_output)
    else if (i.type === 'mcp_tool_call') count(i.tool || start.tool, i.arguments || start.arguments, i.result || i.error)
    if (i.type === 'mcp_tool_call' && i.status !== 'failed' && !i.error && !(i.result && (i.result.isError || i.result.is_error))) skill(i.tool || start.tool, i.arguments || start.arguments)
    else if (['web_search','collab_tool_call','todo_list'].includes(i.type)) count(i.type === 'todo_list' ? 'TodoWrite' : i.type, i)
    if (i.type === 'agent_message') { flush(); seen.said = String(i.text || '').trim() }
    else if (i.type === 'reasoning') { if (i.text && i.text.trim()) say('💭 ' + short(i.text, 220)) }
    else if (i.type === 'command_execution') { if (i.status === 'failed' || i.status === 'declined') say('  ✗ ' + (i.exit_code == null ? '' : 'exit ' + i.exit_code + ' ') + short(String(i.aggregated_output || '').slice(-300), 300)); waiting(name) }
    else if (i.type === 'mcp_tool_call') {
      if (i.status === 'failed' || i.error) say('  ✗ ' + short((i.error && i.error.message) || i.result || 'failed', 300))
      else if (/^nodaro: (complete_task|ask_user|drop_task)$/.test(name) && !(i.result && (i.result.isError || i.result.is_error))) finished = true
      waiting(name)
    } else if (i.type === 'file_change') { flush(); say((i.status === 'failed' ? '  ✗ Couldn’t change ' : '→ Changed ') + short((i.changes || []).map((c) => c.path).join(', '), 300)); waiting('changing files') }
    else if (i.type === 'web_search') { flush(); say('→ Searched the web: ' + short(i.query || '')); waiting('a search') }
    else if (i.type === 'error' && i.message) say('⚠ ' + short(i.message, 300))
  } else if (m.type === 'error') state('Reconnecting to OpenAI', short(m.message || '', 120))
  else if (m.type === 'turn.completed') {
    const u = m.usage || {}, cached = u.cached_input_tokens || 0
    seen.usage = { model: null, turns: null, input: Math.max(0, (u.input_tokens || 0) - cached), output: u.output_tokens || 0, cacheRead: cached, cacheWrite: 0, costUsd: null }
    say('\\nUsed: ' + k(seen.usage.input) + ' tokens in (+' + k(cached) + ' from the cache), ' + k(seen.usage.output) + ' out')
    say('\\n✓ ' + (seen.said || 'success'))
    delete seen.said
    wrote = 0
    state('Finished')
  } else if (m.type === 'turn.failed') {
    flush()
    say('\\n✗ ' + ((m.error && m.error.message) || 'Codex stopped with an error'))
    failed = true
    wrote = 0
    state('Finished')
  }
`,
)

/** the notes' key, as Codex reads it: in its environment, and kept out of the commands it runs */
const NOTES_KEY = 'NODARO_NOTES_KEY'
/** a temp folder for the commands of runs that may edit (a shell word) */
const CODEX_TMP = '"$HOME/.cache/nodaro/codex-tmp"'
/** a string or a list, as Codex's -c takes it (TOML) */
const toml = (v: string | string[] | boolean | number) => JSON.stringify(v)

/** How a project's runs reach its notes: the server's MCP address, and the file with the project's key (a shell word). */
export interface NotesConnection {
  url: string
  keyFile: string
}

/**
 * The codex command for what it may do without asking; its prompt comes on stdin (codexPrepare). Nobody is there to
 * ask, so what isn't allowed is refused.
 *  - notes: it can read files (all the user can, so also those with keys) and run commands that change nothing (Codex's read-only sandbox)
 *  - edit: it can also change the project's files; its commands stay in that sandbox too, without network
 *  - all: no sandbox
 * The notes' tools are given on the command, not saved in Codex's settings: those are for all projects, and the key is
 * for this one only. They need no approval; run_on_computer is there only for "all".
 */
export function codexCommand(permission: Permission, notes: NotesConnection, o: { model?: string; effort?: Effort; dirs?: string[] } = {}): string {
  const mcp = 'mcp_servers.nodaro'
  const settings: [string, string | string[] | boolean | number][] = [
    ['approval_policy', 'never'],
    [`${mcp}.url`, notes.url],
    [`${mcp}.bearer_token_env_var`, NOTES_KEY],
    [`${mcp}.default_tools_approval_mode`, 'approve'],
    // without its notes a run can't do its to-do: better to stop than to work for nothing
    [`${mcp}.required`, true],
    [`${mcp}.startup_timeout_sec`, 30],
    [`${mcp}.tool_timeout_sec`, 900],
    ['shell_environment_policy.exclude', [NOTES_KEY]],
    // a project that has instructions for Claude only: Codex reads those
    ['project_doc_fallback_filenames', ['CLAUDE.md']],
  ]
  if (permission !== 'all') settings.push([`${mcp}.disabled_tools`, ['run_on_computer']])
  // not the computer's temp folder, which that sandbox opens too: the scripts of runs are there, and they run outside it
  if (permission === 'edit') settings.push(['sandbox_workspace_write.network_access', false], ['sandbox_workspace_write.exclude_slash_tmp', true], ['sandbox_workspace_write.exclude_tmpdir_env_var', true])
  if (o.effort) settings.push(['model_reasoning_effort', o.effort])
  const may =
    permission === 'all'
      ? '--dangerously-bypass-approvals-and-sandbox'
      : // (rules saved on that computer can let a command out of the sandbox: not here)
        `--ignore-rules --sandbox ${permission === 'edit' ? 'workspace-write' : 'read-only'}`
  // (commands get a temp folder of their own instead: tests and builds want one)
  const dirs = permission === 'edit' ? `${(o.dirs ?? []).map((d) => ` --add-dir ${sh(d)}`).join('')} --add-dir ${CODEX_TMP} -c "shell_environment_policy.set.TMPDIR=\\"$HOME/.cache/nodaro/codex-tmp\\""` : ''
  return `${NOTES_KEY}="$(cat ${notes.keyFile} 2>/dev/null)" RUST_LOG=off codex exec --skip-git-repo-check ${may}${dirs}${o.model ? ` --model ${sh(o.model)}` : ''} ${settings.map(([k, v]) => `-c ${sh(`${k}=${toml(v)}`)}`).join(' ')} -`
}

/**
 * Codex in a terminal tab of a project, with its notes: the script that starts it (Projects.codexTab). Claude Code has
 * them in that folder's own settings; Codex's are for all projects, so they're given as it starts. You're there to ask:
 * what it may do is as you set it in Codex. "$1": what to do first, if anything.
 */
export function codexTabScript(notes: NotesConnection, projectId: string, dirs: string[] = []): string {
  const mcp = 'mcp_servers.nodaro'
  const context = `.config/nodaro/${projectId}-context.md`
  const settings: [string, string | string[] | number][] = [
    [`${mcp}.url`, notes.url],
    [`${mcp}.bearer_token_env_var`, NOTES_KEY],
    [`${mcp}.tool_timeout_sec`, 900],
    // (commands on your other computers: always asked first)
    [`${mcp}.tools.run_on_computer.approval_mode`, 'prompt'],
    ['shell_environment_policy.exclude', [NOTES_KEY]],
    ['project_doc_fallback_filenames', ['CLAUDE.md']],
    // (not --add-dir: Codex doesn't start with it in a folder it may only read, as one you haven't trusted yet)
    ...(dirs.length ? [['sandbox_workspace_write.writable_roots', dirs] as [string, string[]]] : []),
  ]
  return [
    '# Made by Nodaro each time you open Codex in a project’s terminal tab: changes here are lost',
    'old=$(umask); umask 077',
    // (as on every command Nodaro runs: the tab may have been open since before the sign-in, or before Codex was installed)
    'export PATH="$HOME/.local/bin:$PATH"',
    CODEX_HOME_ENV.trim(),
    `command -v codex >/dev/null || { echo 'Codex isn’t installed here: in the Workspace, choose Codex for this project (⋯ › Edit project), then tap Install.'; exit 127; }`,
    `[ -s ${notes.keyFile} ] || echo '⚠ This project isn’t connected to its notes on this computer: in the Workspace, choose ⋯ › Connect AI to its notes again.'`,
    // the context in a file, not in the command: others on the computer can see those
    `printf 'Authorization: Bearer %s' "$(cat ${notes.keyFile} 2>/dev/null)" | curl -fsS -m 30 -H @- ${sh(`${notes.url}/context`)} > "$HOME/${context}" 2>/dev/null || { rm -f "$HOME/${context}"; echo '⚠ Couldn’t get the project’s context from Nodaro: Codex starts without it.'; }`,
    'told=()',
    `[ -s "$HOME/${context}" ] && told=(-c "developer_instructions=\\"Before anything else, read the file $HOME/${context}: what the user wants you to know about this project, its memory and its to-dos.\\"")`,
    // (that was for the context's file only)
    'umask "$old"',
    // (told[@]+…: bash 3 on a Mac takes an empty list for an unset one)
    `${NOTES_KEY}="$(cat ${notes.keyFile} 2>/dev/null)" codex ${settings.map(([k, v]) => `-c ${sh(`${k}=${toml(v)}`)}`).join(' ')} \${told[@]+"\${told[@]}"} -- "$@"`,
    '',
  ].join('\n')
}

/**
 * Shell lines before it starts: what it's told, in a file. Claude gets the project's context from its start hook;
 * Codex gets the same text here, before the prompt.
 */
export function codexPrepare(prompt: string, notes: NotesConnection, assigned = false): string {
  return [
    // (here too: in tmux the run has tmux's environment)
    CODEX_HOME_ENV.trim(),
    `mkdir -p ${CODEX_TMP}; find ${CODEX_TMP} -mindepth 1 -mmin +2880 -delete 2>/dev/null`,
    `[ -s ${notes.keyFile} ] || echo '⚠ This project isn’t connected to its notes on this computer: in the Workspace, choose ⋯ › Connect AI to its notes again (Codex uses the same key).' | tee -a "$d/out"`,
    // (the key on stdin, not in the command: others on the computer can see those)
    `printf 'Authorization: Bearer %s' "$(cat ${notes.keyFile} 2>/dev/null)" | curl -fsS -m 30 -H @- ${sh(`${notes.url}/context${assigned ? '?assigned=1' : ''}`)} > "$d/prompt" 2>/dev/null || { : > "$d/prompt"; echo '⚠ Couldn’t get the project’s context from Nodaro: Codex starts without it.' | tee -a "$d/out"; }`,
    `printf '%s' ${sh(`\n\n---\n\nThat was the project's context. This is what to do now:\n\n${prompt}`)} >> "$d/prompt"`,
  ].join('\n')
}

/** What Codex said when it was refused for want of a sign-in: its closing "✗ …" line, or an error before it began. */
export function codexSignInProblem(output: string): boolean {
  return CODEX_SIGN_IN_ERROR.test(lastError(output))
}
const CODEX_SIGN_IN_ERROR = /^(?:not logged in\b|unexpected status 401\b|your (?:access token|authentication session) could not be refreshed\b)/i

/** The line that says your ChatGPT plan's limit is reached (it names the time it can go on, in that computer's time zone). */
export function codexLimit(output: string): string | null {
  const l = lastError(output)
  return /^(?:you['’]ve (?:hit|reached) your usage limit|(?:the )?usage limit (?:has been )?reached|you['’]re out of credits|your workspace is out of credits)/i.test(l) ? l : null
}

function lastError(output: string): string {
  const closing = [...output.matchAll(/^([✓✗]) (.*)$/gm)].pop()
  if (closing) return closing[1] === '✗' ? closing[2] : ''
  const said = output.trim().split('\n').slice(-3).filter((l) => /^error: /i.test(l)).pop()
  return said ? said.replace(/^error: /i, '') : ''
}

export const CODEX: CodingAgent = {
  id: 'codex',
  name: 'Codex',
  title: 'Codex',
  program: 'codex',
  stream: '--json',
  formatter: CODEX_FORMATTER,
  stdin: '"$d/prompt"',
  signInProblem: codexSignInProblem,
  signInHelp: (machine) => `✗ Codex isn’t signed in on ${machine ?? 'the server'}: in the Workspace’s Auto tab, tap “Sign in to Codex”, then Start now again.`,
  // (Codex starts a subagent only when it's asked to, with a tool of its own)
  reviewNote: REVIEW_NOTE.replace('(the Agent tool, general-purpose, not in the background)', '(spawn_agent, without this conversation, and wait for its answer)'),
}

/**
 * Models OpenAI's docs name for Codex (January 2027), by how strong they say each is: suggestions only, as they change.
 * Any other can be typed.
 */
export const CODEX_MODELS: readonly ListedModel[] = [
  { id: 'gpt-6.3-astra', size: 'strong' },
  { id: 'gpt-6.2-sol', size: 'medium' },
  { id: 'gpt-6.1-terra', size: 'small' },
  { id: 'gpt-6-luna', size: 'small' },
]
/** Codex's model for work of this size (the one place that says so). */
export const codexOfSize = (size: ModelSize): string => CODEX_MODELS.find((m) => m.size === size)!.id
/** a run's AI in words: "Codex gpt-6.2-sol", or "Codex" on its default model */
export const codexTitle = (model: string) => `Codex${model ? ` ${model}` : ''}`
/** a model's name, as it goes on the command line */
export const isCodexModel = (v: string) => /^(?:[A-Za-z0-9][\w.:/-]{0,79})?$/.test(v)

// ---- Codex asked one thing -------------------------------------------------------------------------------

/**
 * Shell lines that put Codex's settings for a session that may only read the folder it starts in, in "$@". Its read-only
 * sandbox lets commands read all the user can, so this is a permission profile of its own: that folder, the system's
 * programs (not its settings in /etc), and Codex's own program (its sandbox starts from it); no writing, no network.
 */
const KEPT_IN = [
  'real=$(readlink -f "$(command -v codex)") || exit 1',
  // (from npm the program is in a package beside this one)
  'case "$real" in */@openai/codex/bin/*) real="${real%/codex/bin/*}";; esac',
  // (it goes in a setting, between single quotes)
  `case "$real" in ''|*\\'*) exit 1;; esac`,
  `set -- -c 'default_permissions="answer"' -c "permissions.answer.filesystem={':minimal'='read',':workspace_roots'={'.'='read'},'$real'='read','/etc'='deny'}" -c 'permissions.answer.network={enabled=false}'`,
].join('\n')

/**
 * Can Codex be kept to a folder on that computer? Tried, not assumed: an older Codex ignores the profile, and some
 * computers can't run its sandbox. Prints KEPT when a command in that sandbox reads the folder (where this runs), but
 * neither reads your files outside it or the system's settings, nor writes in it. No model is asked. The computer's own Codex settings (/etc/codex)
 * could add tools that run outside the sandbox: then no.
 */
export const CODEX_KEPT_CHECK = [
  '(',
  KEPT_IN,
  '[ ! -e /etc/codex ] || exit 1',
  'help=$(codex exec --help 2>/dev/null </dev/null) || exit 1',
  'for f in --ignore-user-config --ignore-rules --ephemeral; do case "$help" in *"$f"*) ;; *) exit 1;; esac; done',
  'mkdir -p "$HOME/.cache/nodaro" && t=$(mktemp -d "$HOME/.cache/nodaro/kept.XXXXXX") || exit 1',
  'echo outside > "$t/probe"',
  // (a home of its own: your Codex settings don't count in the session either)
  `CODEX_HOME="$t" timeout 30 codex sandbox "$@" -- /bin/sh -c 'ls . >/dev/null || exit 1; cat "$1" >/dev/null 2>&1 && exit 1; cat /etc/passwd >/dev/null 2>&1 && exit 1; (: > "$2") 2>/dev/null && exit 1; echo KEPT' sh "$t/probe" ".nodaro-kept-$$" 2>/dev/null </dev/null`,
  'rm -rf "$t" ".nodaro-kept-$$"',
  ')',
].join('\n')

/**
 * Codex asked one thing, for words only (the prompt comes on stdin): it can read the folder it starts in and nothing
 * else (KEPT_IN; check CODEX_KEPT_CHECK first). No notes, none of your Codex settings, rules, tools or skills, no web,
 * and nothing saved. Prints only the events codexAnswer reads. It's stopped after so many seconds, on that computer:
 * giving up waiting for it here would leave it going, and using your plan. model '': Codex's default.
 */
export function codexAnswerCommand(model: string, effort: Effort, seconds: number): string {
  const settings: [string, string | boolean | number][] = [
    ['approval_policy', 'never'],
    ['web_search', 'disabled'],
    ['shell_environment_policy.inherit', 'core'],
    // (git stops when it can't read the system's settings)
    ['shell_environment_policy.set.GIT_CONFIG_NOSYSTEM', '1'],
    ['project_doc_max_bytes', 0],
    ['skills.include_instructions', false],
    ['skills.bundled.enabled', false],
    // (no subagents, which would use more)
    ['agents.enabled', false],
    ...['apps', 'hooks', 'plugins', 'memories', 'goals', 'image_generation'].map((f): [string, boolean] => [`features.${f}`, false]),
    ...(effort ? [['model_reasoning_effort', effort] as [string, string]] : []),
  ]
  return [
    '(',
    KEPT_IN,
    // (a Mac has no timeout, but always Perl)
    `if [ "$(uname -s)" = Darwin ]; then within() { perl -e 'alarm shift; exec @ARGV' "$@"; }; else within() { command timeout -k 10 "$@"; }; fi`,
    'export RUST_LOG=off',
    `within ${seconds} codex exec --json --ephemeral --ignore-user-config --ignore-rules --skip-git-repo-check${model ? ` --model ${sh(model)}` : ''} "$@" ${settings.map(([k, v]) => `-c ${sh(`${k}=${toml(v)}`)}`).join(' ')} - | grep -E '"type":"(agent_message|turn\.completed|turn\.failed)"'`,
    ')',
  ].join('\n')
}

/** Was it refused because your plan (or key) doesn't have that model? */
export const codexLacksModel = (error: string) => /\bmodel\b[^]*\b(?:not supported|not available|does not exist|not found|do not have access|don['’]t have access)\b/i.test(error)

/** What it answered (its last message), why it failed, and what it used. */
export function codexAnswer(stdout: string): { text: string; error: string | null; usage: { input: number; output: number; cacheRead: number; cacheWrite: number } | null } {
  let text = ''
  let error: string | null = null
  let usage: ReturnType<typeof codexAnswer>['usage'] = null
  for (const l of stdout.split('\n')) {
    let m: { type?: string; item?: { type?: string; text?: unknown }; error?: { message?: unknown }; usage?: Record<string, unknown> }
    try {
      m = JSON.parse(l) as typeof m
    } catch {
      continue
    }
    if (m?.type === 'item.completed' && m.item?.type === 'agent_message') text = String(m.item.text ?? '').trim()
    else if (m?.type === 'turn.failed') error = String(m.error?.message ?? '') || 'Codex stopped with an error'
    else if (m?.type === 'turn.completed') {
      const n = (k: string) => Number(m.usage?.[k]) || 0
      usage = { input: Math.max(0, n('input_tokens') - n('cached_input_tokens')), output: n('output_tokens'), cacheRead: n('cached_input_tokens'), cacheWrite: 0 }
    }
  }
  return { text, error, usage }
}
