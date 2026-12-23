import crypto from 'node:crypto'
import path from 'node:path'
import { blockedUntil, limitLine, limitsFrom, spareLimit, waitText, windowFromLine, type ClaudeLimits } from './claudeLimits'
import { currentRef } from './itemLinks'
import { beforePause, findAiTasks, noteDocName, setAiAttrs, strongerModel, type AiModel, type Priority } from '@nodaro/core'
import { TaskGraph, byPriority } from './taskGraph'
import type { AgentKeys } from './agentKeys'
import type { Notifier } from './notify'
import type { Project, Projects } from './projects'
import type { Store } from './store'
import type { SyncEngine } from './sync'
import { viewFor } from './mcp'
import { PULL, runLog } from './projects'
import { ExecTimeout, sh, type ExecResult, type UserSsh } from './userSsh'
import { log } from './log'
import { changeTask, writeOutcome } from './aiTaskWrite'
import { loadSnapshot, modeFor, saveSnapshot, type AutoCommit, type SavedSnapshot, type Snapshot } from './autoCommit'
import { MAX_PLANS, PLANS_SETTING, earlierPlans, keepPlanNote, makePlanNote, planFor, planLine, planPrompt, planStep, type PlanRecord, type QueuedTask } from './aiPlans'

/**
 * Automations: Claude Code, run on the server for a project, by itself
 * =====================================================================
 *
 * Each is a prompt for Claude in a project's folder (`claude -p`, as the
 * terminal's user), run
 *  - when a to-do in the project's notes is marked Ready for AI (the server
 *    looks every minute, which costs nothing: Claude runs only when there's
 *    something new), and/or
 *  - every so many minutes.
 * A to-do starts one automation, not all of them: the first switched-on one of
 * its project that starts on Ready for AI (they're kept in order; "Take the
 * to-dos" puts one first). The others stand in while it's off or its AI agent
 * is gone. Two at once would race for the same to-do, and only one can claim it.
 * What Claude may do without asking is chosen per automation: only the
 * notes (Nodaro' tools), also edit the project's files, or anything.
 * Every run is kept (its output, how it ended), and the devices are told
 * when one finishes. Switch one off and it never runs.
 */

export type Permission = 'notes' | 'edit' | 'all'

/** your own model for Claude Code (an Ollama agent): Claude Code talks to it instead of Anthropic */
export interface Engine {
  id: string
  name: string
  model: string
  baseUrl: string
  /** Ollama as this server reaches it (for its API), when not the same as baseUrl */
  apiUrl?: string
}

/** What sends Claude Code to your own model: Ollama's Anthropic-compatible API. Its quick background
 * calls (titles and the like, on "haiku") go to the same model: there's no haiku on Ollama.
 * ENABLE_TOOL_SEARCH=false: Claude Code otherwise hides MCP tools (Nodaro' own: list_tasks,
 * claim_task…) behind its ToolSearch tool, so the model sees only their names. Claude looks them up;
 * qwen3:8b thinks "I'll call list_tasks", can't, and ends its turn with nothing done. */
export function engineEnv(e: Engine): string {
  return `ANTHROPIC_BASE_URL=${sh(e.baseUrl)} ANTHROPIC_AUTH_TOKEN=ollama ANTHROPIC_API_KEY= ANTHROPIC_DEFAULT_HAIKU_MODEL=${sh(e.model)} ENABLE_TOOL_SEARCH=false `
}

/**
 * Claude Code's instructions and tools alone are some 20k tokens, and Ollama gives a model 2–4k
 * unless told otherwise – then the model sees a cut-off part of the instructions and never your
 * task ("Used: 1 tokens in (+2049 from the cache)" and a reply asking what to do). Its
 * Anthropic API takes no context size, so a copy of the model with a bigger one is made in
 * Ollama (sharing the same files: nothing is downloaded) and Claude Code runs on that.
 */
