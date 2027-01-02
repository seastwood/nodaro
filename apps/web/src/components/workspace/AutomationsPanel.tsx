import { TaskStats } from './TaskStats'
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { useRunningAutomations } from '../../lib/jobs'
import { openItem } from '../../lib/itemJump'
import { useWorkspace } from '../../lib/workspace'
import { ChevronDown, ChevronRight, FlaskConical, Pencil, Play, Plus, RotateCw, Settings, SquareTerminal, Trash2, Zap } from 'lucide-react'
import { api } from '../../lib/api'
import { wapi } from '../../lib/workspaceApi'
import { ClaudeSetup, type ClaudeHere } from './ClaudeSignIn'
import { PlanLimits, resets, type ClaudeLimits, type CodexLimits, type UsageCaps } from './PlanLimits'
import type { JobKind, ListedModel } from '@nodaro/core'
import { WhoDoesWhat, choiceName } from './WhoDoesWhat'
import { AutomationsPage, type AutomationsTab } from './AutomationsPage'
import { CodexModels, EngineModels } from './EngineModels'
import { GithubWatch, type GithubWatchView } from './GithubWatch'
import { UsageCard, tokens, type Usage } from './Usage'
import { safeLocalGet, safeLocalSet } from '../../lib/store'

/** the automations opened up to show everything (the rest show one line); folded by default */
const OPEN_KEY = 'nodaro.automationsOpen'

/**
 * Automations (server: automations.ts): Claude run by itself in a project –
 * when a to-do is marked Ready for AI, every so many minutes, and/or at a set time – with
 * what it may do without asking. Switch any off here or in Settings.
 */

export type Permission = 'notes' | 'edit' | 'all'
export interface Schedule {
  days: number[]
  time: string
}
export interface Automation {
  id: string
  projectId: string
  name: string
  prompt: string
  onReady: boolean
  everyMinutes: number | null
  /** and/or at a set time: days (0 = Sunday) and "07:00" */
  schedule?: Schedule | null
  permission: Permission
  /** 'claude', 'codex' (ChatGPT), or one of your own AI agents (Ollama, OpenRouter, LM Studio…) Claude Code runs on */
  engine?: string
  /** on a provider with many models: those a to-do may run on, and the one for the rest ('' = the agent's own) */
  models?: ListedModel[]
  engineModel?: string
  enabled: boolean
  lastRun: number | null
  running: boolean
  /** its terminal tab (tmux session) in the project */
  session: string
  /** get the latest from git before each run */
  pull: boolean
  /** which Claude model ('' = Claude Code's default) */
  model?: ClaudeModel
  /** with two or more to-dos queued, one session plans them all together (a "Plan" note in AI Plans) before any is done */
  planFirst?: boolean
  /** how hard Claude thinks ('' = Claude Code's default) */
  effort?: Effort
  /** steps in when the chosen model is overloaded or unavailable ('' = none) */
  switchAtLimit?: boolean
  fallback?: ClaudeModel
  /** a fresh subagent reviews its changes before the to-do is completed and committed */
  review?: boolean
  /** low-priority to-dos wait for the last hour before the 5-hour limit resets */
  lowOnSpare?: boolean
  /** with planFirst: the planning session chooses each to-do's Claude model */
  autoModel?: boolean
  /** with autoModel: the models Claude may not choose */
  skipModels?: Exclude<ClaudeModel, ''>[]
  /** on Codex: its model and effort ('' = Codex's default) */
  codexModel?: string
  codexEffort?: Effort
  /** on a Claude API key: what one run may cost at most (US$) */
  runBudget?: number
  /** it starts on Ready for AI, but another of the project's automations takes the to-dos (its name): this one stands in while that one is off */
  todosGoTo?: string | null
  /** the Claude plan's limit holds it back until then (ms) */
  limitUntil?: number | null
  /** your ChatGPT plan's limit stopped it then (ms): it waits for you to start it */
  codexFull?: number | null
  /** limitUntil is from your own cap, not the plan's limit */
  capped?: boolean
  /** why its cap can't be kept, so nothing starts by itself */
  capTrouble?: string | null
  /** its provider was out of credit then (ms): the same */
  creditOut?: number | null
}
export type Effort = '' | 'low' | 'medium' | 'high' | 'xhigh' | 'max'
const EFFORTS: Record<Effort, string> = {
  '': 'Claude Code’s default',
  low: 'Low – quick, uses least',
  medium: 'Medium',
  high: 'High – thinks longer',
  xhigh: 'Extra high – for hard work',
  max: 'Max – the most thorough, uses your limits fastest',
}
export type ClaudeModel = '' | 'fable' | 'opus' | 'sonnet' | 'haiku'
export const MODELS: Record<ClaudeModel, string> = {
  '': 'Claude Code’s default',
  fable: 'Fable – for the hardest work, uses your limits fastest',
  opus: 'Opus – strong, for most work',
  sonnet: 'Sonnet – for smaller, clear jobs, uses less',
  haiku: 'Haiku – quick small jobs, uses least',
}
/** what one run on an API key may cost, unless you choose another amount (the server's RUN_BUDGET) */
const RUN_BUDGET = 5
const modelName = (m: ClaudeModel) => m && m[0].toUpperCase() + m.slice(1)
export interface RunUsage {
  model: string | null
  turns: number | null
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
  costUsd: number | null
  /** on a provider that charges: about what it cost (US$); null: not known */
  price?: number | null
}
export interface AutomationRun {
  id: string
  automationId: string
  at: number
  ended: number | null
  why: string
  ok: boolean | null
  output: string
  /** cut off by the Claude plan's limit: when it goes on by itself (ms) */
  limitUntil?: number
  usage?: RunUsage
  agent?: string
  planRefs?: string[]
  activity?: Record<string, number>
  /** the skills it used, by name */
  skills?: string[]
  allTokens?: Pick<RunUsage, 'input' | 'output' | 'cacheRead' | 'cacheWrite'>
  /** the to-dos it was started for, and what became of each once it ended */
  tasks?: { ref: string; text: string; status?: string | null; by?: string | null }[]
}

