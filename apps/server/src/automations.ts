import crypto from 'node:crypto'
import { heldByPauseAll, pauseAllOf, setLetThrough, setPauseAll } from './aiPauseAll'
import path from 'node:path'
import { blockedUntil, limitLine, limitsFrom, needsCredits, spareLimit, waitText, windowFromLine, type ClaudeLimits } from './claudeLimits'
import { currentRef } from './itemLinks'
import { AI_MODELS, MODEL_SIZES, allowedPick, beforePause, findAiTasks, noteDocName, openPlanQuestions, readAiModel, readModelName, setAiAttrs, strongerListed, strongerModel, type AiModel, type ListedModel, type ModelSize, type Priority, type JobKind } from '@nodaro/core'
import { isLoopback, outOfCredit, type EngineChecks } from './engines'
import { recordSpend, spentThisMonth } from './agents'
import { CODEX_LIMITS_COMMAND, readCodexLimits, type CodexLimits } from './codexLimits'
import { capUntil, DEFAULT_CAPS, readCap, type CappedAgent, type UsageCaps } from './usageCaps'
import { UsageLog, usageText, type ApiSpend, type Payer, type UsageRow, type UsageSummary } from './usage'
import { TaskGraph, byPriority } from './taskGraph'
import type { AgentKeys } from './agentKeys'
import type { Notifier } from './notify'
import type { Project, Projects } from './projects'
import type { Store } from './store'
import type { SyncEngine } from './sync'
import { LEASE_MS, STARTING_NOTE, viewFor } from './mcp'
import { PULL, runLog } from './projects'
import { ExecTimeout, sh, type ExecResult, type UserSsh } from './userSsh'
import { log } from './log'
import { CLAUDE, CODEX, CODEX_MODELS, codexOfSize, codexCommand, codexLimit, codexPrepare, codexTitle, isCodexModel, type CodingAgent, type NotesConnection, NO_NOTES } from './codingAgents'
import { changeTask, writeOutcome } from './aiTaskWrite'
import { changedPaths, loadSnapshot, modeFor, resumeFrom, saveSnapshot, tryAfterCommit, type AutoCommit, type CommitResult, type SavedSnapshot, type Snapshot, type Waiting } from './autoCommit'
import { asChoice, cleanKinds } from './jobKinds'
import { dueNow, readSchedule, type Schedule } from './schedule'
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
 *  - every so many minutes, and/or
 *  - at a set time on the days you choose (schedule.ts).
 * A to-do starts one automation, not all of them: the first switched-on one of
 * its project that starts on Ready for AI (they're kept in order; "Take the
 * to-dos" puts one first). The others stand in while it's off or its AI agent
 * is gone. Two at once would race for the same to-do, and only one can claim it.
 * It can run on Codex (ChatGPT) instead: codingAgents.ts has what differs.
 * What Claude may do without asking is chosen per automation: only the
 * notes (Nodaro' tools), also edit the project's files, or anything.
 * Every run is kept (its output, how it ended), and the devices are told
 * when one finishes. Switch one off and it never runs.
 */

export type Permission = 'notes' | 'edit' | 'all'

/** another model for Claude Code (an agent of yours: Ollama, or OpenRouter, LM Studio, vLLM…): Claude Code talks to it instead of Anthropic */
export interface Engine {
  id: string
  name: string
  model: string
  baseUrl: string
  /** its server as Nodaro reaches it (for its API), when not the same as baseUrl */
  apiUrl?: string
  /** 'openai': an OpenAI-compatible agent whose server also speaks Claude Code's API (engines.ts). 'anthropic': Claude itself, on an API key of yours (paid per token). None: Ollama */
  kind?: 'openai' | 'anthropic'
  /** 'anthropic': what it may cost a month (US$); 0: no limit set, and then no automation may use it */
  limitUsd?: number
  /** its API key: never in a command (others on that computer can see those), nor sent to the app */
  key?: string
  /** on the internet, so it usually costs money */
  paid?: boolean
  /** how many tokens fit, when known */
  context?: number
}

/** How much fits in a provider's model when its server doesn't say. */
const ASSUMED_CONTEXT = 65_536
/** How hard a provider's model works, by how strong you marked it (Claude Code would ask each for high). */
const SIZE_EFFORT: Record<ModelSize, Effort> = { strong: 'high', medium: 'medium', small: 'low' }

/** The shell variable a run's script holds the provider's key in (read from a file of the user's: see runScript, key). */
const ENGINE_KEY = 'NODARO_ENGINE_KEY'
/** where that file is until the run has read it (a shell word) */
const keyFileOf = (runId: string) => `"$HOME/.config/nodaro/run-${runId}.key"`

/** Makes that file, in the run's script. */
const KEY_AWAY = `echo 'unset ANTHROPIC_API_KEY' > "$d/env.sh"`

const NO_LIMIT = (name: string) => `${name} has no monthly spending limit. Automations use an API key only within one: set it in Settings › AI agents first.`

/** What one run on an API key may cost (US$), unless you choose another amount. */
export const RUN_BUDGET = 5
const NO_TOKENS = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }
/** with less than this left (US$), a run isn't worth starting */
const MIN_BUDGET = 0.1

/** What sends Claude Code to your own model: Ollama's Anthropic-compatible API. Its quick background
 * calls (titles and the like, on "haiku") go to the same model: there's no haiku on Ollama.
 * ENABLE_TOOL_SEARCH=false: Claude Code otherwise hides MCP tools (Nodaro' own: list_tasks,
 * claim_task…) behind its ToolSearch tool, so the model sees only their names. Claude looks them up;
 * qwen3:8b thinks "I'll call list_tasks", can't, and ends its turn with nothing done. */
export function engineEnv(e: Engine): string {
  // Claude on your API key: for this one command only, and before any sign-in there. CLAUDE_ENV_FILE runs before each of
  // Claude's own commands and takes the key away from them (KEY_AWAY), so a test or script doesn't print or spend it by
  // accident. Not a wall: the project's hooks still get it, and a command that looks for it can find it
  if (e.kind === 'anthropic') return `ANTHROPIC_BASE_URL=${sh(e.baseUrl)} ANTHROPIC_AUTH_TOKEN= CLAUDE_CODE_OAUTH_TOKEN= ANTHROPIC_API_KEY="$${ENGINE_KEY}" CLAUDE_ENV_FILE="$d/env.sh" `
  if (e.kind === 'openai') {
    // every name Claude Code may ask for is this model: a provider would run (and charge for) another, or refuse it
    const names = ['ANTHROPIC_DEFAULT_FABLE_MODEL', 'ANTHROPIC_DEFAULT_OPUS_MODEL', 'ANTHROPIC_DEFAULT_SONNET_MODEL', 'ANTHROPIC_DEFAULT_HAIKU_MODEL', 'CLAUDE_CODE_SUBAGENT_MODEL']
    // Claude Code counts on a million tokens for a model it doesn't know, and asks for 32k of answer each time: more than
    // a small one has room for beside the instructions. (No Anthropic-only extras either, which others refuse)
    const room = Math.floor(e.context ?? ASSUMED_CONTEXT)
    return `ANTHROPIC_BASE_URL=${sh(e.baseUrl)} ANTHROPIC_AUTH_TOKEN=${e.key ? `"$${ENGINE_KEY}"` : 'none'} ANTHROPIC_API_KEY= ${names.map((n) => `${n}=${sh(e.model)} `).join('')}CLAUDE_CODE_MAX_CONTEXT_TOKENS=${room} CLAUDE_CODE_MAX_OUTPUT_TOKENS=${Math.min(32_000, Math.floor(room / 4))} CLAUDE_CODE_ATTRIBUTION_HEADER=0 CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS=1 ENABLE_TOOL_SEARCH=false `
  }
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
 * The steps spelled out, for a run on your own model: small models (qwen3:8b) call list_tasks, do the
 * work and answer in the terminal, but skip claim_task and complete_task, so the to-do never changes.
 * Named ids and the exact calls make them far likelier to do it.
 */
export function localSteps(tasks: RunTask[], commits = false): string {
  if (!tasks.length) return ''
  const list = tasks.map((t) => `- task "${t.ref}": ${t.text.replace(/\s+/g, ' ').slice(0, 300)}`).join('\n')
  return `\n\nThe to-do${tasks.length > 1 ? 's' : ''} this run is for:\n${list}\nFor each one, in this order: 1) call the tool mcp__nodaro__claim_task with that task id; 2) do the work; 3) call the tool mcp__nodaro__complete_task with the task id and a summary of what you found or did, and, only if the user has to do something now to finish or try it (run a command, test on a device, decide), needs_you with the exact steps. (If those tools are named mcp__reconnotes__…, it's the same server under the app's old name: use them.) Answering in text alone does not count: the user only sees what complete_task writes.${RESTART_NOTE}${commits ? COMMITS_NOTE : ''}`
}

/**
 * Said to a run whose project Nodaro commits for: else its "👉 For you" says "commit apps/…/x.ts" (a file the user has
 * to go and find) about work that was committed and pushed a minute later.
 */
export const COMMITS_NOTE =
  '\n\nNodaro commits and pushes what this run changes once you complete_task, and links the commit under the to-do. So don\'t write "not committed" in your summary, and don\'t ask the user to look over, commit or push files. Pass complete_task a commit_message you write yourself, in a professional tone: an imperative subject of 72 characters at most that describes the change (never the user\'s prompt or to-do wording), then a short body if useful.'

/**
 * Said along with COMMITS_NOTE to a run that may use commands. Nodaro itself only runs a typecheck before it pushes
 * (checkAlone in autoCommit.ts), so anything else CI checks would fail after the push, for every commit that follows.
 */
export const CHECKS_NOTE =
  '\n\nIf the project has automatic checks that run on a push (.github/workflows, .gitlab-ci.yml), a commit that fails them leaves the main branch broken. So before complete_task, if you changed any files, read what they run and run the same checks here (all of them, not just the unit tests: also the build, size limits and browser checks), with the project’s own command for that if it has one. Fix what your change broke, without weakening a check. If a test fails that seems to have nothing to do with your change, run it three times on its own. Passes and failures mixed: it fails now and then, so say so in the summary. Fails all three: see whether it also fails without your change; if not, your change broke it. Passes all three: run the whole set it’s in once more, and if it fails there again, treat it as real. If a check can’t run here or failed before your change too, say which in the summary.'

/**
 * Said to every run for a to-do. Most of what a run uses is its own conversation, sent again at each step: measured over
 * 42 runs (January 2027), 2.8M tokens re-read in 20 steps, about 40% of it code looked up earlier.
 */
export const TOKENS_NOTE =
  '\n\nEverything you read stays in this session and is sent again at every later step, so keep it lean without doing the work less carefully: look several things up in one step when they don’t depend on each other; search first, then read the parts you need of a long file; send the output of builds and tests to a file and look at its end and its failures; and don’t read again what you already have. Never skip reading, testing or checking that the work needs.'

/** Said to a run in a project that waits for the user's review before pushing (Project.reviewFirst). */
export const REVIEW_FIRST_NOTE =
  '\n\nIn this project the user reviews every change before it is pushed: Nodaro commits it here and pushes only once they approve. So never run git push (or git commit) yourself, and don’t say it was pushed.'

/** Runs go on while Nodaro restarts for an update: its tools don't answer for those seconds. */
export const RESTART_NOTE =
  '\n\nNodaro may restart for an update while you work. If one of its tools fails to connect, wait a minute and try again; before repeating a run_on_computer command, check whether it already ran.'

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
  /** and/or on these days at this time (none: not at a set time) */
  schedule?: Schedule | null
  /** when it last ran by the clock, or its set time was changed or switched on: set times up to here are done */
  timed?: number
  permission: Permission
  /** 'claude' (Anthropic), 'codex' (ChatGPT), or the id of one of your own AI agents (Ollama, OpenRouter, LM Studio…) that Claude Code runs on */
  engine: string
  /** on a provider with many models (Engine.kind 'openai'), or on Codex: the few a to-do may run on. You and the planning session choose only from these */
  models?: ListedModel[]
  /** …and the one for planning and for to-dos on Auto ('' = the agent's own model) */
  engineModel?: string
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
  switchAtLimit?: boolean
  /** a second look at what it changed, by a fresh subagent, before its to-do is completed (and so before the commit) */
  review?: boolean
  /** low-priority to-dos wait for spare limit: the last hour before the 5-hour limit resets (spareLimit) */
  lowOnSpare?: boolean
  /** with planFirst: the planning session chooses each to-do's model (those you chose one for keep yours) */
  autoModel?: boolean
  /** with autoModel: the models Claude may not choose (say Fable, which costs most). One you chose yourself still counts */
  skipModels?: AiModel[]
  /** on Codex: its model ('' = Codex's default) and effort. Of their own, so Claude's are still there when you switch back */
  codexModel?: string
  codexEffort?: Effort
  /** on a Claude API key: what one run may cost at most (US$; none: RUN_BUDGET) */
  runBudget?: number
  enabled: boolean
  createdAt: number
  lastRun: number | null
  /** only on the copy one run is made with (never saved): another AI stands in for the automation's own (base) */
  stand?: { base: string; kind: boolean; switched: boolean }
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
  planRefs?: string[]
  activity?: Record<string, number>
  /** the skills it used: your notes, and those Claude Code has itself or from a plugin */
  skills?: string[]
  allTokens?: Pick<RunUsage, 'input' | 'output' | 'cacheRead' | 'cacheWrite'>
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
  /** Live while running, then frozen at the end of the run */
  status?: string | null
  /** who has it (claimed or finished it) */
  by?: string | null
  /** the model you chose for it, and the one an AI suggested (see modelFor) */
  model?: string | null
  pick?: string | null
  /** the kind of job you said it is (jobKinds.ts) */
  kind?: string | null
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
  /** on a provider that charges: about what it cost, by its prices (US$); null: not known */
  price?: number | null
}

export type ClaudeModel = '' | 'fable' | 'opus' | 'sonnet' | 'haiku'
export const CLAUDE_MODELS: ClaudeModel[] = ['', 'fable', 'opus', 'sonnet', 'haiku']
export type Effort = '' | 'low' | 'medium' | 'high' | 'xhigh' | 'max'
export const EFFORTS: Effort[] = ['', 'low', 'medium', 'high', 'xhigh', 'max']

/** A model as it's named to you. */
const claudeName = (m: string) => (m ? `Claude ${m[0].toUpperCase()}${m.slice(1)}` : 'Claude')

/** The model that takes over from one that needs usage credits you don't have ('' is Claude Code's default, whichever that is). */
const WITHOUT_CREDITS: Record<ClaudeModel, ClaudeModel | null> = { '': 'opus', fable: 'opus', opus: 'sonnet', sonnet: 'haiku', haiku: null }
/** which models were refused for want of usage credits, and when: by computer ("server" or a machine's id), then model */
const NO_CREDITS = 'claudeNoCredits'
/** such a model is tried again after this long (or when you tap Start now): you may have added credits */
const CREDITS_AGAIN = 24 * 60 * 60_000

/** This many of a project's runs failing one after another stop its queue: it's hardly the to-dos then */
const STOP_AFTER = 2

/** Why a run failed, in one line: Claude's (or Codex's) closing "✗ …" line, else the last one. */
export function failReason(output: string): string {
  const lines = output.split('\n').map((l) => l.trim()).filter(Boolean)
  const line = (lines.filter((l) => l.startsWith('✗ ')).at(-1) ?? lines.at(-1) ?? '').replace(/^✗ /, '')
  return line.length > 240 ? `${line.slice(0, 239).trimEnd()}…` : line || 'the run failed without saying why'
}

const SETTING = 'automations'
/** each project's "Who does what" list (jobKinds.ts) */
const KINDS = 'jobKinds'
const RUNS = 'automationRuns'
/** which to-dos were started for, tried again or held back (Automations.remember): a restart must not start failed ones over */
const MEMORY = 'automationMemory'
interface Memory {
  seen: Record<string, string[]>
  trouble: Record<string, Trouble>
  /** null: the second try has started */
  retries: Record<string, SavedBefore | null>
  carried: Record<string, SavedBefore>
}
interface Trouble {
  failed: number
  at: number
  reason: string
  held: string[]
}
/** a project's git from before a run, as JSON */
interface SavedBefore {
  projectId?: string
  before: SavedSnapshot | null
  repos: Record<string, SavedSnapshot>
  /** the same from when that run ended (none: couldn't be read, or kept before this was) */
  end?: SavedSnapshot | null
  endRepos?: Record<string, SavedSnapshot>
}
/** second tries and carried-on to-dos remembered over a restart, at most (the newest) */
const MAX_REMEMBERED = 50
/**
 * A run that's going: its to-dos and the snapshot taken before it, by automation. They're kept (not only in memory)
 * so a run Nodaro picks up after restarting (an update, say) still knows them, and still commits its work.
 */
const PENDING = 'automationPending'
interface PendingRun {
  switchReason?: string
  at: number
  /** the run's id, also in its folder on its computer (none: started before ids were kept) */
  id?: string
  tasks: { ref: string; text: string }[]
  /** what it runs on (Automation.engine), as that may be changed while it runs */
  engine?: string
  /** the model it runs on (none: started before it was always kept, on the automation's own; or on Codex or Ollama) */
  model?: string
  /** on a Claude API key: what it may cost (US$), kept free of the month's limit while it runs */
  budget?: number
  /** ...and it was sent to its computer, so it may have cost that (none: it never got that far) */
  sent?: boolean
  /** what it used is counted already (it was only wrapping up) */
  counted?: boolean
  /** a planning session: its note and the to-dos it's for (counted once it's written) */
  plan?: PlanRecord
  /** it's for a to-do with a kind of job, on that kind's AI; backup: another may take over at a limit */
  kind?: { backup: boolean }
  /** started by the clock: what Automation.timed was before, put back when a limit cuts it off */
  timed?: number
  /** only a try (TRY_NOTE) */
  trial?: boolean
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
const saveRepos = (m: RepoSnapshots): Record<string, SavedSnapshot> => Object.fromEntries([...m].map(([k, v]) => [k, saveSnapshot(v)]))
/** an earlier run for a to-do that didn't finish it: the project's git from before it, and from when it ended */
interface Unfinished {
  /** whose folders these are (kept before this was: not said) */
  projectId?: string
  before: Snapshot | null
  repos: RepoSnapshots
  end: Snapshot | null
  endRepos: RepoSnapshots
}
/** the server's limits, and those of the project's other computers by machine id */
const LIMITS = 'claudeLimits'
const MACHINE_LIMITS = 'claudeLimitsOn'
/** Codex's, by computer ("server" or a machine's id) */
const CODEX_LIMITS = 'codexLimits'
/** how much of each plan automations may use (usageCaps.ts) */
const CAPS = 'usageCaps'
/** Codex's limits seen longer ago than this are asked for again before a run starts (it's free) */
const CODEX_FRESH = 5 * 60_000
/** …and this often while they hold an automation back */
const HELD_LOOK = 30 * 60_000
/** automations that a ChatGPT limit, or a provider out of credit, stopped, and when: they wait for you (see full) */
const CODEX_FULL = 'codexLimitReached'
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
/** …for this long; then it's given up on */
const REJOIN_FOR = 24 * 60 * 60_000
const MAX_RUNS = 60
const MAX_OUTPUT = 12_000
/**
 * A backstop only: a run takes as long as its work does (a big to-do takes hours), and cutting it off wastes what it
 * did. One that's stuck is stopped by its formatter (see codingAgents.ts) when it says nothing; this is for when
 * that can't (no node there).
 */
const RUN_TIMEOUT = 24 * 60 * 60_000
const MIN_EVERY = 5
/** models on an automation's list, at most */
const MAX_MODELS = 12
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

/** Said to a run you only try, before switching its automation on. */
export const TRY_NOTE =
  '\n\nThis is only a try, before I switch this on: change nothing. Don’t claim, finish, file or edit any to-do, don’t make or change notes or files, and run nothing. Read what you need, then answer with what you would do, step by step, and what I would get (the note or message you would write, say). Keep it short.'

/** Said to the second try of a to-do that a smaller model didn't finish. */
export const RETRY_NOTE =
  '\n\nAn earlier session on a smaller model started this to-do and didn’t finish it. Its changes may still be in the files: look at git status and git diff first, keep what is right and correct or undo the rest.'

/** Said to the run that goes on with a to-do an earlier one left unfinished (cut off, failed, or it asked something). */
export const CONTINUE_NOTE =
  '\n\nAn earlier session started this to-do and didn’t finish it. Its changes may still be in the files: look at git status and git diff first, and go on from there.'

/** Claude is told which to-do its run is for, so it takes that one (not another the run didn't mark as started). */
export function claudeStep(prompt: string, tasks: RunTask[], commits = false): string {
  const t = tasks[0]
  if (!t || !aboutTodos(prompt)) return ''
  return `\n\nThis run is for to-do "${t.ref}": ${t.text.replace(/\s+/g, ' ').slice(0, 200)}${RESTART_NOTE}${commits ? COMMITS_NOTE : ''}`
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
/** Anthropic's servers do Claude Code's web search: other providers refuse the request (vLLM) or can't do it */
const NO_SEARCH = "'WebSearch'"

/** The claude command for a prompt and what it may do without asking (headless: anything not allowed is refused). */
export function claudeCommand(prompt: string, permission: Permission, engine: Engine | null = null, model = '', more: { effort?: Effort; fallback?: ClaudeModel; dirs?: string[]; budget?: number; ownNotes?: boolean } = {}): string {
  const may =
    permission === 'all'
      ? '--dangerously-skip-permissions'
      : permission === 'edit'
        ? `--permission-mode acceptEdits --allowedTools 'mcp__nodaro' 'mcp__reconnotes' ${NO_COMMANDS}`
        : `--allowedTools 'mcp__nodaro' 'mcp__reconnotes' ${NO_COMMANDS}`
  const own = engine?.kind === 'openai'
  // the project's other repositories (last: it takes every word up to the next option)
  const limits = own ? (permission === 'all' ? `${may} --disallowedTools ${NO_SEARCH}` : `${may} ${NO_SEARCH}`) : may
  const dirs = more.dirs?.length ? `${limits} --add-dir ${more.dirs.map(sh).join(' ')}` : limits
  // the run's own way to its notes (notesConfig), ahead of whatever Claude Code has saved for the folder
  const flags = more.ownNotes ? `${dirs} --mcp-config "$d/mcp.json"` : dirs
  if (engine && engine.kind !== 'anthropic') return `${engineEnv(engine)}claude --model ${sh(engine.model)} ${own && more.effort ? `--effort ${sh(more.effort)} ` : ''}-p ${sh(prompt)} ${flags}`
  const fallback = more.fallback && more.fallback !== model ? `--fallback-model ${sh(more.fallback)} ` : ''
  // (Claude on an API key: the same command, with a limit on what it costs)
  const env = engine ? engineEnv(engine) : ''
  const name = engine ? engine.model : model
  return `${env}claude ${name ? `--model ${sh(name)} ` : ''}${more.budget ? `--max-budget-usd ${more.budget.toFixed(2)} ` : ''}${more.effort ? `--effort ${sh(more.effort)} ` : ''}${fallback}-p ${sh(prompt)} ${flags}`
}

/**
 * The notes' connection for one run, written into its folder from the project's key file. Claude Code's saved setting
 * can hold a key that was since replaced, and a run with that one can't claim or finish anything.
 */
export function notesConfig(notes: NotesConnection): string {
  const json = JSON.stringify({ mcpServers: { nodaro: { type: 'http', url: notes.url, headers: { Authorization: 'Bearer %s' } } } })
  return `(umask 077; printf ${sh(json)} "$(cat ${notes.keyFile} 2>/dev/null)" > "$d/mcp.json")`
}

/** The terminal tab an automation runs in (its tmux session's label in the project). */
export const sessionLabel = (name: string) =>
  `auto-${name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 30)}`.replace(/-$/, '')

/**
 * The shell script that runs an automation: in the project's folder, in a tmux session of its own
 * (killed and made afresh each run; it stays open afterwards to read), waiting for it to end. Claude
 * Code's (or Codex's) steps are shown as they happen where node is there to format them. Without tmux: just run.
 * Prints what it showed; exits as Claude did.
 * Its folder (output, exit code, id) stays until the next run, so one that ended while the connection was down can still
 * be read: with adoptOnly, a run whose id is in `wanted` is picked up also when it has ended ('' is one without an id).
 */
export function runScript(o: { dir: string; command: string; session: string; pull: boolean; title: string; preload?: { url: string; model: string }; agent?: CodingAgent; prepare?: string; adoptOnly?: boolean; id?: string; wanted?: string[]; repos?: string[]; keyFile?: string }): string {
  const pre = o.preload
  const agent = o.agent ?? CLAUDE
  const inner = [
    'd="$1"',
    `st() { printf '%s' "$1" > "$d/state"; }`,
    `cd ${sh(o.dir)} || exit 3`,
    `echo ${sh(`▶ ${o.title}`)} | tee -a "$d/out"`,
    // the provider's key: from its file into this script only, and the file is gone before anything else runs
    o.keyFile ? `${ENGINE_KEY}=$(cat ${o.keyFile} 2>/dev/null); rm -f ${o.keyFile}` : '',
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
    o.prepare ?? '',
    `st ${sh(`Starting ${agent.title}`)}`,
    'if command -v node >/dev/null 2>&1; then',
    // (in the background with its pid kept, so the formatter can stop it when the model is stuck)
    `  { ${o.command} ${agent.stream} <${agent.stdin} 2>&1 & echo $! > "$d/pid"; wait $!; } | node "$d/fmt.cjs" "$d/usage.json" "$d/out" "$d/state" "$d/pid"; codes=("\${PIPESTATUS[@]}"); code=\${codes[0]}`,
    // the formatter itself failing is said too: without it nothing shows what Claude does, or notices it's stuck
    `  [ "\${codes[1]}" = 0 ] || echo ${sh('⚠ Nodaro couldn’t follow this run’s steps, so its record is incomplete: check its to-do.')} | tee -a "$d/out"`,
    // stopped after its to-do was finished: that's a success
    `  [ -f "$d/done-stopped" ] && code=0`,
    'else',
    `  ${o.command} <${agent.stdin} 2>&1 | tee -a "$d/out"; code=\${PIPESTATUS[0]}`,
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
    `command -v ${agent.program} >/dev/null || { echo ${sh(`${agent.title} isn’t installed for this user.`)} >&2; exit 127; }`,
    'd=$(mktemp -d) || exit 1',
    ...(o.id ? [`echo ${sh(o.id)} > "$d/id"`] : []),
    `log=${runLog(o.session)}; mkdir -p "$(dirname "$log")"`,
    ...(o.adoptOnly && o.wanted?.length
      ? [`mine() { [ -n "$old" ] && [ -f "$old/run.sh" ] && case "$(cat "$old/id" 2>/dev/null)" in ${o.wanted.map(sh).join('|')}) true;; *) false;; esac; }`]
      : ['mine() { false; }']),
    'last=',
    `printf '%s' ${sh(inner)} > "$d/run.sh"`,
    `printf '%s' ${sh(agent.formatter)} > "$d/fmt.cjs"`,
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
          // (without Codex's folder: tmux would pass it on to your own sessions. The run sets it itself, codexPrepare)
          `    env -u CODEX_HOME tmux new-session -d -s ${s} -c ${sh(o.dir)} -x 200 -y 50 "bash $d/run.sh $d tmux"`,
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

type ModelChoice = Pick<Automation, 'projectId' | 'engine' | 'autoModel' | 'skipModels' | 'planFirst' | 'models' | 'engineModel' | 'codexModel'> & { model?: string }
/** the models named for a to-do: yours, and the one an AI suggested */
type Named = { model?: string | null; pick?: string | null }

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
  /**
   * What went wrong with a project's to-do runs: how many failed in a row, why the last one did, and the to-dos held back
   * by that (in seen too) though they weren't tried. A run that succeeds lets those go on.
   */
  private trouble = new Map<string, Trouble>()
  /**
   * The runs a restart would spoil now: starting (until its session is up on its computer) or wrapping up (from its
   * session's end until its work is committed and its output kept). In between, the session goes on by itself through a
   * restart and is picked up after (pickUp).
   */
  private delicate = new Map<string, 'starting' | 'wrapping'>()
  /** Nodaro is about to close: start nothing new (settle) */
  private closing = false
  /** what remember() wrote last */
  private remembered = ''
  private timer: NodeJS.Timeout | null = null
  /** runs whose computer can't be reached now, by automation: call it to look again at once */
  private rejoining = new Map<string, () => void>()
  /** when Claude's limits may be asked for again for low-priority to-dos, by computer (lookForSpare) */
  private nextLook = new Map<string, number>()
  /** Codex's limits being asked for, and how that last went, by computer */
  private codexLooking = new Map<string, Promise<CodexLimits | null>>()
  private codexLooked = new Map<string, { at: number; error: string | null }>()
  /** when a Codex run last ended there: what was seen before is out of date */
  private codexUsed = new Map<string, number>()
  /** the reset each automation's cap was last told about */
  private capSaid = new Map<string, number>()
  /** when Codex was last signed in there */
  private codexAccount = new Map<string, number>()
  /** Nodaro is closing: runs cut off by that aren't over (the next start picks them up) */
  private stopped = false
  private usageLog: UsageLog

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
      signedInPlan?: (where: string, agent: CodingAgent['id']) => boolean
      signedOut?: (where: string, agent: CodingAgent['id']) => void
      /** commits what a run changed once its to-do is done (autoCommit.ts); none: never */
      commits?: AutoCommit
      /** your model with room for Claude Code's instructions (tests replace it) */
      engineContext?: (e: Engine) => Promise<{ engine: Engine; note: string | null }>
      /** a server update is about to restart Nodaro (autoUpdate.ts holding()): start no new runs */
      held?: () => boolean
      /** makes a plan's note (aiPlans.ts; tests replace it) */
      makePlan?: typeof makePlanNote
      /** can a provider's model do the work, how much fits in it and what does it cost? (engines.ts) */
      checks?: Pick<EngineChecks, 'check' | 'cost'>
      /** is a plan written, once its session ended? (tests replace it) */
      keepPlan?: typeof keepPlanNote
      /** how long to wait before looking for a lost run again, by try (tests make it short) */
      rejoinWait?: (tries: number) => number
      /** what an AI agent cost this month (agents.ts; tests replace it) */
      spend?: { spent: (agentId: string) => number; record: (agentId: string, usd: number) => void }
    },
  ) {
    this.recall()
    this.usageLog = new UsageLog(ctx.store)
    this.seedUsage()
  }

  /**
   * The project's repository `repo` is about to be, or has just become, its main folder (Projects.makeMain): what's kept
   * of its git for unfinished to-dos changes places with it. was: the old main's id as a repository (null: taken off).
   */
  swapMain(projectId: string, repo: string, was: string | null): void {
    const open = this.openTasks(this.ctx.projects.get(projectId))
    const moved = (u: Unfinished): Unfinished => {
      const repos = new Map(u.repos)
      const endRepos = new Map(u.endRepos)
      const before = repos.get(repo) ?? null
      const end = endRepos.get(repo) ?? null
      repos.delete(repo)
      endRepos.delete(repo)
      if (was && u.before) repos.set(was, u.before)
      if (was && u.end) endRepos.set(was, u.end)
      return { projectId, before, end, repos, endRepos }
    }
    // (a folder's to-dos can be another project's too: theirs stays as it is)
    const ours = (ref: string, u: Unfinished) => (u.projectId ? u.projectId === projectId : u.repos.has(repo) || open.has(ref))
    for (const [ref, u] of this.carried) if (ours(ref, u)) this.carried.set(ref, moved(u))
    for (const [ref, u] of this.retries) if (u && ours(ref, u)) this.retries.set(ref, moved(u))
    this.remember()
  }

  /** What was kept by remember(), after a restart. */
  private recall() {
    const m = this.ctx.store.getSetting<Partial<Memory>>(MEMORY)
    if (!m) return
    const load = (o: SavedBefore): Unfinished => ({ projectId: o.projectId, before: loadSnapshot(o.before), repos: loadRepos(o.repos), end: loadSnapshot(o.end), endRepos: loadRepos(o.endRepos ?? null) })
    for (const [k, v] of Object.entries(m.seen ?? {})) this.seen.set(k, new Set(v))
    for (const [k, v] of Object.entries(m.trouble ?? {})) this.trouble.set(k, v)
    for (const [k, v] of Object.entries(m.retries ?? {})) this.retries.set(k, v && load(v))
    for (const [k, v] of Object.entries(m.carried ?? {})) this.carried.set(k, load(v))
  }

  /** Keep which to-dos were started for, tried again or held back, so a restart (an update, say) doesn't start them over. */
  private remember() {
    const save = (o: Unfinished): SavedBefore => ({ projectId: o.projectId, before: o.before && saveSnapshot(o.before), repos: saveRepos(o.repos), end: o.end && saveSnapshot(o.end), endRepos: saveRepos(o.endRepos) })
    const m: Memory = {
      seen: Object.fromEntries([...this.seen].filter(([, v]) => v.size).map(([k, v]) => [k, [...v]])),
      trouble: Object.fromEntries(this.trouble),
      retries: Object.fromEntries([...this.retries].slice(-MAX_REMEMBERED).map(([k, v]) => [k, v && save(v)])),
      carried: Object.fromEntries([...this.carried].slice(-MAX_REMEMBERED).map(([k, v]) => [k, save(v)])),
    }
    const json = JSON.stringify(m)
    if (json === this.remembered) return
    this.remembered = json
    this.ctx.store.setSetting(MEMORY, m)
  }

  private get spend() {
    return this.ctx.spend ?? { spent: spentThisMonth, record: recordSpend }
  }

  private projectName(id: string): string {
    try {
      return this.ctx.projects.get(id).name
    } catch {
      return 'a removed project'
    }
  }

  /** The run history from before usage was counted, once. Runs didn't say what they ran on: as far as can be told. */
  private seedUsage() {
    try {
      const autos = new Map(this.list().map((a) => [a.id, a]))
      const rows = (this.ctx.store.getSetting<AutomationRun[]>(RUNS) ?? []).flatMap((r) => {
        const a = autos.get(r.automationId)
        if (!r.usage || !a) return []
        const u = r.usage
        const payer: Payer = u.price !== undefined ? 'provider' : !r.agent || r.agent.startsWith('Claude') ? 'claude' : r.agent.startsWith('Codex') ? 'codex' : 'own'
        return [{ at: r.ended ?? r.at, row: this.usageRow(a, payer, u, u.price) }]
      })
      this.usageLog.seed(rows)
    } catch (e) {
      log.warn(`automations: couldn’t count the earlier runs’ usage: ${(e as Error).message}`)
    }
  }

  /** price: about what was charged (US$; null: something, but not known what; undefined: nothing) */
  private usageRow(a: Pick<Automation, 'id' | 'projectId' | 'name'>, payer: Payer, u: Pick<RunUsage, 'model' | 'input' | 'output' | 'cacheRead' | 'cacheWrite'>, price?: number | null): UsageRow {
    return { automationId: a.id, projectId: a.projectId, name: a.name, project: this.projectName(a.projectId), model: u.model, payer, runs: 1, input: u.input, output: u.output, cacheRead: u.cacheRead, cacheWrite: u.cacheWrite, spentUsd: price ?? 0, unpriced: price === null ? 1 : 0 }
  }

  /** A session of a project that isn't an automation's run (judging a GitHub issue), on your Claude account or Codex's sign-in. */
  countSession(projectId: string, name: string, u: Pick<RunUsage, 'model' | 'input' | 'output' | 'cacheRead' | 'cacheWrite'>, ai: CappedAgent = 'claude') {
    this.usageLog.add(this.usageRow({ id: 'github', projectId, name }, ai, u))
    if (ai === 'codex') this.codexUsed.set(this.ctx.projects.get(projectId).machineId ?? 'server', Date.now())
  }

  /**
   * Until when such a session has to wait for the plan's limit, or your cap on it (ms); null: it can start. Codex is
   * asked first when that isn't fresh. Throws when your cap can't be kept, as Codex's limits couldn't be read.
   */
  async sessionLimit(projectId: string, ai: CappedAgent, model: string): Promise<number | null> {
    const a = { projectId, engine: ai, model }
    if (ai === 'codex') {
      const where = this.ctx.projects.get(projectId).machineId ?? 'server'
      if (!this.codexFresh(where)) await this.checkCodexLimits(projectId).catch((e: Error) => log.warn(`Codex’s limits: ${e.message}`))
      const trouble = this.capTrouble(a)
      if (trouble) throw new AutomationError(502, trouble)
    }
    return this.limitUntil(a)
  }

  /** What the automations used, and what the Claude API keys they can run on cost this month. Of some projects, or all. */
  usage(projects?: string[]): UsageSummary & { api: ApiSpend[] } {
    const used = projects && new Set(this.list().filter((a) => projects.includes(a.projectId)).map((a) => a.engine))
    const api = (this.ctx.engines?.() ?? [])
      .filter((e) => e.kind === 'anthropic' && (!used || used.has(e.id)))
      .map((e) => ({ id: e.id, name: e.name, spentUsd: Math.round(this.spend.spent(e.id) * 100) / 100, limitUsd: e.limitUsd ?? 0 }))
    return { ...this.usageLog.summary(projects), api }
  }

  /**
   * The same for an AI app, in words (mcp.ts, the tool "usage"): a project's key gets its project, a key for all notes
   * gets everything. Null: neither, so it isn't offered (other projects' names stay private).
   */
  usageFor(key: { id: string; all: boolean }): string | null {
    const all = this.ctx.projects.list()
    const mine = all.filter((p) => p.keyId === key.id)
    const of = mine.length ? mine : key.all ? all : []
    if (!of.length) return null
    const machines = new Map(of.map((p) => [p.machineId ?? null, this.ctx.projects.machineName?.(p) ?? 'the server']))
    const usage = this.usage(mine.length ? mine.map((p) => p.id) : undefined)
    return usageText({
      of: mine.length ? `project ${mine.map((p) => p.name).join(', ')}` : 'all projects',
      usage,
      plans: [...machines].map(([id, computer]) => ({ computer, limits: this.limits(id), codex: this.codexLimits(id) })),
      caps: this.caps(),
      api: usage.api,
    })
  }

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

  list(projectId?: string): (Automation & { running: boolean; session: string; todosGoTo: string | null; limitUntil: number | null; codexFull: number | null; creditOut: number | null; capped: boolean; capTrouble: string | null })[] {
    const all = (this.ctx.store.getSetting<Automation[]>(SETTING) ?? []).map((a) => ({ ...a, pull: a.pull ?? false, prompt: upgradePrompt(a.prompt) }))
    const takers = new Map<string, Automation>()
    for (const a of all) if (!takers.has(a.projectId) && this.takesTodos(a)) takers.set(a.projectId, a)
    // (made before "pull" existed: as it was)
    return all
      .filter((a) => !projectId || a.projectId === projectId)
      .map((a) => {
        const taker = takers.get(a.projectId)
        return { ...a, running: this.running.has(a.id), session: sessionLabel(a.name), todosGoTo: a.onReady && taker && taker.id !== a.id ? taker.name : null, limitUntil: this.limitUntil({ ...a, model: this.modelFor(a) }), capped: this.capped({ ...a, model: this.modelFor(a) }), capTrouble: this.capTrouble(a), codexFull: a.engine === 'codex' ? this.full(a) : null, creditOut: a.engine === 'codex' ? null : this.full(a) }
      })
  }

  /** The project's "Who does what" list. */
  kinds(projectId: string): JobKind[] {
    return this.ctx.store.getSetting<Record<string, JobKind[]>>(KINDS)?.[projectId] ?? []
  }

  setKinds(projectId: string, input: unknown): JobKind[] {
    this.ctx.projects.get(projectId)
    const list = cleanKinds(input, this.kinds(projectId), this.ctx.engines?.() ?? [])
    this.ctx.store.setSetting(KINDS, { ...this.ctx.store.getSetting<Record<string, JobKind[]>>(KINDS), [projectId]: list })
    return list
  }

  /** The kind of job you said a to-do is (null: everything else, or a kind that's gone). */
  private kindOf(projectId: string, t?: { kind?: string | null }): JobKind | null {
    return (t?.kind && this.kinds(projectId).find((k) => k.id === t.kind)) || null
  }

  /** The automation as it would run this to-do while nothing is at its limit. */
  private choiceFor(a: Automation, t?: { kind?: string | null }): Automation | null {
    const kind = this.kindOf(a.projectId, t)
    return kind && asChoice(a, kind.first, this.ctx.engines?.() ?? [], { kind: true, switched: false, backup: Boolean(kind.backup) })
  }

  /** Switched on, starts on Ready for AI, and can run (its AI agent is there). */
  private takesTodos(a: Automation): boolean {
    return a.enabled && a.onReady && !this.agentGone(a)
  }

  private agentGone(a: Pick<Automation, 'engine'>): boolean {
    return Boolean(a.engine && a.engine !== 'claude' && a.engine !== 'codex' && !this.ctx.engines?.().some((e) => e.id === a.engine))
  }

  private save(list: Automation[]) {
    this.ctx.store.setSetting(
      SETTING,
      list.map(({ running: _r, session: _s, todosGoTo: _t, limitUntil: _l, codexFull: _c, creditOut: _o, capped: _k, capTrouble: _e, ...a }: Automation & { capped?: boolean; capTrouble?: string | null; creditOut?: number | null; running?: boolean; session?: string; todosGoTo?: string | null; limitUntil?: number | null; codexFull?: number | null }) => a),
    )
  }

  /**
   * When your ChatGPT plan's limit, or a provider out of credit, stopped it (null: neither did). Codex tells the reset only
   * in words, and credit comes only from you, so nothing starts by itself until you start a run, or mark another to-do
   * Ready for AI (that one is tried).
   */
  private full(a: Pick<Automation, 'id' | 'engine' | 'stand'>): number | null {
    return !this.onClaude(a) ? (this.ctx.store.getSetting<Record<string, number>>(CODEX_FULL)?.[this.fullKey(a)] ?? null) : null
  }

  /** A kind's AI that isn't the automation's own runs out on its own, and doesn't hold the automation. */
  private fullKey(a: Pick<Automation, 'id' | 'engine' | 'stand'>): string {
    return a.stand?.kind && a.stand.base !== a.engine ? `${a.id}:${a.engine}` : a.id
  }

  private setFull(id: string, at: number | null) {
    const { [id]: was, ...rest } = this.ctx.store.getSetting<Record<string, number>>(CODEX_FULL) ?? {}
    if (at !== null || was !== undefined) this.ctx.store.setSetting(CODEX_FULL, at === null ? rest : { ...rest, [id]: at })
  }

  get(id: string): Automation {
    const a = this.list().find((x) => x.id === id)
    if (!a) throw new AutomationError(404, 'No such automation.')
    return a
  }

  runs(automationId?: string): AutomationRun[] {
    const done = this.ctx.store.getSetting<AutomationRun[]>(RUNS) ?? []
    const matches = (r: AutomationRun) => !automationId || r.automationId === automationId
    return [...Array.from(this.running.values()).filter(matches).map((r) => ({ ...r, tasks: this.displayTasks(r.tasks) })), ...done.filter(matches)]
  }

  // A to-do can finish before the terminal exits. Keep the original list for retries and commits.
  private displayTasks(tasks?: RunTask[]) {
    return tasks?.map((task) => ({ ...task, ...this.taskState(task.ref) }))
  }

  private clean(o: Partial<Automation>, base?: Automation): Omit<Automation, 'id' | 'createdAt' | 'lastRun' | 'timed'> {
    const projectId = String(o.projectId ?? base?.projectId ?? '')
    this.ctx.projects.get(projectId)
    const every = o.everyMinutes === undefined ? (base?.everyMinutes ?? null) : o.everyMinutes
    const everyMinutes = every === null || every === 0 ? null : Math.max(MIN_EVERY, Math.round(Number(every)) || MIN_EVERY)
    const onReady = o.onReady ?? base?.onReady ?? true
    const schedule = o.schedule === undefined ? (base?.schedule ?? null) : o.schedule && readSchedule(o.schedule)
    if (o.schedule && !schedule) throw new AutomationError(400, 'Choose at least one day, and a time.')
    if (!onReady && !everyMinutes && !schedule) throw new AutomationError(400, 'Say when it runs: when a to-do is marked Ready for AI, every so many minutes, or at a set time.')
    const permission = (['notes', 'edit', 'all'] as const).includes(o.permission as Permission) ? (o.permission as Permission) : (base?.permission ?? 'edit')
    const prompt = String(o.prompt ?? base?.prompt ?? DEFAULT_PROMPT).trim().slice(0, 4000)
    if (!prompt) throw new AutomationError(400, 'Give it something to do.')
    const engine = String(o.engine ?? base?.engine ?? 'claude')
    // checked when it's chosen – never when switching off or editing something else (its agent may be gone)
    if (o.engine !== undefined && engine !== 'claude' && engine !== 'codex' && !this.ctx.engines?.().some((e) => e.id === engine)) throw new AutomationError(400, 'That AI agent isn’t one of yours that Claude Code can run on (Ollama, a Claude API key, or an OpenAI-compatible one like OpenRouter, LM Studio or vLLM).')
    const key = this.engineOf({ engine })
    if (o.engine !== undefined && key?.kind === 'anthropic' && !key.limitUsd) throw new AutomationError(400, NO_LIMIT(key.name))
    const budget = Number(o.runBudget ?? base?.runBudget ?? RUN_BUDGET)
    if (!(budget >= MIN_BUDGET && budget <= 1000)) throw new AutomationError(400, `One run may cost between $${MIN_BUDGET.toFixed(2)} and $1000.`)
    const runBudget = Math.round(budget * 100) / 100
    const codexModel = String(o.codexModel ?? base?.codexModel ?? '').trim()
    if (!isCodexModel(codexModel)) throw new AutomationError(400, 'That doesn’t look like a Codex model’s name (like gpt-6.2-sol). Leave it empty for Codex’s default.')
    const codexEffort = (o.codexEffort ?? base?.codexEffort ?? '') as Effort
    if (!EFFORTS.includes(codexEffort)) throw new AutomationError(400, 'Choose low, medium, high, xhigh or max effort (or Codex’s default).')
    // the list is of one provider's models: another AI starts without it
    const same = !base || base.engine === engine
    const listed: unknown = engine === 'claude' || key?.kind === 'anthropic' ? [] : (o.models ?? (same ? base?.models : null) ?? [])
    const models: ListedModel[] = []
    for (const m of Array.isArray(listed) ? (listed as Partial<ListedModel>[]) : []) {
      const id = readModelName(m?.id)
      if (!id || (engine === 'codex' && !isCodexModel(id))) throw new AutomationError(400, `“${String(m?.id ?? '').slice(0, 80)}” doesn’t look like a model’s name.`)
      if (!models.some((x) => x.id === id)) models.push({ id, size: MODEL_SIZES.includes(m.size as ModelSize) ? (m.size as ModelSize) : 'medium' })
    }
    if (models.length > MAX_MODELS) throw new AutomationError(400, `Choose at most ${MAX_MODELS} models: every to-do’s menu shows them all.`)
    const wantsModel = String(o.engineModel ?? (same ? base?.engineModel : null) ?? '')
    // (one taken off the list: the agent's own again)
    const engineModel = models.some((m) => m.id === wantsModel) ? wantsModel : ''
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
    const skip: unknown = o.skipModels ?? base?.skipModels ?? []
    const skipModels = AI_MODELS.filter((m) => Array.isArray(skip) && skip.includes(m))
    if (skipModels.length === AI_MODELS.length) throw new AutomationError(400, 'Leave at least one model for Claude to choose from.')
    const switchAtLimit = (engine === 'claude' || engine === 'codex') && (o.switchAtLimit ?? base?.switchAtLimit) === true
    return { projectId, switchAtLimit, name: String(o.name ?? base?.name ?? '').trim().slice(0, 80) || 'Work on Ready for AI to-dos', prompt, onReady, everyMinutes, schedule, permission, engine, models, engineModel, pull: pull === true, model, effort, fallback, review, lowOnSpare, planFirst, autoModel, skipModels, codexModel, codexEffort, runBudget, enabled: o.enabled ?? base?.enabled ?? true }
  }

  create(o: Partial<Automation>): Automation {
    const a: Automation = { id: crypto.randomBytes(8).toString('hex'), createdAt: Date.now(), timed: Date.now(), lastRun: null, ...this.clean(o) }
    this.save([...this.list(), a])
    // what's ready now is what it's for: picked up at the next look
    return a
  }

  update(id: string, o: Partial<Automation> & { first?: boolean }): Automation {
    const base = this.get(id)
    const { first, ...rest } = o
    const next = { ...base, ...this.clean(rest, base) }
    // switched on, or moved: not at once for a time that's already past
    if (next.enabled && (!base.enabled || JSON.stringify(next.schedule) !== JSON.stringify(base.schedule ?? null))) next.timed = Date.now()
    // (another AI has a limit, or credit, of its own)
    if (next.engine !== base.engine) this.setFull(id, null)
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
    const { [projectId]: _gone, ...kinds } = this.ctx.store.getSetting<Record<string, JobKind[]>>(KINDS) ?? {}
    this.ctx.store.setSetting(KINDS, kinds)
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
    const out: (RunTask & { priority: Priority | null; order: number | null; at: number | null; pause: boolean; model: string | null; pick: string | null })[] = []
    // one that comes after unfinished to-dos isn't work yet: nothing to start for
    const graph = TaskGraph.build(this.ctx.sync)
    for (const n of v.meta.values()) {
      if (!v.canRead(n)) continue
      const doc = this.ctx.sync.getDoc(noteDocName(n.id))
      if (!doc) continue
      for (const t of findAiTasks(doc)) if ((t.status === 'ready' || t.stale) && !t.for && !graph.blocked(`${n.id}:${t.id}`)) out.push({ ref: `${n.id}:${t.id}`, text: t.text, priority: t.priority, order: t.order, at: t.at, pause: t.pause, model: t.model, pick: t.pick, ...(t.kind ? { kind: t.kind } : {}) })
    }
    // the run is told to do them in this order
    return byPriority(out).map(({ priority, order: _o, ...t }) => ({ ...t, force: priority === 'force', low: priority === 'low' }))
  }

  /** Of these to-dos, the ones it may start now: low-priority ones wait for spare limit when it's set to (your own model has none). */
  private startable<T extends QueuedTask>(a: Automation, tasks: T[], now = Date.now()): T[] {
    if (!a.lowOnSpare) return tasks
    return tasks.filter((t) => {
      if (!t.low) return true
      const x = this.choiceFor(a, t) ?? a
      return !this.onClaude(x) || this.spare(x, now, this.modelFor(x, t))?.state === 'now'
    })
  }

  /** The agent of yours an automation runs on (null: Claude, Codex, or it's gone). */
  private engineOf(a: Pick<Automation, 'engine'>): Engine | null {
    return this.onClaude(a) || a.engine === 'codex' ? null : (this.ctx.engines?.().find((e) => e.id === a.engine) ?? null)
  }

  /** The models a to-do may name: Claude's four, or the automation's own list (none on Ollama: one model does all). */
  private mayName(a: ModelChoice, name: string | null | undefined): string | null {
    if (!name) return null
    if (this.claudeModels(a)) return readAiModel(name)
    return this.hasList(a) && a.models?.some((m) => m.id === name) ? name : null
  }

  /** Does it run on a list of models you allowed: Codex, or a provider with many? */
  private hasList(a: Pick<Automation, 'engine'>): boolean {
    return a.engine === 'codex' || this.engineOf(a)?.kind === 'openai'
  }

  /**
   * The model a to-do runs on: the one you chose for it, else the one the planning session chose (when the automation
   * lets it), else the automation's. On Codex and another provider those are names on the automation's list; one that isn't
   * there (any more) counts as none. Ollama takes them all on one model.
   * A Claude model that needs usage credits you don't have: the next one down.
   */
  modelFor(a: ModelChoice, t?: Named): string {
    const chosen = this.chosenModel(a, t)
    if (!this.onClaude(a)) return chosen
    const skip: string[] = this.picked(a, t) ? (a.skipModels ?? []) : []
    let model: ClaudeModel | null = chosen as ClaudeModel
    while (model !== null && (this.lacksCredits(a.projectId, model) || skip.includes(model))) model = WITHOUT_CREDITS[model]
    // none left: the chosen one says why it can't
    return model ?? chosen
  }

  private chosenModel(a: ModelChoice, t?: Named): string {
    const pick = this.picked(a, t)
    if (this.claudeModels(a)) return this.mayName(a, t?.model) ?? (pick && allowedPick(pick as AiModel, a.skipModels ?? [])) ?? a.model ?? ''
    if (a.engine === 'codex') return this.mayName(a, t?.model) ?? pick ?? a.codexModel ?? ''
    const e = this.engineOf(a)
    if (e?.kind !== 'openai') return a.model ?? ''
    return this.mayName(a, t?.model) ?? pick ?? this.mayName(a, a.engineModel) ?? e.model
  }

  /** The model an AI picked for a to-do, when that's what counts: you chose none, and the automation lets AI choose. */
  private picked(a: ModelChoice, t?: Named): string | null {
    return (!this.mayName(a, t?.model) && a.autoModel && a.planFirst && this.mayName(a, t?.pick)) || null
  }

  /** How strong you marked a provider's model (one that isn't on the list: in between). */
  private sizeOf(a: ModelChoice, model: string): ModelSize {
    return a.models?.find((m) => m.id === model)?.size ?? 'medium'
  }

  /** The automation a project's to-dos are for: the one that takes them, else one that would (it's off, or on a timer). */
  private forTodos(projectId: string): Automation | undefined {
    const all = this.list(projectId).filter((a) => !this.agentGone(a))
    return all.find((a) => this.takesTodos(a)) ?? all.find((a) => a.enabled && aboutTodos(a.prompt)) ?? all.find((a) => a.onReady || aboutTodos(a.prompt))
  }

  /** The models to-dos of a project may name, when the automation that takes them has a list of its own (null: Claude's four). */
  private listFor(projectId: string): ListedModel[] | null {
    const a = this.forTodos(projectId)
    return a && this.hasList(a) ? (a.models ?? []) : null
  }

  /** The same, for an AI working with a project's key (mcp.ts link_tasks and create_task). */
  modelsForKey(keyId: string): ListedModel[] | null {
    const p = this.ctx.projects.list().find((x) => x.keyId === keyId)
    return p ? this.listFor(p.id) : null
  }

  /**
   * What the model menu of a note's to-dos offers: Claude's four (claude), and the lists of the automations that take
   * them, each model once. Several projects can share a note.
   */
  modelsForNote(noteId: string): { claude: boolean; models: ListedModel[]; kinds: { id: string; name: string; about: string }[] } {
    const models: ListedModel[] = []
    const kinds: { id: string; name: string; about: string; project: string }[] = []
    let claude = false
    let listed = false
    for (const p of this.ctx.projects.list()) {
      const a = this.forTodos(p.id)
      const key = a && p.keyId ? this.ctx.keys.get(p.keyId) : null
      if (!a || !key) continue
      const v = viewFor(this.ctx.sync, key)
      const n = v.meta.get(noteId)
      if (!n || !v.canRead(n)) continue
      // (a note can be seen by several projects: then each kind says whose it is)
      kinds.push(...this.kinds(p.id).map(({ id, name, about }) => ({ id, name, about, project: p.name })))
      const list = this.listFor(p.id)
      if (list) listed = true
      else if (this.claudeModels(a)) claude = true
      for (const m of list ?? []) if (!models.some((x) => x.id === m.id)) models.push(m)
    }
    const several = new Set(kinds.map((k) => k.project)).size > 1
    return { claude: claude || !listed, models, kinds: kinds.map(({ project, name, ...k }) => ({ ...k, name: several ? `${name} (${project})` : name })) }
  }

  /** Was this model refused lately for want of usage credits, on the project's computer? */
  private lacksCredits(projectId: string, model: string): boolean {
    const all = this.ctx.store.getSetting<Record<string, Partial<Record<ClaudeModel, number>>>>(NO_CREDITS)
    if (!all) return false
    try {
      const at = all[this.ctx.projects.get(projectId).machineId ?? 'server']?.[model as ClaudeModel]
      return at !== undefined && Date.now() - at < CREDITS_AGAIN
    } catch {
      return false
    }
  }

  private setNoCredits(machineId: string | null, model: string, at: number) {
    const all = this.ctx.store.getSetting<Record<string, Partial<Record<ClaudeModel, number>>>>(NO_CREDITS) ?? {}
    const where = machineId ?? 'server'
    this.ctx.store.setSetting(NO_CREDITS, { ...all, [where]: { ...all[where], [model]: at } })
  }

  /** You start it yourself: models refused for want of credits are tried again (you may have added some). */
  private forgetNoCredits(olderThan = 0) {
    const all = this.ctx.store.getSetting<Record<string, Partial<Record<ClaudeModel, number>>>>(NO_CREDITS)
    if (!all) return
    const recent = (o: Partial<Record<ClaudeModel, number>>) => Object.fromEntries(Object.entries(o).filter(([, at]) => olderThan > 0 && Date.now() - at < olderThan))
    this.ctx.store.setSetting(NO_CREDITS, Object.fromEntries(Object.entries(all).map(([where, o]) => [where, recent(o)])))
  }

  /**
   * Why none of a project's ready to-dos start by themselves any more (runs failed); null: they do, or one is running.
   * Start now goes on with them.
   */
  private stoppedFor(projectId: string): { at: number; reason: string } | null {
    const t = this.trouble.get(projectId)
    const autos = this.list(projectId)
    const taker = autos.find((a) => this.takesTodos(a))
    if (taker?.capTrouble && !autos.some((a) => a.onReady && a.running) && this.readyItems(projectId).length)
      return { at: this.codexLooked.get(this.ctx.projects.get(projectId).machineId ?? 'server')?.at ?? Date.now(), reason: taker.capTrouble }
    if (!t || !taker || autos.some((a) => a.onReady && a.running)) return null
    // (low-priority ones waiting for spare limit start by themselves later: they don't hide that the others won't)
    const ready = this.startable(taker, this.readyItems(projectId))
    const seen = this.seen.get(projectId)
    return ready.length && ready.every((x) => seen?.has(x.ref)) ? { at: t.at, reason: t.reason } : null
  }

  /** A temporary choice for one automatic run. Never change the saved engine or the task's model. */
  private route(a: Automation, now: number, task?: Named & { kind?: string | null; at?: number | null }): Automation | null {
    const kind = this.kindOf(a.projectId, task)
    if (kind) return this.routeKind(a, kind, now, task!)
    const model = this.modelFor(a, task)
    const codex = a.engine === 'codex'
    const unknownReset = a.switchAtLimit && codex && this.full(a) !== null
    if (!unknownReset && this.limitUntil({ ...a, model }, now) === null) return a
    if (!a.switchAtLimit || (!codex && !this.onClaude(a))) return null
    const machine = this.ctx.projects.get(a.projectId).machineId ?? null
    const engine = codex ? 'claude' : 'codex'
    if (!this.ctx.signedInPlan?.(machine ?? 'server', engine)) return null
    const other = { ...a, engine, autoModel: false }
    if (codex) {
      const size = this.sizeOf({ ...a, models: [...(a.models ?? []), ...CODEX_MODELS] }, model)
      const mapped = size === 'strong' ? 'opus' : size === 'small' ? 'haiku' : 'sonnet'
      other.model = allowedPick(mapped, a.skipModels ?? [])
      other.model = this.modelFor(other) as ClaudeModel
      if (this.lacksCredits(a.projectId, other.model)) return null
    } else {
      other.codexModel = codexOfSize(model === 'opus' || model === 'fable' ? 'strong' : model === 'haiku' ? 'small' : 'medium')
      if (this.limitUntil(other, now) !== null) this.recheckHeld(other, now)
    }
    return this.limitUntil(other, now) === null ? other : null
  }

  /** A to-do with a kind of job: its first choice, else the other one when that's at its limit (null: it waits). */
  private routeKind(a: Automation, kind: JobKind, now: number, task: Named & { at?: number | null }): Automation | null {
    const engines = this.ctx.engines?.() ?? []
    const first = asChoice(a, kind.first, engines, { kind: true, switched: false, backup: Boolean(kind.backup) })
    const room = (x: Automation, t?: Named) => {
      const model = this.modelFor(x, t)
      if (this.agentGone(x) || (this.onClaude(x) && this.lacksCredits(x.projectId, model))) return false
      const key = this.engineOf(x)
      const money = key?.kind === 'anthropic' ? this.budgetFor(x, key) : null
      if (money && money.budget < MIN_BUDGET && !money.waits) return false
      if (this.limitUntil({ ...x, model }, now) === null) return true
      if (x.engine === 'codex') this.recheckHeld(x, now)
      return false
    }
    const spent = this.full(first)
    if (room(first, task) && (spent === null || (task.at ?? 0) > spent)) return first
    if (!kind.backup) return null
    const other = asChoice(a, kind.backup, engines, { kind: true, switched: true, backup: true })
    const plan = other.engine === 'claude' || other.engine === 'codex'
    // as with the switch on the automation: Claude or Codex standing in run on a signed-in plan, not on a sign-in’s API key
    // (an API-key agent you chose by name in the list is its own thing, with its own monthly limit)
    if (plan && !this.ctx.signedInPlan?.(this.ctx.projects.get(a.projectId).machineId ?? 'server', other.engine as 'claude' | 'codex')) return null
    // (a plan's unknown reset is looked at again by backupReady; a provider out of credit stays out)
    if (!plan && this.full(other) !== null) return null
    return room(other) ? other : null
  }

  /** Only probe usage when there is work. Claude's probe costs a one-word reply. */
  private backupReady(other: Automation, now: number): boolean {
    const machine = this.ctx.projects.get(other.projectId).machineId ?? null
    if (other.engine === 'codex') {
      const full = this.full(other)
      if (full && now - full < CODEX_FRESH) return false
      if (!this.codexSeen(other, now, true) || !this.codexLimits(machine)?.windows.length) return false
      if (full) this.setFull(this.fullKey(other), null)
      return true
    }
    // (your own providers have no plan to look at)
    if (!this.onClaude(other)) return true
    const limits = this.limits(machine)
    if (!limits?.windows.length || Date.now() - limits.at > 10 * 60_000) {
      this.lookForSpare(other.projectId, now)
      return false
    }
    return true
  }

  private unblocked<T extends QueuedTask>(a: Automation, tasks: T[], now: number): T[] {
    return tasks.filter((t) => this.route(a, now, t) !== null)
  }

  /** Does it run on Claude's own models: on your plan, or on a Claude API key ('' is then the model of that agent)? */
  private claudeModels(a: Pick<Automation, 'engine'>): boolean {
    return this.onClaude(a) || this.engineOf(a)?.kind === 'anthropic'
  }

  private onClaude(a: Pick<Automation, 'engine'>): boolean {
    return !a.engine || a.engine === 'claude'
  }

  /** Is there spare limit for its low-priority to-dos? Null: it doesn't wait for that. */
  private spare(a: Automation, now: number, model: string = a.model ?? ''): ReturnType<typeof spareLimit> | null {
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

  /** when each to-do held for a run (hold) was marked Ready: put back if the run never claims it */
  private heldSince = new Map<string, number | null>()

  /** to-dos tried once more on a stronger model (tryStronger), with the project's git from before the first try (null: that second try has started) */
  private retries = new Map<string, Unfinished | null>()

  /** to-dos a run left unfinished (cut off, failed, gone after a restart, a question): the project's git from before it, for the one that goes on */
  private carried = new Map<string, Unfinished>()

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

  private noneReady(projectId: string): boolean {
    try {
      return this.readyItems(projectId).length === 0
    } catch {
      // couldn't be read: not known
      return false
    }
  }

  /** Pause all AI to-dos, or resume them (aiPauseAll.ts). */
  pauseAll(on: boolean): void {
    const pause = pauseAllOf(this.ctx.store)
    if (!on && pause) {
      // what a run that failed during the pause held back goes on with the rest (one stopped before it stays stopped)
      for (const [projectId, was] of this.trouble) {
        if (was.at < pause.since) continue
        for (const ref of was.held) this.seen.get(projectId)?.delete(ref)
        this.trouble.delete(projectId)
      }
      this.remember()
    }
    setPauseAll(this.ctx.store, on)
    this.ctx.onChange?.()
  }

  /**
   * Let one to-do start although all are paused (or take that back). Refused when no automation would take it: it
   * would just sit there.
   */
  letThrough(noteId: string, aiId: string, on: boolean): void {
    if (on) {
      const ref = `${noteId}:${aiId}`
      const takes = this.list().filter((a) => a.enabled && a.onReady && !this.agentGone(a))
      const project = takes.map((a) => a.projectId).find((id) => {
        try {
          return this.queued(id).some((t) => t.ref === ref)
        } catch {
          return false
        }
      })
      if (!project) throw new AutomationError(409, 'No automation takes this to-do, so it wouldn’t start. Switch one on in the Workspace, under Auto.')
      // asked for now: also one a run was already started for
      this.seen.get(project)?.delete(ref)
      // (the others a failed run held back stay noted, so they can still be started again)
      const was = this.trouble.get(project)
      if (was) this.trouble.set(project, { ...was, failed: 0, held: was.held.filter((x) => x !== ref) })
      this.remember()
    }
    setLetThrough(this.ctx.store, aiId, on)
    this.ctx.onChange?.()
  }

  /**
   * Every minute (or now, when asked from a to-do's menu): start what's due. Returns the names of the automations started.
   * again: you asked for it (Start now): to-dos still Ready for AI start a run even if one was started for them already
   * (that run failed, or ended without getting to them; else they'd never start again), also while Claude's limit is reached.
   */
  async tick(now = Date.now(), again = false): Promise<string[]> {
    const started: string[] = []
    if (!this.ctx.ready()) return started
    await this.keepClaims(now)
    // the restart could catch them starting: they start once the server is back (the to-dos stay Ready for AI)
    if (this.closing || this.ctx.held?.()) return started
    if (again) {
      this.seen.clear()
      this.trouble.clear()
      this.forgetNoCredits()
    }
    const pause = pauseAllOf(this.ctx.store)
    const letThrough = (ref: string) => Boolean(pause?.through.includes(ref.split(':')[1]))
    const all = this.list()
    const usable = all.filter((a) => a.enabled && !this.agentGone(a))
    // a project's to-dos go to one automation: the first that can take them (see the top)
    const takers = new Map<string, string>()
    for (const a of usable) if (a.onReady && !takers.has(a.projectId)) takers.set(a.projectId, a.id)
    // one run at a time per project (they work in the same folder), so a due timer goes before the taker, or it would
    // never start while to-dos are queued. Not twice running: the taker has run since, and of two the longest-waiting goes
    const lastRuns = new Map(all.map((a) => [a.id, a.lastRun ?? 0]))
    /** the set time it still has to run for */
    const slot = (a: Automation) => (a.schedule ? dueNow(a.schedule, a.timed ?? a.createdAt, now) : null)
    const due = (a: Automation) => slot(a) !== null || (Boolean(a.everyMinutes) && (!a.lastRun || now - a.lastRun >= a.everyMinutes! * 60_000))
    const turn = (a: Automation) => {
      const taker = takers.get(a.projectId)
      const last = a.lastRun ?? 0
      return taker !== a.id && due(a) && last <= (taker ? lastRuns.get(taker)! : Infinity) ? last : Number.MAX_SAFE_INTEGER
    }
    for (const a of [...usable].sort((x, y) => turn(x) - turn(y))) {
      // Each task may have a model with its own limit. Start now still overrides a hold.
      if (!again && a.engine === 'codex' && a.limitUntil !== null) this.recheckHeld(a, now)
      const unknownReset = !again && a.engine === 'codex' && a.switchAtLimit && this.full(a)
      if (unknownReset && this.limitUntil(a, now) === null) this.backupReady(a, now)
      const held = !again && !this.route(a, now)
      if (held && !a.onReady) continue
      const full = again || (a.switchAtLimit && a.engine === 'codex') ? null : this.full(a)
      let why: string | null = null
      let fresh: (RunTask & QueuedTask)[] = []
      let plan: RunTask[] | null = null
      if (takers.get(a.projectId) === a.id) {
        try {
          // all paused: only those let through, also past a pause point (they were picked one by one)
          const ready = pause ? this.queued(a.projectId) : this.readyItems(a.projectId)
          const seen = this.seen.get(a.projectId) ?? new Set<string>()
          // (one with a kind of job has an AI of its own: route says if that one has room)
          fresh = ready.filter((t) => !seen.has(t.ref) && (full === null || (t.at ?? 0) > full || this.kindOf(a.projectId, t)))
          // forget what's no longer ready, so marking it again starts a run again
          this.seen.set(a.projectId, new Set(ready.filter((t) => seen.has(t.ref)).map((t) => t.ref)))
          // one of the project's automations is at work: they start a run once it ends
          if (all.some((x) => x.projectId === a.projectId && this.running.has(x.id))) fresh = []
          if (pause) fresh = fresh.filter((t) => letThrough(t.ref))
          // low priority: only on spare limit (Start now starts them anyway, as does letting one through a pause)
          if (!again && !pause) {
            const may = this.startable(a, fresh, now)
            if (fresh.some((t) => !may.includes(t) && this.spare(a, now, this.modelFor(a, t))?.state === 'look')) this.lookForSpare(a.projectId, now)
            fresh = may
          }
          // plan first: the new ones wait a few minutes for more, then are planned together before the first of them starts
          // (they aren't marked seen, so they start after). Those a plan covers already go on meanwhile
          const step = a.planFirst && !pause && aboutTodos(a.prompt) ? planStep(fresh, this.plans(a.id), again ? null : now) : null
          if (step?.wait.length) fresh = fresh.filter((t) => !step.wait.includes(t))
          // the planning session runs on the automation's own model: held back, what it would plan waits too
          if (held && step?.plan.length) fresh = fresh.filter((t) => !step.plan.includes(t) || this.kindOf(a.projectId, t))
          if (!again) fresh = this.unblocked(a, fresh, now)
          // work of its own at a set time goes before the to-dos it takes, or a long queue would outlast that day
          const ownTime = !held && full === null && !aboutTodos(a.prompt) && slot(a) !== null
          if (ownTime) fresh = []
          if (fresh.length) why = `${fresh.length} to-do${fresh.length > 1 ? 's' : ''} marked Ready for AI`
          if (step?.plan.length && !held && !ownTime) {
            plan = step.plan
            why = `planning ${plan.length} to-dos before starting them`
          }
        } catch (e) {
          // its project is gone, say: the others still run
          log.warn(`automation “${a.name}”: ${(e as Error).message}`)
          continue
        }
      }
      // also not beside another automation of its project: two AIs in one folder undo and commit each other's work
      if (all.some((x) => x.projectId === a.projectId && this.running.has(x.id))) continue
      let timed = false
      // (all paused: a set time about the to-dos waits, and isn't used up)
      if (!why && !held && full === null && due(a) && !(pause && aboutTodos(a.prompt))) {
        const at = slot(a)
        if (this.nothingToDo(a, now)) {
          // its time came with nothing Ready: that was it, or a to-do marked hours later would start it
          // (one that only waits, for a limit to reset say, still starts later that day)
          if (at !== null && this.noneReady(a.projectId)) this.save(this.list().map((x) => (x.id === a.id ? { ...x, timed: now } : x)))
          continue
        }
        timed = true
        why = at === null ? `every ${a.everyMinutes} minutes` : `set for ${a.schedule!.time}${now - at > 10 * 60_000 ? ', started late' : ''}`
        // named, so it shows as being worked on, is committed when done and nobody else is handed it
        const first = aboutTodos(a.prompt) ? this.unblocked(a, this.startable(a, this.readyItems(a.projectId), now), now)[0] : undefined
        fresh = first ? [first] : []
      }
      // busy: it waits for a later look (its to-dos aren't marked seen, so they still start it)
      // (one waiting for its computer to answer takes no place)
      if (why && this.running.size - this.rejoining.size >= MAX_RUNNING) continue
      // (Codex's cap: only on limits seen a moment ago)
      const route = why && !again ? this.route(a, now, plan ? undefined : fresh[0]) : a
      if (!route) continue
      /** standing in because the usual one is at its limit (not: it's simply the one for this kind of job) */
      const instead = route !== a && (route.stand?.switched ?? true)
      if (why && !again && !instead && route.engine === 'codex' && !this.codexSeen(route, now)) continue
      // (the same while other runs may still need all that's left of its API key's month)
      if (why && this.waitsForMoney(route === a ? (this.choiceFor(a, plan ? undefined : fresh[0]) ?? a) : route)) continue
      const backup = route === a ? undefined : route
      if (backup && instead && !this.backupReady(backup, now)) continue
      if (why && plan) {
        void this.run(a.id, why, [], { plan, backup }).catch((e: Error) => log.warn(`automation “${a.name}”: ${e.message}`))
        started.push(a.name)
        continue
      }
      // one to-do per run: the others start a fresh run each once it ends (not marked seen, so they still start it)
      if (why && fresh.length) fresh = fresh.slice(0, 1)
      // (a timer's own run leaves it to the to-do automation too, should it fail)
      if (why && fresh.length && a.onReady) this.seen.set(a.projectId, new Set([...(this.seen.get(a.projectId) ?? []), ...fresh.map((t) => t.ref)]))
      if (why) {
        void this.run(a.id, why, fresh, { backup, timed }).catch((e: Error) => log.warn(`automation “${a.name}”: ${e.message}`))
        started.push(a.name)
      }
    }
    this.remember()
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

  /** The plans with questions you haven't answered, while a to-do they cover is still `open` (by id; after that, no session reads them). */
  planQuestions(allowed: (noteId: string) => boolean, open: Set<string>): { noteId: string; title: string; count: number; at: number }[] {
    const meta = this.ctx.sync.noteMeta()
    const out = new Map<string, { noteId: string; title: string; count: number; at: number }>()
    for (const a of this.list())
      for (const p of this.plans(a.id)) {
        const note = p.noteId ? meta.get(p.noteId) : undefined
        // (most plans are done with: their notes aren't opened)
        if (!note || note.trashedAt || out.has(p.noteId) || !p.refs.some((r) => open.has(r.slice(r.indexOf(':') + 1))) || !allowed(p.noteId)) continue
        const doc = this.ctx.sync.getDoc(noteDocName(p.noteId))
        const count = doc ? openPlanQuestions(doc) : 0
        if (count) out.set(p.noteId, { noteId: p.noteId, title: note.title || p.title, count, at: p.at })
      }
    return [...out.values()].sort((x, y) => y.at - x.at)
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

  /** What the other runs on this API key may still cost (US$): two at once mustn't both count on the same money. */
  private reserved(agentId: string, except: string): number {
    return Object.entries(this.ctx.store.getSetting<Record<string, PendingRun>>(PENDING) ?? {}).reduce((n, [k, v]) => n + (k !== except && v.engine === agentId ? (v.budget ?? 0) : 0), 0)
  }

  /** What a new run on this API key may cost (US$; under MIN_BUDGET: too little to start), and whether only runs going now are in the way. */
  private budgetFor(a: Pick<Automation, 'id' | 'runBudget'>, key: Engine): { budget: number; left: number; waits: boolean } {
    const left = (key.limitUsd ?? 0) - this.spend.spent(key.id)
    // (rounded down: never above what's left; the tiny extra is for sums like 10 - 9.9)
    const budget = Math.floor(Math.min(a.runBudget ?? RUN_BUDGET, left - this.reserved(key.id, a.id)) * 100 + 1e-6) / 100
    return { budget, left, waits: budget < MIN_BUDGET && left >= MIN_BUDGET }
  }

  /** Why it can't start just now: other runs may still need all that's left of its API key's month. Null: it can. */
  private waitsForMoney(a: Automation): string | null {
    const key = this.engineOf(a)
    return key?.kind === 'anthropic' && this.budgetFor(a, key).waits ? `Runs going now may still need all that’s left of ${key.name}’s month. Try again when one ends, or raise its monthly limit in Settings › AI agents.` : null
  }

  /** A run on an API key that can't be asked any more what it cost: counted as all it might have, so the month's limit still holds. */
  private chargeLost(v: PendingRun | null): number {
    if (!v?.budget || !v.sent || v.counted || !v.engine) return 0
    this.spend.record(v.engine, v.budget)
    return v.budget
  }

  /** A run that ended while Nodaro was down (nothing left to pick up): the to-dos it finished are committed now. */
  private async commitLate(p: Project, earlier: PendingRun, commits: boolean) {
    if (!commits || !this.ctx.commits) return
    const run = { tasks: earlier.tasks.map((t) => ({ ...t, ...this.taskState(t.ref) })), output: '' } as AutomationRun
    const before = loadSnapshot(earlier.before)
    const repos = loadRepos(earlier.repos)
    if (before || repos.size) {
      await this.commitRun(p, run, before, repos)
      await this.keepStart(p, run, before, repos)
    } else await this.cantCommit(p, run, 'Nodaro restarted while it ran, and had no record of the project’s git from before it started, so it can’t tell which changes are this run’s')
    if (run.output.trim()) log.info(`${p.name}: a run that ended while Nodaro was down: ${run.output.trim()}`)
  }

  /**
   * A run ended without finishing some of its to-dos: the project's git from before it is kept for the run that goes on
   * with them (else what this one changed would count as someone else's work, and stay behind uncommitted).
   * prior: what was kept from their tries before this one. always: also when nothing was changed.
   */
  private async keepStart(p: Project, run: AutomationRun, before: Snapshot | null, repos: RepoSnapshots, prior = new Map<string, Unfinished>(), always = false) {
    const tasks = (run.tasks ?? []).filter((t) => t.status && t.status !== 'done')
    if (!tasks.length) return
    const commits = this.ctx.commits
    if (!commits || (!before && !repos.size)) {
      // nothing known of the git before this run: what was known before it still holds. (none: only that it was started)
      for (const { ref } of tasks) {
        const v = prior.get(ref) ?? (always ? { before: null, repos: new Map(), end: null, endRepos: new Map() } : undefined)
        if (v) this.carried.set(ref, v)
      }
      return
    }
    const ssh = this.sshOf(p)
    // what finished to-dos of the same run needed is committed: that commit isn't the next run's
    const committed = (run.tasks ?? []).some((t) => t.status === 'done')
    const from = async (was: Snapshot, end: Snapshot | null | undefined, dir: string): Promise<Snapshot> =>
      end && end.head !== was.head && (committed || (await commits.onlyPulled(ssh, dir, was.head))) ? { ...was, head: end.head } : was
    const end = before ? await commits.snapshot(ssh, p.dir) : null
    const endRepos: RepoSnapshots = repos.size ? await this.snapshotRepos(p) : new Map()
    const start = before && (await from(before, end, p.dir))
    const starts: RepoSnapshots = new Map()
    for (const [id, was] of repos) {
      const r = p.repos?.find((x) => x.id === id)
      if (r) starts.set(id, await from(was, endRepos.get(id), r.dir))
    }
    const differs = (was: Snapshot, now: Snapshot | null | undefined) => !now || now.head !== was.head || Boolean(was.aside?.length || was.earlier) || changedPaths(was, now).length > 0
    const changed = Boolean(start && differs(start, end)) || [...starts].some(([id, was]) => differs(was, endRepos.get(id)))
    // (its computer can't be reached any more: end is null, so what it left is named instead of claimed)
    const v: Unfinished = { projectId: p.id, before: start, repos: starts, end, endRepos }
    for (const { ref } of tasks) {
      const second = this.retries.get(ref)
      if (second) this.retries.set(ref, v)
      if (!always && (second || !changed)) continue
      this.carried.delete(ref)
      this.carried.set(ref, v)
    }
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

  /** The run's to-dos it finished: what it changed becomes one commit (in each repository it changed), pushed, linked in each one's ✅ line. Returns the to-do that was handed back to AI for it, if any. */
  private async commitRun(p: Project, run: AutomationRun, before: Snapshot | null, repos: RepoSnapshots): Promise<string | null> {
    const done = (run.tasks ?? []).filter((t) => t.status === 'done').map((t) => t.ref)
    if (!done.length || !this.ctx.commits) return null
    if (!p.repos?.length) {
      const c = before && (await this.commitIn(p, run, done, { dir: p.dir, before, mode: p.commitMode }))
      return c ? this.handBack(p, run, done, [c]) : null
    }
    // one setting for the whole project: not chosen, CI in any of its repositories counts for all
    const mode = modeFor(p.commitMode, { ci: Boolean(before?.ci) || [...repos.values()].some((s) => s.ci) })
    if (mode === 'off') return null
    const stuck: CommitResult[] = []
    // one after another, each on its own: a push that fails in one doesn't stop the others
    for (const r of [{ id: '', name: undefined, dir: p.dir }, ...p.repos]) {
      const was = r.id ? repos.get(r.id) : before
      if (was) {
        const c = await this.commitIn(p, run, done, { dir: r.dir, before: was, mode, repo: r.name, repoId: r.id, keep: true })
        if (c) stuck.push(c)
      } else {
        // git couldn't be read before the run (or the main folder isn't a repository): only said when there's something uncommitted
        const now = await this.ctx.commits.snapshot(this.sshOf(p), r.dir)
        if (!now?.files.size) continue
        const why = `Nodaro couldn’t read its git before the run started, so it can’t tell which changes are this run’s`
        run.output += `\n\n⚠ Not committed${r.name ? ` in ${r.name}` : ''}: ${why}.`
        for (const ref of done) await this.ctx.commits.notCommitted(ref, why, null, r.name).catch(() => {})
      }
    }
    this.ctx.commits.forget(done)
    // (after all of them: a to-do that's Ready again takes no more lines about its other commits)
    return stuck.length ? this.handBack(p, run, done, stuck) : null
  }

  /** Commits that couldn't be pushed, for a reason an AI can take away: the to-do goes back to it, not to you. */
  private async handBack(p: Project, run: AutomationRun, done: string[], commits: CommitResult[]): Promise<string | null> {
    const [ref] = done
    if (!(await this.ctx.commits!.handBack(ref, commits))) {
      // (you reopened or removed it meanwhile: said under the others with the same commit)
      for (const other of done.slice(1)) for (const c of commits) await this.ctx.commits!.sayLeft(other, c)
      return null
    }
    // (so a run starts for it, though one was just started for it)
    this.seen.get(p.id)?.delete(ref)
    run.output += '\n\n↻ The to-do is Ready for AI again, to fix what kept its commit from being pushed.'
    return ref
  }

  /**
   * The files that now hold the work of to-dos that aren't finished: left by a run that was cut off or asked you
   * something, or being changed by another run going now. Their own commit takes them, so they're nothing for you to do.
   * One that's done, dropped or gone from its note never commits: what it left isn't waiting for anything.
   */
  private waitingWork(p: Project, repo: string, done: string[], before: Snapshot, now: Snapshot, committed: string[]): Waiting {
    const files = new Set<string>()
    const keepOut = new Set<string>()
    /** an unfinished to-do whose changes aren't known */
    let unsure = false
    /** what runs going now changed; unknown: one whose start isn't known */
    const busy = new Set<string>()
    let unknown = false
    const seen = this.openTasks(p)
    const open = (ref: string) => !done.includes(ref) && ['ready', 'working', 'question'].includes(this.taskState(ref).status ?? '')
    for (const map of [this.carried, this.retries])
      for (const [ref, u] of map) {
        const was = repo ? u?.repos.get(repo) : u?.before
        const end = repo ? u?.endRepos.get(repo) : u?.end
        if (!open(ref)) continue
        if (!u || !was || !end) {
          // (null: its second try is a run of its own, below. One of another project isn't about this folder)
          if (u && seen.has(ref)) unsure = true
          continue
        }
        const t = tryAfterCommit({ before: was, end }, before, now, committed)
        map.set(ref, repo ? { ...u, endRepos: new Map(u.endRepos).set(repo, t.end!) } : { ...u, end: t.end })
        for (const f of changedPaths(was, t.end!)) {
          keepOut.add(f)
          if (now.files.get(f) === t.end!.files.get(f)) files.add(f)
        }
      }
    const autos = new Map(this.list().map((a) => [a.id, a]))
    /** to-dos of the runs going now */
    const runs = new Set<string>()
    for (const [id, v] of Object.entries(this.ctx.store.getSetting<Record<string, PendingRun>>(PENDING) ?? {})) {
      for (const t of v.tasks) runs.add(t.ref)
      if (autos.get(id)?.projectId !== p.id || v.tasks.some((t) => done.includes(t.ref))) continue
      const was = loadSnapshot(repo ? v.repos?.[repo] : v.before)
      // (every other run going now is busy with its files, also one without an open to-do)
      if (was) for (const f of changedPaths(was, now)) busy.add(f)
      else unknown = true
      if (!v.tasks.some((t) => open(t.ref))) continue
      if (was) for (const f of changedPaths(was, now)) files.add(f)
      else unsure = true
    }
    // one an AI works on without a run of Nodaro's (a session in a terminal): what it changed isn't known
    if ([...seen].some(([ref, working]) => working && !done.includes(ref) && !runs.has(ref))) unsure = unknown = true
    return { files, keepOut: unsure ? null : new Set([...keepOut, ...files]), busy: unknown ? null : busy }
  }

  /** The to-dos the project's Claude can see that are Ready for AI, being worked on (true) or waiting for your answer. */
  private openTasks(p: Project): Map<string, boolean> {
    const out = new Map<string, boolean>()
    const key = p.keyId ? this.ctx.keys.get(p.keyId) : null
    if (!key) return out
    const v = viewFor(this.ctx.sync, key)
    for (const n of v.meta.values()) {
      const doc = v.canRead(n) ? this.ctx.sync.getDoc(noteDocName(n.id)) : null
      if (doc) for (const t of findAiTasks(doc)) if (t.status === 'ready' || t.status === 'working' || t.status === 'question') out.set(`${n.id}:${t.id}`, t.status === 'working' && !t.stale)
    }
    return out
  }

  /**
   * Commit what the run changed in one repository. Never throws: what went wrong is said in the run's output and under
   * its to-dos. Returns the commit when its first to-do is to be handed back to AI to get it pushed.
   */
  private async commitIn(p: Project, run: AutomationRun, done: string[], o: { dir: string; before: Snapshot; mode: Project['commitMode']; repo?: string; repoId?: string; keep?: boolean }): Promise<CommitResult | null> {
    const commits = this.ctx.commits!
    const inRepo = o.repo ? ` in ${o.repo}` : ''
    try {
      const c = await commits.afterRun({ ssh: this.sshOf(p), dir: o.dir, mode: o.mode, before: o.before, done, ...(o.keep ? { keep: true } : {}), rest: p.commitRest === true, review: this.ctx.projects.get(p.id).reviewFirst === true, fixing: commits.fixing?.(done[0], o.repo) === true, waiting: (now, committed) => this.waitingWork(p, o.repoId ?? '', done, o.before, now, committed) })
      if (!c) return null
      if ('error' in c) {
        run.output += `\n\n⚠ ${o.repo ? `${o.repo}: ` : ''}${c.error}`
        for (const ref of done) await commits.notCommitted(ref, c.error, null, o.repo).catch(() => {})
        return null
      }
      const short = c.hash.slice(0, 7)
      const what = c.files.length ? `Committed ${short}${inRepo} (${c.files.length} file${c.files.length === 1 ? '' : 's'})` : `${run.agent?.startsWith('Codex') ? 'Codex' : 'Claude'} committed itself${inRepo} (${short})`
      run.output += `\n\n🔀 ${what} ${c.pr ? `on ${c.branch}: ${c.pr}` : c.pushed ? `and pushed to ${c.branch}` : c.held ? `on ${c.branch}, waiting for your review before it’s pushed${c.problem ? ` (${c.problem})` : ''}` : `on ${c.branch}, not pushed: ${c.problem}`}.`
      if (c.skipped.length) run.output += `\n⚠ Left out (they look like secrets): ${c.skipped.join(', ')}.`
      if (c.named.length) run.output += `\nAlso committed, as the changes refer to them (left uncommitted from before the run): ${c.named.join(', ')}.`
      if (c.rest && 'hash' in c.rest) run.output += `\n🔀 Other changes in the project got a commit of their own, ${c.rest.hash.slice(0, 7)}${c.rest.pushed ? ', pushed' : c.held ? ', pushed along once you approve' : ', not pushed'}: ${c.rest.files.join(', ')}.`
      else if (c.rest) run.output += `\n⚠ Other changes in the project weren’t committed: ${c.rest.problem}`
      if (c.waiting.length) run.output += `\nLeft for the unfinished to-dos they belong to, committed when those are done: ${c.waiting.join(', ')}.`
      if (c.left.length) run.output += `\n⚠ Still not committed (changes from before the run): ${c.left.join(', ')}.`
      const linked = o.repo ? { ...c, repo: o.repo } : c
      // (only when an automation will take it: else it would just wait there)
      const taken = this.list().some((a) => a.projectId === p.id && this.takesTodos(a))
      const back = await commits.link(done[0], linked, taken)
      for (const ref of done.slice(1)) await commits.link(ref, linked, back && 'other')
      return back ? linked : null
    } catch (e) {
      run.output += `\n\n⚠ Couldn’t commit what it changed${inRepo}: ${(e as Error).message}`
      for (const ref of done) await commits.notCommitted(ref, `Couldn’t commit: ${(e as Error).message}`, null, o.repo).catch(() => {})
      return null
    }
  }

  /**
   * A project's AI work, for the Workspace's Jobs tab: the notes its to-dos come from (its key's view), how it commits,
   * and its automations' runs, newest first (the running ones too), each with its to-dos and what it said at the end.
   */
  jobsOf(projectId: string, limit = 40): { notes: string[]; next: string[]; pausedAt: string | null; limitUntil: number | null; capped: boolean; spareWait: { count: number; from: number | null } | null; stopped: { at: number; reason: string } | null; commitMode: string | null; runs: JobRun[] } {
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
    let stopped: { at: number; reason: string } | null = null
    try {
      stopped = this.stoppedFor(projectId)
    } catch {
      // its folder is gone
    }
    return { notes, next, pausedAt, limitUntil, capped: limitUntil !== null && Boolean(taker?.capped), spareWait, stopped, commitMode: p.commitMode ?? null, runs }
  }

  /** What became of a to-do: its status and who has it (null: it's gone). */
  private taskState(ref: string): { status: string | null; by: string | null } {
    const t = this.liveTask(ref)
    return t ? { status: t.stale ? 'ready' : t.status, by: t.by } : { status: null, by: null }
  }

  /** The to-do as it is in its note now. */
  private liveTask(ref: string) {
    const { noteId, aiId } = currentRef(this.ctx.sync, ref)
    const doc = this.ctx.sync.getDoc(noteDocName(noteId))
    return doc ? findAiTasks(doc).find((x) => x.id === aiId) : undefined
  }

  /**
   * A smaller model AI chose for a to-do (Auto) ended without finishing it: it's Ready for AI again, on the next
   * stronger one. Once per to-do, and only when the AI really ran (not when its computer was offline, say; Codex doesn't say
   * what it used when it failed, so its steps tell). A model
   * you chose yourself is left at that. Returns the model it's tried on next.
   */
  private async tryStronger(a: Automation, p: { keyId?: string | null }, run: AutomationRun, model: string, before: Snapshot | null, repos: RepoSnapshots): Promise<string | null> {
    const t = run.tasks?.length === 1 ? run.tasks[0] : null
    if (!t || !a.enabled || !a.onReady || !a.autoModel || !a.planFirst || !(run.usage || (a.engine === 'codex' && /^→ /m.test(run.output))) || this.retries.has(t.ref)) return null
    let next: string | null = this.claudeModels(a) ? strongerModel(model) : strongerListed(model, a.models ?? [])
    while (next && this.claudeModels(a) && a.skipModels?.includes(next as AiModel)) next = strongerModel(next)
    if (!next || (this.onClaude(a) && this.lacksCredits(a.projectId, next)) || (t.status !== 'ready' && t.status !== 'working')) return null
    const { noteId, aiId } = currentRef(this.ctx.sync, t.ref)
    const done = await changeTask(this.ctx, noteId, aiId, (x) => {
      // yours to choose, or another agent has it by now
      if (!this.picked(a, x) || this.modelFor(a, x) !== model || (x.status === 'working' && x.key !== p.keyId)) return false
      if (x.status !== 'ready' && x.status !== 'working') return false
      setAiAttrs(x.el, { status: 'ready', key: null, lease: null, note: null, pick: next })
      return true
    }).catch(() => false)
    if (!done) return null
    this.retries.set(t.ref, { before, repos, end: null, endRepos: new Map() })
    t.status = 'ready'
    return next
  }

  /**
   * A claim lasts 30 minutes unless renewed, and a run can take much longer without calling update_task: while it
   * goes, its claim is kept, so nobody else takes the to-do. (Not while its computer is out of reach.) A run started
   * for no to-do in particular (a timed one) picks its own: those claimed with the project's key since it started.
   */
  private async keepClaims(now: number) {
    for (const [id, run] of this.running) {
      if (this.rejoining.has(id)) continue
      let refs: string[] = run.tasks?.map((t) => t.ref) ?? []
      try {
        if (!refs.length) refs = this.claimedSince(this.get(id).projectId, run.at)
      } catch (e) {
        log.warn(`automations: couldn’t look for a run’s to-dos: ${(e as Error).message}`)
      }
      for (const ref of refs) {
        try {
          const a = this.get(id)
          const p = this.ctx.projects.get(a.projectId)
          const live = this.liveTask(ref)
          if (!p.keyId || live?.status !== 'working' || live.key !== p.keyId || (live.lease ?? 0) > now + LEASE_MS / 2) continue
          const { noteId, aiId } = currentRef(this.ctx.sync, ref)
          await changeTask(this.ctx, noteId, aiId, (x) => {
            if (x.status !== 'working' || x.key !== p.keyId) return false
            setAiAttrs(x.el, { lease: now + LEASE_MS })
            return true
          })
        } catch (e) {
          log.warn(`automations: couldn’t keep a to-do’s claim: ${(e as Error).message}`)
        }
      }
    }
  }

  /** The to-dos claimed with the project's key since then, whose claim still holds. */
  private claimedSince(projectId: string, since: number): string[] {
    const p = this.ctx.projects.get(projectId)
    const key = p.keyId ? this.ctx.keys.get(p.keyId) : null
    if (!key) return []
    const v = viewFor(this.ctx.sync, key)
    const out: string[] = []
    for (const n of v.meta.values()) {
      if (!v.canRead(n)) continue
      const doc = this.ctx.sync.getDoc(noteDocName(n.id))
      if (!doc) continue
      for (const t of findAiTasks(doc)) if (t.status === 'working' && !t.stale && t.key === key.id && (t.at ?? 0) >= since) out.push(`${n.id}:${t.id}`)
    }
    return out
  }

  /**
   * A run started for a to-do: it shows as "AI working" right away, not only once the AI gets round to
   * claim_task (some look around first; your own model may take minutes to load).
   */
  private async hold(p: Project, run: AutomationRun) {
    const t = run.tasks?.[0]
    if (!t || !p.keyId) return
    try {
      const key = this.ctx.keys.get(p.keyId)
      if (!key) return
      const { noteId, aiId } = currentRef(this.ctx.sync, t.ref)
      const by = this.agentName(key.id, t.ref) ?? key.name
      await changeTask(this.ctx, noteId, aiId, (x) => {
        if (x.for || (x.status !== 'ready' && !x.stale)) return
        this.heldSince.set(t.ref, x.at)
        const now = Date.now()
        setAiAttrs(x.el, { status: 'working', by, key: key.id, at: now, lease: now + LEASE_MS, note: STARTING_NOTE })
      })
    } catch (e) {
      log.warn(`automations: couldn’t mark a to-do as being worked on: ${(e as Error).message}`)
    }
  }

  /** The run is over, or isn't going to happen: those it never claimed are Ready for AI again. */
  private async unhold(tasks: { ref: string }[] = []) {
    for (const { ref } of tasks) {
      const at = this.heldSince.get(ref)
      this.heldSince.delete(ref)
      try {
        const { noteId, aiId } = currentRef(this.ctx.sync, ref)
        await changeTask(this.ctx, noteId, aiId, (x) => {
          if (x.status !== 'working' || x.note !== STARTING_NOTE) return
          setAiAttrs(x.el, { status: 'ready', key: null, lease: null, note: null, ...(at !== undefined ? { at } : {}) })
        })
      } catch {
        // the to-do is gone, or was taken back
      }
    }
  }

  /** A run failed after claiming its to-dos: they're Ready for AI again now, not only once the claim runs out. */
  private async release(p: { keyId?: string | null }, run: AutomationRun): Promise<void> {
    if (!p.keyId) return
    for (const t of run.tasks ?? []) {
      if (t.status !== 'working') continue
      const { noteId, aiId } = currentRef(this.ctx.sync, t.ref)
      const done = await changeTask(this.ctx, noteId, aiId, (x) => {
        // another agent has it by now
        if (x.status !== 'working' || x.key !== p.keyId) return false
        setAiAttrs(x.el, { status: 'ready', key: null, lease: null, note: null })
        return true
      }).catch(() => false)
      if (done) t.status = 'ready'
    }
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

  /** The same of your ChatGPT plan, for Codex there. Null: not seen yet, or it has none (an API key, not signed in). */
  codexLimits(machineId: string | null = null): CodexLimits | null {
    return this.ctx.store.getSetting<Record<string, CodexLimits>>(CODEX_LIMITS)?.[machineId ?? 'server'] ?? null
  }

  private saveCodexLimits(where: string, l: CodexLimits | null) {
    const { [where]: _was, ...rest } = this.ctx.store.getSetting<Record<string, CodexLimits>>(CODEX_LIMITS) ?? {}
    this.ctx.store.setSetting(CODEX_LIMITS, l ? { ...rest, [where]: l } : rest)
  }

  /** Signed in there anew, maybe to another account ("server" or a machine's id). */
  forgetCodexLimits(where: string) {
    this.saveCodexLimits(where, null)
    this.codexLooked.delete(where)
    this.codexAccount.set(where, Date.now())
    this.codexUsed.set(where, Date.now())
  }

  /** Ask Codex for its plan's limits and credits now. Free: no model is asked. */
  checkCodexLimits(projectId: string): Promise<CodexLimits | null> {
    const p = this.ctx.projects.get(projectId)
    const where = p.machineId ?? 'server'
    const going = this.codexLooking.get(where)
    if (going) return going
    const at = Date.now()
    const look = (async () => {
      try {
        const l = readCodexLimits(await this.sshOf(p).exec(CODEX_LIMITS_COMMAND, { timeoutMs: 45_000 }), at)
        // (signed in to another account meanwhile: this was about the old one)
        if ((this.codexAccount.get(where) ?? 0) <= at) this.saveCodexLimits(where, l)
        this.codexLooked.set(where, { at, error: null })
        return l
      } catch (e) {
        this.codexLooked.set(where, { at, error: (e as Error).message })
        throw new AutomationError(502, `Couldn’t read Codex’s limits: ${(e as Error).message}`)
      } finally {
        this.codexLooking.delete(where)
      }
    })()
    this.codexLooking.set(where, look)
    return look
  }

  /** How much of each plan automations may use. */
  caps(): UsageCaps {
    return { ...DEFAULT_CAPS, ...this.ctx.store.getSetting<Partial<UsageCaps>>(CAPS) }
  }

  setCap(agent: unknown, cap: unknown): UsageCaps {
    const c = readCap(cap)
    if ((agent !== 'claude' && agent !== 'codex') || !c) throw new AutomationError(400, 'A cap is a whole percentage from 1 to 99, or none.')
    const caps = { ...this.caps(), [agent]: c }
    this.ctx.store.setSetting(CAPS, caps)
    return caps
  }

  private capFor(agent: CappedAgent) {
    const c = this.caps()[agent]
    return c.fiveHour === null && c.week === null ? null : c
  }

  /**
   * May a run on Codex start by itself, as far as its cap goes? Not before its limits were seen a moment ago: they're asked
   * for in the background, and the to-dos start after that (limitUntil then says whether the cap holds them back).
   */
  private codexSeen(a: Automation, now: number, requirePlan = false): boolean {
    if (!requirePlan && !this.capFor('codex')) return true
    const where = this.ctx.projects.get(a.projectId).machineId ?? 'server'
    if (this.codexFresh(where)) return true
    const last = this.codexLooked.get(where)
    if (this.codexLooking.has(where) || (last?.error && Date.now() - last.at < CODEX_FRESH)) return false
    void this.checkCodexLimits(a.projectId).then(
      () => (this.sayCapped(a), this.tick(Math.max(now, Date.now()))),
      (e: Error) => (log.warn(`automation “${a.name}”: ${e.message}`), this.ctx.onChange?.()),
    ).catch((e: Error) => log.warn(`automations: ${e.message}`))
    return false
  }

  /** Were Codex's limits there seen a moment ago, and not used since? (By this server's own clock: a tick's may be another one in tests.) */
  private codexFresh(where: string): boolean {
    const last = this.codexLooked.get(where)
    return Boolean(last && !last.error && Date.now() - last.at < CODEX_FRESH && last.at >= (this.codexUsed.get(where) ?? 0))
  }

  /** Its to-dos wait because of your cap: said once per reset, as no run ends to tell you. */
  private sayCapped(a: Automation): boolean {
    const model = this.modelFor(a)
    const until = this.limitUntil({ ...a, model })
    if (until === null || !this.capped({ ...a, model })) return false
    if (this.capSaid.get(a.id) === until) return true
    this.capSaid.set(a.id, until)
    const name = a.engine === 'codex' ? 'Codex' : 'Claude'
    this.ctx.notifier.alert({ title: `Your cap for ${name} is reached: ${a.name}`, message: `${this.ctx.projects.get(a.projectId).name}: the to-dos that are left go on by themselves in about ${waitText(until - Date.now())}. Start now goes past the cap.`, link: null, failed: false })
    return true
  }

  /** Held back by what was seen a while ago: look again now and then, as another account or plan may be in use since. */
  private recheckHeld(a: Automation, now: number) {
    const where = this.ctx.projects.get(a.projectId).machineId ?? 'server'
    if (this.limitUntil(a, now) === null || Date.now() - (this.codexLooked.get(where)?.at ?? 0) < HELD_LOOK) return
    void this.checkCodexLimits(a.projectId).catch((e: Error) => log.warn(`automation “${a.name}”: ${e.message}`))
  }

  /** Why its cap can't be kept, so nothing starts by itself (null: it can). */
  private capTrouble(a: Pick<Automation, 'projectId' | 'engine'>): string | null {
    if (a.engine !== 'codex' || !this.capFor('codex')) return null
    try {
      const error = this.codexLooked.get(this.ctx.projects.get(a.projectId).machineId ?? 'server')?.error
      return error ? `Codex’s limits couldn’t be read, so your cap can’t be kept (${error})` : null
    } catch {
      return null
    }
  }

  /** Until when your Claude (or ChatGPT) plan would refuse its runs (ms); null: it wouldn't. Your own model has no limit. */
  private refusedUntil(a: Pick<Automation, 'projectId' | 'engine'> & { model?: string }, now = Date.now()): number | null {
    const codex = a.engine === 'codex'
    if (!codex && !this.onClaude(a)) return null
    try {
      const machineId = this.ctx.projects.get(a.projectId).machineId ?? null
      return blockedUntil(codex ? this.codexLimits(machineId) : this.limits(machineId), codex ? '' : (a.model ?? ''), now)
    } catch {
      return null
    }
  }

  /** Until when a plan's limit, or your cap on it, holds an automation back (ms); null: it can run. */
  limitUntil(a: Pick<Automation, 'projectId' | 'engine'> & { model?: string }, now = Date.now()): number | null {
    const codex = a.engine === 'codex'
    if (!codex && !this.onClaude(a)) return null
    const refused = this.refusedUntil(a, now)
    try {
      const machineId = this.ctx.projects.get(a.projectId).machineId ?? null
      const cap = capUntil(codex ? this.codexLimits(machineId) : this.limits(machineId), this.caps()[codex ? 'codex' : 'claude'], now)
      return cap === null ? refused : Math.max(cap, refused ?? 0)
    } catch {
      return refused
    }
  }

  /** Is it your cap that holds it back, not the plan itself? */
  private capped(a: Pick<Automation, 'projectId' | 'engine'> & { model?: string }, now = Date.now()): boolean {
    return this.refusedUntil(a, now) === null && this.limitUntil(a, now) !== null
  }

  /** A run that failed: was it cut off by the limit? Then until when (what its last line says is kept, if Claude Code's data didn't). */
  private cutOff(a: Pick<Automation, 'projectId' | 'engine'> & { model?: string }, output: string, machineId: string | null, now: number): number | null {
    const known = this.refusedUntil(a, now)
    const line = limitLine(output)
    if (known !== null || !line) return known
    const w = windowFromLine(line, now)
    const l = this.limits(machineId)
    this.saveLimits({ at: now, status: 'rejected', windows: [...(l?.windows ?? []).filter((x) => x.name !== w.name), w] }, machineId)
    return this.refusedUntil(a, now)
  }

  /** Codex said its limit is reached: until when, if it tells (then its to-dos go on by themselves after that). */
  private async codexReset(a: Automation, p: { id: string; machineId?: string | null }, now: number): Promise<number | null> {
    this.codexUsed.set(p.machineId ?? 'server', now)
    await this.codexLooking.get(p.machineId ?? 'server')?.catch(() => {})
    await this.checkCodexLimits(p.id).catch((e: Error) => log.warn(`automation “${a.name}”: ${e.message}`))
    return this.refusedUntil({ ...a, engine: 'codex' }, now)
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
      .map((a) => {
        const run = this.running.get(a.id)
        const tasks = this.displayTasks(run?.tasks) ?? []
        const active = tasks.filter((t) => t.status === 'working')
        const phase = !tasks.length || active.length ? null : tasks.some((t) => t.status === 'ready') ? 'Waiting to start' : 'Finishing up'
        return {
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
          since: run?.at ?? Date.now(),
          agent: run?.agent ?? 'Claude',
          stepAt: run?.stepAt ?? null,
          tasks: active.map((t) => t.text),
          refs: active.map((t) => t.ref),
          why: phase ?? run?.why ?? '',
          step: phase ?? run?.step ?? null,
          detail: phase ? null : run?.detail ?? null,
        }
      })
  }

  /** The to-do a running automation works on, when its run is for just one. */
  taskOfRun(keyId: string, automationId: string | null): string | null {
    if (!automationId || !this.agentName(keyId, null, automationId)) return null
    const tasks = this.running.get(automationId)?.tasks ?? []
    return tasks.length === 1 ? tasks[0].ref : null
  }

  /**
   * The AI of another run going now that's for this to-do (null: none, or the connection isn't a run's). Two can name
   * one only when you start a second by hand after the first one's claim ran out: the newer one has it.
   */
  otherRunOn(keyId: string, ref: string, automationId: string | null): string | null {
    if (!automationId) return null
    const own = this.running.get(automationId)
    const since = own?.tasks?.some((t) => t.ref === ref) ? own.at : -Infinity
    for (const [id, run] of this.running) {
      if (id === automationId || run.at <= since || !run.tasks?.some((t) => t.ref === ref)) continue
      const name = this.agentName(keyId, ref, id)
      if (name) return name
    }
    return null
  }

  /** The project key is shared with manual tabs. Only automation connections identify their run. */
  agentName(keyId: string, ref: string | null, automationId?: string | null): string | null {
    if (!automationId && !ref) return null
    for (const [id, run] of this.running) {
      if (automationId && id !== automationId) continue
      if (!run.agent) continue
      const a = this.list().find((x) => x.id === id)
      if (!a) continue
      let p
      try {
        p = this.ctx.projects.get(a.projectId)
      } catch {
        continue
      }
      if (p.keyId !== keyId) continue
      // Internal claims and older connections can still identify an assigned to-do.
      if (!automationId && !run.tasks?.some((t) => t.ref === ref)) continue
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

  private names(ids: Iterable<string>): string[] {
    const all = this.list()
    return [...ids].map((id) => all.find((a) => a.id === id)?.name ?? id)
  }

  /** Names of the runs a server restart would spoil right now: just starting, or wrapping up (see delicate). */
  busyNames(): string[] {
    return this.names(this.delicate.keys())
  }

  /** Names of all the automations running right now. */
  runningNames(): string[] {
    return this.names(this.running.keys())
  }

  /** Nodaro is about to close: start nothing new, and give runs that are starting or wrapping up this long to get through it. */
  async settle(ms: number): Promise<void> {
    this.closing = true
    const until = Date.now() + ms
    if (this.delicate.size) log.info(`waiting for ${this.busyNames().join(', ')} to start up or save its work`)
    while (this.delicate.size && Date.now() < until) await new Promise((r) => setTimeout(r, 100))
  }

  /** Names of the runs going now that a Ready for AI to-do waits for: any in a project with an automation that takes them. */
  busyOnReady(): string[] {
    const list = this.list()
    const takes = new Set(list.filter((a) => a.enabled && a.onReady).map((a) => a.projectId))
    return list.filter((a) => a.running && takes.has(a.projectId)).map((a) => a.name)
  }

  /**
   * "Run now" from the Workspace: says straight away why it can't start (instead of failing unseen), and an automation
   * for the to-dos is given the ones Ready for AI, so its run lists them and they don't start another run.
   * trial ("Try it once"): it's told to change nothing and say what it would do, with only your notes in reach.
   */
  runByHand(id: string, trial = false): void {
    const a = this.get(id)
    const look = this.rejoining.get(id)
    if (look) {
      look()
      throw new AutomationError(409, 'Its last run may still be going on a computer that can’t be reached just now. Nodaro is looking for it again.')
    }
    if (this.running.has(id)) throw new AutomationError(409, 'It’s running already.')
    if (this.agentGone(a)) throw new AutomationError(409, 'Its AI agent is gone or switched off: choose another in the automation.')
    // (one refused just now stays noted: that run said the next one is on another model)
    this.forgetNoCredits(10 * 60_000)
    let tasks: RunTask[] = []
    if (!trial && (a.onReady || aboutTodos(a.prompt))) {
      try {
        tasks = this.readyItems(a.projectId)
        // one run, one model: those up to the first that needs another
        const other = tasks.findIndex((t) => this.kindOf(a.projectId, t)?.id !== this.kindOf(a.projectId, tasks[0])?.id || this.modelFor(a, t) !== this.modelFor(a, tasks[0]))
        if (other > 0) tasks = tasks.slice(0, other)
      } catch {
        tasks = []
      }
      // one to-do per run, named: the next run takes the next one
      tasks = tasks.slice(0, 1)
    }
    // said here: the run itself starts in the background
    const kind = this.kindOf(a.projectId, tasks[0])
    const x = this.choiceFor(a, tasks[0]) ?? a
    if (kind && this.agentGone(x)) throw new AutomationError(409, `The AI for “${kind.name}” is gone or switched off: choose another in Who does what.`)
    const short = this.waitsForMoney(x)
    if (short) throw new AutomationError(409, short)
    if (tasks.length) {
      const seen = this.seen.get(a.projectId) ?? new Set<string>()
      for (const t of tasks) seen.add(t.ref)
      this.seen.set(a.projectId, seen)
      this.remember()
    }
    void this.run(id, trial ? 'a try, to see what it would do' : 'run by hand', tasks, { trial }).catch((e: Error) => log.warn(`automation “${a.name}”: ${e.message}`))
  }

  /** Run it now (or because it's due). */
  /**
   * After a restart: runs still going from before (the server forgot them; Claude didn't stop) are picked up, so they
   * show as running, aren't started over (that would kill them), and end with their output and notification as usual.
   */
  async pickUp(): Promise<void> {
    if (!this.ctx.ready()) return
    // runs of automations deleted since: nobody follows them, and what they may have cost isn't kept free for ever
    const known = new Set(this.list().map((a) => a.id))
    for (const [id, v] of Object.entries(this.ctx.store.getSetting<Record<string, PendingRun>>(PENDING) ?? {})) {
      if (known.has(id) || this.running.has(id)) continue
      await this.unhold(v.tasks)
      this.chargeLost(v)
      this.setPending(id, null)
    }
    // one whose agent is gone isn't looked for: its to-dos don't go on showing as worked on
    for (const a of this.list()) if (!a.running && this.agentGone(a)) await this.unhold(this.pending(a.id)?.tasks)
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

  async run(id: string, why = 'run by hand', tasks: RunTask[] = [], opts: { adoptOnly?: boolean; plan?: RunTask[]; backup?: Automation; /** started by the clock */ timed?: boolean; /** only says what it would do */ trial?: boolean } = {}): Promise<AutomationRun> {
    const saved = this.get(id)
    const kind = opts.plan ? null : this.kindOf(saved.projectId, tasks[0])
    const usual = this.choiceFor(saved, opts.plan ? undefined : tasks[0])
    // (a run picked up after a restart goes on as the AI it was started on)
    const picked = opts.adoptOnly ? this.pending(id) : null
    const adopted = picked?.engine && (picked.kind || picked.engine !== (saved.engine || 'claude')) ? asChoice(saved, { engine: picked.engine, model: picked.model ?? '' }, this.ctx.engines?.() ?? [], { kind: Boolean(picked.kind), switched: Boolean(picked.switchReason), backup: picked.kind ? picked.kind.backup : Boolean(saved.switchAtLimit) }) : null
    const chosenAi = opts.backup ?? adopted ?? usual ?? saved
    const trial = opts.trial || Boolean(picked?.trial)
    /** what its set times were done up to before this run (undefined: not started by the clock) */
    const timedBefore = opts.timed ? (saved.timed ?? saved.createdAt) : picked?.timed
    const a: Automation = trial ? { ...chosenAi, permission: 'notes', onReady: false, planFirst: false, pull: false } : chosenAi
    /** the usual AI is at its limit, and this one stands in */
    const standingIn = Boolean(opts.backup && (opts.backup.stand?.switched ?? true))
    /** what the to-do itself says (its model): not for a plan, nor on a stand-in */
    const named = opts.plan || standingIn ? undefined : tasks[0]
    if (this.running.has(id)) throw new AutomationError(409, 'It’s running already.')
    const p = this.ctx.projects.get(a.projectId)
    // what an earlier run of it (going when Nodaro restarted) was for, in case this one turns out to be picking it up
    const earlier = this.pending(id)
    // (picked up: what it was started on, also when you chose another since)
    const on = (opts.adoptOnly && earlier?.engine) || a.engine || 'claude'
    const agent = on === 'codex' ? CODEX : CLAUDE
    const first = usual ?? saved
    const primary = { ...first, model: this.modelFor(first, opts.plan ? undefined : tasks[0]) }
    const reason = this.capped(primary) ? 'reached your cap' : this.limitUntil(primary) !== null || this.full(primary) !== null ? 'reached its plan limit' : 'isn’t available'
    const firstName = primary.engine === 'codex' ? 'Codex' : this.onClaude(primary) ? 'Claude' : (this.engineOf(primary)?.name ?? 'Its usual AI')
    const switched = standingIn ? `${firstName} ${reason}` : opts.adoptOnly ? earlier?.switchReason : undefined
    if (switched) why = (this.engineOf({ engine: on })?.name ?? agent.name) + ' because ' + switched + ' · ' + why
    if (kind) why = `${kind.name} · ${why}`
    let chosen = this.engineOf({ engine: on })
    /** a provider with models of its own (OpenRouter, LM Studio, vLLM…), not Ollama */
    const own = chosen?.kind === 'openai'
    /** Claude itself, on an API key of yours */
    const api = chosen?.kind === 'anthropic'
    const ollama = Boolean(chosen) && !chosen?.kind
    const apiName = (m: string) => `${m ? claudeName(m) : (chosen?.model ?? 'Claude')} (API key)`
    /** what it may cost at most (US$), on an API key */
    let budget = opts.adoptOnly ? earlier?.budget : undefined
    if (this.agentGone({ engine: on })) throw new AutomationError(409, 'Its AI agent is gone or switched off: choose another in the automation.')
    const short = opts.adoptOnly ? null : this.waitsForMoney(a)
    if (short) throw new AutomationError(409, short)
    const codex = agent === CODEX
    // the to-do it's for may have a model of its own (not on Ollama)
    let model = this.modelFor(a, named)
    const wantedModel = this.chosenModel(a, named)
    if (chosen && own) chosen = { ...chosen, model }
    const agentModel = chosen?.model ?? ''
    if (chosen && api) chosen = { ...chosen, model: model || agentModel }
    const run: AutomationRun = {
      id: crypto.randomBytes(6).toString('hex'),
      automationId: id,
      at: Date.now(),
      ended: null,
      why,
      ok: null,
      output: '',
      agent: api ? apiName(model) : chosen ? chosen.model : codex ? codexTitle(model) : claudeName(model),
      step: chosen && ollama ? `Getting ${chosen.model} ready on Ollama` : 'Starting',
      stepAt: Date.now(),
      ...(tasks.length ? { tasks: tasks.map((t) => ({ ref: t.ref, text: t.text })) } : {}),
    }
    this.running.set(id, run)
    if (switched && !opts.adoptOnly) this.ctx.notifier.alert({ title: `${agent.name} is taking over: ${a.name}`, message: `${p.name}: ${switched}.`, link: null, failed: false })
    // (only looking for one that's going: nothing to spoil)
    if (!opts.adoptOnly) this.delicate.set(id, 'starting')
    if (!opts.adoptOnly) {
      this.ctx.onChange?.()
      this.save(this.list().map((x) => (x.id === id ? { ...x, ...(opts.trial ? {} : { lastRun: run.at }), ...(opts.timed ? { timed: run.at } : {}) } : x)))
      log.info(`automation “${a.name}” (${p.name}): ${why}`)
    }
    /** nothing to pick up (adoptOnly): forgotten, as if never started */
    const nothing = () => {
      this.delicate.delete(id)
      this.running.delete(id)
      this.ctx.onChange?.()
      return run
    }
    // in a terminal tab of its own (tmux), to watch live or read afterwards from the Workspace
    const session = this.ctx.projects.sessionName?.(p.id, sessionLabel(a.name)) ?? sessionLabel(a.name)
    let engine = chosen
    let engineNote: string | null = !opts.adoptOnly && !chosen && !codex && model !== wantedModel ? `↻ On ${claudeName(model)}: ${wantedModel ? claudeName(wantedModel) : 'Claude Code’s default model'} needs usage credits, and yours are used up.` : null
    // what's dirty before it starts, so only what the run changes is committed once its to-do is done
    let before: Snapshot | null = null
    let beforeRepos: RepoSnapshots = new Map()
    /** the model is kept with the run (Ollama has just the one) */
    const kept = ollama ? {} : { model }
    /** picked up: shown as, and finished on, the model it was started on */
    const asStarted = (r: PendingRun) => {
      if (own && chosen) {
        engine = chosen = { ...chosen, model: r.model ?? chosen.model }
        run.agent = model = chosen.model
      } else if (api && chosen) {
        model = r.model ?? ''
        engine = chosen = { ...chosen, model: model || agentModel }
        run.agent = apiName(model)
      } else if (codex) run.agent = codexTitle((model = r.model ?? a.codexModel ?? ''))
      else if (!chosen) run.agent = claudeName((model = r.model ?? a.model ?? ''))
    }
    const commits = Boolean(this.ctx.commits) && a.permission !== 'notes' && p.commitMode !== 'off'
    if (opts.adoptOnly && earlier) {
      // shown as what it is from the start: its computer may not answer for a while
      run.at = earlier.at
      if (earlier.id) run.id = earlier.id
      if (earlier.tasks.length) run.tasks = earlier.tasks.map((t) => ({ ...t }))
      asStarted(earlier)
      this.ctx.onChange?.()
    }
    // one from before that was never picked up (its agent was off, say); given back below if it turns out to be going still
    const lostBefore = opts.adoptOnly ? 0 : this.chargeLost(earlier)
    // kept free from the start, so another run starting meanwhile doesn't count on the same money
    const money = chosen && api && !opts.adoptOnly ? this.budgetFor(a, chosen) : null
    if (money && money.budget >= MIN_BUDGET) budget = money.budget
    const about = { ...(trial ? { trial } : {}), ...(timedBefore !== undefined ? { timed: timedBefore } : {}), ...(switched ? { switchReason: switched } : {}), ...(budget ? { budget } : {}), at: run.at, id: run.id, engine: on, ...(a.stand?.kind ? { kind: { backup: Boolean(a.switchAtLimit) } } : {}), tasks: tasks.map((t) => ({ ref: t.ref, text: t.text })) }
    // kept before anything is waited for: closed during that, the next start knows its to-dos never got to start (pickUp)
    if (!opts.adoptOnly) this.setPending(id, { ...about, ...kept, before: null })
    // (before anything slow: git over SSH, a model loading)
    if (!opts.adoptOnly && !opts.plan && !opts.trial && aboutTodos(a.prompt)) await this.hold(p, run)
    if (commits && !opts.adoptOnly && tasks.length) [before, beforeRepos] = await Promise.all([this.ctx.commits!.snapshot(this.sshOf(p), p.dir), this.snapshotRepos(p)])
    // tried before: what the earlier tries left in the files is part of this to-do's work, so that's compared with before them
    const firstTry = tasks.length && !opts.adoptOnly ? this.retries.get(tasks[0].ref) : undefined
    const prior = new Map<string, Unfinished>()
    const tries: Unfinished[] = []
    if (!opts.adoptOnly)
      for (const { ref } of tasks) {
        const known = [this.retries.get(ref), this.carried.get(ref)].filter((x): x is Unfinished => Boolean(x))
        if (!known.length) continue
        tries.push(...known)
        prior.set(ref, known[known.length - 1])
        this.carried.delete(ref)
      }
    if (firstTry) this.retries.set(tasks[0].ref, null)
    const carried = tries.length > 0
    if (commits && carried) {
      if (before) before = resumeFrom(before, tries.flatMap((t) => (t.before ? [{ before: t.before, end: t.end }] : [])))
      for (const [rid, now] of beforeRepos)
        beforeRepos.set(rid, resumeFrom(now, tries.flatMap((t) => (t.repos.has(rid) ? [{ before: t.repos.get(rid)!, end: t.endRepos.get(rid) ?? null }] : []))))
    }
    if (firstTry || carried) this.remember()
    // with nothing taken before it, a to-do it finishes can't be committed: said under the to-do (see commitRun)
    let noBefore = commits && !opts.adoptOnly && tasks.length && !before && !beforeRepos.size ? 'Nodaro couldn’t read the project’s git before the run started, so it can’t tell which changes are this run’s' : ''
    if (!opts.adoptOnly && !standingIn && !(!a.stand && saved.switchAtLimit && this.onClaude(saved))) this.setFull(this.fullKey(a), null)
    if (!opts.adoptOnly) this.setPending(id, { ...about, ...kept, before: before && saveSnapshot(before), ...(beforeRepos.size ? { repos: saveRepos(beforeRepos) } : {}) })
    // plan first: its note is made now (in "AI Plans"), and the session fills it in; a to-do's run is told to read the plan covering it
    let prompt = a.prompt
    const covering = a.planFirst && run.tasks?.length ? planFor(run.tasks[0].ref, this.plans(id)) : null
    const planNote = covering?.noteId ? planLine(covering) : ''
    // (small models lose track of a review by a subagent)
    const small = own ? this.sizeOf(a, model) === 'small' : ollama
    const reviewNote = a.review && !small && a.permission !== 'notes' && run.tasks?.length ? agent.reviewNote : ''
    let timedOut = false
    let ended = false
    /** its session was started (or found): what it used may not be known, but it used something */
    let reached = false
    let code: number | null = null
    /** picked up while it was wrapping up: what it used was counted before Nodaro restarted */
    let counted = false
    /** the month's limit of its API key leaves too little to start */
    let overLimit = false
    /** the provider's key is on that computer, until the run has read it */
    let keyFile: string | null = null
    let planning: PlanRecord | null = (opts.adoptOnly && earlier?.plan) || null
    const handKey = async (key: string) => {
      keyFile = keyFileOf(run.id)
      // (on stdin, not in the command; ones a lost connection left behind go too)
      const w = await this.sshOf(p).exec(`umask 077 && mkdir -p "$HOME/.config/nodaro" && find "$HOME/.config/nodaro" -maxdepth 1 -name 'run-*.key' -mmin +60 -delete; cat > ${keyFile}`, { input: key })
      if (w.code !== 0) throw new Error(`✗ Couldn’t hand ${chosen!.name}’s key to the run: ${w.stderr.trim().slice(0, 200)}`)
    }
    try {
      if (opts.plan?.length && !opts.adoptOnly) {
        const now = new Set(opts.plan.map((t) => t.ref))
        const known = earlierPlans(this.readyItems(a.projectId).filter((t) => !now.has(t.ref)), this.plans(id))
        const made = await (this.ctx.makePlan ?? makePlanNote)(this.ctx.sync, p.folderId ?? null, run.at, opts.plan, known.plans, run.agent)
        planning = { at: run.at, ...made, refs: [...now] }
        // kept, so a session Nodaro picks up after restarting still counts as this plan
        this.setPending(id, { ...about, tasks: [], ...kept, plan: planning, before: null })
        prompt = planPrompt(opts.plan, made, known, Boolean(a.autoModel) && (codex || own ? (a.models?.length ?? 0) > 1 : !chosen || Boolean(api)), a.skipModels, codex || own ? a.models : undefined)
      }
      if (chosen && own && !opts.adoptOnly) {
        if (p.machineId && isLoopback(chosen.baseUrl)) throw new Error(`✗ ${chosen.name}’s address is ${chosen.baseUrl}, which on ${this.ctx.projects.machineName?.(p) ?? 'this project’s computer'} means that computer itself. In Settings › AI agents, give it the address other computers reach it at.`)
        run.step = `Asking ${chosen.name} for ${chosen.model}`
        this.ctx.onChange?.()
        const c = await this.ctx.checks?.check(chosen, chosen.model)
        if (c && !c.ok) throw new Error(`✗ ${c.message}`)
        engine = { ...chosen, ...(c?.context ? { context: c.context } : {}) }
        if (c && !c.context) engineNote = `⚠ ${chosen.name} doesn’t say how much fits in ${chosen.model}: Nodaro counts on ${Math.round(ASSUMED_CONTEXT / 1000)}k tokens. If the run stops over its context, give the model more room on its server.`
        if (chosen.key) await handKey(chosen.key)
      } else if (chosen && api && !opts.adoptOnly) {
        const limit = chosen.limitUsd ?? 0
        if (!budget) {
          const left = money?.left ?? 0
          overLimit = true
          throw new Error(limit ? `✗ ${chosen.name} has ${left > 0 ? `only $${left.toFixed(2)}` : 'nothing'} left of its $${limit.toFixed(2)} for this month, so this didn’t start. Raise its monthly limit in Settings › AI agents, choose another AI for the automation, or wait for next month; then tap Start now.` : `✗ ${NO_LIMIT(chosen.name)}`)
        }
        if (chosen.key) await handKey(chosen.key)
        this.setPending(id, { ...this.pending(id)!, sent: true })
      } else if (chosen && !opts.adoptOnly) ({ engine, note: engineNote } = await (this.ctx.engineContext ?? withEngineContext)(chosen))
      let buf = ''
      const say = opts.plan ? prompt : opts.trial ? prompt + TRY_NOTE : prompt + (engine && !api ? localSteps(run.tasks ?? [], commits) : claudeStep(a.prompt, run.tasks ?? [], commits)) + (run.tasks?.length && !(own || ollama) ? TOKENS_NOTE : '') + (commits && a.permission === 'all' && run.tasks?.length ? CHECKS_NOTE : '') + (commits && p.reviewFirst ? REVIEW_FIRST_NOTE : '') + planNote + (firstTry ? RETRY_NOTE : carried ? CONTINUE_NOTE : '') + reviewNote
      const dirs = p.repos?.map((r) => r.dir)
      const notes: NotesConnection | null = codex ? this.ctx.projects.notesConnection(p) : null
      const ownWay = !codex && p.keyId ? this.ctx.projects.notesConnection?.(p) : undefined
      const assigned = !opts.plan && !opts.trial && a.prompt === DEFAULT_PROMPT && run.tasks?.length === 1
      if (!opts.adoptOnly) {
        run.activity = { [opts.plan ? 'Planning prompt' : 'Instructions']: say.length }
        // Estimate the startup context before the remote hook runs.
        if (p.keyId && (notes || ownWay)) {
          try {
            const key = this.ctx.keys.get(p.keyId)
            if (key) this.ctx.projects.context?.(key, assigned, (memory, other) => {
              run.activity!['Project memory'] = memory
              run.activity!['Other project context'] = other
            })
          } catch { /* stats must never block a run */ }
        }
      }
      if (assigned && ownWay && !opts.adoptOnly) await this.ctx.projects.upgradeContextHook?.(p).catch(() => {})
      // Only tool calls need the automation id (also across restarts).
      const forTools = (n: NotesConnection) => ({ ...n, url: `${n.url}?automation=${id}` })
      const prepare = [api ? KEY_AWAY : '', ownWay ? notesConfig(forTools(ownWay)) : ''].filter(Boolean).join('\n')
      const script = (adoptOnly: boolean, wanted: string[]) =>
        runScript({
          dir: p.dir,
          ...(notes
            ? { agent, prepare: codexPrepare(say, notes, assigned), command: codexCommand(a.permission, forTools(notes), { model, effort: a.codexEffort, dirs }) }
            : { command: (assigned ? 'NODARO_ASSIGNED=1 ' : '') + claudeCommand(say, a.permission, engine, model, { effort: own ? SIZE_EFFORT[this.sizeOf(a, model)] : a.effort, fallback: a.fallback, dirs, ...(api ? { budget } : {}), ownNotes: Boolean(ownWay) }), ...(prepare ? { prepare } : {}) }),
          session,
          pull: a.pull,
          repos: p.repos?.map((r) => r.dir),
          title: `${a.name} – ${why}${engine ? ` · on ${engine.model}` : ''}`,
          ...(engine && ollama ? { preload: { url: engine.baseUrl, model: engine.model } } : {}),
          ...(keyFile ? { keyFile } : {}),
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
              // its session is up: it goes on by itself, also when Nodaro restarts
              this.delicate.delete(id)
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
      reached = true
      if (r.lost) {
        // the connection dropped, not the run: Claude goes on there
        this.delicate.delete(id)
        if (this.stopped) return run
        const adopted = r.stdout.includes(ADOPTED)
        if (opts.adoptOnly && !earlier && !adopted) return nothing()
        log.info(`automation “${a.name}” (${p.name}): lost the connection to ${where}; looking for its run until it answers`)
        const found = await this.rejoin(id, run, where, () => exec(true, adopted && earlier ? [earlier.id ?? ''] : wanted), lost)
        if (!found && !this.stopped) await this.unhold(run.tasks)
        if (!found) return this.stopped ? run : (this.chargeLost(this.pending(id)), this.setPending(id, null), nothing())
        r = found
        if (!opts.adoptOnly && !adopted) {
          if (r.stdout.includes(NOTHING_TO_ADOPT)) {
            const all = (run.tasks ?? []).length > 0 && (run.tasks ?? []).every((t) => this.taskState(t.ref).status === 'done')
            r = { code: all ? 0 : 1, stderr: '', stdout: `The connection to ${where} dropped while this ran. When it answered again, the run was gone (restarted, or its terminal was closed), so what it said is lost.` }
          } else r = { ...r, stdout: r.stdout.replace(ADOPTED, REJOINED) }
        } else if (adopted && !r.stdout.includes(ADOPTED)) r = { ...r, stdout: `${ADOPTED}\n${r.stdout.replace(NOTHING_TO_ADOPT, '')}` }
      }
      if (!opts.adoptOnly || earlier || r.stdout.includes(ADOPTED)) this.delicate.set(id, 'wrapping')
      if (r.stdout.includes(NOTHING_TO_ADOPT)) {
        const cost = this.chargeLost(earlier)
        if (cost) this.usageLog.add(this.usageRow(a, 'api', { ...NO_TOKENS, model: earlier?.model || null }, cost))
        // it never got to start, or is gone: its to-dos that are still ready may start a run again
        await this.unhold(earlier?.tasks)
        for (const t of earlier?.tasks ?? []) this.seen.get(a.projectId)?.delete(t.ref)
        this.remember()
        // it ended while Nodaro was down: what it finished is committed now
        if (earlier?.tasks.length) {
          await this.commitLate(p, earlier, commits)
          this.remember()
        }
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
        if (!opts.adoptOnly) await this.unhold(run.tasks?.filter((t) => !earlier?.tasks.some((x) => x.ref === t.ref)))
        for (const t of run.tasks ?? []) this.seen.get(a.projectId)?.delete(t.ref)
        delete run.tasks
        // (nor were they gone on with: what's kept from their earlier tries still counts)
        for (const [ref, v] of prior) this.carried.set(ref, v)
        prior.clear()
        // ...but what the run picked up was for is known (kept when it started): its to-dos, and the snapshot to commit by
        before = loadSnapshot(earlier?.before)
        beforeRepos = loadRepos(earlier?.repos ?? null)
        noBefore = ''
        // (a plan just begun for a run that turned out to be going already: its note is still empty, and goes)
        if (planning && planning !== earlier?.plan) await this.settlePlan(id, planning)
        planning = earlier?.plan ?? null
        if (earlier) asStarted(earlier)
        budget = earlier?.budget
        counted = Boolean(earlier?.counted)
        if (lostBefore && earlier?.engine === on) this.spend.record(on, -lostBefore)
        if (earlier?.tasks.length) {
          run.tasks = earlier.tasks.map((t) => ({ ...t }))
          // (as for any run: they don't start another by themselves)
          this.seen.set(a.projectId, new Set([...(this.seen.get(a.projectId) ?? []), ...run.tasks.map((t) => t.ref)]))
          if (commits && !before && !beforeRepos.size) noBefore = 'Nodaro restarted while it ran, and had no record of the project’s git from before it started, so it can’t tell which changes are this run’s'
        }
      }
      r.stderr = r.stderr
        .split('\n')
        .filter((l) => !l.startsWith(STATE_MARK))
        .join('\n')
        .trim()
      ended = true
      code = r.code
      run.ok = r.code === 0
      run.output = ((engineNote ? `${engineNote}\n\n` : '') + r.stdout + (r.stderr ? `\n${r.stderr}` : '')).trim()
      if (engine && !api && toolCallsAsText(r.stdout)) {
        run.ok = false
        run.output += `\n\n✗ ${chosen?.model ?? engine.model} wrote its tool calls out as text instead of using them, so Claude Code stopped and nothing was done. This model can’t run Claude Code: choose an AI agent on one that can, such as ${TOOL_MODELS}.`
      } else if (engine && !api && run.ok && didNothing(r.stdout)) {
        run.ok = false
        run.output += `\n\n✗ ${chosen?.model ?? engine.model} ended without using a tool or saying anything, so nothing was done. Run it again, or choose a bigger model, such as ${TOOL_MODELS}.`
      }
    } catch (e) {
      // (the computer is offline, say: nothing was there to pick up, as far as we know)
      if (opts.adoptOnly && !earlier) return nothing()
      this.delicate.set(id, 'wrapping')
      run.ok = false
      run.output = (e as Error).message
      // timed out: it stops too. Any other error says nothing about the run, so it's left alone
      timedOut = e instanceof ExecTimeout
      if (timedOut) await this.sshOf(p).exec(`tmux kill-session -t ${sh(`=${session}`)} 2>/dev/null; true`).catch(() => {})
    }
    // (read and removed by the run itself, unless it never started)
    if (keyFile && !this.stopped) await this.sshOf(p).exec(`rm -f ${keyFile}`).catch(() => {})
    run.ended = Date.now()
    delete run.step
    delete run.stepAt
    delete run.detail
    if (planning) run.planRefs = planning.refs
    const used = takeUsage(run.output)
    if (used.activity) run.activity = { ...run.activity, ...used.activity }
    // (an AI may name one by its note's id)
    if (used.skills) run.skills = [...new Set(used.skills.map((s) => this.ctx.sync.noteMeta().get(s)?.title || s))]
    if (used.all && used.all.input + used.all.cacheRead + used.all.cacheWrite + used.all.output > 0) run.allTokens = used.all
    run.output = used.output
    if (used.usage) run.usage = used.usage
    // Claude Code's figure is by Claude's prices: a provider's own instead, or none
    if (own && chosen && run.usage) {
      run.usage.costUsd = null
      if (chosen.paid) run.usage.price = (await this.ctx.checks?.cost(chosen, chosen.model, used.all ?? run.usage).catch(() => null)) ?? null
    }
    if (chosen?.key) run.output = run.output.replaceAll(chosen.key, '[the API key]')
    // did Claude Code get to work? 3 and 127: no folder, or it isn't installed; “error: …” alone: it refused the command (too old a version, say)
    const began = (reached || timedOut) && code !== 3 && code !== 127 && (!/^error: /m.test(run.output) || /^(Claude Code |→ )/m.test(run.output))
    let charged: number | undefined
    if (api && chosen) {
      if (run.usage?.costUsd != null) {
        run.usage.price = run.usage.costUsd
        if (!counted) this.spend.record(chosen.id, run.usage.costUsd)
      } else if (budget && !counted && began) {
        // (stopped halfway: it did cost something)
        charged = budget
        if (run.usage) run.usage.price = budget
        this.spend.record(chosen.id, budget)
        run.output += `\n\n⚠ What this run cost isn’t known, so all it was allowed ($${budget.toFixed(2)}) counts towards ${chosen.name}’s monthly limit.`
      }
    }
    if (!counted && (run.usage || began)) {
      // (cut off before it said what it used: a run all the same)
      const u = used.all ?? run.usage ?? NO_TOKENS
      const payer: Payer = codex ? 'codex' : !chosen ? 'claude' : api ? 'api' : own && chosen.paid ? 'provider' : 'own'
      this.usageLog.add(this.usageRow(a, payer, { ...u, model: used.all?.main ?? run.usage?.model ?? (chosen?.model || null) }, run.usage ? run.usage.price : payer === 'provider' ? null : charged))
    }
    // (nothing is waited for since it was counted: a restart from here on doesn't count it again, nor keep its money free)
    const going = this.pending(id)
    if (going) this.setPending(id, { ...going, budget: undefined, counted: true })
    /** Claude Code stopped at what one run may cost */
    const spentUp = api && !run.ok && /^✗ error_max_budget_usd\b/m.test(run.output)
    if (spentUp) run.output += `\n\n✗ It reached what one run may cost${budget ? ` ($${budget.toFixed(2)}${budget < (a.runBudget ?? RUN_BUDGET) ? `, all that was left of ${chosen!.name}’s month` : ''})` : ''}, so it was stopped. What it changed is still in the files. Raise the amount in the automation, then tap Start now to go on.`
    // another model says nothing about your Claude plan
    const limits = used.limits && !engine && !codex ? limitsFrom(used.limits, run.ended) : null
    // (a refusal for want of credits names no limits: it doesn't wipe the ones known)
    if (limits && (limits.windows.length || limits.extra)) this.saveLimits(limits, p.machineId ?? null)
    const signedOut = !run.ok && !engine && agent.signInProblem(run.output)
    /** the provider refused its key, or wants money first: every other to-do would end the same way */
    const badKey = !run.ok && (own || api) && agent.signInProblem(run.output)
    const broke = overLimit || (!run.ok && (own || api) && outOfCredit(run.output))
    // the model needs usage credits you don't have: its to-dos go on on the next model down
    const noCredits = !run.ok && !chosen && !codex && !signedOut && needsCredits(run.output)
    if (noCredits) this.setNoCredits(p.machineId ?? null, model, run.ended)
    // (a run picked up after a restart knows only which to-do it's for: what was picked for it is in the note)
    const its = tasks[0] ?? (noCredits && run.tasks?.[0] && this.liveTask(run.tasks[0].ref))
    const instead = noCredits ? this.modelFor({ ...a, engine: 'claude', model }, opts.plan || !its ? undefined : { pick: this.picked(a, its) && model }) : model
    const moved = noCredits && !this.lacksCredits(a.projectId, instead) ? instead : null
    // (that wasn't its second try yet)
    if (moved && firstTry) this.retries.set(tasks[0].ref, firstTry)
    const codexHit = codex && !run.ok && !signedOut ? codexLimit(run.output) : null
    const limited = codexHit ? await this.codexReset(a, p, run.ended) : !run.ok && !chosen && !codex && !signedOut && !noCredits ? this.cutOff({ ...a, engine: on, model }, run.output, p.machineId ?? null, run.ended) : null
    if (codex) this.codexUsed.set(p.machineId ?? 'server', run.ended)
    if (limited) run.limitUntil = limited
    /** Claude (or Codex) got to work, so it's not the sign-in or the computer */
    const worked = timedOut || /^→ /m.test(run.output) || (Boolean(run.usage) && !noCredits)
    // (before Nodaro adds its own lines)
    let failure = failReason(run.output)
    if (run.output.length > MAX_OUTPUT) run.output = '…' + run.output.slice(-MAX_OUTPUT)
    // (closing: the run goes on by itself, and may still claim it)
    if (!this.stopped) await this.unhold(run.tasks)
    for (const t of run.tasks ?? []) Object.assign(t, this.taskState(t.ref))
    const mayRetry = !limited && !signedOut && !noCredits && !badKey && !broke && !spentUp
    // (a provider's small model that stopped halfway goes on on a stronger one, before its words count as the answer)
    let stronger = own && mayRetry ? await this.tryStronger(a, p, run, model, before, beforeRepos) : null
    if (engine && run.ok && small && !stronger) await this.finishForIt(a, run, chosen?.model ?? engine.model)
    else {
      // Claude never took them (couldn't start, couldn't reach the notes, or stopped early): say so instead of leaving them silently ready
      const left = (run.tasks ?? []).filter((t) => t.status === 'ready')
      if (left.length && !limited && !moved && !stronger) run.output += `\n\n⚠ The run ended without taking ${left.length === 1 ? 'its to-do' : `${left.length} of its to-dos`}, so ${left.length === 1 ? 'it is' : 'they are'} still Ready for AI.`
    }
    // finished: a follow-up on it later may be tried again too
    for (const t of run.tasks ?? []) if (t.status === 'done') (this.retries.delete(t.ref), this.carried.delete(t.ref))
    if ((!engine || api) && mayRetry && !codexHit) stronger = await this.tryStronger(a, p, run, model, before, beforeRepos)
    // (cut off by the limit too: held until its claim runs out, it'd look as if it was still being worked on.
    // Not when the connection failed: Claude may still be at it)
    if (!run.ok && !stronger && (ended || timedOut)) await this.release(p, run)
    if (stronger) run.output += `\n\n↻ ${own || codex ? model : claudeName(model)} didn’t finish its to-do, so it’s tried once more on ${own || codex ? stronger : claudeName(stronger)}.`
    /** the to-do that goes back to AI to get its commit pushed */
    let back: string | null = null
    if ((before || beforeRepos.size) && this.ctx.commits) back = await this.commitRun(p, run, before, beforeRepos)
    else if (noBefore) await this.cantCommit(p, run, noBefore)
    // (after the commit, which is of what its finished to-dos changed)
    await this.keepStart(p, run, before, beforeRepos, prior, Boolean(moved && worked)).catch((e: Error) => log.warn(`automation “${a.name}”: ${e.message}`))
    // (before the run is forgotten: closed in between, one of the two still knows)
    this.remember()
    // counted once it's written, also when the session was cut off after that. It ended well but wrote nothing: its
    // to-dos start without a plan (planning them again could go on forever)
    if (planning && !(await this.settlePlan(id, planning)) && run.ok) {
      this.addPlan(id, { ...planning, noteId: '' })
      run.output += '\n\n⚠ No plan was written, so its empty note was removed and the to-dos start without one.'
    }
    this.setPending(id, null)
    // cut off by the limit: its set time still counts, so it starts again once that resets (the same day)
    if (limited && timedBefore !== undefined) this.save(this.list().map((x) => (x.id === id && x.timed === run.at ? { ...x, timed: timedBefore } : x)))
    if (signedOut) {
      run.output += `\n\n${agent.signInHelp(this.ctx.projects.machineName?.(p) ?? null)}`
      failure = failReason(run.output)
      this.ctx.signedOut?.(p.machineId ?? 'server', agent.id)
    }
    if (badKey) {
      run.output += `\n\n✗ ${chosen!.name} refused its API key: check it in Settings › AI agents, then tap Start now.`
      failure = failReason(run.output)
    }
    if (broke && !overLimit) {
      run.output += `\n\n✗ ${chosen!.name} is out of credit (or its key reached its limit), and nothing more starts by itself: add credit there, then tap Start now.`
      failure = failReason(run.output)
    }
    // when it resets couldn't be asked: it's only in Codex's words, in that computer's time zone, so said, not waited for
    const codexFull = limited ? null : codexHit
    if (codexFull || broke) this.setFull(this.fullKey(a), run.ended)
    /** who may take over after this one, if anyone */
    const nextAi = !a.switchAtLimit ? null : a.stand?.kind ? 'this kind of job’s other AI' : codex ? 'Claude' : 'Codex'
    if (codexFull && nextAi) run.output += `\n\n⏸ Codex reached its plan limit. Nodaro will check again and use ${nextAi} if it has room.`
    else if (codexFull) run.output += `\n\n⏸ Your ChatGPT plan’s limit for Codex is reached, and this doesn’t go on by itself: tap Run now (or Start now on the to-do) once it resets. Codex said: ${codexFull}`
    // cut off by the limit: its to-dos aren't marked as started for, so they start by themselves after the reset (see tick).
    // failed: the next to-do is tried, as it may be this one's fault. Two in a row, or when Claude never got to work
    // (signed out, offline): the project's other ready to-dos don't each start a run that fails the same way; "Start
    // now" starts them again, and so does a run that succeeds
    let more = 0
    // it ended as if all was well, but never took its to-do: that's a failure, or the to-do would just sit there unseen
    if (run.ok && !limited && !stronger && !moved && run.tasks?.length && run.tasks.every((t) => t.status === 'ready')) {
      run.ok = false
      failure = 'the last run ended without taking its to-do'
      run.output += '\n\n✗ This run ended without taking its to-do, so it’s still Ready for AI. Tap Start now to try it again.'
    }
    if (a.onReady) {
      try {
        const ready = this.startable(a, this.readyItems(a.projectId))
        const seen = this.seen.get(a.projectId) ?? new Set<string>()
        /** a kind's AI that isn't the automation's own: what's wrong with it says nothing about the other to-dos */
        const aside = Boolean(a.stand?.kind && a.stand.base !== a.engine) && !run.output.includes(NO_NOTES)
        // (its provider is out of credit: the kind's other AI takes this one)
        const handOver = broke && a.stand?.kind && !a.stand.switched && a.switchAtLimit
        if (limited || handOver || (codexFull && a.switchAtLimit)) for (const t of run.tasks ?? []) seen.delete(t.ref)
        else if (stronger) for (const t of run.tasks ?? []) seen.delete(t.ref)
        else if (moved) for (const t of run.tasks ?? []) seen.delete(t.ref)
        else if (!run.ok && aside) {
          for (const t of run.tasks ?? []) seen.add(t.ref)
          // signed out, or its key or credit: the rest of its kind would fail the same way
          if (signedOut || badKey || broke || codexFull || !worked) {
            const id = this.kindOf(a.projectId, run.tasks?.[0] && this.liveTask(run.tasks[0].ref))?.id
            for (const t of ready) if (id && t.kind === id) seen.add(t.ref)
          }
        } else if (!run.ok) {
          const was = this.trouble.get(a.projectId)
          const failed = (was?.failed ?? 0) + 1
          const stop = signedOut || noCredits || Boolean(codexFull) || badKey || broke || !worked || failed >= STOP_AFTER
          const held = [...(was?.held ?? [])]
          for (const t of run.tasks ?? []) seen.add(t.ref)
          // the notes were out of reach: these go again, first in line, once a run succeeds
          if (run.output.includes(NO_NOTES)) held.push(...(run.tasks ?? []).filter((t) => t.status === 'ready' && !held.includes(t.ref)).map((t) => t.ref))
          if (stop)
            for (const t of ready) {
              if (seen.has(t.ref)) continue
              seen.add(t.ref)
              held.push(t.ref)
            }
          this.trouble.set(a.projectId, { failed, at: run.ended, reason: `${stop && worked && failed >= STOP_AFTER ? `${failed} runs in a row failed. The last one: ` : ''}${failure}`, held })
        } else {
          const was = this.trouble.get(a.projectId)
          for (const ref of was?.held ?? []) seen.delete(ref)
          const untaken = (run.tasks ?? []).some((t) => t.status === 'ready')
          if (untaken) this.trouble.set(a.projectId, { failed: 0, at: run.ended, reason: 'the last run ended without taking its to-do', held: [] })
          else if (was) this.trouble.set(a.projectId, { ...was, failed: 0, held: [] })
        }
        // (it was finished, so how the session ended says nothing about it)
        if (back && worked && !(signedOut || noCredits || badKey || broke || codexFull)) seen.delete(back)
        this.seen.set(a.projectId, seen)
        more = ready.filter((t) => !seen.has(t.ref) && !heldByPauseAll(this.ctx.store, t.ref.split(':')[1])).length
      } catch {
        // its project is gone
      }
    }
    if (run.ok && more) run.output += `\n\n${more} more to-do${more > 1 ? 's are' : ' is'} Ready for AI: a new run starts for the next one${this.limitUntil(a) ? (this.capped(a) ? ' once the limit you capped resets' : ` when ${agent.name}’s limit resets`) : ''}.`
    else if (a.onReady) {
      try {
        const held = this.queued(a.projectId).find((t) => t.pause)
        if (held) run.output += `\n\nPaused before “${held.text || 'a to-do'}”: no new run starts until you continue it in the Workspace’s Jobs.`
      } catch {
        // its project is gone
      }
    }
    if (a.onReady && pauseAllOf(this.ctx.store)) run.output += '\n\n⏸ All AI to-dos are paused: nothing else starts, except those you let through, until you resume.'
    // planned: its to-dos start now, one session each (not at the next look)
    if ((planning && run.ok) || stronger || (moved && a.enabled && a.onReady)) setTimeout(() => void this.tick().catch((e) => log.warn(`automations: ${(e as Error).message}`)), 2_000).unref?.()
    const goesOn = a.enabled && a.onReady && Boolean(run.tasks?.length || planning)
    const refused = model ? claudeName(model) : 'Claude Code’s default model'
    if (moved) run.output += `\n\n↻ ${refused} needs usage credits, and yours are used up. ${goesOn ? 'This goes on' : 'The next run is'} on ${claudeName(moved)}. ${refused} is tried again in a day, or when you tap Start now.`
    if (limited && nextAi && a.enabled) run.output += `\n\n⏸ ${agent.name} reached its limit. The next run can use ${nextAi} if it has room.`
    else if (limited) run.output += `\n\n⏸ ${agent.name}’s limit is reached. ${a.enabled ? 'This goes on by itself once it resets' : 'Start it again once it resets'}.`
    this.remember()
    this.running.delete(id)
    this.delicate.delete(id)
    this.ctx.onChange?.()
    this.ctx.store.setSetting(RUNS, [run, ...(this.ctx.store.getSetting<AutomationRun[]>(RUNS) ?? [])].slice(0, MAX_RUNS))
    // one notification per batch: the last run of it (or one that failed)
    if ((stronger || (run.ok && more)) && a.enabled) {
      // (Codex's use is known only at the next look: said then)
      if (!stronger && !codex) this.sayCapped(a)
      return run
    }
    if (limited) {
      const wait = `resets in about ${waitText(limited - run.ended)}`
      this.ctx.notifier.alert({ title: `${agent.name}’s limit is reached: ${a.name}`, message: `${p.name}: ${wait}${a.enabled ? a.switchAtLimit ? '. The other AI can take over if it has room' : ', then this goes on by itself' : ''}.`, link: null, failed: false })
      return run
    }
    if (moved) {
      this.ctx.notifier.alert({ title: `${refused} needs usage credits: ${a.name}`, message: `${p.name}: yours are used up, so ${goesOn ? 'this goes on' : 'the next run is'} on ${claudeName(moved)}.`, link: null, failed: false })
      return run
    }
    this.ctx.notifier.alert({
      title: codexFull ? `Codex’s limit is reached: ${a.name}` : run.ok ? `${agent.name} finished: ${a.name}` : `${agent.name} couldn’t finish: ${a.name}`,
      message: `${p.name}: ${run.output.split('\n').filter(Boolean).pop()?.slice(0, 200) ?? (run.ok ? 'done' : 'failed')}`,
      link: null,
      failed: !run.ok,
    })
    return run
  }
}

/** The run script's last line (what the run used) taken off its output. */
export function takeUsage(out: string): { activity?: Record<string, number>; skills?: string[]; output: string; usage?: RunUsage; limits?: unknown; all?: Pick<RunUsage, 'input' | 'output' | 'cacheRead' | 'cacheWrite'> & { /** the model that did most of it */ main?: string } } {
  const i = out.lastIndexOf('\n' + USAGE_MARK)
  const at = i >= 0 ? i + 1 : out.startsWith(USAGE_MARK) ? 0 : -1
  if (at < 0) return { output: out }
  const end = out.indexOf('\n', at)
  const line = out.slice(at + USAGE_MARK.length, end < 0 ? undefined : end)
  const output = (out.slice(0, Math.max(0, at - 1)) + (end < 0 ? '' : out.slice(end))).trim()
  try {
    const j = JSON.parse(line) as ReturnType<typeof takeUsage>
    return { output, ...(j.activity ? { activity: j.activity } : {}), ...(Array.isArray(j.skills) ? { skills: j.skills.filter((s) => typeof s === 'string').slice(0, 20) } : {}), usage: j.usage, limits: j.limits, ...(j.all ? { all: j.all } : {}) }
  } catch {
    return { output }
  }
}

// (what differs per program lives in codingAgents.ts; from here too, for those that had it from here)
export { FORMATTER, REVIEW_NOTE, signInHelp, signInProblem } from './codingAgents'