export const ENGINE_CONTEXT = 32768
export const contextModelName = (model: string, ctx = ENGINE_CONTEXT) => {
  const [name, tag = 'latest'] = model.split(/:(?=[^:/]*$)/)
  return `${name}:${tag}-ctx${Math.round(ctx / 1024)}k`
}
export async function withEngineContext(e: Engine, ctx = ENGINE_CONTEXT, f: typeof fetch = fetch): Promise<{ engine: Engine; note: string | null }> {
  const api = (e.apiUrl ?? e.baseUrl).replace(/\/+$/, '')
  const post = async (path: string, body: unknown, ms: number) => {
    const r = await f(`${api}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(ms) })
    if (!r.ok) throw new Error(`${path}: ${r.status} ${(await r.text().catch(() => '')).slice(0, 200)}`)
    return r
  }
  try {
    const show = (await (await post('/api/show', { model: e.model }, 10_000)).json()) as { parameters?: string; model_info?: Record<string, unknown>; capabilities?: string[] }
    // a model without tools can only answer in words: Claude Code can't do anything with it
    if (Array.isArray(show.capabilities) && !show.capabilities.includes('tools')) throw new NoTools(e.model)
    const has = Number(/^num_ctx\s+(\d+)/m.exec(show.parameters ?? '')?.[1] ?? 0)
    if (has >= ctx) return { engine: e, note: null }
    const maxKey = Object.keys(show.model_info ?? {}).find((k) => k.endsWith('.context_length'))
    const max = maxKey ? Number(show.model_info![maxKey]) || 0 : 0
    const want = max ? Math.min(ctx, max) : ctx
    if (want <= has) return { engine: e, note: null }
    const name = contextModelName(e.model, want)
    const made = await post('/api/show', { model: name }, 10_000).then(() => true).catch(() => false)
    if (!made) await post('/api/create', { model: name, from: e.model, parameters: { num_ctx: want }, stream: false }, 120_000)
    return { engine: { ...e, model: name }, note: `${e.model} with room for ${Math.round(want / 1024)}k tokens (as ${name})` }
  } catch (err) {
    if (err instanceof NoTools) throw err
    log.warn(`automation: couldn’t give ${e.model} a ${ctx}-token context in Ollama (${(err as Error).message}); it runs as it is`)
    return { engine: e, note: `⚠ Couldn’t give ${e.model} more room in Ollama, so it may see only part of Claude Code’s instructions. Set OLLAMA_CONTEXT_LENGTH=${ctx} on the Ollama machine.` }
  }
}

/** Models that run Claude Code's tools well on an Ollama box (checked: qwen3:8b ran a command and wrote a file). */
export const TOOL_MODELS = 'qwen3:8b (or qwen3:14b), qwen3-coder, gpt-oss:20b or devstral'

class NoTools extends Error {
  constructor(model: string) {
    super(`✗ ${model} can’t use tools (Ollama lists none for it), so Claude Code can’t do anything with it. Choose an AI agent on a model that can, such as ${TOOL_MODELS}.`)
  }
}

/**
 * Your own model answered with its tool calls written out as text (`{"name": "Bash",
 * "arguments": {…}}`, often in a \`\`\`json block) instead of calling them: Claude Code takes that as
 * its final answer and stops, so nothing was done. qwen2.5-coder does this every time.
 * `output` is the run's formatted output (tools it used show as "→ …" lines).
 */
export function toolCallsAsText(output: string): boolean {
  if (/^→ /m.test(output)) return false
  return /<tool_call>|\{\s*\\?"name\\?"\s*:\s*\\?"[\w.-]+\\?"\s*,\s*\\?"(arguments|parameters|input)\\?"\s*:/.test(output)
}

/**
 * Your own model ended without using a tool or saying anything (the formatted output's last line is
 * the bare "✓ success"): it only thought, so nothing was done, though Claude Code calls it a success.
 */
export function didNothing(output: string): boolean {
  return !/^→ /m.test(output) && /^✓ (success)?\s*$/m.test(output.trim().split('\n').slice(-1)[0] ?? '')
}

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

/**
 * The steps spelled out, for a run on your own model: small models (qwen3:8b) call list_tasks, do the
 * work and answer in the terminal, but skip claim_task and complete_task, so the to-do never changes.
 * Named ids and the exact calls make them far likelier to do it.
 */
export function localSteps(tasks: RunTask[], commits = false): string {
  if (!tasks.length) return ''
  const list = tasks.map((t) => `- task "${t.ref}": ${t.text.replace(/\s+/g, ' ').slice(0, 300)}`).join('\n')
  return `\n\nThe to-do${tasks.length > 1 ? 's' : ''} this run is for:\n${list}\nFor each one, in this order: 1) call the tool mcp__nodaro__claim_task with that task id; 2) do the work; 3) call the tool mcp__nodaro__complete_task with the task id and a summary of what you found or did, and, only if the user has to do something now to finish or try it (run a command, test on a device, decide), needs_you with the exact steps. (If those tools are named mcp__reconnotes__…, it's the same server under the app's old name: use them.) Answering in text alone does not count: the user only sees what complete_task writes.${commits ? COMMITS_NOTE : ''}`
}

/**
 * Said to a run whose project Nodaro commits for: else its "👉 For you" says "commit apps/…/x.ts" (a file the user has
 * to go and find) about work that was committed and pushed a minute later.
 */
export const COMMITS_NOTE =
  '\n\nNodaro commits and pushes what this run changes once you complete_task, and links the commit under the to-do. So don\'t write "not committed" in your summary, and don\'t ask the user to look over, commit or push files. Pass complete_task a commit_message you write yourself, in a professional tone: an imperative subject of 72 characters at most that describes the change (never the user\'s prompt or to-do wording), then a short body if useful.'


/** Claude Code's final answer in a run's formatted output (after the last "✓ "), or '' (none, or it failed). */
export function finalAnswer(output: string): string {
  const i = output.lastIndexOf('\n✓ ')
  const at = i >= 0 ? i + 1 : output.startsWith('✓ ') ? 0 : -1
  if (at < 0) return ''
  const a = output.slice(at + 2).trim()
  return a === 'success' ? '' : a
}

export interface Automation {
  id: string
  projectId: string
  name: string
  prompt: string
  /** run when a to-do in the project's notes is marked Ready for AI */
  onReady: boolean
  /** and/or every so many minutes (null: not on a timer) */
  everyMinutes: number | null
  permission: Permission
  /** 'claude' (Anthropic), or the id of one of your own AI agents (Ollama) that Claude Code runs on */
  engine: string
  /** get the latest from git first (fast-forward only) */
  pull: boolean
  /** which Claude model, when it runs on Claude ('' = Claude Code's default) */
  model?: ClaudeModel
  /** with two or more to-dos queued, a session first plans them all together (aiPlans.ts) before any is done */
  planFirst?: boolean
  /** how hard Claude thinks ('' = Claude Code's default); a level the model doesn't have becomes the nearest lower one */
  effort?: Effort
  /** the model that steps in when the chosen one is overloaded or unavailable ('' = none). Not for a reached limit: Claude Code doesn't switch then */
  fallback?: ClaudeModel
  /** a second look at what it changed, by a fresh subagent, before its to-do is completed (and so before the commit) */
  review?: boolean
  /** low-priority to-dos wait for spare limit: the last hour before the 5-hour limit resets (spareLimit) */
  lowOnSpare?: boolean
  /** with planFirst: the planning session chooses each to-do's model (those you chose one for keep yours) */
  autoModel?: boolean
  enabled: boolean
  createdAt: number
  lastRun: number | null
}

export interface AutomationRun {
  id: string
  automationId: string
  at: number
  ended: number | null
  why: string
  /** null while running */
  ok: boolean | null
  output: string
  /** what it used, as Claude Code reported it (none for runs from before, or without node) */
  usage?: RunUsage
  /** cut off by your Claude plan's limit: when it goes on by itself (ms) */
  limitUntil?: number
  /** the to-dos it was started for, and (once it ended) what became of each */
  tasks?: RunTask[]
  /** the AI doing the work: your own model's name (an Ollama agent), or Claude's */
  agent?: string
  /** while running: where it is ("Loading qwen3:8b into memory", "Thinking", "Running Bash"…), since when, and a detail */
  step?: string
  stepAt?: number
  detail?: string
}

export interface RunTask {
  ref: string
  text: string
  /** after the run: done, question, dropped, working, ready… (null while running, or gone) */
  status?: string | null
  /** who has it (claimed or finished it) */
  by?: string | null
  /** the model you chose for it, and the one an AI suggested (see modelFor) */
  model?: AiModel | null
  pick?: AiModel | null
}

/** What one run used (Claude Code's result message). */
export interface RunUsage {
  model: string | null
  turns: number | null
  input: number
  output: number
  /** read from the prompt cache (much cheaper, and counts far less towards the limits) */
  cacheRead: number
  cacheWrite: number
  /** what it would cost on the API (a plan doesn't charge it, but it's the best measure of size) */
  costUsd: number | null
}

export type ClaudeModel = '' | 'fable' | 'opus' | 'sonnet' | 'haiku'
export const CLAUDE_MODELS: ClaudeModel[] = ['', 'fable', 'opus', 'sonnet', 'haiku']
export type Effort = '' | 'low' | 'medium' | 'high' | 'xhigh' | 'max'
export const EFFORTS: Effort[] = ['', 'low', 'medium', 'high', 'xhigh', 'max']

const SETTING = 'automations'
const RUNS = 'automationRuns'
/**
 * A run that's going: its to-dos and the snapshot taken before it, by automation. They're kept (not only in memory)
 * so a run Nodaro picks up after restarting (an update, say) still knows them, and still commits its work.
 */
const PENDING = 'automationPending'
interface PendingRun {
  at: number
  /** the run's id, also in its folder on its computer (none: started before ids were kept) */
  id?: string
  tasks: { ref: string; text: string }[]
  /** the Claude model it runs on, when its to-do has one of its own */
  model?: ClaudeModel
  /** a planning session: its note and the to-dos it's for (counted once it's written) */
  plan?: PlanRecord
  /** null: none could be taken (its project's commits are off, or git couldn't be read) */
  before: SavedSnapshot | null
  /** the same for the project's other repositories, by their id (none: it had none, or a run from before they existed) */
  repos?: Record<string, SavedSnapshot>
}
/** snapshots of a project's other repositories, by their id */
type RepoSnapshots = Map<string, Snapshot>
const loadRepos = (o: PendingRun['repos'] | null): RepoSnapshots =>
  new Map(Object.entries(o ?? {}).flatMap(([id, v]) => {
    const s = loadSnapshot(v)
    return s ? [[id, s] as [string, Snapshot]] : []
  }))
/** the server's limits, and those of the project's other computers by machine id */
const LIMITS = 'claudeLimits'
const MACHINE_LIMITS = 'claudeLimitsOn'
/** the line the run script ends with: what the run used, for the server (not shown) */
const USAGE_MARK = '@@usage '
/** the run script's stderr lines saying where it is ("step|detail"), for the server (not shown) */
const STATE_MARK = '@@state '
/** in a run's output: it was still going from before the server restarted, and was followed to its end */
export const ADOPTED = '↻ This run was still going from before Nodaro restarted: picked up where it was.'
/** looking for such a run (Automations.pickUp) found none */
const NOTHING_TO_ADOPT = '@@nothing-to-pick-up'
/** in a run's output: the connection to its computer dropped meanwhile */
export const REJOINED = '↻ The connection dropped while this ran: Nodaro reconnected and followed it to its end.'
/** a run whose computer can't be reached: looked for again after these waits, then every minute… */
const REJOIN_WAITS = [2_000, 5_000, 10_000, 20_000, 40_000, 60_000]
/** …for this long; then it's given up on (while it's waited for, it holds back a server update) */
const REJOIN_FOR = 24 * 60 * 60_000
const MAX_RUNS = 60
const MAX_OUTPUT = 12_000
const RUN_TIMEOUT = 30 * 60_000
const MIN_EVERY = 5
/** Claude runs at once, at most (the rest start at a later look) */
const MAX_RUNNING = 2

/**
 * One to-do per Claude session: later to-dos in a long session start with all the earlier ones' context (130k+ tokens)
 * and pay for it at every step; a fresh session costs ~25k. When it ends, the next run starts for the next to-do.
 */
export const DEFAULT_PROMPT =
  'Work on one to-do marked Ready for AI in this project’s Nodaro notes: claim_task the one named below (or else the first list_tasks gives), do it, and complete_task (or ask_user if it needs my decision). Then stop: a new session starts for the next one. If nothing is ready, stop.'

/** The default prompt before one to-do per session: saved automations still using it get the new one. */
/** A saved prompt as it should be now: the app's old name (Reconnotes) becomes Nodaro, and an old default becomes the new one. */
function upgradePrompt(prompt: string): string {
  const p = prompt.replace(/Reconnotes|ReconNotes/g, 'Nodaro').replace(/mcp__reconnotes__/g, 'mcp__nodaro__')
  return OLD_DEFAULT_PROMPTS.includes(p) ? DEFAULT_PROMPT : p
}

const OLD_DEFAULT_PROMPTS = [
  'Work on the to-dos marked Ready for AI in this project’s Nodaro notes: list_tasks, then for each one claim_task, do it, and complete_task (or ask_user if it needs my decision). If nothing is ready, stop.',
]

/** Said to a run that is to have its changes reviewed: complete_task is what the commit waits for, so it comes before that. */
export const REVIEW_NOTE =
  '\n\nBefore complete_task, if you changed any files, have the changes reviewed: start one subagent (the Agent tool, general-purpose, not in the background), with fresh eyes. Tell it what the to-do asks for and which files you changed, and to read the changes (git diff, and new files in full) and the code around them, looking for bugs, broken existing behaviour, security problems and parts of the to-do that were missed. It reports only real problems, each with its file and line, and changes nothing. Check each one yourself, fix those that hold, and run the tests again if you can. End your complete_task summary with what the review found, in a few words. One review is enough: don\'t review the fixes again.'

/** Said to the second try of a to-do that a smaller model didn't finish. */
export const RETRY_NOTE =
  '\n\nAn earlier session on a smaller model started this to-do and didn’t finish it. Its changes may still be in the files: look at git status and git diff first, keep what is right and correct or undo the rest.'

/** Claude is told which to-do its run is for, so it takes that one (not another the run didn't mark as started). */
export function claudeStep(prompt: string, tasks: RunTask[], commits = false): string {
  const t = tasks[0]
  if (!t || !aboutTodos(prompt)) return ''
  return `\n\nThis run is for to-do "${t.ref}": ${t.text.replace(/\s+/g, ' ').slice(0, 200)}${commits ? COMMITS_NOTE : ''}`
}

/**
 * Its prompt is about the to-dos (like DEFAULT_PROMPT): on a timer it only starts when some are Ready for AI.
 * Looking costs nothing (the server reads the notes itself); starting Claude to find nothing costs tokens.
 */
export const aboutTodos = (prompt: string) => /\b(list_tasks|claim_task|complete_task)\b|ready for ai/i.test(prompt)

export class AutomationError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message)
  }
}

/** running commands on the project's other computers (mcp.ts run_on_computer) is for runs allowed to run commands at all */
const NO_COMMANDS = "--disallowedTools 'mcp__nodaro__run_on_computer' 'mcp__reconnotes__run_on_computer'"

/** The claude command for a prompt and what it may do without asking (headless: anything not allowed is refused). */
export function claudeCommand(prompt: string, permission: Permission, engine: Engine | null = null, model: ClaudeModel = '', more: { effort?: Effort; fallback?: ClaudeModel; dirs?: string[] } = {}): string {
  const may =
    permission === 'all'
      ? '--dangerously-skip-permissions'
      : permission === 'edit'
        ? `--permission-mode acceptEdits --allowedTools 'mcp__nodaro' 'mcp__reconnotes' ${NO_COMMANDS}`
        : `--allowedTools 'mcp__nodaro' 'mcp__reconnotes' ${NO_COMMANDS}`
  // the project's other repositories (last: it takes every word up to the next option)
  const flags = more.dirs?.length ? `${may} --add-dir ${more.dirs.map(sh).join(' ')}` : may
  if (engine) return `${engineEnv(engine)}claude --model ${sh(engine.model)} -p ${sh(prompt)} ${flags}`
  const fallback = more.fallback && more.fallback !== model ? `--fallback-model ${sh(more.fallback)} ` : ''
  return `claude ${model ? `--model ${sh(model)} ` : ''}${more.effort ? `--effort ${sh(more.effort)} ` : ''}${fallback}-p ${sh(prompt)} ${flags}`
}

/** The terminal tab an automation runs in (its tmux session's label in the project). */
export const sessionLabel = (name: string) =>
  `auto-${name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 30)}`.replace(/-$/, '')

/**
 * Claude Code's steps as it goes (its stream-json, with --include-partial-messages), readable: what it
 * says, the tools it uses, how it ended. Each line goes to the terminal and to the run's output file
 * (argv[3]). While the model is busy, a live line at the bottom (terminal only, redrawn every second)
 * says what it's doing and for how long – waiting for its first word, thinking, writing, a tool
 * running – so a slow local model never looks stuck. Where it is goes to a state file (argv[4]),
 * "step|detail", which the server reads for the app's "AI working" signs.
 */
export const FORMATTER = `const fs = require('fs')
const [usageFile, outFile, stateFile, pidFile] = process.argv.slice(2)
const rl = require('readline').createInterface({ input: process.stdin })
const tty = process.stdout.isTTY
const seen = {}
const k = (n) => (n >= 10000 ? Math.round(n / 1000) + 'k' : String(n || 0))
const short = (v, n = 160) => { let s = typeof v === 'string' ? v : JSON.stringify(v); s = String(s).replace(/\\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n) + '…' : s }
const tool = (n) => String(n).replace(/^mcp__(nodaro|reconnotes)__/, 'nodaro: ')
let model = 'the model', step = '', detail = '', since = Date.now(), last = Date.now(), chars = 0, liveOn = false, wrote = 0, finished = false, stopped = false
// how long it may say nothing at all before it counts as stuck (shorter once its to-do is finished)
const QUIET = 10 * 60000, QUIET_AFTER = 3 * 60000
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
// stuck (the model stopped answering): Claude Code is stopped, so the run ends instead of waiting for its time limit
const stuck = () => {
  if (stopped || !pidFile || step === 'Finished' || Date.now() - last < (finished ? QUIET_AFTER : QUIET)) return
  let pid = 0
  try { pid = Number(fs.readFileSync(pidFile, 'utf8')) } catch {}
  if (!pid) return
  stopped = true
  say('\\n' + (finished ? '✓ Its to-do is finished, but ' + model + ' then said nothing for ' + secs(last) + ', so it was stopped here.' : '✗ ' + model + ' said nothing for ' + secs(last) + ', so it was stopped: it seems stuck. Try again, or choose a bigger model.'))
  if (finished && stateFile) try { fs.writeFileSync(require('path').join(require('path').dirname(stateFile), 'done-stopped'), '1') } catch {}
  try { process.kill(pid, 'SIGTERM') } catch {}
}
const tick = setInterval(() => { live(); stuck(); if (stateFile && step) { wrote = 0; state(step, detail) } }, 1000)
const waiting = (after) => state('Waiting for ' + model + (after ? ' (after ' + after + ')' : '’s first word'), after ? '' : 'it reads Claude Code’s instructions first')
rl.on('line', (l) => {
  last = Date.now()
  let m
  try { m = JSON.parse(l) } catch { if (l.trim()) say(l); return }
  if (m.type === 'system' && m.subtype === 'init') {
    if (m.model) model = m.model
    say('Claude Code ' + (m.claude_code_version || '') + (m.model ? ' · ' + m.model : ''))
    waiting()
  } else if (m.type === 'stream_event' && m.event) {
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
      else if (c.type === 'tool_use') { const i = c.input || {}; say('→ ' + tool(c.name) + ' ' + short(i.command || i.file_path || i.path || i.pattern || i.query || i.task || i)); state('Running ' + tool(c.name)) }
    }
  } else if (m.type === 'user') {
    let name = step.startsWith('Running ') ? step.slice(8) : ''
    for (const c of (m.message && m.message.content) || []) {
      if (c.type === 'tool_result' && !c.is_error && /^nodaro: (complete_task|ask_user|drop_task)$/.test(name)) finished = true
      if (c.type === 'tool_result' && c.is_error) say('  ✗ ' + short(Array.isArray(c.content) ? c.content.map((x) => x.text || '').join(' ') : c.content, 300))
    }
    waiting(name || 'a tool')
  } else if (m.type === 'rate_limit_event' && m.rate_limit_info) seen.limits = m.rate_limit_info
  else if (m.type === 'result') {
    const u = m.usage || {}
    seen.usage = { model: Object.keys(m.modelUsage || {}).join(', ') || null, turns: m.num_turns ?? null, input: u.input_tokens || 0, output: u.output_tokens || 0, cacheRead: u.cache_read_input_tokens || 0, cacheWrite: u.cache_creation_input_tokens || 0, costUsd: typeof m.total_cost_usd === 'number' ? m.total_cost_usd : null }
    if (m.usage) say('\\nUsed: ' + k(seen.usage.input + seen.usage.cacheWrite) + ' tokens in (+' + k(seen.usage.cacheRead) + ' from the cache), ' + k(seen.usage.output) + ' out' + (seen.usage.turns ? ', ' + seen.usage.turns + ' turns' : ''))
    say('\\n' + (m.is_error ? '✗ ' : '✓ ') + (m.result || m.subtype || ''))
    wrote = 0
    state('Finished')
  }
})
rl.on('close', () => { clearInterval(tick); clear(); if (usageFile && (seen.usage || seen.limits)) fs.writeFileSync(usageFile, JSON.stringify(seen)) })
`

/**
 * The shell script that runs an automation: in the project's folder, in a tmux session of its own
 * (killed and made afresh each run; it stays open afterwards to read), waiting for it to end. Claude
 * Code's steps are shown as they happen where node is there to format them. Without tmux: just run.
 * Prints what it showed; exits as Claude did.
 * Its folder (output, exit code, id) stays until the next run, so one that ended while the connection was down can still
 * be read: with adoptOnly, a run whose id is in `wanted` is picked up also when it has ended ('' is one without an id).
 */
export function runScript(o: { dir: string; command: string; session: string; pull: boolean; title: string; preload?: { url: string; model: string }; adoptOnly?: boolean; id?: string; wanted?: string[]; repos?: string[] }): string {
  const pre = o.preload
  const inner = [
    'd="$1"',
    `st() { printf '%s' "$1" > "$d/state"; }`,
    `cd ${sh(o.dir)} || exit 3`,
    `echo ${sh(`▶ ${o.title}`)} | tee -a "$d/out"`,
    // (each in a subshell: Claude starts in the main folder whatever happens in the others)
    o.pull
      ? [o.dir, ...(o.repos ?? [])]
          .map((dir, i) => {
            const name = i ? ` in ${path.posix.basename(dir)}` : ''
            return `( cd ${sh(dir)} 2>/dev/null || exit 0; if git rev-parse --abbrev-ref '@{u}' >/dev/null 2>&1; then st ${sh(`Getting the latest from git${name}`)}; if ${PULL} | tail -n 3 | tee -a "$d/out"; [ "\${PIPESTATUS[0]}" = 0 ]; then :; else echo ${sh(`⚠ Couldn’t get the latest from git${name} (changes here?): working on what’s here.`)} | tee -a "$d/out"; fi; fi )`
          })
          .join('\n')
      : '',
    // your own model: loaded into the GPU first, saying so (after a while unused that's the long wait)
    pre
      ? [
          `if command -v curl >/dev/null 2>&1; then`,
          `  st ${sh(`Loading ${pre.model} into memory`)}`,
          `  echo ${sh(`⏳ Loading ${pre.model} into memory on Ollama (after a while unused this can take a minute)…`)} | tee -a "$d/out"`,
          '  t0=$(date +%s)',
          `  if curl -fsS -m 600 -o /dev/null -H 'Content-Type: application/json' -d ${sh(JSON.stringify({ model: pre.model }))} ${sh(`${pre.url.replace(/\/+$/, '')}/api/generate`)}; then echo "✓ Loaded in $(( $(date +%s) - t0 )) s" | tee -a "$d/out"; else echo ${sh(`⚠ Couldn’t load ${pre.model} ahead of time: Claude Code tries anyway.`)} | tee -a "$d/out"; fi`,
          'fi',
        ].join('\n')
      : '',
    `st 'Starting Claude Code'`,
    'if command -v node >/dev/null 2>&1; then',
    // (in the background with its pid kept, so the formatter can stop it when the model is stuck)
    `  { ${o.command} --output-format stream-json --verbose --include-partial-messages </dev/null 2>&1 & echo $! > "$d/pid"; wait $!; } | node "$d/fmt.js" "$d/usage.json" "$d/out" "$d/state" "$d/pid"; code=\${PIPESTATUS[0]}`,
    // stopped after its to-do was finished: that's a success
    `  [ -f "$d/done-stopped" ] && code=0`,
    'else',
    `  ${o.command} </dev/null 2>&1 | tee -a "$d/out"; code=\${PIPESTATUS[0]}`,
    'fi',
    `st 'Finished'`,
    'echo "$code" > "$d/code"',
    `[ "$2" = tmux ] && { echo; echo '— Finished (it ran by itself). This tab stays open to read: close it when you’re done.'; exec "\${SHELL:-bash}" -l; }`,
    'exit 0',
  ]
    .filter(Boolean)
    .join('\n')
  const s = sh(o.session)
  const exact = sh(`=${o.session}`)
  // where it is, for the server (stderr, as it changes): see Automations.run
  const report = `n=$(cat "$d/state" 2>/dev/null); [ "$n" != "$last" ] && { printf '${STATE_MARK}%s\\n' "$n" >&2; last=$n; }`
  return [
    `cd ${sh(o.dir)} || { echo ${sh(`${o.dir} doesn’t exist any more.`)} >&2; exit 3; }`,
    `command -v claude >/dev/null || { echo 'Claude Code isn’t installed for this user.' >&2; exit 127; }`,
    'd=$(mktemp -d) || exit 1',
    ...(o.id ? [`echo ${sh(o.id)} > "$d/id"`] : []),
    `log=${runLog(o.session)}; mkdir -p "$(dirname "$log")"`,
    ...(o.adoptOnly && o.wanted?.length
      ? [`mine() { [ -n "$old" ] && [ -f "$old/run.sh" ] && case "$(cat "$old/id" 2>/dev/null)" in ${o.wanted.map(sh).join('|')}) true;; *) false;; esac; }`]
      : ['mine() { false; }']),
    'last=',
    `printf '%s' ${sh(inner)} > "$d/run.sh"`,
    `printf '%s' ${sh(FORMATTER)} > "$d/fmt.js"`,
    // A run still going from before the server restarted (the server forgot it, Claude didn't stop): it's picked up and
    // followed to its end, never killed and started over. With adoptOnly, nothing new is started when there's none.
    'if command -v tmux >/dev/null 2>&1; then',
    `  old=$(tmux show-environment -t ${exact} RN_RUN 2>/dev/null | sed -n 's/^RN_RUN=//p')`,
    '  [ -n "$old" ] || old=$(cat "$log.run" 2>/dev/null)',
    `  if mine || { [ -n "$old" ] && [ -f "$old/run.sh" ] && [ ! -f "$old/code" ] && tmux has-session -t ${exact} 2>/dev/null; }; then`,
    `    rm -rf "$d"; d=$old; echo ${sh(ADOPTED)}`,
    ...(o.adoptOnly
      ? [`  else rm -rf "$d"; echo ${sh(NOTHING_TO_ADOPT)}; exit 0`]
      : [
          '  else',
          `    tmux kill-session -t ${exact} 2>/dev/null`,
          '    [ -n "$old" ] && [ -f "$old/run.sh" ] && rm -rf "$old"',
          '    echo "$d" > "$log.run"',
          `    tmux new-session -d -s ${s} -c ${sh(o.dir)} -x 200 -y 50 "bash $d/run.sh $d tmux"`,
          `    tmux set-environment -t ${exact} RN_RUN "$d" 2>/dev/null`,
          // scrolling scrolls its history (see Projects.terminalCommand)
          `    tmux set-option -q -t ${exact} mouse on 2>/dev/null`,
        ]),
    '  fi',
    `  while [ -d "$d" ] && [ ! -f "$d/code" ] && tmux has-session -t ${exact} 2>/dev/null; do ${report}; sleep 2; done`,
    'else',
    // no tmux (a Mac has none until `brew install tmux`): what it shows goes to a log its terminal tab follows (see Projects.terminalCommand)
    '  old=$(cat "$log.run" 2>/dev/null); pid=$(cat "$log.pid" 2>/dev/null)',
    '  if mine || { [ -n "$old" ] && [ -f "$old/run.sh" ] && [ ! -f "$old/code" ] && [ ! -f "$log.done" ] && [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null; }; then',
    `    rm -rf "$d"; d=$old; echo ${sh(ADOPTED)}`,
    ...(o.adoptOnly
      ? [`  else rm -rf "$d"; echo ${sh(NOTHING_TO_ADOPT)}; exit 0`]
      : ['  else', '    [ -n "$old" ] && [ -f "$old/run.sh" ] && rm -rf "$old"', '    rm -f "$log.done"; : > "$log"', '    bash "$d/run.sh" "$d" >"$log" 2>&1 & pid=$!', '    echo "$d" > "$log.run"; echo "$pid" > "$log.pid"']),
    '  fi',
    `  while [ -d "$d" ] && [ ! -f "$d/code" ] && kill -0 "$pid" 2>/dev/null; do ${report}; sleep 2; done`,
    '  touch "$log.done"',
    'fi',
    // (followed twice for a moment, by a Nodaro from before folders were kept: the other one took it away)
    `[ -d "$d" ] || { echo ${sh(NOTHING_TO_ADOPT)}; exit 0; }`,
    'cat "$d/out" 2>/dev/null',
    `[ -f "$d/usage.json" ] && printf '\\n${USAGE_MARK}%s\\n' "$(tr -d '\\n' < "$d/usage.json")"`,
    `[ -f "$d/code" ] || echo 'It was stopped before it finished (its terminal was closed).'`,
    'c=$(cat "$d/code" 2>/dev/null || echo 1); exit "$c"',
  ].join('\n')
}

/** A project's AI work, for its badges in the app: to-dos waiting (Ready for AI), being worked on, and automations running. */
/** A run as the Jobs tab shows it. */
export interface JobRun {
  id: string
  automation: string
  projectId: string
  at: number
  ended: number | null
  ok: boolean | null
  why: string
  agent: string | null
  tasks: { ref: string; text: string; status: string | null }[]
  outcome: string | null
  /** cut off by the plan's limit: when it goes on by itself */
  limitUntil?: number
}

/** The lines Nodaro adds at the end of a run's output that say what came of it (🔀 commit, ⚠ problems), or its last line. */
export function outcomeOf(output: string): string | null {
  const lines = output.split('\n').map((l) => l.trim()).filter(Boolean)
  const marked = lines.filter((l) => /^(🔀|⚠)/.test(l)).slice(-3)
  const out = marked.length ? marked.join(' ') : (lines.at(-1) ?? '')
  return out ? (out.length > 300 ? `${out.slice(0, 299).trimEnd()}…` : out) : null
}

export interface ProjectWork {
  projectId: string
  name: string
  folderId: string | null
  ready: number
  working: number
  running: number
  /** the notes that work is in (those with a to-do waiting for AI or being worked on), the busiest first */
  notes: { id: string; title: string; ready: number; working: number }[]
}

export class Automations {
  private running = new Map<string, AutomationRun>()
  /** to-dos each project's automations were already started for */
  private seen = new Map<string, Set<string>>()
  private timer: NodeJS.Timeout | null = null
  /** runs whose computer can't be reached now, by automation: call it to look again at once */
  private rejoining = new Map<string, () => void>()
  /** when Claude's limits may be asked for again for low-priority to-dos, by computer (lookForSpare) */
  private nextLook = new Map<string, number>()
  /** Nodaro is closing: runs cut off by that aren't over (the next start picks them up) */
  private stopped = false

  constructor(
    private ctx: {
      store: Store
      sync: SyncEngine
      keys: AgentKeys
      ssh: UserSsh
      projects: Projects
      notifier: Notifier
      /** is the terminal (its user) set up? */
      ready: () => boolean
      /** your own AI agents Claude Code can run on */
      engines?: () => Engine[]
      /** an automation started or finished (the jobs list shows what's running) */
      onChange?: () => void
      /** a run found Claude not signed in there ("server" or a machine's id): the Workspace says so at once */
      signedOut?: (where: string) => void
      /** commits what a run changed once its to-do is done (autoCommit.ts); none: never */
      commits?: AutoCommit
      /** your model with room for Claude Code's instructions (tests replace it) */
      engineContext?: (e: Engine) => Promise<{ engine: Engine; note: string | null }>
      /** a server update is about to restart Nodaro (autoUpdate.ts holding()): start no new runs */
      held?: () => boolean
      /** makes a plan's note (aiPlans.ts; tests replace it) */
      makePlan?: typeof makePlanNote
      /** is a plan written, once its session ended? (tests replace it) */
      keepPlan?: typeof keepPlanNote
      /** how long to wait before looking for a lost run again, by try (tests make it short) */
      rejoinWait?: (tries: number) => number
    },
  ) {}

  /** where a project's runs happen: its machine, or the server */
  private sshOf(p: { machineId?: string | null }): UserSsh {
    return this.ctx.projects.sshOf?.(p) ?? this.ctx.ssh
  }

  start() {
    if (!this.timer) setTimeout(() => void this.pickUp().catch((e) => log.warn(`automations: ${(e as Error).message}`)), 5_000).unref?.()
    this.timer ??= setInterval(() => void this.tick().catch((e) => log.warn(`automations: ${(e as Error).message}`)), 60_000)
    this.timer.unref?.()
  }

  stop() {
    this.stopped = true
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    for (const wake of this.rejoining.values()) wake()
  }

  list(projectId?: string): (Automation & { running: boolean; session: string; todosGoTo: string | null; limitUntil: number | null })[] {
    const all = (this.ctx.store.getSetting<Automation[]>(SETTING) ?? []).map((a) => ({ ...a, pull: a.pull ?? false, prompt: upgradePrompt(a.prompt) }))
    const takers = new Map<string, Automation>()
    for (const a of all) if (!takers.has(a.projectId) && this.takesTodos(a)) takers.set(a.projectId, a)
    // (made before "pull" existed: as it was)
    return all
      .filter((a) => !projectId || a.projectId === projectId)
      .map((a) => {
        const taker = takers.get(a.projectId)
        return { ...a, running: this.running.has(a.id), session: sessionLabel(a.name), todosGoTo: a.onReady && taker && taker.id !== a.id ? taker.name : null, limitUntil: this.limitUntil(a) }
      })
  }

  /** Switched on, starts on Ready for AI, and can run (its AI agent is there). */
  private takesTodos(a: Automation): boolean {
    return a.enabled && a.onReady && !this.agentGone(a)
  }

  private agentGone(a: Automation): boolean {
    return Boolean(a.engine && a.engine !== 'claude' && !this.ctx.engines?.().some((e) => e.id === a.engine))
  }

  private save(list: Automation[]) {
    this.ctx.store.setSetting(
      SETTING,
      list.map(({ running: _r, session: _s, todosGoTo: _t, limitUntil: _l, ...a }: Automation & { running?: boolean; session?: string; todosGoTo?: string | null; limitUntil?: number | null }) => a),
    )
  }

  get(id: string): Automation {
    const a = this.list().find((x) => x.id === id)
    if (!a) throw new AutomationError(404, 'No such automation.')
    return a
  }

  runs(automationId?: string): AutomationRun[] {
    const done = this.ctx.store.getSetting<AutomationRun[]>(RUNS) ?? []
    return [...this.running.values(), ...done].filter((r) => !automationId || r.automationId === automationId)
  }

  private clean(o: Partial<Automation>, base?: Automation): Omit<Automation, 'id' | 'createdAt' | 'lastRun'> {
    const projectId = String(o.projectId ?? base?.projectId ?? '')
    this.ctx.projects.get(projectId)
    const every = o.everyMinutes === undefined ? (base?.everyMinutes ?? null) : o.everyMinutes
    const everyMinutes = every === null || every === 0 ? null : Math.max(MIN_EVERY, Math.round(Number(every)) || MIN_EVERY)
    const onReady = o.onReady ?? base?.onReady ?? true
    if (!onReady && !everyMinutes) throw new AutomationError(400, 'Say when it runs: when a to-do is marked Ready for AI, every so many minutes, or both.')
    const permission = (['notes', 'edit', 'all'] as const).includes(o.permission as Permission) ? (o.permission as Permission) : (base?.permission ?? 'edit')
    const prompt = String(o.prompt ?? base?.prompt ?? DEFAULT_PROMPT).trim().slice(0, 4000)
    if (!prompt) throw new AutomationError(400, 'Give it something to do.')
    const engine = String(o.engine ?? base?.engine ?? 'claude')
    // checked when it's chosen – never when switching off or editing something else (its agent may be gone)
    if (o.engine !== undefined && engine !== 'claude' && !this.ctx.engines?.().some((e) => e.id === engine)) throw new AutomationError(400, 'That AI agent isn’t one of yours that Claude Code can run on (an Ollama agent).')
    const pull = o.pull ?? base?.pull ?? true
    const model = (o.model ?? base?.model ?? '') as ClaudeModel
    if (!CLAUDE_MODELS.includes(model)) throw new AutomationError(400, 'Choose Fable, Opus, Sonnet or Haiku (or Claude Code’s default).')
    const fallback = (o.fallback ?? base?.fallback ?? '') as ClaudeModel
    if (!CLAUDE_MODELS.includes(fallback)) throw new AutomationError(400, 'Choose Fable, Opus, Sonnet or Haiku as the backup model (or none).')
    const effort = (o.effort ?? base?.effort ?? '') as Effort
    if (!EFFORTS.includes(effort)) throw new AutomationError(400, 'Choose low, medium, high, xhigh or max effort (or Claude Code’s default).')
    const review = (o.review ?? base?.review ?? false) === true
    const lowOnSpare = (o.lowOnSpare ?? base?.lowOnSpare ?? false) === true
    const planFirst = (o.planFirst ?? base?.planFirst ?? false) === true
    const autoModel = (o.autoModel ?? base?.autoModel ?? false) === true
    return { projectId, name: String(o.name ?? base?.name ?? '').trim().slice(0, 80) || 'Work on Ready for AI to-dos', prompt, onReady, everyMinutes, permission, engine, pull: pull === true, model, effort, fallback, review, lowOnSpare, planFirst, autoModel, enabled: o.enabled ?? base?.enabled ?? true }
  }

  create(o: Partial<Automation>): Automation {
    const a: Automation = { id: crypto.randomBytes(8).toString('hex'), createdAt: Date.now(), lastRun: null, ...this.clean(o) }
    this.save([...this.list(), a])
    // what's ready now is what it's for: picked up at the next look
    return a
  }

  update(id: string, o: Partial<Automation> & { first?: boolean }): Automation {
    const base = this.get(id)
    const { first, ...rest } = o
    const next = { ...base, ...this.clean(rest, base) }
    const others = this.list().filter((a) => a.id !== id)
    // first: it takes its project's to-dos (the first switched-on one that starts on Ready for AI does)
    this.save(first ? [next, ...others] : this.list().map((a) => (a.id === id ? next : a)))
    return next
  }

  /** Off needs no unlock (the app's Settings can switch any off); on, edits and new ones do. */
  setEnabled(id: string, enabled: boolean): Automation {
    return this.update(id, { enabled })
  }

  remove(id: string) {
    this.save(this.list().filter((a) => a.id !== id))
  }

  /** Forget a project's automations along with it. */
  removeProject(projectId: string) {
    this.save(this.list().filter((a) => a.projectId !== projectId))
  }

  /** The to-dos marked Ready for AI that the project's Claude can see (and may start: before any pause point). */
  readyTasks(projectId: string): string[] {
    return this.readyItems(projectId).map((t) => t.ref)
  }

  /**
   * The same, with each one's text, in queue order (see compareQueue). Runs take only those before the first pause
   * point; all: every one, with where the pause is (for the Jobs list).
   */
  readyItems(projectId: string): (RunTask & QueuedTask)[] {
    return beforePause(this.queued(projectId)).map(({ pause: _p, ...t }) => t)
  }

  /** Every to-do Ready for AI that the project's Claude can see and that isn't waiting for others, in queue order. */
  queued(projectId: string): (RunTask & QueuedTask & { pause: boolean })[] {
    const p = this.ctx.projects.get(projectId)
    const key = p.keyId ? this.ctx.keys.get(p.keyId) : null
    if (!key) return []
    const v = viewFor(this.ctx.sync, key)
    const out: (RunTask & { priority: Priority | null; order: number | null; at: number | null; pause: boolean; model: AiModel | null; pick: AiModel | null })[] = []
    // one that comes after unfinished to-dos isn't work yet: nothing to start for
    const graph = TaskGraph.build(this.ctx.sync)
    for (const n of v.meta.values()) {
      if (!v.canRead(n)) continue
      const doc = this.ctx.sync.getDoc(noteDocName(n.id))
      if (!doc) continue
      for (const t of findAiTasks(doc)) if ((t.status === 'ready' || t.stale) && !t.for && !graph.blocked(`${n.id}:${t.id}`)) out.push({ ref: `${n.id}:${t.id}`, text: t.text, priority: t.priority, order: t.order, at: t.at, pause: t.pause, model: t.model, pick: t.pick })
    }
    // the run is told to do them in this order
    return byPriority(out).map(({ priority, order: _o, ...t }) => ({ ...t, force: priority === 'force', low: priority === 'low' }))
  }

  /** Of these to-dos, the ones it may start now: low-priority ones wait for spare limit when it's set to (your own model has none). */
  private startable<T extends QueuedTask>(a: Automation, tasks: T[], now = Date.now()): T[] {
    if (!a.lowOnSpare || !this.onClaude(a)) return tasks
    return tasks.filter((t) => !t.low || this.spare(a, now, this.modelFor(a, t))?.state === 'now')
  }

  /**
   * The Claude model a to-do runs on: the one you chose for it, else the one the planning session chose (when the
   * automation lets it), else the automation's. Your own model (Ollama) takes them all.
   */
  modelFor(a: Pick<Automation, 'engine' | 'model' | 'autoModel' | 'planFirst'>, t?: { model?: AiModel | null; pick?: AiModel | null }): ClaudeModel {
    if (!this.onClaude(a)) return a.model ?? ''
    return t?.model ?? (a.autoModel && a.planFirst ? t?.pick : null) ?? a.model ?? ''
  }

  /** Of these to-dos, those whose model isn't held back by your Claude plan's limit (one model can have a limit of its own). */
  private unblocked<T extends QueuedTask>(a: Automation, tasks: T[], now: number): T[] {
    return tasks.filter((t) => this.limitUntil({ ...a, model: this.modelFor(a, t) }, now) === null)
  }

  private onClaude(a: Pick<Automation, 'engine'>): boolean {
    return !a.engine || a.engine === 'claude'
  }

  /** Is there spare limit for its low-priority to-dos? Null: it doesn't wait for that. */
  private spare(a: Automation, now: number, model: ClaudeModel = a.model ?? ''): ReturnType<typeof spareLimit> | null {
    if (!a.lowOnSpare || !this.onClaude(a)) return null
    return spareLimit(this.limits(this.ctx.projects.get(a.projectId).machineId ?? null), model, now)
  }

  /**
   * Low-priority to-dos wait, and what's known of the limits is too old to say if there's room: ask Claude Code (one
   * word, see checkLimits), in the background; a later look starts them. Not more than every 10 minutes, or 30 after it failed.
   */
  private lookForSpare(projectId: string, now: number) {
    const where = this.ctx.projects.get(projectId).machineId ?? 'server'
    if (now < (this.nextLook.get(where) ?? 0)) return
    this.nextLook.set(where, now + 10 * 60_000)
    void this.checkLimits(projectId).catch((e: Error) => {
      this.nextLook.set(where, now + 30 * 60_000)
      log.warn(`automations: couldn’t look at Claude’s limits for low-priority to-dos: ${e.message}`)
    })
  }

  /** The project's low-priority to-dos waiting for spare limit, and from when they may start (null: not known yet). */
  private spareWait(projectId: string, now = Date.now()): { count: number; from: number | null } | null {
    const a = this.list(projectId).find((x) => this.takesTodos(x) && !x.todosGoTo)
    if (!a) return null
    const ready = this.readyItems(projectId)
    const may = this.startable(a, ready, now)
    const waiting = ready.filter((t) => !may.includes(t))
    return waiting.length ? { count: waiting.length, from: this.spare(a, now, this.modelFor(a, waiting[0]))?.from ?? null } : null
  }

  /** to-dos tried once more on a stronger model (tryStronger), with the project's git from before the first try (null: that second try has started) */
  private retries = new Map<string, { before: Snapshot | null; repos: RepoSnapshots } | null>()

  private workCache: { at: number; v: ProjectWork[] } | null = null

  /**
   * Per project: its to-dos waiting for AI (Ready for AI and free to start, as a run would take them) and those an AI
   * is working on now (an automation, or a Claude session you started). For the app's project badges; looked at most
   * every 5 s, as the jobs list (which carries it) is sent often.
   */
  projectWork(): ProjectWork[] {
    const runs = (id: string) => this.list().filter((a) => a.running && a.projectId === id).length
    if (this.workCache && Date.now() - this.workCache.at < 5_000) return this.workCache.v.map((w) => ({ ...w, running: runs(w.projectId) }))
    const v: ProjectWork[] = []
    let graph: TaskGraph | null = null
    for (const p of this.ctx.projects.list()) {
      const key = p.keyId ? this.ctx.keys.get(p.keyId) : null
      if (!key) continue
      try {
        const view = viewFor(this.ctx.sync, key)
        graph ??= TaskGraph.build(this.ctx.sync)
        let ready = 0
        let working = 0
        const notes: ProjectWork['notes'] = []
        for (const n of view.meta.values()) {
          if (!view.canRead(n)) continue
          const doc = this.ctx.sync.getDoc(noteDocName(n.id))
          if (!doc) continue
          const here = { id: n.id, title: n.title || 'New Note', ready: 0, working: 0 }
          for (const t of findAiTasks(doc)) {
            if (t.for) continue
            if (t.status === 'working' && !t.stale) here.working++
            else if ((t.status === 'ready' || t.stale) && !graph.blocked(`${n.id}:${t.id}`)) here.ready++
          }
          ready += here.ready
          working += here.working
          if (here.ready || here.working) notes.push(here)
        }
        notes.sort((a, b) => b.working - a.working || b.ready - a.ready)
        v.push({ projectId: p.id, name: p.name, folderId: p.folderId, ready, working, running: 0, notes })
      } catch {
        // a project whose key or folder is gone: nothing to show
      }
    }
    this.workCache = { at: Date.now(), v }
    return v.map((w) => ({ ...w, running: runs(w.projectId) }))
  }

  /** A timed run about the to-dos with none Ready for AI: it isn't started (no tokens spent on "nothing is ready"). */
  private nothingToDo(a: Automation, now: number): boolean {
    if (!aboutTodos(a.prompt)) return false
    try {
      return this.unblocked(a, this.startable(a, this.readyItems(a.projectId), now), now).length === 0
    } catch {
      return true
    }
  }

  /**
   * Every minute (or now, when asked from a to-do's menu): start what's due. Returns the names of the automations started.
   * again: you asked for it (Start now): to-dos still Ready for AI start a run even if one was started for them already
   * (that run failed, or ended without getting to them; else they'd never start again), also while Claude's limit is reached.
   */
  async tick(now = Date.now(), again = false): Promise<string[]> {
    const started: string[] = []
    if (!this.ctx.ready()) return started
    // they'd be cut short by the restart: they start once the server is back (the to-dos stay Ready for AI)
    if (this.ctx.held?.()) return started
    if (again) this.seen.clear()
    const all = this.list()
    // a project's to-dos go to one automation: the first that can take them (see the top)
    const handled = new Set<string>()
    for (const a of all) {
      if (!a.enabled || this.agentGone(a)) continue
      // Claude's limit is reached: it (and its project's to-dos) wait for the reset, then start by themselves. Nothing is
      // sent to Claude to find out; you can still start it yourself
      // (a to-do with a model of its own goes by that model's limits, below)
      const held = !again && this.limitUntil(a, now) !== null
      if (held && !a.onReady) continue
      let why: string | null = null
      let fresh: (RunTask & QueuedTask)[] = []
      let plan: RunTask[] | null = null
      if (a.onReady && !handled.has(a.projectId)) {
        handled.add(a.projectId)
        try {
          const ready = this.readyItems(a.projectId)
          const seen = this.seen.get(a.projectId) ?? new Set<string>()
          fresh = ready.filter((t) => !seen.has(t.ref))
          // forget what's no longer ready, so marking it again starts a run again
          this.seen.set(a.projectId, new Set(ready.filter((t) => seen.has(t.ref)).map((t) => t.ref)))
          // one of the project's to-do automations is at work: it may take these too, else they start a run once it ends
          if (all.some((x) => x.projectId === a.projectId && x.onReady && x.running)) fresh = []
          // low priority: only on spare limit (Start now starts them anyway)
          if (!again) {
            const may = this.startable(a, fresh, now)
            if (fresh.some((t) => !may.includes(t) && this.spare(a, now, this.modelFor(a, t))?.state === 'look')) this.lookForSpare(a.projectId, now)
            fresh = may
          }
          // plan first: the new ones wait a few minutes for more, then are planned together before the first of them starts
          // (they aren't marked seen, so they start after). Those a plan covers already go on meanwhile
          const step = a.planFirst && aboutTodos(a.prompt) ? planStep(fresh, this.plans(a.id), again ? null : now) : null
          if (step?.wait.length) fresh = fresh.filter((t) => !step.wait.includes(t))
          // the planning session runs on the automation's own model: held back, what it would plan waits too
          if (held && step?.plan.length) fresh = fresh.filter((t) => !step.plan.includes(t))
          if (!again) fresh = this.unblocked(a, fresh, now)
          if (fresh.length) why = `${fresh.length} to-do${fresh.length > 1 ? 's' : ''} marked Ready for AI`
          if (step?.plan.length && !held) {
            plan = step.plan
            why = `planning ${plan.length} to-dos before starting them`
          }
        } catch (e) {
          // its project is gone, say: the others still run
          log.warn(`automation “${a.name}”: ${(e as Error).message}`)
          continue
        }
      }
      if (this.running.has(a.id)) continue
      if (!why && !held && a.everyMinutes && (!a.lastRun || now - a.lastRun >= a.everyMinutes * 60_000) && !this.nothingToDo(a, now)) {
        why = `every ${a.everyMinutes} minutes`
        // the first one has a model of its own: this run is for that one
        const first = aboutTodos(a.prompt) ? this.unblocked(a, this.startable(a, this.readyItems(a.projectId), now), now)[0] : undefined
        fresh = first && this.modelFor(a, first) !== (a.model ?? '') ? [first] : []
      }
      // busy: it waits for a later look (its to-dos aren't marked seen, so they still start it)
      // (one waiting for its computer to answer takes no place)
      if (why && this.running.size - this.rejoining.size >= MAX_RUNNING) continue
      if (why && plan) {
        void this.run(a.id, why, [], { plan }).catch((e: Error) => log.warn(`automation “${a.name}”: ${e.message}`))
        started.push(a.name)
        continue
      }
      // one to-do per run: the others start a fresh run each once it ends (not marked seen, so they still start it)
      if (why && fresh.length) fresh = fresh.slice(0, 1)
      if (why && fresh.length) this.seen.set(a.projectId, new Set([...(this.seen.get(a.projectId) ?? []), ...fresh.map((t) => t.ref)]))
      if (why) {
        void this.run(a.id, why, fresh).catch((e: Error) => log.warn(`automation “${a.name}”: ${e.message}`))
        started.push(a.name)
      }
    }
    return started
  }

  /**
   * Your own model answered but didn't tick its to-do (no complete_task): with one to-do in the run, its
   * final answer goes under it, so the pill changes and you see the answer in the note. With more, which
   * answer is for which can't be told: the run says which were left.
   */
  private async finishForIt(a: Automation, run: AutomationRun, model: string) {
    const p = this.ctx.projects.get(a.projectId)
    const key = p.keyId ? this.ctx.keys.get(p.keyId) : null
    // never claimed, or claimed by it (the project's key) and left
    const left = (run.tasks ?? []).filter((t) => t.status === 'ready' || (t.status === 'working' && !!key && (t.by === key.name || t.by === `${run.agent} – ${p.name}`)))
    if (!left.length) return
    const answer = finalAnswer(run.output)
    if (left.length === 1 && answer && key) {
      const t = left[0]
      const { noteId, aiId } = currentRef(this.ctx.sync, t.ref)
      const note = this.ctx.sync.getDoc(noteDocName(noteId)) ? (viewFor(this.ctx.sync, key).meta.get(noteId) ?? null) : null
      if (note) {
        try {
          await writeOutcome({ store: this.ctx.store, sync: this.ctx.sync, notifier: this.ctx.notifier }, note, aiId, {
            status: 'done',
            words: `${answer.slice(0, 1500)}\n\n(${a.name} answered this in its run but didn’t mark it done itself, so Nodaro put its answer here.)`,
            by: `${run.agent ?? model} – ${p.name}`,
            key: key.id,
            guard: (x) => {
              if (!(x.status === 'ready' || x.stale || (x.status === 'working' && x.key === key.id))) throw new Error('taken')
            },
          })
          Object.assign(t, this.taskState(t.ref))
          run.output += `\n\n⚠ ${model} didn’t mark its to-do done, so its answer was put under it.`
          return
        } catch {
          // someone else took it meanwhile: leave it
        }
      }
    }
    run.output += `\n\n⚠ ${model} didn’t claim or finish ${left.length === 1 ? 'its to-do' : `${left.length} of its to-dos`}, so ${left.length === 1 ? 'it is' : 'they are'} still Ready for AI.`
  }

  /** The automation's plans (aiPlans.ts), newest first. */
  plans(id: string): PlanRecord[] {
    const v = this.ctx.store.getSetting<Record<string, PlanRecord | PlanRecord[]>>(PLANS_SETTING)?.[id]
    return !v ? [] : Array.isArray(v) ? v : [v]
  }

  private addPlan(id: string, v: PlanRecord) {
    const all = this.ctx.store.getSetting<Record<string, PlanRecord | PlanRecord[]>>(PLANS_SETTING) ?? {}
    this.ctx.store.setSetting(PLANS_SETTING, { ...all, [id]: [v, ...this.plans(id)].slice(0, MAX_PLANS) })
  }

  /** A planning session ended: its plan counts if it's written, else its empty note is removed. */
  private async settlePlan(id: string, v: PlanRecord): Promise<boolean> {
    const written = await (this.ctx.keepPlan ?? keepPlanNote)(this.ctx.sync, v.noteId).catch(() => false)
    if (written) this.addPlan(id, v)
    return written
  }

  private pending(id: string): PendingRun | null {
    return this.ctx.store.getSetting<Record<string, PendingRun>>(PENDING)?.[id] ?? null
  }

  private setPending(id: string, v: PendingRun | null) {
    const all = { ...(this.ctx.store.getSetting<Record<string, PendingRun>>(PENDING) ?? {}) }
    if (v) all[id] = v
    else if (id in all) delete all[id]
    else return
    this.ctx.store.setSetting(PENDING, all)
  }

  /** A run that ended while Nodaro was down (nothing left to pick up): the to-dos it finished are committed now. */
  private async commitLate(p: Project, earlier: PendingRun, commits: boolean) {
    if (!commits || !this.ctx.commits) return
    const run = { tasks: earlier.tasks.map((t) => ({ ...t, ...this.taskState(t.ref) })), output: '' } as AutomationRun
    const before = loadSnapshot(earlier.before)
    const repos = loadRepos(earlier.repos)
    if (before || repos.size) await this.commitRun(p, run, before, repos)
    else await this.cantCommit(p, run, 'Nodaro restarted while it ran, and had no record of the project’s git from before it started, so it can’t tell which changes are this run’s')
    if (run.output.trim()) log.info(`${p.name}: a run that ended while Nodaro was down: ${run.output.trim()}`)
  }

  /** What's dirty in each of the project's other repositories now (those git can be read in). */
  private async snapshotRepos(p: Project): Promise<RepoSnapshots> {
    const all = await Promise.all((p.repos ?? []).map(async (r) => [r.id, await this.ctx.commits!.snapshot(this.sshOf(p), r.dir)] as const))
    return new Map(all.filter((x): x is [string, Snapshot] => Boolean(x[1])))
  }

  /** It finished to-dos, but what it changed can't be committed: said in its output and under each (when anything's uncommitted). */
  private async cantCommit(p: Project, run: AutomationRun, why: string) {
    const done = (run.tasks ?? []).filter((t) => t.status === 'done').map((t) => t.ref)
    if (!done.length || !this.ctx.commits) return
    run.output += `\n\n⚠ Not committed: ${why}.`
    const ssh = this.sshOf(p)
    for (const ref of done) await this.ctx.commits.notCommitted(ref, why, { ssh, dir: p.dir }).catch(() => {})
    for (const r of p.repos ?? []) for (const ref of done) await this.ctx.commits.notCommitted(ref, why, { ssh, dir: r.dir }, r.name).catch(() => {})
  }

  /** The run's to-dos it finished: what it changed becomes one commit (in each repository it changed), pushed, linked in each one's ✅ line. */
  private async commitRun(p: Project, run: AutomationRun, before: Snapshot | null, repos: RepoSnapshots) {
    const done = (run.tasks ?? []).filter((t) => t.status === 'done').map((t) => t.ref)
    if (!done.length || !this.ctx.commits) return
    if (!p.repos?.length) {
      if (before) await this.commitIn(p, run, done, { dir: p.dir, before, mode: p.commitMode })
      return
    }
    // one setting for the whole project: not chosen, CI in any of its repositories counts for all
    const mode = modeFor(p.commitMode, { ci: Boolean(before?.ci) || [...repos.values()].some((s) => s.ci) })
    if (mode === 'off') return
    // one after another, each on its own: a push that fails in one doesn't stop the others
    for (const r of [{ id: '', name: undefined, dir: p.dir }, ...p.repos]) {
      const was = r.id ? repos.get(r.id) : before
      if (was) await this.commitIn(p, run, done, { dir: r.dir, before: was, mode, repo: r.name, keep: true })
      else {
        // git couldn't be read before the run (or the main folder isn't a repository): only said when there's something uncommitted
        const now = await this.ctx.commits.snapshot(this.sshOf(p), r.dir)
        if (!now?.files.size) continue
        const why = `Nodaro couldn’t read its git before the run started, so it can’t tell which changes are this run’s`
        run.output += `\n\n⚠ Not committed${r.name ? ` in ${r.name}` : ''}: ${why}.`
        for (const ref of done) await this.ctx.commits.notCommitted(ref, why, null, r.name).catch(() => {})
      }
    }
    this.ctx.commits.forget(done)
  }

  /** Commit what the run changed in one repository. Never throws: what went wrong is said in the run's output and under its to-dos. */
  private async commitIn(p: Project, run: AutomationRun, done: string[], o: { dir: string; before: Snapshot; mode: Project['commitMode']; repo?: string; keep?: boolean }) {
    const commits = this.ctx.commits!
    const inRepo = o.repo ? ` in ${o.repo}` : ''
    try {
      const c = await commits.afterRun({ ssh: this.sshOf(p), dir: o.dir, mode: o.mode, before: o.before, done, ...(o.keep ? { keep: true } : {}) })
      if (!c) return
      if ('error' in c) {
        run.output += `\n\n⚠ ${o.repo ? `${o.repo}: ` : ''}${c.error}`
        for (const ref of done) await commits.notCommitted(ref, c.error, null, o.repo).catch(() => {})
        return
      }
      const short = c.hash.slice(0, 7)
      const what = c.files.length ? `Committed ${short}${inRepo} (${c.files.length} file${c.files.length === 1 ? '' : 's'})` : `Claude committed itself${inRepo} (${short})`
      run.output += `\n\n🔀 ${what} ${c.pr ? `on ${c.branch}: ${c.pr}` : c.pushed ? `and pushed to ${c.branch}` : `on ${c.branch}, not pushed: ${c.problem}`}.`
      if (c.skipped.length) run.output += `\n⚠ Left out (they look like secrets): ${c.skipped.join(', ')}.`
      if (c.named.length) run.output += `\nAlso committed, as the changes refer to them (left uncommitted from before the run): ${c.named.join(', ')}.`
      for (const ref of done) await commits.link(ref, o.repo ? { ...c, repo: o.repo } : c)
    } catch (e) {
      run.output += `\n\n⚠ Couldn’t commit what it changed${inRepo}: ${(e as Error).message}`
      for (const ref of done) await commits.notCommitted(ref, `Couldn’t commit: ${(e as Error).message}`, null, o.repo).catch(() => {})
    }
  }

  /**
   * A project's AI work, for the Workspace's Jobs tab: the notes its to-dos come from (its key's view), how it commits,
   * and its automations' runs, newest first (the running ones too), each with its to-dos and what it said at the end.
   */
  jobsOf(projectId: string, limit = 40): { notes: string[]; next: string[]; pausedAt: string | null; limitUntil: number | null; spareWait: { count: number; from: number | null } | null; commitMode: string | null; runs: JobRun[] } {
    const p = this.ctx.projects.get(projectId)
    const key = p.keyId ? this.ctx.keys.get(p.keyId) : null
    const notes: string[] = []
    if (key) {
      try {
        const v = viewFor(this.ctx.sync, key)
        for (const n of v.meta.values()) if (v.canRead(n)) notes.push(n.id)
      } catch {
        // its folder is gone: no notes
      }
    }
    const names = new Map(this.list(projectId).map((a) => [a.id, a.name]))
    const runs = this.runs()
      .filter((r) => names.has(r.automationId))
      .sort((a, b) => (b.ended ?? Infinity) - (a.ended ?? Infinity) || b.at - a.at)
      .slice(0, limit)
      .map((r) => ({
        id: r.id,
        automation: names.get(r.automationId) ?? 'Automation',
        projectId,
        at: r.at,
        ended: r.ended,
        ok: r.ok,
        why: r.why,
        agent: r.agent ?? null,
        tasks: (r.tasks ?? []).map((t) => ({ ref: t.ref, text: t.text, status: t.status ?? null })),
        outcome: outcomeOf(r.output),
        ...(r.limitUntil ? { limitUntil: r.limitUntil } : {}),
      }))
    let next: string[] = []
    let pausedAt: string | null = null
    try {
      // the order its runs take them in ("noteId:aiId"), and the first pause point (runs stop before it)
      const q = this.queued(projectId)
      next = q.map((t) => t.ref)
      pausedAt = q.find((t) => t.pause)?.ref ?? null
    } catch {
      next = []
    }
    // the automation that takes its to-dos waits for Claude's limit to reset
    // (not when a to-do can go on meanwhile, on a model that isn't held back)
    const taker = this.list(projectId).find((a) => this.takesTodos(a) && !a.todosGoTo)
    let limitUntil = taker?.limitUntil ?? null
    if (taker && limitUntil !== null) {
      try {
        if (this.unblocked(taker, this.readyItems(projectId), Date.now()).length) limitUntil = null
      } catch {
        // its folder is gone
      }
    }
    let spareWait: { count: number; from: number | null } | null = null
    try {
      spareWait = this.spareWait(projectId)
    } catch {
      // its folder is gone: nothing waits
    }
    return { notes, next, pausedAt, limitUntil, spareWait, commitMode: p.commitMode ?? null, runs }
  }

  /** What became of a to-do: its status and who has it (null: it's gone). */
  private taskState(ref: string): { status: string | null; by: string | null } {
    const { noteId, aiId } = currentRef(this.ctx.sync, ref)
    const doc = this.ctx.sync.getDoc(noteDocName(noteId))
    const t = doc ? findAiTasks(doc).find((x) => x.id === aiId) : undefined
    return t ? { status: t.stale ? 'ready' : t.status, by: t.by } : { status: null, by: null }
  }

  /**
   * A smaller model Claude chose for a to-do (Auto) ended without finishing it: it's Ready for AI again, on the next
   * stronger one. Once per to-do, and only when Claude really ran (not when its computer was offline, say). A model
   * you chose yourself is left at that. Returns the model it's tried on next.
   */
  private async tryStronger(a: Automation, p: { keyId?: string | null }, run: AutomationRun, model: ClaudeModel, before: Snapshot | null, repos: RepoSnapshots): Promise<AiModel | null> {
    const t = run.tasks?.length === 1 ? run.tasks[0] : null
    if (!t || !a.enabled || !a.onReady || !a.autoModel || !a.planFirst || !run.usage || this.retries.has(t.ref)) return null
    const next = strongerModel(model)
    if (!next || (t.status !== 'ready' && t.status !== 'working')) return null
    const { noteId, aiId } = currentRef(this.ctx.sync, t.ref)
    const done = await changeTask(this.ctx, noteId, aiId, (x) => {
      // yours to choose, or another agent has it by now
      if (x.model || x.pick !== model || (x.status === 'working' && x.key !== p.keyId)) return false
      if (x.status !== 'ready' && x.status !== 'working') return false
      setAiAttrs(x.el, { status: 'ready', key: null, lease: null, note: null, pick: next })
      return true
    }).catch(() => false)
    if (!done) return null
    this.retries.set(t.ref, { before, repos })
    t.status = 'ready'
    return next
  }

  /** How much of your Claude plan is used, as last seen (by a run, or by checkLimits) on the server or another computer. */
  limits(machineId: string | null = null): ClaudeLimits | null {
    if (!machineId) return this.ctx.store.getSetting<ClaudeLimits>(LIMITS) ?? null
    return this.ctx.store.getSetting<Record<string, ClaudeLimits>>(MACHINE_LIMITS)?.[machineId] ?? null
  }

  private saveLimits(l: ClaudeLimits | null, machineId: string | null) {
    if (!l) return
    if (!machineId) this.ctx.store.setSetting(LIMITS, l)
    else this.ctx.store.setSetting(MACHINE_LIMITS, { ...(this.ctx.store.getSetting<Record<string, ClaudeLimits>>(MACHINE_LIMITS) ?? {}), [machineId]: l })
  }

  /** Until when your Claude plan's limit holds an automation back (ms); null: it can run. Your own model has no limit. */
  limitUntil(a: Pick<Automation, 'projectId' | 'engine' | 'model'>, now = Date.now()): number | null {
    if (a.engine && a.engine !== 'claude') return null
    try {
      return blockedUntil(this.limits(this.ctx.projects.get(a.projectId).machineId ?? null), a.model ?? '', now)
    } catch {
      return null
    }
  }

  /** A run that failed: was it cut off by the limit? Then until when (what its last line says is kept, if Claude Code's data didn't). */
  private cutOff(a: Pick<Automation, 'projectId' | 'engine' | 'model'>, output: string, machineId: string | null, now: number): number | null {
    const known = this.limitUntil(a, now)
    const line = limitLine(output)
    if (known !== null || !line) return known
    const w = windowFromLine(line, now)
    const l = this.limits(machineId)
    this.saveLimits({ at: now, status: 'rejected', windows: [...(l?.windows ?? []).filter((x) => x.name !== w.name), w] }, machineId)
    return this.limitUntil(a, now)
  }

  /**
   * Look at the plan's limits now: the smallest Claude Code call there is (Haiku, one word, no tools),
   * since Claude Code tells them only along with an answer. Uses a sliver of the 5-hour limit.
   */
  async checkLimits(projectId?: string): Promise<ClaudeLimits | null> {
    const p = projectId ? this.ctx.projects.get(projectId) : null
    const machineId = p?.machineId ?? null
    const r = await (p ? this.sshOf(p) : this.ctx.ssh).exec(
      `cd && command -v claude >/dev/null || { echo 'Claude Code isn’t installed for this user.' >&2; exit 127; }; claude --model haiku -p 'Reply with just: ok' --max-turns 1 --tools '' --output-format stream-json --verbose </dev/null 2>&1 | grep '"rate_limit_event"' | tail -n 1`,
      { timeoutMs: 90_000 },
    )
    const line = r.stdout.trim()
    if (!line) throw new AutomationError(502, (r.stderr || r.stdout).trim().slice(0, 300) || 'Claude Code didn’t say (signed in?).')
    let m: { rate_limit_info?: unknown }
    try {
      m = JSON.parse(line)
    } catch {
      throw new AutomationError(502, 'Claude Code’s answer couldn’t be read.')
    }
    this.saveLimits(limitsFrom(m.rate_limit_info, Date.now()), machineId)
    return this.limits(machineId)
  }

  /** What's running now, for the app's "AI at work" signs (Workspace in the sidebar, Auto). */
  runningNow(): { id: string; name: string; projectId: string; projectName: string; session: string; since: number; why: string; tasks: string[]; refs: string[]; agent: string; step: string | null; stepAt: number | null; detail: string | null }[] {
    return this.list()
      .filter((a) => a.running)
      .map((a) => ({
        id: a.id,
        name: a.name,
        projectId: a.projectId,
        projectName: (() => {
          try {
            return this.ctx.projects.get(a.projectId).name
          } catch {
            return ''
          }
        })(),
        session: a.session,
        since: this.running.get(a.id)?.at ?? Date.now(),
        why: this.running.get(a.id)?.why ?? '',
        tasks: (this.running.get(a.id)?.tasks ?? []).map((t) => t.text),
        refs: (this.running.get(a.id)?.tasks ?? []).map((t) => t.ref),
        agent: this.running.get(a.id)?.agent ?? 'Claude',
        step: this.running.get(a.id)?.step ?? null,
        stepAt: this.running.get(a.id)?.stepAt ?? null,
        detail: this.running.get(a.id)?.detail ?? null,
      }))
  }

  /**
   * Who a to-do claimed (or finished) with a project's key is really by: an automation of that project
   * running on your own model works with the project's key ("Claude – nodaro"), so the to-do would
   * say Claude. Its model's name instead ("qwen3:8b – nodaro"). Null: not one of those.
   */
  agentName(keyId: string, ref: string): string | null {
    for (const [id, run] of this.running) {
      if (!run.agent || run.agent === 'Claude') continue
      const a = this.list().find((x) => x.id === id)
      if (!a) continue
      let p
      try {
        p = this.ctx.projects.get(a.projectId)
      } catch {
        continue
      }
      if (p.keyId !== keyId) continue
      // started for other to-dos: this one was claimed some other way (a terminal tab opened by hand)
      if (run.tasks?.length && !run.tasks.some((t) => t.ref === ref)) continue
      return `${run.agent} – ${p.name}`
    }
    return null
  }

  /** A line from the run script's stderr saying where the run is ("step|detail"). */
  private stepOf(run: AutomationRun, line: string) {
    const [step, ...rest] = line.split('|')
    if (!step) return
    const detail = rest.join('|').trim() || undefined
    if (step === run.step && detail === run.detail) return
    if (step !== run.step) run.stepAt = Date.now()
    run.step = step
    run.detail = detail
    this.ctx.onChange?.()
  }

  /** Names of all the automations running right now (a server restart would cut them short). */
  busyNames(): string[] {
    return [...this.running.keys()].map((id) => this.list().find((a) => a.id === id)?.name ?? id)
  }

  /** Names of the switched-on automations that start on Ready for AI and are running right now. */
  busyOnReady(): string[] {
    return this.list().filter((a) => a.enabled && a.onReady && a.running).map((a) => a.name)
  }

  /**
   * "Run now" from the Workspace: says straight away why it can't start (instead of failing unseen), and an automation
   * for the to-dos is given the ones Ready for AI, so its run lists them and they don't start another run.
   */
  runByHand(id: string): void {
    const a = this.get(id)
    const look = this.rejoining.get(id)
    if (look) {
      look()
      throw new AutomationError(409, 'Its last run may still be going on a computer that can’t be reached just now. Nodaro is looking for it again.')
    }
    if (this.running.has(id)) throw new AutomationError(409, 'It’s running already.')
    if (this.agentGone(a)) throw new AutomationError(409, 'Its AI agent is gone or switched off: choose another in the automation.')
    let tasks: RunTask[] = []
    if (a.onReady || aboutTodos(a.prompt)) {
      try {
        tasks = this.readyItems(a.projectId)
        // one run, one model: those up to the first that needs another
        const other = tasks.findIndex((t) => this.modelFor(a, t) !== this.modelFor(a, tasks[0]))
        if (other > 0) tasks = tasks.slice(0, other)
      } catch {
        tasks = []
      }
      // one to-do per run: when it starts on Ready for AI, the next run takes the next one
      if (a.onReady) tasks = tasks.slice(0, 1)
      const seen = this.seen.get(a.projectId) ?? new Set<string>()
      for (const t of tasks) seen.add(t.ref)
      this.seen.set(a.projectId, seen)
    }
    void this.run(id, 'run by hand', tasks).catch((e: Error) => log.warn(`automation “${a.name}”: ${e.message}`))
  }

  /** Run it now (or because it's due). */
  /**
   * After a restart: runs still going from before (the server forgot them; Claude didn't stop) are picked up, so they
   * show as running, aren't started over (that would kill them), and end with their output and notification as usual.
   */
  async pickUp(): Promise<void> {
    if (!this.ctx.ready()) return
    // all at once: each holds its automation (as running) from the start, so nothing starts it over meanwhile
    const looks = this.list()
      .filter((a) => !a.running && !this.agentGone(a))
      .map((a) => this.run(a.id, 'still going from before Nodaro restarted', [], { adoptOnly: true }).catch(() => {}))
    await Promise.all(looks)
  }

  /** Wait before looking for a lost run again (cut short by "Run now", or by Nodaro closing). */
  private rejoinPause(id: string, tries: number): Promise<void> {
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(t)
        resolve()
      }
      const t = setTimeout(done, this.ctx.rejoinWait?.(tries) ?? REJOIN_WAITS[Math.min(tries, REJOIN_WAITS.length - 1)])
      t.unref?.()
      this.rejoining.set(id, done)
    })
  }

  /**
   * The connection to a run's computer went away, or it can't be reached to look for the run: keep looking until it
   * answers, then follow the run to its end. Meanwhile it counts as running, so no second one starts beside it.
   * Null: Nodaro is closing, or the automation was removed (nothing more to do here).
   */
  private async rejoin(id: string, run: AutomationRun, where: string, look: () => Promise<ExecResult>, first?: Error): Promise<ExecResult | null> {
    let since = Date.now()
    const lost = (e?: Error) => {
      const step = `Reconnecting to ${where}`
      const detail = e?.message
      if (run.step === step && run.detail === detail) return
      if (run.step !== step) run.stepAt = Date.now()
      run.step = step
      run.detail = detail
      this.ctx.onChange?.()
    }
    lost(first)
    for (let tries = 0; ; tries++) {
      await this.rejoinPause(id, tries)
      if (this.stopped || !this.list().some((a) => a.id === id)) return (this.rejoining.delete(id), null)
      let failed: Error | undefined
      try {
        // in reach again: it's followed to its end here (which can take long)
        const r = await look()
        if (!r.lost) return (this.rejoining.delete(id), r)
        // dropped again: the waits and the day start over
        tries = -1
        since = Date.now()
      } catch (e) {
        if (e instanceof ExecTimeout) throw (this.rejoining.delete(id), e)
        failed = e as Error
      }
      if (this.stopped) return (this.rejoining.delete(id), null)
      if (Date.now() - since > REJOIN_FOR) {
        this.rejoining.delete(id)
        throw new Error(`${where} couldn’t be reached for a day, so Nodaro stopped looking for this run. It may have finished there: see the project’s files.`)
      }
      lost(failed)
    }
  }

  async run(id: string, why = 'run by hand', tasks: RunTask[] = [], opts: { adoptOnly?: boolean; plan?: RunTask[] } = {}): Promise<AutomationRun> {
    const a = this.get(id)
    if (this.running.has(id)) throw new AutomationError(409, 'It’s running already.')
    const p = this.ctx.projects.get(a.projectId)
    const chosen = a.engine && a.engine !== 'claude' ? (this.ctx.engines?.().find((e) => e.id === a.engine) ?? null) : null
    if (a.engine && a.engine !== 'claude' && !chosen) throw new AutomationError(409, 'Its AI agent is gone or switched off: choose another in the automation.')
    const nameOf = (m: ClaudeModel) => (m ? `Claude ${m[0].toUpperCase()}${m.slice(1)}` : 'Claude')
    // the to-do it's for may have a model of its own
    let model = this.modelFor(a, opts.plan ? undefined : tasks[0])
    const run: AutomationRun = {
      id: crypto.randomBytes(6).toString('hex'),
      automationId: id,
      at: Date.now(),
      ended: null,
      why,
      ok: null,
      output: '',
      agent: chosen ? chosen.model : nameOf(model),
      step: chosen ? `Getting ${chosen.model} ready on Ollama` : 'Starting',
      stepAt: Date.now(),
      ...(tasks.length ? { tasks: tasks.map((t) => ({ ref: t.ref, text: t.text })) } : {}),
    }
    this.running.set(id, run)
    if (!opts.adoptOnly) {
      this.ctx.onChange?.()
      this.save(this.list().map((x) => (x.id === id ? { ...x, lastRun: run.at } : x)))
      log.info(`automation “${a.name}” (${p.name}): ${why}`)
    }
    /** nothing to pick up (adoptOnly): forgotten, as if never started */
    const nothing = () => {
      this.running.delete(id)
      this.ctx.onChange?.()
      return run
    }
    // in a terminal tab of its own (tmux), to watch live or read afterwards from the Workspace
    const session = this.ctx.projects.sessionName?.(p.id, sessionLabel(a.name)) ?? sessionLabel(a.name)
    let engine = chosen
    let engineNote: string | null = null
    // what's dirty before it starts, so only what the run changes is committed once its to-do is done
    let before: Snapshot | null = null
    let beforeRepos: RepoSnapshots = new Map()
    const commits = Boolean(this.ctx.commits) && a.permission !== 'notes' && p.commitMode !== 'off'
    // what an earlier run of it (going when Nodaro restarted) was for, in case this one turns out to be picking it up
    const earlier = this.pending(id)
    if (opts.adoptOnly && earlier) {
      // shown as what it is from the start: its computer may not answer for a while
      run.at = earlier.at
      if (earlier.id) run.id = earlier.id
      if (earlier.tasks.length) run.tasks = earlier.tasks.map((t) => ({ ...t }))
      if (earlier.model && !chosen) run.agent = nameOf((model = earlier.model))
      this.ctx.onChange?.()
    }
    if (commits && !opts.adoptOnly && tasks.length) [before, beforeRepos] = await Promise.all([this.ctx.commits!.snapshot(this.sshOf(p), p.dir), this.snapshotRepos(p)])
    // a second try: what the first one left in the files is part of this to-do's work, so it's compared with before that one
    const firstTry = tasks.length && !opts.adoptOnly ? this.retries.get(tasks[0].ref) : undefined
    if (firstTry) this.retries.set(tasks[0].ref, null)
    if (firstTry && commits) {
      before = firstTry.before ?? before
      beforeRepos = new Map([...beforeRepos, ...firstTry.repos])
    }
    // with nothing taken before it, a to-do it finishes can't be committed: said under the to-do (see commitRun)
    let noBefore = commits && !opts.adoptOnly && tasks.length && !before && !beforeRepos.size ? 'Nodaro couldn’t read the project’s git before the run started, so it can’t tell which changes are this run’s' : ''
    if (!opts.adoptOnly) this.setPending(id, { at: run.at, id: run.id, tasks: tasks.map((t) => ({ ref: t.ref, text: t.text })), ...(model !== (a.model ?? '') ? { model } : {}), before: before && saveSnapshot(before), ...(beforeRepos.size ? { repos: Object.fromEntries([...beforeRepos].map(([k, v]) => [k, saveSnapshot(v)])) } : {}) })
    // plan first: its note is made now (in "AI Plans"), and the session fills it in; a to-do's run is told to read the plan covering it
    let prompt = a.prompt
    const covering = a.planFirst && run.tasks?.length ? planFor(run.tasks[0].ref, this.plans(id)) : null
    const planNote = covering?.noteId ? planLine(covering) : ''
    // (your own model: small ones lose track of a review by a subagent)
    const reviewNote = a.review && !chosen && a.permission !== 'notes' && run.tasks?.length ? REVIEW_NOTE : ''
    let planning: PlanRecord | null = (opts.adoptOnly && earlier?.plan) || null
    try {
      if (opts.plan?.length && !opts.adoptOnly) {
        const now = new Set(opts.plan.map((t) => t.ref))
        const known = earlierPlans(this.readyItems(a.projectId).filter((t) => !now.has(t.ref)), this.plans(id))
        const made = await (this.ctx.makePlan ?? makePlanNote)(this.ctx.sync, p.folderId ?? null, run.at, opts.plan, known.plans)
        planning = { at: run.at, ...made, refs: [...now] }
        // kept, so a session Nodaro picks up after restarting still counts as this plan
        this.setPending(id, { at: run.at, id: run.id, tasks: [], plan: planning, before: null })
        prompt = planPrompt(opts.plan, made, known, Boolean(a.autoModel) && !chosen)
      }
      if (chosen && !opts.adoptOnly) ({ engine, note: engineNote } = await (this.ctx.engineContext ?? withEngineContext)(chosen))
      let buf = ''
      const script = (adoptOnly: boolean, wanted: string[]) =>
        runScript({
          dir: p.dir,
          command: claudeCommand(opts.plan ? prompt : prompt + (engine ? localSteps(run.tasks ?? [], commits) : claudeStep(a.prompt, run.tasks ?? [], commits)) + planNote + (firstTry ? RETRY_NOTE : '') + reviewNote, a.permission, engine, model, { effort: a.effort, fallback: a.fallback, dirs: p.repos?.map((r) => r.dir) }),
          session,
          pull: a.pull,
          repos: p.repos?.map((r) => r.dir),
          title: `${a.name} – ${why}${engine ? ` · on ${engine.model}` : ''}`,
          ...(engine ? { preload: { url: engine.baseUrl, model: engine.model } } : {}),
          id: run.id,
          ...(adoptOnly ? { adoptOnly, wanted } : {}),
        })
      const exec = (adoptOnly: boolean, wanted: string[] = []) => {
        buf = ''
        return this.sshOf(p).exec(script(adoptOnly, wanted), {
          timeoutMs: RUN_TIMEOUT,
          onStderr: (chunk) => {
            buf += chunk
            const lines = buf.split('\n')
            buf = lines.pop() ?? ''
            for (const l of lines) {
              if (!l.startsWith(STATE_MARK)) continue
              // it answers (again)
              this.rejoining.delete(id)
              this.stepOf(run, l.slice(STATE_MARK.length))
            }
          },
        })
      }
      const where = this.ctx.projects.machineName?.(p) ?? 'the server'
      const wanted = opts.adoptOnly ? (earlier ? [earlier.id ?? ''] : []) : [run.id]
      let r: ExecResult
      let lost: Error | undefined
      try {
        r = await exec(Boolean(opts.adoptOnly), wanted)
      } catch (e) {
        // offline when Nodaro looked for a run it knows of: it's looked for until its computer answers.
        // (offline when starting one: it never started)
        if (!opts.adoptOnly || !earlier || e instanceof ExecTimeout) throw e
        lost = e as Error
        r = { code: 1, stdout: '', stderr: '', lost: true }
      }
      if (r.lost) {
        // the connection dropped, not the run: Claude goes on there
        if (this.stopped) return run
        const adopted = r.stdout.includes(ADOPTED)
        if (opts.adoptOnly && !earlier && !adopted) return nothing()
        log.info(`automation “${a.name}” (${p.name}): lost the connection to ${where}; looking for its run until it answers`)
        const found = await this.rejoin(id, run, where, () => exec(true, adopted && earlier ? [earlier.id ?? ''] : wanted), lost)
        if (!found) return this.stopped ? run : (this.setPending(id, null), nothing())
        r = found
        if (!opts.adoptOnly && !adopted) {
          if (r.stdout.includes(NOTHING_TO_ADOPT)) {
            const all = (run.tasks ?? []).length > 0 && (run.tasks ?? []).every((t) => this.taskState(t.ref).status === 'done')
            r = { code: all ? 0 : 1, stderr: '', stdout: `The connection to ${where} dropped while this ran. When it answered again, the run was gone (restarted, or its terminal was closed), so what it said is lost.` }
          } else r = { ...r, stdout: r.stdout.replace(ADOPTED, REJOINED) }
        } else if (adopted && !r.stdout.includes(ADOPTED)) r = { ...r, stdout: `${ADOPTED}\n${r.stdout.replace(NOTHING_TO_ADOPT, '')}` }
      }
      if (r.stdout.includes(NOTHING_TO_ADOPT)) {
        // it ended while Nodaro was down: what it finished is committed now
        if (earlier?.tasks.length) await this.commitLate(p, earlier, commits)
        if (earlier?.plan) await this.settlePlan(id, earlier.plan)
        this.setPending(id, null)
        return nothing()
      }
      if (r.stdout.includes(ADOPTED)) {
        if (opts.adoptOnly) {
          log.info(`automation “${a.name}” (${p.name}): ${why}`)
          this.ctx.onChange?.()
        }
        // what this run was started for wasn't given to the run picked up: those still ready start a run once it ends
        for (const t of run.tasks ?? []) this.seen.get(a.projectId)?.delete(t.ref)
        delete run.tasks
        // ...but what the run picked up was for is known (kept when it started): its to-dos, and the snapshot to commit by
        before = loadSnapshot(earlier?.before)
        beforeRepos = loadRepos(earlier?.repos ?? null)
        noBefore = ''
        // (a plan just begun for a run that turned out to be going already: its note is still empty, and goes)
        if (planning && planning !== earlier?.plan) await this.settlePlan(id, planning)
        planning = earlier?.plan ?? null
        if (earlier?.model && !chosen) run.agent = nameOf((model = earlier.model))
        if (earlier?.tasks.length) {
          run.tasks = earlier.tasks.map((t) => ({ ...t }))
          if (commits && !before && !beforeRepos.size) noBefore = 'Nodaro restarted while it ran, and had no record of the project’s git from before it started, so it can’t tell which changes are this run’s'
        }
      }
      r.stderr = r.stderr
        .split('\n')
        .filter((l) => !l.startsWith(STATE_MARK))
        .join('\n')
        .trim()
      run.ok = r.code === 0
      run.output = ((engineNote ? `${engineNote}\n\n` : '') + r.stdout + (r.stderr ? `\n${r.stderr}` : '')).trim()
      if (engine && toolCallsAsText(r.stdout)) {
        run.ok = false
        run.output += `\n\n✗ ${chosen?.model ?? engine.model} wrote its tool calls out as text instead of using them, so Claude Code stopped and nothing was done. This model can’t run Claude Code: choose an AI agent on one that can, such as ${TOOL_MODELS}.`
      } else if (engine && run.ok && didNothing(r.stdout)) {
        run.ok = false
        run.output += `\n\n✗ ${chosen?.model ?? engine.model} ended without using a tool or saying anything, so nothing was done. Run it again, or choose a bigger model, such as ${TOOL_MODELS}.`
      }
    } catch (e) {
      // (the computer is offline, say: nothing was there to pick up, as far as we know)
      if (opts.adoptOnly && !earlier) return nothing()
      run.ok = false
      run.output = (e as Error).message
      // timed out: it stops too. Any other error says nothing about the run, so it's left alone
      if (e instanceof ExecTimeout) await this.sshOf(p).exec(`tmux kill-session -t ${sh(`=${session}`)} 2>/dev/null; true`).catch(() => {})
    }
    run.ended = Date.now()
    delete run.step
    delete run.stepAt
    delete run.detail
    const used = takeUsage(run.output)
    run.output = used.output
    if (used.usage) run.usage = used.usage
    // your own model (Ollama) says nothing about your Claude plan
    if (used.limits && !engine) this.saveLimits(limitsFrom(used.limits, run.ended), p.machineId ?? null)
    const signedOut = !run.ok && !engine && signInProblem(run.output)
    const limited = !run.ok && !chosen && !signedOut ? this.cutOff({ ...a, model }, run.output, p.machineId ?? null, run.ended) : null
    if (limited) run.limitUntil = limited
    if (run.output.length > MAX_OUTPUT) run.output = '…' + run.output.slice(-MAX_OUTPUT)
    for (const t of run.tasks ?? []) Object.assign(t, this.taskState(t.ref))
    if (engine && run.ok) await this.finishForIt(a, run, chosen?.model ?? engine.model)
    else {
      // Claude never took them (couldn't start, couldn't reach the notes, or stopped early): say so instead of leaving them silently ready
      const left = (run.tasks ?? []).filter((t) => t.status === 'ready')
      if (left.length && !limited) run.output += `\n\n⚠ The run ended without taking ${left.length === 1 ? 'its to-do' : `${left.length} of its to-dos`}, so ${left.length === 1 ? 'it is' : 'they are'} still Ready for AI.`
    }
    // finished: a follow-up on it later may be tried again too
    for (const t of run.tasks ?? []) if (t.status === 'done') this.retries.delete(t.ref)
    const stronger = !engine && !limited && !signedOut ? await this.tryStronger(a, p, run, model, before, beforeRepos) : null
    if (stronger) run.output += `\n\n↻ ${nameOf(model)} didn’t finish its to-do, so it’s tried once more on ${nameOf(stronger)}.`
    if ((before || beforeRepos.size) && this.ctx.commits) await this.commitRun(p, run, before, beforeRepos)
    else if (noBefore) await this.cantCommit(p, run, noBefore)
    // counted once it's written, also when the session was cut off after that. It ended well but wrote nothing: its
    // to-dos start without a plan (planning them again could go on forever)
    if (planning && !(await this.settlePlan(id, planning)) && run.ok) {
      this.addPlan(id, { ...planning, noteId: '' })
      run.output += '\n\n⚠ No plan was written, so its empty note was removed and the to-dos start without one.'
    }
    this.setPending(id, null)
    if (signedOut) {
      run.output += `\n\n${signInHelp(this.ctx.projects.machineName?.(p) ?? null)}`
      this.ctx.signedOut?.(p.machineId ?? 'server')
    }
    // cut off by the limit: its to-dos aren't marked as started for, so they start by themselves after the reset (see tick).
    // failed (signed out, offline): the project's other ready to-dos don't each start a run that fails the
    // same way; "Start now" starts them again
    let more = 0
    if (a.onReady) {
      try {
        const ready = this.startable(a, this.readyItems(a.projectId))
        const seen = this.seen.get(a.projectId) ?? new Set<string>()
        if (limited) for (const t of run.tasks ?? []) seen.delete(t.ref)
        else if (stronger) for (const t of run.tasks ?? []) seen.delete(t.ref)
        else if (!run.ok) for (const t of ready) seen.add(t.ref)
        this.seen.set(a.projectId, seen)
        more = ready.filter((t) => !seen.has(t.ref)).length
      } catch {
        // its project is gone
      }
    }
    if (run.ok && more) run.output += `\n\n${more} more to-do${more > 1 ? 's are' : ' is'} Ready for AI: a new run starts for the next one${this.limitUntil(a) ? ' when Claude’s limit resets' : ''}.`
    else if (a.onReady) {
      try {
        const held = this.queued(a.projectId).find((t) => t.pause)
        if (held) run.output += `\n\nPaused before “${held.text || 'a to-do'}”: no new run starts until you continue it in the Workspace’s Jobs.`
      } catch {
        // its project is gone
      }
    }
    // planned: its to-dos start now, one session each (not at the next look)
    if ((planning && run.ok) || stronger) setTimeout(() => void this.tick().catch((e) => log.warn(`automations: ${(e as Error).message}`)), 2_000).unref?.()
    if (limited) run.output += `\n\n⏸ Claude’s limit is reached. ${a.enabled ? 'This goes on by itself once it resets' : 'Start it again once it resets'}.`
    this.running.delete(id)
    this.ctx.onChange?.()
    this.ctx.store.setSetting(RUNS, [run, ...(this.ctx.store.getSetting<AutomationRun[]>(RUNS) ?? [])].slice(0, MAX_RUNS))
    // one notification per batch: the last run of it (or one that failed)
    if ((stronger || (run.ok && more)) && a.enabled) return run
    if (limited) {
      const wait = `resets in about ${waitText(limited - run.ended)}`
      this.ctx.notifier.alert({ title: `Claude’s limit is reached: ${a.name}`, message: `${p.name}: ${wait}${a.enabled ? ', then this goes on by itself' : ''}.`, link: null, failed: false })
      return run
    }
    this.ctx.notifier.alert({
      title: run.ok ? `Claude finished: ${a.name}` : `Claude couldn’t finish: ${a.name}`,
      message: `${p.name}: ${run.output.split('\n').filter(Boolean).pop()?.slice(0, 200) ?? (run.ok ? 'done' : 'failed')}`,
      link: null,
      failed: !run.ok,
    })
    return run
  }
}

/** The run script's last line (what the run used) taken off its output. */
export function takeUsage(out: string): { output: string; usage?: RunUsage; limits?: unknown } {
  const i = out.lastIndexOf('\n' + USAGE_MARK)
  const at = i >= 0 ? i + 1 : out.startsWith(USAGE_MARK) ? 0 : -1
  if (at < 0) return { output: out }
  const end = out.indexOf('\n', at)
  const line = out.slice(at + USAGE_MARK.length, end < 0 ? undefined : end)
  const output = (out.slice(0, Math.max(0, at - 1)) + (end < 0 ? '' : out.slice(end))).trim()
  try {
    const j = JSON.parse(line) as { usage?: RunUsage; limits?: unknown }
    return { output, usage: j.usage, limits: j.limits }
  } catch {
    return { output }
  }
}