const clip = (t: string, n = 60) => (t.length > n ? `${t.slice(0, n - 1)}…` : t)
/** What became of a to-do a run was started for. */
const outcome = (t: NonNullable<AutomationRun['tasks']>[number], running: boolean) =>
  running && (t.status === undefined || t.status === 'working')
    ? 'working on it'
    : t.status === 'done'
      ? '✓ done'
      : t.status === 'question'
        ? '❓ asked you something'
        : t.status === 'dropped'
          ? 'dropped'
          : t.status === 'working'
            ? `taken by ${t.by ?? 'another AI'}`
            : t.status === 'ready'
              ? 'not taken – still waiting'
              : t.status === null
                ? 'gone from the notes'
                : ''
/** An AI agent of yours Claude Code can run on. kind 'openai': a provider with many models; 'anthropic': a Claude API key; none: Ollama. paid: on the internet */
export interface EngineChoice {
  id: string
  name: string
  model: string
  kind?: 'openai' | 'anthropic'
  paid?: boolean
  /** a Claude API key's monthly limit (US$; 0: none, and then automations can't use it) */
  limitUsd?: number
}
export interface AutomationList {
  automations: Automation[]
  runs: AutomationRun[]
  limits?: ClaudeLimits | null
  /** codex: Codex there, for a project with an automation on it. where: the computer its runs are on ("server" or a machine's id), and that computer's name (null: the server) */
  projects: { id: string; name: string; /** the AI the project works with */ ai?: 'claude' | 'codex'; limits?: ClaudeLimits | null; where?: string; computer?: string | null; codex?: ClaudeHere | null; /** your ChatGPT plan there, as Codex told it */ codexLimits?: CodexLimits | null; /** "Who does what" (none: an older server) */ kinds?: JobKind[]; /** watching its GitHub (none: an older server) */ github?: GithubWatchView }[]
  /** Codex's models, to suggest (none: a server that can't run Codex yet) */
  codexModels?: string[]
  /** …and how strong each is, for the list its to-dos may use (none: an older server, where they can't) */
  codexListed?: ListedModel[]
  engines?: EngineChoice[]
  /** tokens and money (none: an older server) */
  usage?: Usage
  /** how much of each plan automations may use (none: an older server) */
  caps?: UsageCaps
  defaultPrompt: string
  /** the time zone set times go by (none: an older server, without set times and tries) */
  timeZone?: string
}

export const PERMISSIONS: Record<Permission, { label: string; hint: string }> = {
  notes: { label: 'Only your notes', hint: 'Nodaro’ tools: read notes, work on to-dos, write results. Nothing on the server.' },
  edit: { label: 'Notes, and edit the project’s files', hint: 'Also change files in the project’s folder. No commands.' },
  all: { label: 'Anything (commands too)', hint: 'Runs commands without asking – tests, git, installs. Also on the other computers you let it use (Edit project › AI can also use). Only for a project you trust it with.' },
}

/** Codex keeps its commands in a sandbox, where Claude Code runs none. */
const CODEX_HINTS: Record<Permission, string> = {
  notes: 'Nodaro’ tools: read notes, work on to-dos, write results. It can also read files on the computer (all that its user can, so keys too), but change nothing there.',
  edit: 'Also change files in the project’s folder. It can run commands (tests, say), but they can’t change anything outside it or use the network.',
  all: PERMISSIONS.all.hint,
}

/**
 * A standing check of the whole project: it changes nothing, and what it finds becomes to-dos you hand over yourself.
 * (Its prompt doesn't name the queue's tools or its status: a timed run about those starts only when some are waiting.)
 */
const AUDIT: Partial<Automation> = {
  name: 'Audit the project',
  onReady: false,
  everyMinutes: 10080,
  permission: 'notes',
  effort: 'high',
  codexEffort: 'high',
  pull: true,
  enabled: true,
  prompt: [
    'Audit this project. Only read: change no files and commit nothing.',
    '1. Find the last audit with search_notes (“Audit ·”) and read it, so you don’t report the same thing twice. Look hardest at what changed since then (git log), then at the rest.',
    '2. Look for bugs, security problems, ways to lose data, slow spots, missing tests for risky code, and docs that no longer match the code. Check each finding in the code before you report it. A few real problems are worth more than a long list.',
    '3. Write one note with create_note, titled “Audit · ” and today’s date, in the project’s folder: a short overall verdict, then the findings with the most serious first (what goes wrong, when, and where in the code).',
    '4. For each finding worth fixing, at most 8, add a to-do to that note with create_task (note: that note, ready: false), so I can decide which ones to hand over. Use high priority only for security problems and lost data.',
    'If nothing is worth reporting, say so in the note in one line.',
  ].join('\n'),
}

const dayName = (d: number, weekday: 'short' | 'long') => new Date(2026, 9, 4 + d).toLocaleDateString(undefined, { weekday })
/** the week as the buttons show it, Monday first */
const WEEK = [1, 2, 3, 4, 5, 6, 0]
const WEEKDAYS = '1,2,3,4,5'

/** "every day at 7:00 AM", "on weekdays at…", "every Monday at…", "on Mon, Thu at…" */
export const setTime = ({ days, time }: Schedule) => {
  const on = WEEK.filter((d) => days.includes(d))
  const which = on.length === 7 ? 'every day' : on.join() === WEEKDAYS ? 'on weekdays' : on.length === 1 ? `every ${dayName(on[0], 'long')}` : `on ${on.map((d) => dayName(d, 'short')).join(', ')}`
  const [h, m] = time.split(':').map(Number)
  return `${which} at ${new Date(2026, 0, 1, h, m).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}`
}

const every = (m: number) => `every ${m === 10080 ? 'week' : m === 1440 ? 'day' : m >= 60 && m % 60 === 0 ? `${m / 60} h` : `${m} min`}`
export const when = (a: Pick<Automation, 'onReady' | 'everyMinutes' | 'schedule'>) =>
  [a.onReady && 'when a to-do is marked Ready for AI', a.everyMinutes && every(a.everyMinutes), a.schedule && setTime(a.schedule)].filter(Boolean).join(', and ')

export const ago = (t: number) => {
  const m = Math.round((Date.now() - t) / 60_000)
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : new Date(t).toLocaleDateString()
}

/** a run's size, short: fresh tokens in (what counts most), out, and turns */
export const usageLine = (u: RunUsage) => `${tokens(u.input + u.cacheWrite)} in · ${tokens(u.output)} out${u.cacheRead ? ` · ${tokens(u.cacheRead)} cached` : ''}${u.turns ? ` · ${u.turns} turns` : ''}${u.model ? ` · ${u.model.replace(/^claude-/, '')}` : ''}${u.price === undefined ? '' : u.price === null ? ' · cost not known' : u.price > 0 && u.price < 0.01 ? ' · under $0.01' : ` · about $${u.price.toFixed(2)}`}`

export function AutomationsPanel({ project, hidden, onWatch, onOpenNote }: { project: string; /** the workspace is put away: its settings page goes with it (and comes back with it) */ hidden?: boolean; onWatch: (session: string) => void; onOpenNote: (id: string) => void }) {
  const [data, setData] = useState<AutomationList | null>(null)
  const [editing, setEditing] = useState<Partial<Automation> | null>(null)
  /** the settings page, and which part of it (null: closed) */
  const [page, setPage] = useState<AutomationsTab | null>(null)
  /** change or make an automation, on the settings page */
  const edit = (a: Partial<Automation>) => (setEditing(a), setPage('autos'))
  const closePage = useCallback(() => (setEditing(null), setPage(null)), [])
  const [error, setError] = useState<string | null>(null)
  const [stats, setStats] = useState<string | null>(null)
  const [history, setHistory] = useState<string | null>(null)
  const [openRun, setOpenRun] = useState<string | null>(null)
  const [opened, setOpened] = useState<string[]>(() => safeLocalGet<string[]>(OPEN_KEY, []))
  const toggle = (id: string) =>
    setOpened((o) => {
      const next = o.includes(id) ? o.filter((x) => x !== id) : [...o, id]
      safeLocalSet(OPEN_KEY, next)
      return next
    })
  const load = () => api<AutomationList>('GET', '/api/automations').then(setData, (e: Error) => setError(e.message))
  useEffect(() => {
    void load()
    const t = setInterval(() => void load(), 15_000)
    return () => clearInterval(t)
  }, [project])
  // one started or finished (the jobs list follows them live): look again now
  const runningKey = useRunningAutomations()
    .map((a) => a.id)
    .join(',')
  useEffect(() => {
    void load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runningKey])

  const ws = useWorkspace()
  /** the notes a run's to-dos are in: [id, title], each once */
  const notesOf = (tasks: { ref: string }[]) =>
    [...new Set(tasks.map((t) => t.ref.split(':')[0]))].flatMap((id) => {
      const n = ws.openNotes.find((x) => x.id === id)
      return n ? [[id, n.title || 'New Note'] as const] : []
    })
  /** a to-do's text, which goes to it in its note */
  const todoLink = (t: { ref: string; text: string }) => (
    <button className="ws-auto-note" onClick={() => void openItem(t.ref.split(':')[0], t.ref.split(':')[1], { open: onOpenNote })} title="Go to this to-do in its note">
      {clip(t.text) || '(empty to-do)'}
    </button>
  )
  const mine = data?.automations.filter((a) => a.projectId === project) ?? []
  // of the computer this project runs on (older servers: the server's)
  const own = data?.projects.find((p) => p.id === project)
  const limits = own?.limits === undefined ? data?.limits : own.limits
  const act = (p: Promise<unknown>) => p.then(load, (e: Error) => setError(e.message))

  /** Codex on the computer this project runs on: installed and signed in, or the steps to do so */
  const codexSetup = own?.where ? <ClaudeSetup key={own.where} agent="codex" where={own.where} name={own.computer ?? 'the server'} claude={own.codex ?? null} onChanged={() => void load()} /> : null
  /** the one that takes the Ready for AI to-dos */
  const taker = mine.find((a) => a.enabled && a.onReady && !a.todosGoTo)
  const takers = mine.filter((a) => a.enabled && a.onReady)
  const takerEngine = taker?.engine || 'claude'
  /** who does a to-do that has no kind of job, in words */
  const rest = (() => {
    if (!taker) return 'No automation is switched on to take them'
    const model = takerEngine === 'claude' ? (taker.model ?? '') : takerEngine === 'codex' ? (taker.codexModel ?? '') : (taker.engineModel ?? '')
    return `${choiceName({ engine: takerEngine, model }, data?.engines ?? [])}, by “${taker.name}”${taker.switchAtLimit ? `; at its limit: ${takerEngine === 'codex' ? 'Claude' : 'Codex'}` : ''}`
  })()
  const kinds = own?.kinds && mine.some((a) => a.onReady) ? own.kinds : null

  /** what's used of each plan; the caps are changed on the settings page only */
  const planLimits = (change: boolean) => (
    <>
      {data && ((!mine.length && own?.ai !== 'codex') || mine.some((a) => a.engine !== 'codex')) && <PlanLimits agent="claude" project={project} limits={limits} runs={data.usage ? [] : data.runs} cap={data.caps?.claude} readOnly={!change} onChecked={() => void load()} />}
      {data?.caps && mine.some((a) => a.engine === 'codex') && own?.codex?.loggedIn && own.codex.method !== 'api_key' && <PlanLimits key={`codex ${own.where}`} agent="codex" project={project} limits={own.codexLimits} runs={[]} cap={data.caps.codex} readOnly={!change} onChecked={() => void load()} />}
    </>
  )
  // also the one to switch to: not signed in, the switch would do nothing
  const needsCodex = own?.kinds?.some((k) => k.first.engine === 'codex' || k.backup?.engine === 'codex') || mine.some((a) => a.engine === 'codex' || (a.enabled && a.switchAtLimit && !a.todosGoTo))

  /** when it runs, what it may do, and on what */
  const summary = (a: Automation) => {
    const whenText = a.onReady && a.todosGoTo ? [`Stands in for “${a.todosGoTo}”: takes Ready for AI to-dos only while that one is off`, when({ ...a, onReady: false })].filter(Boolean).join(', and ') : when(a)
    const engine = data!.engines?.find((e) => e.id === a.engine)
    const on =
      a.engine === 'codex'
        ? ` · on Codex${a.codexModel ? ` (${a.codexModel})` : ''}${a.codexEffort ? ` · ${EFFORTS[a.codexEffort].split(' – ')[0].toLowerCase()} effort` : ''}`
        : a.engine && a.engine !== 'claude'
          ? ` · on ${engine?.name ?? 'an AI that’s gone'}${a.engineModel ? ` (${a.engineModel})` : ''}${engine?.kind === 'anthropic' ? `${a.model ? ` (${modelName(a.model)})` : ''} · at most $${(a.runBudget ?? RUN_BUDGET).toFixed(2)} a run` : ''}`
          : `${a.model ? ` · ${a.model[0].toUpperCase()}${a.model.slice(1)}` : ''}${a.effort ? ` · ${EFFORTS[a.effort].split(' – ')[0].toLowerCase()} effort` : ''}`
    return `${whenText} · ${PERMISSIONS[a.permission].label}${on}${a.review && a.permission !== 'notes' ? ' · reviews before it commits' : ''}${a.lowOnSpare && a.onReady && a.engine !== 'codex' ? ' · low priority on spare limit' : ''}`
  }
  const onSwitch = (a: Automation) => (
    <label className="switch" title={a.enabled ? 'On: switch off' : 'Off: switch on'}>
      <input type="checkbox" checked={a.enabled} onChange={(e) => void act(wapi('PATCH', `/api/automations/${a.id}`, { enabled: e.target.checked }))} />
      <span />
    </label>
  )
  const add = (
    <div className="ws-quick">
      <button onClick={() => edit({ projectId: project, engine: own?.ai ?? 'claude', onReady: true, everyMinutes: null, permission: 'edit', pull: true, enabled: true })}>
        <Plus size={14} /> {mine.length ? 'Another automation' : 'Work on Ready for AI to-dos by itself'}
      </button>
      {data && !mine.some((a) => a.name === AUDIT.name) && (
        <button onClick={() => edit({ ...AUDIT, projectId: project, engine: own?.ai ?? 'claude' })} title="AI reads through the project once a week and files what it finds as to-dos. It changes nothing itself">
          <Plus size={14} /> Audit the project every week
        </button>
      )}
    </div>
  )

  const pageBody = () => {
    if (page === 'who')
      return (
        <>
          <div className="ws-auto-item">
            <div className="ws-auto-head">
              <strong>Your Ready for AI to-dos</strong>
            </div>
            {takers.length ? (
              <>
                <label className="auto-taker">
                  Taken by
                  <select value={taker?.id ?? ''} onChange={(e) => void act(wapi('PATCH', `/api/automations/${e.target.value}`, { first: true }))}>
                    {takers.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                      </option>
                    ))}
                  </select>
                </label>
                <p>{rest}</p>
                {taker && (takerEngine === 'claude' || takerEngine === 'codex') && (
                  <>
                    <label className="ws-check">
                      <input type="checkbox" checked={taker.switchAtLimit ?? false} onChange={(e) => void act(wapi('PATCH', `/api/automations/${taker.id}`, { switchAtLimit: e.target.checked }))} />
                      <span>Switch to {takerEngine === 'codex' ? 'Claude' : 'Codex'} by itself at my plan limit or cap</span>
                    </label>
                    <p className="hint">
                      Sends notes and code to {takerEngine === 'codex' ? 'Anthropic' : 'OpenAI'}. Needs {takerEngine === 'codex' ? 'Claude signed in with a Claude plan' : 'Codex signed in with a ChatGPT plan'} (not an API key) on {own?.computer ?? 'the server'}.
                    </p>
                  </>
                )}
              </>
            ) : (
              <>
                <p>No automation is switched on to take them.</p>
                <div className="ws-auto-actions">
                  <button onClick={() => setPage('autos')}>Set one up</button>
                </div>
              </>
            )}
          </div>
          {needsCodex && codexSetup}
          {kinds && <WhoDoesWhat key={project} project={project} kinds={kinds} engines={data!.engines ?? []} codexModels={data!.codexModels ?? []} onChanged={() => void load()} />}
        </>
      )
    if (page === 'autos') {
      if (editing)
        return <Editor key={editing.id ?? editing.name ?? 'new'} value={editing} defaultPrompt={data?.defaultPrompt ?? ''} engines={data?.engines ?? []} codexModels={data?.codexModels} codexListed={data?.codexListed} timeZone={data?.timeZone} setup={codexSetup} onCancel={() => setEditing(null)} onSaved={() => (setEditing(null), void load())} onTried={(id) => (closePage(), opened.includes(id) || toggle(id), void load())} />
      return (
        <>
          {mine.map((a) => (
            <div key={a.id} className={`ws-auto-item${a.enabled ? '' : ' off'}`}>
              <div className="ws-auto-head">
                {onSwitch(a)}
                <strong>{a.name}</strong>
                <button onClick={() => setEditing(a)}>
                  <Pencil size={13} /> Edit
                </button>
                <button className="icon" onClick={() => confirm(`Delete “${a.name}”?`) && void act(wapi('DELETE', `/api/automations/${a.id}`))} aria-label={`Delete ${a.name}`}>
                  <Trash2 size={13} />
                </button>
              </div>
              <p>{summary(a)}</p>
            </div>
          ))}
          {add}
        </>
      )
    }
    if (page === 'limits') return data?.caps ? planLimits(true) : <p className="hint">This server can’t set limits yet: update it.</p>
    return own?.github ? <GithubWatch project={project} ai={own.ai} watch={own.github} works={mine.some((a) => a.enabled && a.onReady)} onChanged={() => void load()} onOpenNote={(id) => (closePage(), onOpenNote(id))} /> : null
  }

  return (
    <div className="ws-auto">
      <div className="ws-side-head">
        <span className="ws-side-title">
          <Zap size={14} /> Automations
        </span>
        <button className="icon" onClick={() => void load()} title="Look again">
          <RotateCw size={14} />
        </button>
      </div>
      <div className="ws-side-body">
        <p className="ws-tree-note">Claude (or Codex), run on {own?.computer ?? 'the server'} by itself in this project. It runs only when there’s something to do, in a terminal of its own you can watch, and your devices are told when it finishes.</p>
        {error && <p className="ws-tree-note">❌ {error}</p>}
        {data && (
          <div className="ws-auto-item">
            <div className="ws-auto-head">
              <strong>Who does what</strong>
            </div>
            {kinds && (
              <p>
                {rest}
                {kinds.length ? ` · ${kinds.length} kind${kinds.length > 1 ? 's' : ''} of job with ${kinds.length > 1 ? 'their' : 'its'} own AI` : ''}
              </p>
            )}
            <div className="ws-auto-actions">
              <button onClick={() => setPage('who')} title="Who does what, automations, usage limits and GitHub">
                <Settings size={13} /> Set up
              </button>
            </div>
            {own?.github?.error && (own.github.issues || own.github.runs) && <p>⚠ GitHub: {own.github.error}</p>}
          </div>
        )}
        {/* (on the settings page while that's open: one sign-in, and one look at the limits, at a time) */}
        {!page && needsCodex && codexSetup}
        {!page && planLimits(false)}
        {data?.usage && <UsageCard project={project} usage={data.usage} />}
        {mine.map((a) => {
          const saved = data!.runs.filter((r) => r.automationId === a.id)
          const runs = history === a.id ? saved : saved.slice(0, 5)
          const now = runs.find((r) => r.ok === null)
          const active = now?.tasks?.filter((t) => t.status === undefined || t.status === 'working')
          const phase = now?.tasks?.some((t) => t.status === 'ready') ? 'Waiting to start' : 'Finishing up'
          const takesTodos = a.onReady && !a.todosGoTo && a.enabled && mine.some((x) => x.id !== a.id && x.onReady)
          const open = opened.includes(a.id)
          return (
            <div key={a.id} className={`ws-auto-item${a.enabled ? '' : ' off'}`}>
              <div className="ws-auto-head">
                {onSwitch(a)}
                <button className="ws-auto-fold" onClick={() => toggle(a.id)} aria-expanded={open} title={open ? 'Fold it' : 'Show all: what it does, its buttons and its last runs'}>
                  <strong>{a.name}</strong>
                  {open ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                </button>
              </div>
              {!open && !a.running && (
                <p className="ws-auto-brief">
                  {a.lastRun ? `Last ran ${ago(a.lastRun)}` : 'Hasn’t run yet'}
                  {runs[0] && runs[0].ok !== null ? (runs[0].ok ? ' · ✓' : runs[0].limitUntil ? '' : ' · ✗ failed') : ''}
                </p>
              )}
              {a.enabled && !a.running && a.limitUntil && a.limitUntil > Date.now() ? <p className="ws-auto-brief">⏸ {a.capped ? 'Your usage cap is reached (Run now goes past it)' : 'Limit reached'}, continues {resets(a.limitUntil / 1000)}</p> : null}
              {a.enabled && !a.running && a.capTrouble ? <p className="ws-auto-brief">⏸ {a.capTrouble}. Run now starts it anyway.</p> : null}
              {a.enabled && !a.running && a.codexFull ? <p className="ws-auto-brief">⏸ ChatGPT limit reached {ago(a.codexFull)}. {a.switchAtLimit ? 'Nodaro will check again and use Claude if it has room.' : 'Tap Run now once it resets.'}</p> : null}
              {a.enabled && !a.running && a.creditOut ? <p className="ws-auto-brief">{data!.engines?.find((e) => e.id === a.engine)?.kind === 'anthropic' ? `⏸ Its API key was out of credit or at its monthly limit ${ago(a.creditOut)}: add credit or raise the limit, then tap Run now` : `⏸ Its provider was out of credit ${ago(a.creditOut)}: add some, then tap Run now`}</p> : null}
              {open && takesTodos && <p className="ws-auto-role">Takes this project’s Ready for AI to-dos. Only one automation works on a to-do: the others stand in while this one is off.</p>}
              {open && (
                <p>
                  {summary(a)}
                  {a.running ? '' : a.lastRun ? ` · last ran ${ago(a.lastRun)}` : ''}
                </p>
              )}
              {a.running && (
                <p className="ws-auto-now">
                  ⏳ Running now{active?.length ? <>: working on “{todoLink(active[0])}”{active.length > 1 ? ` and ${active.length - 1} more` : ''}</> : now?.tasks?.length ? ` · ${phase}` : now ? ` (${now.why})` : '…'}
                  {active?.length
                    ? notesOf(active).map(([id, title], i) => (
                        <span key={id}>
                          {i === 0 ? ' in ' : ', '}
                          <button className="ws-auto-note" onClick={() => onOpenNote(id)} title="Open this note">
                            {title}
                          </button>
                        </span>
                      ))
                    : null}
                </p>
              )}
              {!open && a.running && (
                <div className="ws-auto-actions">
                  <button onClick={() => onWatch(a.session)} title="Its terminal: watch it work">
                    <SquareTerminal size={13} /> Watch
                  </button>
                </div>
              )}
              {open && (
              <div className="ws-auto-actions">
                <button onClick={() => void act(wapi('POST', `/api/automations/${a.id}/run`))} disabled={a.running}>
                  <Play size={13} /> Run now
                </button>
                {!a.enabled && data!.timeZone && (
                  <button onClick={() => void act(wapi('POST', `/api/automations/${a.id}/run?try=1`))} disabled={a.running} title="AI says what it would do, and is told to change nothing. Its answer is in the run below">
                    <FlaskConical size={13} /> Try it once
                  </button>
                )}
                {(a.running || runs.length > 0) && (
                  <button onClick={() => onWatch(a.session)} title="Its terminal: watch it work, or read what it did">
                    <SquareTerminal size={13} /> {a.running ? 'Watch' : 'Its terminal'}
                  </button>
                )}
                <button onClick={() => edit(a)}>
                  <Pencil size={13} /> Edit
                </button>
              </div>
              )}
              {open && runs.length > 0 && (
                <ul className="ws-auto-runs">
                  {runs.map((r) => (
                    <li key={r.id}>
                      <button className="text" onClick={() => setOpenRun(openRun === r.id ? null : r.id)}>
                        {r.ok === null ? '⏳' : r.ok ? '✓' : r.limitUntil ? '⏸' : '✗'} {ago(r.at)} – {r.why}
                      </button>
                      {!!r.planRefs?.length && <>
                        <button className="text" aria-expanded={stats === r.id} onClick={() => setStats(stats === r.id ? null : r.id)}>Planning stats</button>
                        {stats === r.id && <TaskStats runs={[r]} task={r.planRefs[0]} />}
                      </>}
                      {r.tasks?.map((t) => (
                        <div key={t.ref} className="ws-run-usage">
                          “{todoLink(t)}” – {outcome(t, r.ok === null)}{' '}
                          <button className="text" aria-expanded={stats === r.id + t.ref} onClick={() => setStats(stats === r.id + t.ref ? null : r.id + t.ref)}>Stats</button>
                          {stats === r.id + t.ref && <TaskStats task={t.ref} runs={data!.runs.filter(run => mine.some(auto => auto.id === run.automationId))} />}
                        </div>
                      ))}
                      {!!r.skills?.length && <small className="ws-run-usage">Skills used: {r.skills.join(', ')}</small>}
                      {r.usage && <small className="ws-run-usage">{usageLine(r.usage)}</small>}
                      {openRun === r.id && <pre>{r.output || (r.ok === null ? 'Running…' : '(no output)')}</pre>}
                    </li>
                  ))}
                  {saved.length > 5 && <li><button className="text" onClick={() => setHistory(history === a.id ? null : a.id)}>{history === a.id ? 'Show fewer runs' : 'Show all saved runs'}</button></li>}
                </ul>
              )}
            </div>
          )
        })}
        {data && !mine.length && add}
      </div>
      {page && !hidden && (
        <AutomationsPage name={own?.name ?? ''} tab={page} github={Boolean(own?.github)} editing={editing !== null} onTab={(t) => (setEditing(null), setPage(t))} onClose={closePage}>
          {error && <p className="ws-tree-note">❌ {error}</p>}
          {data ? pageBody() : <p className="hint">Loading…</p>}
        </AutomationsPage>
      )}
    </div>
  )
}

function Editor({
  value,
  defaultPrompt,
  engines,
  codexModels,
  codexListed,
  timeZone,
  setup,
  onCancel,
  onSaved,
  onTried,
}: {
  value: Partial<Automation>
  defaultPrompt: string
  engines: EngineChoice[]
  codexModels?: string[]
  codexListed?: ListedModel[]
  timeZone?: string
  setup: ReactNode
  onCancel: () => void
  onSaved: () => void
  /** saved switched off, and a try of it started */
  onTried: (id: string) => void
}) {
  const [a, setA] = useState<Partial<Automation>>({ prompt: defaultPrompt, ...value })
  const [timer, setTimer] = useState(Boolean(value.everyMinutes))
  const [timed, setTimed] = useState(Boolean(value.schedule))
  const [at, setAt] = useState<Schedule>(value.schedule ?? { days: WEEK, time: '07:00' })
  /** a new one, or one that's off: may be tried before it's switched on */
  const mayTry = Boolean(timeZone) && (!value.id || !value.enabled)
  // (as typed: a number field is empty or half a number while you type)
  const [budget, setBudget] = useState(String(value.runBudget ?? RUN_BUDGET))
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const onClaude = (a.engine ?? 'claude') === 'claude'
  const onCodex = a.engine === 'codex'
  /** a provider with many models */
  const provider = engines.find((e) => e.id === a.engine && e.kind === 'openai')
  /** Claude on an API key of yours: Claude's own models, paid per token */
  const apiKey = engines.find((e) => e.id === a.engine && e.kind === 'anthropic')
  const claudeModels = onClaude || Boolean(apiKey)
  /** it runs on a list of models you allow */
  const listed = Boolean(provider) || (onCodex && Boolean(codexListed))
  const set = (p: Partial<Automation>) => setA((x) => ({ ...x, ...p }))
  const save = async (tryIt: boolean) => {
    if (timed && !at.days.length) return setError('Choose at least one day.')
    setBusy(true)
    setError(null)
    try {
      const body = { ...a, ...(tryIt ? { enabled: false } : {}), everyMinutes: timer ? (a.everyMinutes ?? 60) : null, ...(timeZone ? { schedule: timed ? at : null } : {}), ...(apiKey ? { runBudget: Number(budget) } : {}) }
      const { automation } = await (a.id ? wapi<{ automation: Automation }>('PATCH', `/api/automations/${a.id}`, body) : wapi<{ automation: Automation }>('POST', '/api/automations', body))
      if (!tryIt) return onSaved()
      // (saved from here on: if the try can't start, saving again mustn't make a second one)
      set({ id: automation.id, enabled: false })
      await wapi('POST', `/api/automations/${automation.id}/run?try=1`)
      onTried(automation.id)
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
    <form
      className="ws-auto-edit"
      onSubmit={(e) => {
        e.preventDefault()
        void save((e.nativeEvent as SubmitEvent).submitter?.getAttribute('value') === 'try')
      }}
    >
      <h4>{a.id ? 'Edit the automation' : 'New automation'}</h4>
      <label>
        Name
        <input value={a.name ?? ''} onChange={(e) => set({ name: e.target.value })} placeholder="Work on Ready for AI to-dos" />
      </label>
      <label>
        What {onCodex ? 'Codex' : 'Claude'} does
        <textarea rows={6} wrap="soft" value={a.prompt ?? ''} onChange={(e) => set({ prompt: e.target.value })} />
      </label>
      <fieldset>
        <legend>When</legend>
        <label className="ws-check">
          <input type="checkbox" checked={a.onReady ?? true} onChange={(e) => set({ onReady: e.target.checked })} />
          <span>When a to-do in the project’s notes is marked Ready for AI</span>
        </label>
        {(a.onReady ?? true) && (
          <label className="ws-check">
            <input type="checkbox" checked={a.planFirst ?? false} onChange={(e) => set({ planFirst: e.target.checked })} />
            <span>
              Plan first
              <small>
                {' '}
                – one session reads the new to-dos together before any is started: the best order, overlaps and clashes, shared groundwork. It writes a Plan note in “AI Plans” (a binder per day), and each to-do’s session reads it first. New to-dos start about 3 minutes after you mark the last one, so they’re planned in one go. Later ones get a short plan of their own that builds on the earlier one. Start now skips the wait.
              </small>
            </span>
          </label>
        )}
        {(a.onReady ?? true) && a.planFirst && (claudeModels || (listed && (a.models?.length ?? 0) > 1)) && (
          <label className="ws-check">
            <input type="checkbox" checked={a.autoModel ?? false} onChange={(e) => set({ autoModel: e.target.checked })} />
            <span>
              Let {onCodex ? 'Codex' : provider ? 'AI' : 'Claude'} choose the model for each to-do
              <small>
                {' '}
                – while planning, it picks {listed ? `from the list below: medium or small models for small, clear to-dos and strong ones for hard ones, which saves ${onCodex ? 'your limits for the work that needs them' : 'money'}.` : 'Sonnet or Haiku for small, clear to-dos and Opus or Fable for hard ones, which saves ' + (apiKey ? 'money.' : 'your limits for the work that needs them.')} If a smaller model doesn’t finish, the to-do is tried once more on a stronger one. A to-do that isn’t planned (one on its own) uses the model below. You can always choose a model yourself in a to-do’s menu.
              </small>
            </span>
          </label>
        )}
        {(a.onReady ?? true) && a.planFirst && a.autoModel && claudeModels && (
          <div className="ws-may-choose" role="group" aria-label="Models Claude may choose">
            <span>It may choose:</span>
            {(Object.keys(MODELS) as ClaudeModel[]).map((m) => {
              if (!m) return null
              const skip = a.skipModels ?? []
              const on = !skip.includes(m)
              return (
                <label key={m} className="ws-check" title={MODELS[m]}>
                  {/* (one has to stay on) */}
                  <input type="checkbox" checked={on} disabled={on && skip.length === 3} onChange={() => set({ skipModels: on ? [...skip, m] : skip.filter((x) => x !== m) })} />
                  <span>{modelName(m)}</span>
                </label>
              )
            })}
            <small>
              {a.model && a.skipModels?.includes(a.model)
                ? `${modelName(a.model)} is still the model chosen below, so planning and to-dos that aren’t planned use it. Change it there too to save tokens.`
                : a.fallback && a.skipModels?.includes(a.fallback)
                  ? `${modelName(a.fallback)} is still the backup model below, so it can step in when another is overloaded. Change it there too to save tokens.`
                  : 'Switch one off to save tokens: Fable uses the most. A to-do meant for it gets the next smaller model instead.'}
            </small>
          </div>
        )}
        {(a.onReady ?? true) && onClaude && (
          <label className="ws-check">
            <input type="checkbox" checked={a.lowOnSpare ?? false} onChange={(e) => set({ lowOnSpare: e.target.checked })} />
            <span>
              Low priority on spare limit
              <small>
                {' '}
                – to-dos marked low priority wait for the last hour before your 5-hour limit resets, and start only if less than 75% of it is used and enough of the week is left. To know that, Nodaro sometimes asks Claude for one word, which uses a sliver of your limit. Start now starts them anyway.
              </small>
            </span>
          </label>
        )}
        <label className="ws-check">
          <input type="checkbox" checked={timer} onChange={(e) => setTimer(e.target.checked)} /> Every
          <select value={a.everyMinutes ?? 60} onChange={(e) => set({ everyMinutes: Number(e.target.value) })} disabled={!timer}>
            {[15, 30, 60, 120, 240, 720, 1440, 10080].map((m) => (
              <option key={m} value={m}>
                {m < 60 ? `${m} minutes` : m === 60 ? 'hour' : m === 1440 ? 'day' : m === 10080 ? 'week' : `${m / 60} hours`}
              </option>
            ))}
          </select>
        </label>
        {timeZone && (
          <label className="ws-check">
            <input type="checkbox" checked={timed} onChange={(e) => setTimed(e.target.checked)} />
            <span>At a set time</span>
          </label>
        )}
        {timeZone && timed && (
          <div className="ws-set-time">
            <div className="ws-days" role="group" aria-label="Days">
              {WEEK.map((d) => (
                <button key={d} type="button" aria-pressed={at.days.includes(d)} aria-label={dayName(d, 'long')} onClick={() => setAt({ ...at, days: at.days.includes(d) ? at.days.filter((x) => x !== d) : [...at.days, d] })}>
                  {dayName(d, 'short')}
                </button>
              ))}
            </div>
            <input type="time" required value={at.time} onChange={(e) => setAt({ ...at, time: e.target.value.slice(0, 5) })} aria-label="Time" />
            <small>
              {timeZone === Intl.DateTimeFormat().resolvedOptions().timeZone ? 'In your time zone.' : `In the server’s time zone, ${timeZone.replace(/_/g, ' ')}.`} If the server is off or busy then, it runs once, later that day. If that day is over, it waits for the next one.
            </small>
          </div>
        )}
        {(timer || timed) && /\b(list_tasks|claim_task|complete_task)\b|ready for ai/i.test(a.prompt ?? '') && <p className="hint">{timed ? 'By the clock' : 'On the timer'} it starts only when a to-do is Ready for AI, so a look that finds nothing costs no tokens. Each time it does one to-do.</p>}
      </fieldset>
      <label>
        Which AI
        <select value={a.engine ?? 'claude'} onChange={(e) => set({ engine: e.target.value, ...(e.target.value === value.engine ? { models: value.models, engineModel: value.engineModel } : { models: [], engineModel: '' }) })}>
          <option value="claude">Claude (your Claude account)</option>
          {(codexModels || onCodex) && <option value="codex">Codex (your ChatGPT plan, or an OpenAI key)</option>}
          {engines.map((e) => (
            <option key={e.id} value={e.id}>
              {e.name} – {e.model} ({e.paid ? 'costs money per run' : 'your own AI, free'})
            </option>
          ))}
        </select>
        {claudeModels && (
          <select value={a.model ?? ''} onChange={(e) => set({ model: e.target.value as ClaudeModel })} aria-label="Which Claude model">
            {(Object.keys(MODELS) as ClaudeModel[]).map((m) => (
              <option key={m} value={m}>
                {!m && apiKey ? `${apiKey.name}’s own model (${apiKey.model})` : apiKey ? MODELS[m].replace('uses your limits fastest', 'costs the most') : MODELS[m]}
              </option>
            ))}
          </select>
        )}
        {onCodex && (
          <>
            <input value={a.codexModel ?? ''} onChange={(e) => set({ codexModel: e.target.value })} list="codex-models" placeholder="Codex’s default model" aria-label="Which Codex model" autoCapitalize="off" autoCorrect="off" spellCheck={false} />
            <datalist id="codex-models">{codexModels?.map((m) => <option key={m} value={m} />)}</datalist>
            <small>Used for planning and for to-dos on Auto.{codexListed ? '' : ' Codex uses it for every to-do: update the server to choose one per to-do.'} When your ChatGPT plan’s limit is reached, the run stops, and goes on by itself once it resets. How much of the plan it may use is set in the Auto tab, under “ChatGPT plan (Codex)”.</small>
          </>
        )}
        {apiKey && !apiKey.limitUsd && <small>❗ {apiKey.name} has no monthly spending limit. Automations use an API key only within one: set it in Settings › AI agents first.</small>}
        {!claudeModels && !onCodex && !provider && (
          <small>Your model needs to call tools: qwen3, qwen3-coder, gpt-oss and devstral can. qwen2.5-coder and gemma can’t (they only answer in words, so nothing gets done).</small>
        )}
        {!engines.length && <small>Other AI can run Claude Code too: add a Claude API key, an Ollama agent (0.14 or newer), or an OpenAI-compatible one for OpenRouter, DeepSeek, LM Studio (0.4.1 or newer) or vLLM, in Settings › AI agents.</small>}
      </label>
      {(onClaude || onCodex) && (
        <>
          <label className="ws-check">
            <input type="checkbox" checked={a.switchAtLimit ?? false} onChange={(e) => set({ switchAtLimit: e.target.checked })} />
            Use {onCodex ? 'Claude' : 'Codex'} when I reach my plan limit or cap
          </label>
          <small>This shares notes and code with {onCodex ? 'Anthropic' : 'OpenAI'} and uses the account signed in on this computer. New runs switch back after the reset.</small>
        </>
      )}
      {/* (not in the label: it has buttons of its own) */}
      {provider && <EngineModels key={provider.id} engine={provider} models={a.models ?? []} main={a.engineModel ?? ''} onChange={set} />}
      {onCodex && codexListed && <CodexModels known={codexListed} models={a.models ?? []} onChange={set} />}
      {apiKey && (
        <label>
          One run may cost at most (US$)
          <input type="number" inputMode="decimal" min={0.1} max={1000} step="any" required value={budget} onChange={(e) => setBudget(e.target.value)} />
          <small>A run that reaches this is stopped, and what it changed stays in the files. Runs going at the same time share what’s left of {apiKey.limitUsd ? `the key’s monthly limit of $${apiKey.limitUsd.toFixed(2)}` : 'the key’s monthly limit'}. Costs are estimates, so a run can end slightly above it.</small>
        </label>
      )}
      {(claudeModels || onCodex) && (
        <>
          <label>
            Effort
            <select value={(onCodex ? a.codexEffort : a.effort) ?? ''} onChange={(e) => set(onCodex ? { codexEffort: e.target.value as Effort } : { effort: e.target.value as Effort })}>
              {(Object.keys(EFFORTS) as Effort[]).map((x) => (
                <option key={x} value={x}>
                  {onCodex && !x ? 'Codex’s default' : EFFORTS[x]}
                </option>
              ))}
            </select>
          </label>
          {claudeModels && (
            <label>
              Backup model
              <select value={a.fallback ?? ''} onChange={(e) => set({ fallback: e.target.value as ClaudeModel })}>
                <option value="">None</option>
                {(Object.keys(MODELS) as ClaudeModel[])
                  .filter((m) => m && (m !== a.model || m === a.fallback))
                  .map((m) => (
                    <option key={m} value={m}>
                      {modelName(m)}
                    </option>
                  ))}
              </select>
              <small>Steps in while the model above is overloaded or unavailable. It doesn’t help when {apiKey ? 'the money runs out' : 'your limit is reached'}.</small>
            </label>
          )}
        </>
      )}
      {(claudeModels || onCodex || provider) && (a.permission ?? 'edit') !== 'notes' && (
          <label className="ws-check">
            <input type="checkbox" checked={a.review ?? false} onChange={(e) => set({ review: e.target.checked })} />
            <span>
              Review before it commits
              <small> – a second {onCodex ? 'Codex' : provider ? 'session' : 'Claude'} with fresh eyes looks through the changes for each to-do, and what they broke is fixed first. {provider ? 'Costs more, and is skipped on models marked small.' : apiKey ? 'Costs more.' : 'Uses more of your limit.'}</small>
            </span>
          </label>
        )}
      <label className="ws-check">
        <input type="checkbox" checked={a.pull ?? true} onChange={(e) => set({ pull: e.target.checked })} />
        <span>
          Get the latest from git first
          <small> – so it works on the newest code (only when that needs no merge)</small>
        </span>
      </label>
      <fieldset>
        <legend>What it may do without asking</legend>
        {(Object.keys(PERMISSIONS) as Permission[]).map((p) => (
          <label key={p} className="ws-check">
            <input type="radio" name="perm" checked={(a.permission ?? 'edit') === p} onChange={() => set({ permission: p })} />
            <span>
              {PERMISSIONS[p].label}
              <small> – {onCodex ? CODEX_HINTS[p] : PERMISSIONS[p].hint}</small>
            </span>
          </label>
        ))}
      </fieldset>
      {error && <p className="status">❌ {error}</p>}
      <div className="row">
        <button className="primary" type="submit" disabled={busy}>
          {busy ? 'Saving…' : 'Save'}
        </button>
        {mayTry && (
          <button type="submit" value="try" disabled={busy}>
            Try it once
          </button>
        )}
        <button type="button" className="text" onClick={onCancel}>
          Cancel
        </button>
      </div>
      {mayTry && <p className="hint">Try it once saves it switched off. AI then tells you what it would do, and is told to change nothing. Switch it on when you like the answer.</p>}
    </form>
    {/* (not in the form: it has buttons and a form of its own) */}
    {onCodex && setup}
    </>
  )
}
