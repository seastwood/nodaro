import { setupQuizLinks, manageQuiz, quizLinks } from './quizLinks'
import { packageLink, packageLinks, putPackage, setupPackageLinks, stopPackage } from './packageLinks'
import { Dictionaries, DictionaryError } from './dictionaries'
import crypto from 'node:crypto'
import { PROMPTS, listPrompts, setPrompt } from './prompts'
import { fixTranscripts } from './transcriptFix'
import { forgetVoice, knownVoices } from './voices'
import fs from 'node:fs'
import http from 'node:http'
import https from 'node:https'
import path from 'node:path'
import { pipeline } from 'node:stream/promises'
import { presentationRelay } from './presentationRelay'
import { WebSocketServer } from 'ws'
import { isoDate, AI_ATTRS, MAX_LATER_WHY, WORKSPACE_DOC, YOUR_AI, canSaveForLater, findAiTasks, taskNodes, doneByYou, fullRef, setAiAttrs, completeDue, isBoardColumn, isDay, projectColumns, projectsOf, reorderQueue, createNote, getContent, folderRules, noteReadOnly, getFolders, getNotes, noteGroup, itemLabel, readFolder, readNote, noteDocName, noteToMarkdown, getStrokes, extractNote, restoreNoteContent, listFolders, linkAddress, readAiModel, readCards, cardSource, readModelName, type Flashcard, isCanvas, encryptedFolderOf, chapterDeckTitle, chapterQuizTitle, noteQuizzes, type QuizQuestion } from '@nodaro/core'
import type { Config } from './config'
import type { Store } from './store'
import { setTimeZone } from './timeZone'
import { loadVersion, snapshotNow } from './versions'
import { askNotes, citeFinds } from './ask'
import { EmptyDrawingError, EncryptedNoteError, SyncEngine, safeEqual } from './sync'
import { Ai, compileMarker, plainCommitMessage, isAiImage, keepCompileExtras, renderDrawingPng, sampleHandwritingPng, type CompilePart } from './ai'
import {
  AI_TASKS,
  AgentValidationError,
  AllAgentsFailedError,
  NoAgentError,
  TASK_LABELS,
  makeBackend,
  probeAgent,
  listModels,
  validateAgent,
  type AgentConfig,
  type AiSettings,
  warmOllama,
} from './agents'
import { initialTextStatus, queueAttachment, retryAttachments, attendeesFor, groupOfAttachment } from './attachments'
import { checkBackup, lastBackupCheck } from './backupCheck'
import { listBackups, runBackup } from './backup'
import { LibraryError, type FileLibrary } from './fileLibrary'
import { CalibreError, calibreBook, calibreCover, calibrePage, calibreSearch, calibreSettings, calibreView, forgetCalibre, saveCalibre } from './calibre'
import { copyOffsite, offsiteSettings, testOffsite, type OffsiteSettings, type OffsiteStatus } from './offsite'
import { exportZip } from './exportZip'
import { addDeck, addToDeck, deckCards, decksIn, putMarks, putQuestions, type DeckRef } from './flashcardsWrite'
import { MAX_BOOK_BYTES, bookRefusal, bookTextFrom, hasBookText, loadBookText, passagesOf, saveBookText, textParts } from './bookText'
import { readAnkiPackage } from './ankiImport'
import type { Caller, Devices } from './devices'
import { Shares, type PersonRow, type ShareRow } from './shares'
import { serveShare } from './shareServer'
import { AgentKeys, KEY_PERMISSIONS } from './agentKeys'
import { Koreader, KoreaderError } from './koreader'
import { DEMO_REFUSED, RateLimit, clientIp, demoAllows } from './demo'
import { BUILD, UpdateCheck } from './updates'
import { AutoUpdater, type UpdateMode } from './autoUpdate'
import { isSecure, Terminal, TerminalError } from './terminal'
import { SshError, UserSsh, sh } from './userSsh'
import { ProjectError, Projects } from './projects'
import { RUN_TAB, Runs } from './runs'
import { fileReport } from './previewReport'
import { PLAY, Previews } from './previewServer'
import { MachineError, Machines } from './machines'
import { GithubLogins } from './githubLogin'
import { ClaudeSignIn } from './claudeSignIn'
import { CodexSignIn } from './codexSignIn'
import { CODEX_MODELS } from './codingAgents'
import { TmuxSetup } from './tmuxSetup'
import { checkWorkspace } from './workspaceCheck'
import { AutoCommit } from './autoCommit'
import { ReviewChanges, type ReviewComment } from './reviewChanges'
import { GithubWatch } from './githubWatch'
import { AutomationError, Automations, DEFAULT_PROMPT, engineEnv, type Automation, type Engine } from './automations'
import { pauseAllOf, setLetThrough } from './aiPauseAll'
import { EngineChecks, enginesOf } from './engines'
import { CLAUDE_CODE, Models3d, aboutOf } from './models3d'
import { PictureBusyError, Pictures } from './pictures'
import { SceneBusyError, SceneError, Videos } from './videos'
import { changeTask, refreshMeta } from './aiTaskWrite'
import { ITEM_REF, markdownToNodes } from './importNotes'
import { FORMATS, type Format } from './sculta'
import { viewFor, serveMcp } from './mcp'
import type { YourAi } from './yourAi'
import { importNotes, unpack } from './importNotes'
import { jobSignal, reportProgress, type Jobs } from './jobs'
import type { Notifier } from './notify'
import { JOB_KINDS, compileMarkdown, removeJobResult, flipEditJob } from './jobHandlers'
import { backupNotes, describeBackups, restoreFromBackup } from './restoreBackup'
import { log } from './log'
import { aiHealth } from './health'
import { archivedNotes, aiSkips, noteFilter, scopeFromInput, scopeFromQuery, unlockedFilter } from './access'
import { definesRule, ruleIds } from './sections'
import { findReferences, setIgnoredRef } from './references'
import { askRefs, chatModel, markModelPlaced, deleteConversation, listAllChats, markChatSeen, listConversations, scopeKey, setAskRefs } from './askHistory'
import type * as Y from 'yjs'
import { Tasks, repeatingDue, type TaskPlace } from './tasks'
import { ItemIndex, currentRef, giveItemId } from './itemLinks'
import { aiQueue } from './aiQueue'
import { TaskGraph, forgetNote } from './taskGraph'
import { caCertificate, loadTls } from './tls'
import { digestSettings, type DigestSettings } from './digest'
import { FeedError } from './feeds'
import { announced, likeliest, skillsFor } from './mcpSkills'
import { SkillLog } from './skillLog'
import { ownView } from './taskBrief'
import { acceptMemory } from './projectMemory'
import { listIdeas, putBack, settleLine, takeIdea, type SkillIdea } from './skillIdeas'
import { SkillError, acceptIdea, addSkill, foundSkill, lookForSkills } from './skillImport'
import { addFeed, addOpml, changeFeed, createPaper, hasSources, removePage, removePaper, paperJob, paperView, removeFeed, savePage, savePaper } from './newspaper'
import { notePieces, whereMatched } from './notePieces'
import { fieldReader } from './noteFields'
import type { Samples } from './bench'

export const VERSION = '0.1.0'

class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message)
  }
}

type Handler = (req: http.IncomingMessage, res: http.ServerResponse, params: string[], url: URL) => Promise<void> | void

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
}

function json(res: http.ServerResponse, status: number, body: unknown) {
  // live answers: never kept by the browser or a proxy (Cloudflare…) and shown again later
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
  res.end(JSON.stringify(body))
}

async function readBody(req: http.IncomingMessage, limit: number): Promise<Buffer> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    size += (chunk as Buffer).length
    if (size > limit) throw new HttpError(413, 'upload too large')
    chunks.push(chunk as Buffer)
  }
  return Buffer.concat(chunks)
}

async function readJson<T>(req: http.IncomingMessage): Promise<T> {
  const body = await readBody(req, 1024 * 1024)
  try {
    return JSON.parse(body.toString('utf8')) as T
  } catch {
    throw new HttpError(400, 'invalid JSON')
  }
}

const ID = '([a-z0-9]{8,64})'
const HAS_LABELS = { handwriting: 1, picture: 1, recording: 1, file: 1, checklist: 1, link: 1, table: 1 }
const HAS_KINDS = new Set(Object.keys(HAS_LABELS))

export function createHttpServer(config: Config, store: Store, sync: SyncEngine, ai: Ai, devices: Devices, jobs: Jobs, notifier: Notifier, samples?: Samples, yourAi?: YourAi, library?: FileLibrary) {
  const callers = new WeakMap<http.IncomingMessage, Caller>()
  const shares = new Shares(store)
  const tasks = new Tasks(store, sync)
  const agentKeys = new AgentKeys(store)
  const koreader = new Koreader(store, sync)
  const updates = new UpdateCheck(config.updateCheck)
  // Settings › Updates: the server installs a newer main by itself once CI is green (autoUpdate.ts, scripts/auto-update.sh)
  const autoUpdate = new AutoUpdater({
    dataDir: config.dataDir,
    check: updates,
    githubToken: config.githubToken,
    // installing restarts Nodaro: it waits while an Automation run is starting or wrapping up (automations is made below)
    busy: (): string[] => automations.busyNames(),
    running: (): string[] => automations.runningNames(),
    // the demo can't be reached in Settings, so it keeps itself up to date with main
    settings: { get: () => (config.demo ? 'auto' : store.getSetting<UpdateMode>('updates.mode')), set: (m) => store.setSetting('updates.mode', m) },
  })
  if (config.updateCheck) autoUpdate.start()
  // the terminal's user, for the workspace's files, git and Claude (userSsh.ts, projects.ts)
  const userSsh = new UserSsh(config)
  const localHost = config.host === '0.0.0.0' || config.host === '::' ? '127.0.0.1' : config.host
  // other computers projects can be on (machines.ts): logged in to over SSH, with a notes tunnel back here
  const machines: Machines = new Machines({ store, dataDir: config.dataDir, localPort: config.port, localHost, inUse: () => projects.machinesInUse() })
  const projects: Projects = new Projects({ store, sync, keys: agentKeys, ssh: userSsh, machines, mcpUrl: `http://${localHost.includes(':') ? `[${localHost}]` : localHost}:${config.port}/mcp` })
  // running a project, and its preview on an address of its own
  const runs = new Runs({
    projects,
    refusePort: (port, machineId) => {
      const m = machineId ? machines.list().find((x) => x.id === machineId) : null
      const taken = m ? [m.tunnelPort, m.port] : [config.port, config.httpsPort, config.sharePort, config.previewPort, config.terminalPort]
      return taken.includes(port) ? `Port ${port} is Nodaro’s own there (or SSH’s): run the project on another one.` : null
    },
  })
  const previews = new Previews({
    target: (id) => runs.target(id),
    alive: (unlock, caller) => terminal.stillUnlocked(unlock, caller) && (caller?.kind !== 'device' || devices.list().some((d) => d.id === caller.id && !d.revokedAt)),
    isKey: (t) => Boolean(devices.check(t)),
    cookies: { get: () => store.getSetting('previewCookies') ?? {}, set: (v) => store.setSetting('previewCookies', v) },
  })
  // Connect GitHub: each computer has its own sign-in (githubLogin.ts)
  const githubLogins = new GithubLogins((machineId) => ({ ssh: projects.sshOf({ machineId }), computer: projects.machineName({ machineId }) }))
  void projects.markParent().catch((e: Error) => console.warn(`Couldn’t mark the Workspace folder: ${e.message}`))
  machines.start()
  // Claude signed in on the server and each computer, and signing it in from the app (claudeSignIn.ts)
  const claudeSignIn = new ClaudeSignIn((where) => (where === 'server' ? userSsh : machines.sshFor(where)))
  // the same for Codex, for automations that run on it (codexSignIn.ts)
  const codexSignIn = new CodexSignIn((where) => (where === 'server' ? userSsh : machines.sshFor(where)))
  // tmux where a project is, so runs can be watched live: installing it from the app (tmuxSetup.ts)
  const tmuxSetup = new TmuxSetup((where) => (where === 'server' ? userSsh : machines.sshFor(where)))
  // other AI for Claude Code: Ollama (0.14+), and providers that speak the API Claude Code uses (engines.ts)
  const engines = (): Engine[] => enginesOf(ai.agents.agents())
  const engineChecks = new EngineChecks()
  /** the models an automation is being given that it didn't have: each has to work before it's saved */
  const checkEngine = async (b: Record<string, unknown>, base?: Automation) => {
    if (b.engine === undefined && b.models === undefined) return
    const e = engines().find((x) => x.id === (b.engine ?? base?.engine))
    if (e?.kind !== 'openai') return
    const same = base?.engine === e.id
    const listed = Array.isArray(b.models) ? b.models.slice(0, 20).map((m: { id?: unknown } | null) => String(m?.id ?? '')) : []
    const fresh = [...new Set([...(same ? [] : [e.model]), ...listed.filter((m) => m && !(same && base?.models?.some((x) => x.id === m)))])]
    // one after another: a server at home loads one model at a time
    for (const model of fresh) {
      const c = await engineChecks.check(e, model)
      if (!c.ok) throw new HttpError(400, c.message)
    }
  }
  const commits = new AutoCommit({ store, sync })
  let reviews: ReviewChanges | null = null
  const automations = new Automations({ store, sync, keys: agentKeys, ssh: userSsh, projects, notifier, ready: () => Boolean(terminal.user), engines, checks: engineChecks, commits, onChange: () => jobs.poke(), signedInPlan: (where, agent) => {
    const signIn = agent === 'codex' ? codexSignIn : claudeSignIn
    const status = signIn.status(where)
    if (!status || Date.now() - status.at > 90_000) {
      void signIn.check(where).catch(() => {})
      return false
    }
    return !status.error && status.installed && status.loggedIn && (agent === 'codex' ? status.method === 'chatgpt' : status.method === 'claude.ai' || status.method === 'oauth_token')
  }, signedOut: (where, agent) => (agent === 'codex' ? codexSignIn : claudeSignIn).signedOut(where), held: (): boolean => autoUpdate.holding() || Boolean(reviews?.busy()) })
  // a finished to-do's diffs, your comments on them, and the push that waits for your approval
  const review = (reviews = new ReviewChanges({
    sync,
    keys: agentKeys,
    projects,
    ranIn: (ref) => {
      const run = automations.runs().filter((r) => r.tasks?.some((t) => t.ref.split(':')[1] === ref.split(':')[1])).sort((a, b) => b.at - a.at)[0]
      return automations.list().find((a) => a.id === run?.automationId)?.projectId ?? null
    },
    busy: (projectId) => automations.list(projectId).some((a) => a.running),
  }))
  codexSignIn.onSignedIn = (where) => automations.forgetCodexLimits(where)
  automations.start()
  // new issues and failed workflow runs on a project's GitHub, as to-dos (githubWatch.ts)
  const githubWatch = new GithubWatch({ store, sync, projects, notifier, ready: () => Boolean(terminal.user), held: (): boolean => autoUpdate.holding(), limitUntil: (projectId, ai, model) => automations.sessionLimit(projectId, ai, model), used: (projectId, u, ai) => automations.countSession(projectId, 'Judging new GitHub issues', u, ai), onReady: () => void automations.tick().catch(() => {}) })
  githubWatch.start()
  // 3D models in notes (models3d.ts): your AI writes Sculta scripts, Sculta builds them
  const models3d = new Models3d({
    store,
    sync,
    ai,
    jobs,
    dataDir: config.dataDir,
    yourAi,
    // "Made by: Claude": Claude Code on your plan, as the terminal's user – one answer, no tools, the prompt on stdin
    claudeCode: async (prompt) => {
      if (!terminal.user) throw new Error('Claude needs the terminal set up on the server (Settings › Advanced › Workspace).')
      const r = await userSsh.exec(
        `cd && command -v claude >/dev/null || { echo 'Claude Code isn’t installed for the terminal’s user.' >&2; exit 127; }; claude -p --max-turns 1 --tools '' --output-format text`,
        { input: prompt, timeoutMs: 5 * 60_000 },
      )
      if (r.code !== 0 || !r.stdout.trim()) throw new Error(`Claude Code: ${(r.stderr || r.stdout).trim().slice(0, 300) || 'no answer'}`)
      return r.stdout
    },
    // "based on this game manual, make a robot…": the notes read the way Ask reads them, for what the model must be
    brief: async (request, about, history) => {
      const r = await askNotes(
        store,
        sync,
        ai,
        `I'm about to design this as a 3D model: “${request}”. From these notes, write what the designer needs, as a plain list of facts (no introduction), in three parts:
1. THE OBJECT: its size limits (with units), weight or other limits, and the rules it must keep to.
2. WHAT IT WORKS WITH (not part of it – don't design these): the objects it must pick up, carry or score, with their sizes; the places it must reach, fit under or into, with their heights and sizes.
3. ITS PARTS: in 4–8 lines, the parts a good real one is built from (as teams or makers really build it) – each part's shape, size and where it sits on the object – and which job each part does.`,
        sync.meaning,
        {},
        { notes: about.notes, unlocked: about.unlocked, folders: about.search?.folders ?? [] },
        history,
        // no notes named: found from what was asked for ("…based on the game manual"), not from the instructions above
        about.search ? request : undefined,
      )
      return { text: r.answer, agent: r.agent, notes: r.sources.map((s) => s.noteId) }
    },
  })
  models3d.register()
  // pictures in notes (pictures.ts): an image model draws what you describe
  const pictures = new Pictures({ store, sync, ai, jobs, yourAi })
  pictures.register()
  // a video from notes read in order (videos.ts): each note a scene
  const videos = new Videos({ store, sync, ai, jobs })
  videos.register()
  // a to-do for your AI that asks for a 3D model: built in its note (from the notes it names, found by search)
  if (yourAi) yourAi.makeModel = (noteId, request, fromNotes) =>
    models3d.add(noteId, { request, about: fromNotes ? { notes: [], unlocked: [], search: { folders: [] } } : { notes: [noteId], unlocked: [] } })
  // a shell on the server in the app: off unless the server's configuration switches it on (terminal.ts)
  const terminal = new Terminal(
    config,
    (c) => (c?.kind === 'device' ? (devices.list().find((d) => d.id === c.id)?.name ?? 'a device') : 'the main key'),
    (device) => notifier.alert({ title: 'Terminal opened', message: `A terminal on your Nodaro server was opened from ${device}.`, link: null, failed: false }),
  )
  /** the address this request reached the server at */
  const origin = (req: http.IncomingMessage) => `${(req.headers['x-forwarded-proto'] as string | undefined) ?? 'http'}://${req.headers['x-forwarded-host'] ?? req.headers.host ?? 'localhost'}`
  /** the address links into the app start with: the one chosen for them (Settings › Address for links), else the one this request came to */
  const linkBase = (req: http.IncomingMessage) => {
    const ws = sync.getDoc(WORKSPACE_DOC)
    return (ws && linkAddress(ws)) ?? origin(req)
  }
  let httpsMemo: { port: number; privateCa: boolean } | null | undefined
  const httpsInfo = () => (httpsMemo ??= loadTls(config) ? { port: config.httpsPort, privateCa: !config.tlsCert && !!caCertificate(config) } : null)
  const routes: [string, RegExp, Handler][] = []
  /** the public demo: requests per visitor per minute (page loads fetch many files at once) */
  const demoLimit = new RateLimit(600, 60_000)
  const route = (method: string, pattern: string, handler: Handler) =>
    routes.push([method, new RegExp(`^${pattern}$`), handler])

  route('GET', '/api/health', (_req, res) =>
    json(res, 200, {
      ok: true,
      version: VERSION,
      // the public demo (demo.ts): the app keeps visitors' notes in their browser and shows sample notes
      ...(config.demo ? { demo: true } : {}),
      ai: { handwriting: ai.canHandwriting, images: ai.canImages, pdf: ai.canPdf, compile: ai.canCompile, audio: ai.canAudio },
      // to-dos can be handed to the AI on this server
      yourAi: Boolean(yourAi?.available),
      autoHandwriting: ai.autoHandwriting,
      // the biggest file it takes: the app says so before adding a bigger one (lib/attachments.ts)
      maxUpload: config.maxUploadBytes,
      transcription: ai.canAudio,
      // the HTTPS port (the workspace needs it), and whether its certificate is from the private CA (/ca.crt):
      // the iPhone/iPad app then trusts that CA for this server by itself, and moves over (lib/secureConnect.ts)
      https: httpsInfo(),
    }),
  )

  // which version this server runs, and how far behind GitHub it is
  route('GET', '/api/server/update', async (_req, res, _p, url) => json(res, 200, await updates.status(url.searchParams.has('refresh'))))
  // Settings › Updates and the "Update ready" banner: Off / Ask me / Automatically, Install, Roll back
  route('GET', '/api/server/updates', async (_req, res, _p, url) => json(res, 200, await autoUpdate.status(url.searchParams.has('refresh'))))
  route('POST', '/api/server/updates', async (req, res) => {
    const b = await readJson<{ action?: string; mode?: string; now?: boolean }>(req)
    try {
      if (b.action === 'mode') autoUpdate.setMode(b.mode as UpdateMode)
      else if (b.action === 'install') return json(res, 200, await autoUpdate.install(b.now === true))
      else if (b.action === 'rollback') return json(res, 200, await autoUpdate.rollBack())
      else throw new HttpError(400, 'mode, install or rollback')
    } catch (e) {
      if (e instanceof HttpError) throw e
      throw new HttpError(409, (e as Error).message)
    }
    json(res, 200, await autoUpdate.status())
  })
  route('GET', '/api/terminal', (req, res) => json(res, 200, terminal.status(req)))
  // a ticket for one terminal session: with the password, or the workspace's unlock (then it may be a project's tab)
  route('POST', '/api/terminal/open', async (req, res) => {
    const b = (await readJson(req)) as { password?: string; unlock?: string; project?: string; session?: string }
    const unlock = String(req.headers['x-terminal-unlock'] ?? b.unlock ?? '')
    // (a run's tab is on the computer it runs on: asked for only once unlocked, as finding it reaches for that computer)
    if (b.project && b.session === RUN_TAB) unlocked(req)
    const tab = b.project && b.session === RUN_TAB ? await runs.terminal(String(b.project)) : b.project ? projects.terminalCommand(String(b.project), b.session, automations.runningNow().some((r) => r.projectId === b.project && r.session === b.session)) : null
    const target = tab?.machineId ? () => machines.targetFor(tab.machineId!) : null
    json(res, 200, { ticket: terminal.open(req, callers.get(req), unlock ? { unlock } : { password: String(b.password ?? '') }, tab?.command ?? null, tab?.name ?? null, target), session: tab?.name ?? null })
  })
  route('POST', '/api/terminal/unlock', async (req, res) => {
    const b = await readJson<{ password?: string; remember?: boolean }>(req)
    json(res, 200, terminal.unlock(req, callers.get(req), String(b.password ?? ''), b.remember === true))
  })
  route('POST', '/api/terminal/forget', async (req, res) => {
    const b = await readJson<{ id?: string }>(req)
    terminal.forget(String(b.id ?? ''))
    json(res, 200, { ok: true })
  })
  route('POST', '/api/terminal/lock', (req, res) => {
    terminal.lock(String(req.headers['x-terminal-unlock'] ?? ''))
    json(res, 200, { ok: true })
  })

  // what the workspace needs and what's there (a checklist in the app); no unlock needed, it only says what's installed
  route('GET', '/api/workspace/check', async (req, res) => json(res, 200, await checkWorkspace(terminal.status(req), userSsh)))
  // --- the workspace: projects, their files, git and terminal tabs (projects.ts), all behind the terminal's unlock
  const unlocked = (req: http.IncomingMessage) => {
    if (!terminal.user) throw new HttpError(409, 'The terminal isn’t set up on the server: the workspace works through it (Settings › Advanced › Workspace).')
    if (!terminal.checkUnlock(req, String(req.headers['x-terminal-unlock'] ?? ''), callers.get(req))) throw new HttpError(423, 'Locked: enter the terminal’s password.')
  }
  const path_ = (url: URL) => url.searchParams.get('path') ?? ''
  // ?repo=: one of the project's other repositories (none: the main one)
  const repo_ = (url: URL) => url.searchParams.get('repo') || null
  /** a project there is set to work with Codex (only then is it looked at) */
  const onCodex = (where: string) => projects.list().some((p) => p.ai === 'codex' && (p.machineId ?? 'server') === where)
  route('GET', '/api/projects', async (req, res) => {
    unlocked(req)
    await projects.fileOldFolders()
    json(res, 200, {
      projects: projects.list(),
      user: terminal.user,
      tmux: await projects.hasTmux(),
      // (Ollama only: another provider's key would have to go in the command)
      engines: engines().filter((e) => !e.kind).map((e) => ({ id: e.id, name: e.name, model: e.model, command: `${engineEnv(e)}claude --model ${sh(e.model)}` })),
      machines: machines.view().machines.map((m) => ({ id: m.id, name: m.name, host: m.host, user: m.user, ready: Boolean(m.hostKey), online: m.status.online, error: m.status.error, claude: m.hostKey ? claudeSignIn.status(m.id) : null, codex: m.hostKey && onCodex(m.id) ? codexSignIn.status(m.id) : null })),
      claude: claudeSignIn.status('server'),
      codex: onCodex('server') ? codexSignIn.status('server') : null,
      ...(await projects.suggestions()),
    })
  })
  // folders in ~/projects on another machine, to offer when making a project there
  route('GET', `/api/machines/${ID}/suggestions`, async (req, res, [id]) => {
    unlocked(req)
    json(res, 200, await projects.suggestions(id))
  })
  // --- machines: other computers projects can be on (machines.ts), behind the terminal's unlock too
  route('GET', '/api/machines', (req, res) => {
    unlocked(req)
    const v = machines.view()
    // Codex is shown once a project uses it, and Claude unless they all use Codex
    const list = projects.list()
    const codex = list.some((p) => p.ai === 'codex')
    const onlyCodex = codex && list.every((p) => p.ai === 'codex')
    json(res, 200, { ...v, machines: v.machines.map((m) => ({ ...m, claude: m.hostKey && !onlyCodex ? claudeSignIn.status(m.id) : null, ...(codex ? { codex: m.hostKey ? codexSignIn.status(m.id) : null } : {}), ...(onlyCodex ? { onlyCodex } : {}) })) })
  })
  route('POST', '/api/machines', async (req, res) => {
    unlocked(req)
    json(res, 201, { machine: machines.add(await readJson(req)) })
  })
  route('PATCH', `/api/machines/${ID}`, async (req, res, [id]) => {
    unlocked(req)
    json(res, 200, { machine: machines.update(id, await readJson(req)) })
  })
  route('DELETE', `/api/machines/${ID}`, (req, res, [id]) => {
    unlocked(req)
    machines.remove(id)
    json(res, 200, { ok: true })
  })
  // its host key's fingerprint as it answers now, to compare and confirm
  route('POST', `/api/machines/${ID}/scan`, async (req, res, [id]) => {
    unlocked(req)
    json(res, 200, await machines.scan(id))
  })
  route('POST', `/api/machines/${ID}/trust`, async (req, res, [id]) => {
    unlocked(req)
    const b = await readJson<{ fingerprint?: string }>(req)
    json(res, 200, { machine: await machines.trust(id, String(b.fingerprint ?? '')) })
  })
  // log in and see what's there (tmux, git, claude, gh) and whether the notes tunnel is open
  route('POST', `/api/machines/${ID}/check`, async (req, res, [id]) => {
    unlocked(req)
    const r = await machines.check(id)
    json(res, 200, { ...r, claude: await claudeSignIn.check(id).catch(() => null) })
  })
  // --- Claude (or Codex) on the server ("server") or a computer: signed in? Sign it in (claude setup-token, run there) or install it (claudeSignIn.ts)
  const WHERE = '(server|[a-z0-9]{8,64})'
  const where = (w: string) => (w === 'server' ? w : machines.get(w).id)
  // installing and signing in can take minutes, and a proxy in front gives up on a request long before (504): they go
  // on by themselves, the answer comes when they're done or after a few seconds, and the app asks again (GET)
  const soon = (p: Promise<unknown>) => {
    let t: NodeJS.Timeout
    return Promise.race([p, new Promise((r) => (t = setTimeout(r, 5_000)))]).finally(() => clearTimeout(t))
  }
  for (const [agent, signIn] of [['claude', claudeSignIn], ['codex', codexSignIn]] as const) {
    // (Codex's answers have the same shape, `claude` being what's known of Codex there)
    const at = (w: string) => ({ claude: signIn.status(w), login: signIn.login(w), install: signIn.installing(w) })
    route('GET', `/api/${agent}/${WHERE}`, (req, res, [w]) => {
      unlocked(req)
      json(res, 200, at(where(w)))
    })
    route('POST', `/api/${agent}/${WHERE}/check`, async (req, res, [w]) => {
      unlocked(req)
      const claude = await signIn.check(where(w))
      json(res, 200, { ...at(w), claude })
    })
    route('POST', `/api/${agent}/${WHERE}/install`, async (req, res, [w]) => {
      unlocked(req)
      await soon(signIn.beginInstall(where(w)))
      json(res, 200, at(w))
    })
    route('POST', `/api/${agent}/${WHERE}/login`, async (req, res, [w]) => {
      unlocked(req)
      await soon(signIn.beginLogin(where(w)))
      json(res, 200, at(w))
    })
    route('POST', `/api/${agent}/${WHERE}/login/code`, async (req, res, [w]) => {
      unlocked(req)
      const b = await readJson<{ code?: string }>(req)
      const going = signIn.code(where(w), String(b.code ?? ''))
      going.catch(() => {})
      try {
        await soon(going)
      } catch (e) {
        throw new HttpError(409, (e as Error).message)
      }
      json(res, 200, at(w))
    })
    route('DELETE', `/api/${agent}/${WHERE}/login`, (req, res, [w]) => {
      unlocked(req)
      signIn.cancel(w)
      json(res, 200, { login: signIn.login(w) })
    })
  }
  // --- tmux on the server or a computer: there? Install it (tmuxSetup.ts)
  route('POST', `/api/tmux/${WHERE}/check`, async (req, res, [w]) => {
    unlocked(req)
    try {
      json(res, 200, { tmux: await tmuxSetup.check(where(w), true) })
    } catch (e) {
      throw new HttpError(502, (e as Error).message)
    }
  })
  route('GET', `/api/tmux/${WHERE}`, (req, res, [w]) => {
    unlocked(req)
    json(res, 200, { tmux: tmuxSetup.status(where(w)), install: tmuxSetup.installing(w) })
  })
  route('POST', `/api/tmux/${WHERE}/install`, async (req, res, [w]) => {
    unlocked(req)
    await soon(tmuxSetup.beginInstall(where(w)))
    json(res, 200, { tmux: tmuxSetup.status(w), install: tmuxSetup.installing(w) })
  })
  route('POST', '/api/projects', async (req, res) => {
    unlocked(req)
    const b = await readJson<{ name?: string; dir?: string; clone?: string; folderId?: string | null; machineId?: string | null; ai?: string }>(req)
    const made = await projects.create(b)
    // a project on a machine: its connection (and notes tunnel) is kept open from now on
    if (made.project.machineId) void machines.tick()
    json(res, 201, made)
  })
  route('PATCH', `/api/projects/${ID}`, async (req, res, [id]) => {
    unlocked(req)
    const stopOld = await runs.leaving(id)
    const r = await projects.update(id, await readJson(req))
    const left = await stopOld()
    if (left) r.messages.push(left)
    // now on a machine: its connection (and notes tunnel) is kept open from now on
    if (r.project.machineId) void machines.tick()
    json(res, 200, r)
  })
  route('DELETE', `/api/projects/${ID}`, async (req, res, [id]) => {
    unlocked(req)
    await soon(runs.forget(id))
    projects.remove(id)
    automations.removeProject(id)
    githubWatch.removeProject(id)
    json(res, 200, { ok: true })
  })
  route('POST', `/api/projects/${ID}/claude`, async (req, res, [id]) => {
    unlocked(req)
    json(res, 200, { messages: await projects.connectClaude(id) })
  })
  // the command for a terminal tab with Codex, with the project's notes
  route('POST', `/api/projects/${ID}/codex`, async (req, res, [id]) => {
    unlocked(req)
    json(res, 200, { command: await projects.codexTab(id) })
  })
  // its other repositories: cloned or added in the background (see soon), and taken off the list (their folders stay)
  // --- running a project (runs.ts), and seeing it on an address of its own (previewServer.ts)
  /** Where previews open: the address set in the app (or NODARO_PREVIEW_URL), else this server's name on the preview port. */
  const hostOf = (req: http.IncomingMessage) => String(req.headers['x-forwarded-host'] ?? req.headers.host ?? 'localhost').split(',')[0].trim()
  const previewBase = (req: http.IncomingMessage) => store.getSetting<string>('previewAddress') || config.previewUrl || `https://${hostOf(req).replace(/:\d+$/, '')}:${config.previewPort}`
  /** An address that is Nodaro's own (or share links'): a previewed page there would be the app to the browser. */
  const ownAddress = (req: http.IncomingMessage, address: string) => {
    const u = new URL(address)
    const port = Number(u.port || (u.protocol === 'https:' ? 443 : 80))
    if (u.host.toLowerCase() === hostOf(req).toLowerCase() || u.host === shareBaseHost()) return true
    return u.hostname === hostOf(req).replace(/:\d+$/, '').toLowerCase() && [config.port, config.httpsPort, config.sharePort].includes(port)
  }
  const shareBaseHost = () => {
    try {
      return new URL(store.getSetting<string>('shareAddress') || config.shareUrl || '').host
    } catch {
      return null
    }
  }
  const previewView = (req: http.IncomingMessage) => ({
    address: previewBase(req),
    port: config.previewPort,
    addressSet: Boolean(store.getSetting<string>('previewAddress') || config.previewUrl),
    listening: previews.listening,
  })
  const runView = async (req: http.IncomingMessage, id: string) => {
    const status = await runs.status(id)
    return { run: projects.get(id).run ?? null, status, preview: previewView(req) }
  }
  const where_ = (url: URL) => url.searchParams.get('where') || null
  route('GET', `/api/projects/${ID}/run`, async (req, res, [id]) => {
    unlocked(req)
    json(res, 200, await runView(req, id))
  })
  route('GET', `/api/projects/${ID}/run/suggest`, async (req, res, [id], url) => {
    unlocked(req)
    json(res, 200, await runs.suggest(id, where_(url), url.searchParams.get('dir') ?? ''))
  })
  route('PUT', `/api/projects/${ID}/run`, async (req, res, [id]) => {
    unlocked(req)
    const messages = await runs.save(id, await readJson(req))
    json(res, 200, { ...(await runView(req, id)), messages })
  })
  route('POST', `/api/projects/${ID}/run/(start|stop|pull)`, async (req, res, [id, what]) => {
    unlocked(req)
    const said = what === 'pull' ? await runs.pull(id) : what === 'start' ? await runs.start(id) : await runs.stop(id)
    json(res, 200, { ...(await runView(req, id)), messages: said ? [said] : [] })
  })
  // what it said and its page's errors, as the user saw and sent them: a to-do for AI
  route('POST', `/api/projects/${ID}/run/report`, async (req, res, [id]) => {
    unlocked(req)
    const task = await fileReport(sync, projects.get(id), await readJson(req))
    void automations.tick().catch(() => {})
    json(res, 200, { task })
  })
  // a ticket to open the preview once: the address to put in the frame, or a window
  route('POST', `/api/projects/${ID}/preview`, async (req, res, [id]) => {
    unlocked(req)
    if (!projects.get(id).run) throw new HttpError(409, 'Say how to run this project first.')
    if (!config.previewPort) throw new HttpError(409, 'Previews are switched off on the server (NODARO_PREVIEW_PORT is 0).')
    const b = await readJson<{ to?: string; here?: boolean }>(req)
    const ask = { project: id, unlock: String(req.headers['x-terminal-unlock'] ?? ''), caller: callers.get(req), to: b.to }
    // the preview port isn't reached from there: plain files are played here instead, sandboxed
    if (b.here) {
      if (projects.get(id).run!.kind !== 'files') throw new HttpError(409, 'Only plain files can be shown without an address for previews.')
      return json(res, 200, { path: previews.here(ask) })
    }
    const base = previewBase(req)
    if (ownAddress(req, base)) throw new HttpError(409, `Previews need an address of their own, and ${base} is Nodaro’s: a page there could reach your notes.`)
    json(res, 200, { url: base + previews.ticket(ask) })
  })
  route('PUT', '/api/preview-address', async (req, res) => {
    unlocked(req)
    const b = await readJson<{ address?: string | null }>(req)
    const a = String(b.address ?? '').trim().replace(/\/+$/, '')
    if (a && !/^https:\/\/[a-z0-9._-]+(:\d{1,5})?$|^https:\/\/\[[0-9a-f:]+\](:\d{1,5})?$/i.test(a)) throw new HttpError(400, 'An address like https://preview.example.com (https, without a path).')
    if (a && ownAddress(req, a)) throw new HttpError(400, 'That’s Nodaro’s own address. Previews need another one, so a page you try out can’t reach your notes.')
    store.setSetting('previewAddress', a ? a.toLowerCase() : null)
    json(res, 200, previewView(req))
  })

  route('GET', `/api/projects/${ID}/repos`, (req, res, [id]) => {
    unlocked(req)
    json(res, 200, projects.repos(id))
  })
  route('POST', `/api/projects/${ID}/repos`, async (req, res, [id]) => {
    unlocked(req)
    await soon(projects.startAdd(id, await readJson(req)).done)
    json(res, 200, projects.repos(id))
  })
  route('DELETE', `/api/projects/${ID}/repos/${ID}`, (req, res, [id, repo]) => {
    unlocked(req)
    projects.removeRepo(id, repo)
    json(res, 200, projects.repos(id))
  })
  route('POST', `/api/projects/${ID}/repos/${ID}/main`, async (req, res, [id, repo]) => {
    unlocked(req)
    json(res, 200, await projects.makeMain(id, repo, { busy: () => automations.list(id).some((a) => a.running), swapped: (was) => (automations.swapMain(id, repo, was), githubWatch.swapMain(id, repo, was)) }))
  })
  route('GET', `/api/projects/${ID}/files`, async (req, res, [id], url) => {
    unlocked(req)
    json(res, 200, { entries: await projects.files(id, path_(url), repo_(url)) })
  })
  route('GET', `/api/projects/${ID}/all-files`, async (req, res, [id], url) => {
    unlocked(req)
    json(res, 200, { paths: await projects.allFiles(id, repo_(url)) })
  })
  route('GET', `/api/projects/${ID}/file`, async (req, res, [id], url) => {
    unlocked(req)
    json(res, 200, await projects.read(id, path_(url), repo_(url)))
  })
  route('PUT', `/api/projects/${ID}/file`, async (req, res, [id], url) => {
    unlocked(req)
    const b = await readJson<{ content?: string; mtime?: number | null }>(req)
    if (typeof b.content !== 'string') throw new HttpError(400, 'Send the file’s content.')
    json(res, 200, await projects.write(id, path_(url), b.content, typeof b.mtime === 'number' ? b.mtime : null, repo_(url)))
  })
  route('GET', `/api/projects/${ID}/git`, async (req, res, [id], url) => {
    unlocked(req)
    json(res, 200, await projects.git(id, { quick: url.searchParams.get('quick') === '1', fetch: url.searchParams.get('fetch') === '1', repo: repo_(url) }))
  })
  route('POST', `/api/projects/${ID}/pull`, async (req, res, [id], url) => {
    unlocked(req)
    json(res, 200, { said: await projects.pull(id, repo_(url)) })
  })
  route('POST', `/api/projects/${ID}/commit`, async (req, res, [id], url) => {
    unlocked(req)
    const b = await readJson<{ message?: string }>(req)
    json(res, 200, { said: await projects.commit(id, String(b.message ?? '').slice(0, 10_000), repo_(url)) })
  })
  // the Git tab's "Write it": a commit message for what changed, by your AI (a plain one from the file list without one)
  route('POST', `/api/projects/${ID}/commit-message`, async (req, res, [id], url) => {
    unlocked(req)
    const c = await projects.pending(id, repo_(url))
    if (!c) throw new HttpError(409, 'Nothing changed since the last commit.')
    if (!ai.agents.available('ask') && !ai.agents.available('compile')) return json(res, 200, { message: plainCommitMessage(c.stat), agent: null, note: 'No AI is set up (Settings › AI), so this one only lists the files.' })
    try {
      const r = await ai.commitMessage(c)
      json(res, 200, { message: r.text, agent: r.agent })
    } catch (e) {
      json(res, 200, { message: plainCommitMessage(c.stat), agent: null, note: `Your AI couldn’t write it (${(e as Error).message.slice(0, 200)}), so this one only lists the files.` })
    }
  })
  route('POST', `/api/projects/${ID}/identity`, async (req, res, [id]) => {
    unlocked(req)
    projects.get(id)
    const b = await readJson<{ name?: string; email?: string }>(req)
    json(res, 200, { said: await projects.setIdentity(String(b.name ?? '').slice(0, 200), String(b.email ?? '').slice(0, 200), projects.get(id)) })
  })
  // Connect GitHub in the app: a one-time code to enter at github.com/login/device, then gh is signed in on the computer the project is on (githubLogin.ts)
  route('GET', `/api/projects/${ID}/github-login`, async (req, res, [id]) => {
    unlocked(req)
    json(res, 200, githubLogins.for(projects.get(id).machineId).status())
  })
  route('POST', `/api/projects/${ID}/github-login`, async (req, res, [id], url) => {
    unlocked(req)
    const flow = githubLogins.for(projects.get(id).machineId)
    try {
      json(res, 200, await flow.start(() => projects.pushBlocked(id, repo_(url))))
    } catch (e) {
      throw new HttpError(502, (e as Error).message)
    }
  })
  route('DELETE', `/api/projects/${ID}/github-login`, async (req, res, [id]) => {
    unlocked(req)
    const flow = githubLogins.for(projects.get(id).machineId)
    flow.cancel()
    json(res, 200, flow.status())
  })
  route('POST', `/api/projects/${ID}/push`, async (req, res, [id], url) => {
    unlocked(req)
    const b = await readJson<{ noreply?: boolean }>(req).catch(() => ({}) as { noreply?: boolean })
    json(res, 200, { said: await projects.push(id, { noreply: b.noreply === true, repo: repo_(url) }) })
  })
  route('POST', `/api/projects/${ID}/branch`, async (req, res, [id], url) => {
    unlocked(req)
    const b = await readJson<{ name?: string; create?: boolean }>(req)
    json(res, 200, { said: await projects.switchBranch(id, String(b.name ?? '').slice(0, 200), b.create === true, repo_(url)) })
  })
  route('GET', `/api/projects/${ID}/diff`, async (req, res, [id], url) => {
    unlocked(req)
    json(res, 200, { diff: await projects.diff(id, path_(url), repo_(url)) })
  })
  // --- reviewing what an AI to-do changed (reviewChanges.ts): ?task=noteId:aiId. Code, so behind the unlock too
  const reviewed = (req: http.IncomingMessage, url: URL, write: boolean) => {
    unlocked(req)
    const ref = url.searchParams.get('task') ?? ''
    if (!ITEM_REF.test(ref)) throw new HttpError(400, 'task is needed')
    const { noteId } = currentRef(sync, ref)
    const meta = sync.noteMeta().get(noteId)
    if (!meta || !unlockedFilter(sync, scopeFromQuery(url.searchParams).unlocked)(noteId)) throw new HttpError(404, 'No such note.')
    const ws = sync.getDoc(WORKSPACE_DOC)
    if (write && ws && noteReadOnly(meta, folderRules(listFolders(ws))).readOnly) throw new HttpError(403, 'That note is read only.')
    return ref
  }
  route('GET', '/api/ai/review', async (req, res, _p, url) => json(res, 200, await review.look(reviewed(req, url, false))))
  route('POST', '/api/ai/review/approve', async (req, res, _p, url) => {
    const ref = reviewed(req, url, false)
    const b = await readJson<{ hashes?: unknown }>(req)
    json(res, 200, await review.approve(ref, Array.isArray(b.hashes) ? b.hashes.map(String) : []))
  })
  route('POST', '/api/ai/review/comments', async (req, res, _p, url) => {
    const ref = reviewed(req, url, true)
    const b = await readJson<{ comments?: unknown; general?: unknown }>(req)
    json(res, 200, await review.comment(ref, (Array.isArray(b.comments) ? b.comments : []) as ReviewComment[], typeof b.general === 'string' ? b.general : ''))
  })
  // 3D models: made and changed by a job (the model in the note shows how it goes)
  // add-ons the server uses (Settings › Add-ons): their versions, updating (tried first; the one before kept), rolling back, automatic updates
  route('GET', '/api/addons', async (req, res, _p, url) => {
    json(res, 200, { sculta: await models3d.sculta.status(url.searchParams.has('refresh')), claude: await programStatus('claude'), codex: await programStatus('codex') })
  })
  route('POST', '/api/addons/sculta', async (req, res) => {
    const b = await readJson<{ action?: string; auto?: boolean; version?: string }>(req)
    if (b.action === 'auto') models3d.sculta.setAuto(b.auto === true)
    // only ever the newest (tried first): no going to an older, maybe vulnerable, version on request – roll back for that
    else if (b.action === 'update') await models3d.sculta.install('latest').catch((e: Error) => {
      throw new HttpError(502, e.message)
    })
    else if (b.action === 'rollback') {
      try {
        models3d.sculta.rollBack()
      } catch (e) {
        throw new HttpError(409, (e as Error).message)
      }
    } else throw new HttpError(400, 'update, rollback or auto')
    json(res, 200, await models3d.sculta.status())
  })
  // Claude Code and Codex for the terminal's user: their version, and updating them (they run as that user, so it needs the unlock)
  const programStatus = async (program: 'claude' | 'codex') => {
    if (!terminal.user) return null
    const r = await userSsh.exec(`command -v ${program} >/dev/null || exit 42; ${program} --version 2>/dev/null | head -n 1`, { timeoutMs: 20_000 }).catch(() => null)
    return { installed: r?.code === 0 ? r.stdout.trim() || 'installed' : null }
  }
  route('POST', '/api/addons/claude', async (req, res) => {
    unlocked(req)
    const r = await userSsh.exec('command -v claude >/dev/null || exit 42; claude update 2>&1 | tail -n 5', { timeoutMs: 5 * 60_000 })
    if (r.code === 42) throw new HttpError(409, 'Claude Code isn’t installed for the terminal’s user: curl -fsSL https://claude.ai/install.sh | bash')
    json(res, r.code === 0 ? 200 : 502, { output: (r.stdout + r.stderr).trim(), claude: await programStatus('claude') })
  })
  route('POST', '/api/addons/codex', async (req, res) => {
    unlocked(req)
    // (not in the home of Nodaro's own sign-in, which the prefix may have set: the program is kept in the usual one)
    const r = await userSsh.exec('unset CODEX_HOME; command -v codex >/dev/null || exit 42; out=$(codex update 2>&1 </dev/null); code=$?; printf %s "$out" | tail -n 5; exit $code', { timeoutMs: 5 * 60_000 })
    if (r.code === 42) throw new HttpError(409, 'Codex isn’t installed for the terminal’s user: install it from a project’s Auto tab.')
    if (r.code !== 0) throw new HttpError(502, `Codex couldn’t be updated: ${(r.stdout + r.stderr).trim().slice(-300) || 'it didn’t say why'}`)
    json(res, 200, { output: r.stdout.trim(), codex: await programStatus('codex') })
  })
  // a new model, described: at the end of a note, or in a new note of its own (in a folder, or none) – "Make it in 3D" in Ask
  // who can make a model ("Made by"): your AI agents that write text, and Claude on your plan when the terminal is set up
  route('GET', '/api/models3d/makers', async (_req, res) => {
    json(res, 200, {
      makers: [
        ...ai.agents.writers().map((a) => ({ id: a.id, name: a.name, model: a.model })),
        ...(terminal.user ? [{ id: CLAUDE_CODE, name: 'Claude', model: 'your Claude plan' }] : []),
      ],
    })
  })
  const makerOf = (v: unknown): string => {
    const m = typeof v === 'string' ? v : ''
    if (m && m !== CLAUDE_CODE && !/^[a-z0-9]{8,64}$/.test(m)) throw new HttpError(400, 'Say who makes it.')
    return m
  }
  /** The note a model goes in: the one named (not read only), or a new one in the folder named (or none). */
  const noteForModel = async (b: { noteId?: string; folderId?: string | null }, title: string): Promise<string> => {
    const rules = folderRules(listFolders(sync.getDoc(WORKSPACE_DOC)!))
    let noteId = String(b.noteId ?? '')
    if (noteId) {
      if (!/^[a-z0-9]{8,64}$/.test(noteId)) throw new HttpError(400, 'Say which note.')
      const meta = sync.noteMeta().get(noteId)
      if (!meta) throw new HttpError(404, 'No such note.')
      if (noteReadOnly(meta, rules).readOnly) throw new HttpError(409, 'This note is read only.')
      return noteId
    }
    const folderId = typeof b.folderId === 'string' && b.folderId ? b.folderId : null
    if (folderId && !rules.has(folderId)) throw new HttpError(404, 'No such folder.')
    if (folderId && rules.get(folderId)?.readOnlyBy) throw new HttpError(409, 'That folder is read only.')
    await sync.change(WORKSPACE_DOC, (ws) => void (noteId = createNote(ws, { title, folderId })))
    await sync.change(noteDocName(noteId), (doc) => void getContent(doc).insert(0, markdownToNodes(`# ${title}`, { attach: () => null, noteFor: () => null })))
    return noteId
  }
  const idList = (v: unknown, max: number): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && /^[a-z0-9]{8,64}$/.test(x)).slice(0, max) : [])
  route('POST', '/api/models3d/add', async (req, res) => {
    const b = await readJson<{ noteId?: string; folderId?: string | null; request?: string; title?: string; maker?: string; refs?: string[]; about?: unknown; chat?: { question?: string; thread?: string; history?: unknown; notes?: unknown; folders?: unknown; unlocked?: unknown } }>(req)
    const maker = makerOf(b.maker)
    const request = String(b.request ?? '').trim().slice(0, 4000)
    if (!request) throw new HttpError(400, 'Say what to make.')
    // asked in a chat: made and shown there, to add to a note if you want it
    if (b.chat && typeof b.chat === 'object') {
      const c = b.chat
      const thread = typeof c.thread === 'string' && /^[a-z0-9_-]{8,64}$/i.test(c.thread) ? c.thread : undefined
      const scope = { notes: idList(c.notes, 8), folders: idList(c.folders, 50), unlocked: idList(c.unlocked, 50) }
      const jobId = models3d.makeInChat({ request, question: String(c.question ?? request).slice(0, 4000), scope, thread, history: thread ? c.history : undefined, maker, about: aboutOf(b.about) }, { device: deviceName(req) })
      return json(res, 202, { jobId })
    }
    const noteId = await noteForModel(b, (String(b.title ?? '').trim() || `3D model: ${request.replace(/\s+/g, ' ')}`).slice(0, 80))
    const r = await models3d.add(noteId, { request, title: String(b.title ?? '').slice(0, 80), maker, refs: b.refs, about: aboutOf(b.about) }, { device: deviceName(req) })
    await refreshMeta({ sync }, noteId, true)
    json(res, 202, { ...r, noteId })
  })
  // a model made in a chat, added to a note (or a new note) as it is
  route('POST', '/api/models3d/place', async (req, res) => {
    const b = await readJson<{ chat?: string; job?: string; noteId?: string; folderId?: string | null }>(req)
    const chat = String(b.chat ?? '')
    const job = String(b.job ?? '')
    const m = /^[a-z0-9_-]{8,64}$/i.test(chat) && /^[a-z0-9_-]{8,64}$/i.test(job) ? chatModel(store, chat, job) : null
    if (!m) throw new HttpError(404, 'That 3D model isn’t in the chat any more.')
    const noteId = await noteForModel(b, `3D model: ${m.title}`.slice(0, 80))
    const modelId = await models3d.place(noteId, m)
    markModelPlaced(store, chat, job, noteId)
    await refreshMeta({ sync }, noteId, true)
    json(res, 200, { noteId, modelId })
  })
  route('POST', '/api/models3d/change', async (req, res) => {
    const b = await readJson<{ noteId?: string; modelId?: string; request?: string; script?: string; title?: string; maker?: string; refs?: string[] }>(req)
    const maker = makerOf(b.maker)
    const noteId = String(b.noteId ?? '')
    const modelId = String(b.modelId ?? '')
    if (!/^[a-z0-9]{8,64}$/.test(noteId) || !/^[a-z0-9]{8,64}$/.test(modelId)) throw new HttpError(400, 'Say which note and model.')
    if (!String(b.request ?? '').trim() && typeof b.script !== 'string') throw new HttpError(400, 'Say what to make or change, or send a script.')
    // a read-only note (or one in a read-only folder) isn't changed
    const meta = sync.noteMeta().get(noteId)
    if (!meta) throw new HttpError(404, 'No such note.')
    if (noteReadOnly(meta, folderRules(listFolders(sync.getDoc(WORKSPACE_DOC)!))).readOnly) throw new HttpError(409, 'This note is read only.')
    json(res, 202, { jobId: models3d.change(noteId, modelId, { request: b.request, script: b.script, title: b.title, maker, refs: b.refs }, { device: deviceName(req) }) })
  })
  // pictures: a block in the note describes one, and a job turns it into the picture (or says there what went wrong)
  route('GET', '/api/pictures/makers', async (_req, res) => json(res, 200, { makers: await pictures.makers() }))
  route('POST', '/api/pictures/make', async (req, res) => {
    const b = await readJson<{ noteId?: string; pictureId?: string; request?: string; shape?: string; refs?: string[] }>(req)
    const noteId = String(b.noteId ?? '')
    const pictureId = String(b.pictureId ?? '')
    const request = String(b.request ?? '').trim()
    if (!/^[a-z0-9]{8,64}$/.test(noteId) || !/^[a-z0-9]{8,64}$/.test(pictureId)) throw new HttpError(400, 'Say which note and picture.')
    if (!request) throw new HttpError(400, 'Say what the picture should show.')
    const meta = sync.noteMeta().get(noteId)
    if (!meta) throw new HttpError(404, 'No such note.')
    if (noteReadOnly(meta, folderRules(listFolders(sync.getDoc(WORKSPACE_DOC)!))).readOnly) throw new HttpError(409, 'This note is read only.')
    if (!ai.agents.available('picture')) throw new HttpError(409, 'No AI agent makes pictures yet: add one in Settings › AI agents.')
    try {
      json(res, 202, { jobId: await pictures.make(noteId, pictureId, { request, shape: b.shape, refs: b.refs }, { device: deviceName(req) }) })
    } catch (e) {
      if (e instanceof PictureBusyError || e instanceof EncryptedNoteError) throw new HttpError(409, e.message)
      throw e
    }
  })
  // a video from the notes of a folder read in order: its scenes and prices, making one, choosing a version, joining them
  const orSceneError = (e: unknown): never => {
    if (e instanceof SceneError || e instanceof SceneBusyError || e instanceof EncryptedNoteError) throw new HttpError(409, e.message)
    throw e
  }
  const sceneNote = (id: unknown) => {
    const noteId = String(id ?? '')
    if (!/^[a-z0-9]{8,64}$/.test(noteId)) throw new HttpError(400, 'Say which note.')
    if (!sync.noteMeta().has(noteId)) throw new HttpError(404, 'No such note.')
    if (videos.readOnly(noteId)) throw new HttpError(409, 'This note is read only.')
    return noteId
  }
  route('GET', '/api/videos/([a-z0-9]{8,64})', (_req, res, [folderId]) => json(res, 200, videos.scenes(folderId)))
  route('GET', '/api/videos/([a-z0-9]{8,64})/file', (_req, res, [folderId]) => {
    const file = videos.file(folderId)
    if (!file) throw new HttpError(404, 'There’s no video here, or one of its scenes is locked.')
    res.writeHead(200, { 'Content-Type': 'video/mp4', 'Content-Length': fs.statSync(file).size, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' })
    fs.createReadStream(file).pipe(res)
  })
  // (what making a scene would send: nothing is sent, or paid for)
  route('GET', '/api/videos/prompt/([a-z0-9]{8,64})', (_req, res, [noteId]) => {
    if (!sync.noteMeta().has(noteId)) throw new HttpError(404, 'No such note.')
    try {
      json(res, 200, videos.prompt(noteId))
    } catch (e) {
      orSceneError(e)
    }
  })
  route('POST', '/api/videos/make', async (req, res) => {
    const b = await readJson<{ noteId?: string; seconds?: number; shape?: string; size?: string; usd?: number }>(req)
    const noteId = sceneNote(b.noteId)
    try {
      json(res, 202, { jobId: videos.ask(noteId, { seconds: b.seconds, shape: b.shape, size: b.size, usd: Number(b.usd) }, deviceName(req)) })
    } catch (e) {
      orSceneError(e)
    }
  })
  route('POST', '/api/videos/scene', async (req, res) => {
    const b = await readJson<{ noteId?: string; seconds?: number; skip?: boolean; choose?: string }>(req)
    const noteId = sceneNote(b.noteId)
    await videos
      .change(noteId, { ...(typeof b.seconds === 'number' ? { seconds: b.seconds } : {}), ...(typeof b.skip === 'boolean' ? { skip: b.skip } : {}), ...(typeof b.choose === 'string' ? { choose: b.choose } : {}) })
      .catch(orSceneError)
    json(res, 200, { ok: true })
  })
  route('POST', '/api/videos/join', async (req, res) => {
    const { folderId } = await readJson<{ folderId?: string }>(req)
    if (!/^[a-z0-9]{8,64}$/.test(String(folderId ?? ''))) throw new HttpError(400, 'Say which folder.')
    try {
      json(res, 202, { jobId: videos.askJoin(String(folderId), deviceName(req)) })
    } catch (e) {
      orSceneError(e)
    }
  })
  route('POST', '/api/models3d/export', async (req, res) => {
    const b = await readJson<{ script?: string; format?: string; name?: string }>(req)
    const format = String(b.format ?? '') as Format
    if (!(format in FORMATS) || format === 'png') throw new HttpError(400, 'Choose glb, stl, 3mf, obj or step.')
    const data = await models3d.export(String(b.script ?? ''), format).catch((e: Error) => {
      throw new HttpError(422, e.message)
    })
    const name = `${String(b.name ?? 'model').replace(/[^\w -]+/g, '').trim() || 'model'}.${format}`
    res.writeHead(200, { 'Content-Type': FORMATS[format], 'Content-Disposition': `attachment; filename="${name}"`, 'Content-Length': data.length })
    res.end(data)
  })

  // automations: Claude run by itself for a project (automations.ts). Seeing them, switching one off and deleting one need no unlock; the rest does.
  route('GET', '/api/automations', (_req, res) =>
    json(res, 200, {
      automations: automations.list(),
      runs: automations.runs(),
      limits: automations.limits(),
      // (limits: of the computer it runs on, which may be signed in to another Claude account)
      // (codex: is it signed in there; only looked at for a project set to it, or with an automation on it)
      projects: projects.list().map((p) => ({ ai: p.ai ?? 'claude', codex: p.ai === 'codex' || automations.list(p.id).some((a) => a.engine === 'codex') || automations.kinds(p.id).some((k) => k.first.engine === 'codex' || k.backup?.engine === 'codex') ? codexSignIn.status(p.machineId ?? 'server') : null, id: p.id, name: p.name, limits: automations.limits(p.machineId ?? null), codexLimits: automations.codexLimits(p.machineId ?? null), kinds: automations.kinds(p.id), where: p.machineId ?? 'server', computer: projects.machineName(p), github: githubWatch.view(p.id) })),
      engines: engines().map(({ id, name, model, kind, paid, limitUsd }) => ({ id, name, model, ...(kind ? { kind, paid } : {}), ...(kind === 'anthropic' ? { limitUsd } : {}) })),
      // tokens and money, by day, week and month (usage.ts)
      usage: automations.usage(),
      // how much of each plan they may use (usageCaps.ts)
      caps: automations.caps(),
      // automations can run on Codex too: models to suggest
      codexModels: CODEX_MODELS.map((m) => m.id),
      // (with how strong each is, for the list its to-dos may use)
      codexListed: CODEX_MODELS,
      defaultPrompt: DEFAULT_PROMPT,
      // whose clock a set time goes by (also tells the app that this server has set times and tries)
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    }),
  )
  route('POST', '/api/automations', async (req, res) => {
    unlocked(req)
    const b = await readJson<Record<string, unknown>>(req)
    await checkEngine(b)
    json(res, 201, { automation: automations.create(b) })
  })
  route('PATCH', `/api/automations/${ID}`, async (req, res, [id]) => {
    const b = await readJson<Record<string, unknown>>(req)
    if (!(Object.keys(b).length === 1 && b.enabled === false)) unlocked(req)
    await checkEngine(b, automations.get(id))
    json(res, 200, { automation: automations.update(id, b) })
  })
  route('DELETE', `/api/automations/${ID}`, (_req, res, [id]) => {
    automations.remove(id)
    json(res, 200, { ok: true })
  })
  // "Who does what": the kinds of job, and the AI for each (jobKinds.ts)
  route('PUT', `/api/projects/${ID}/job-kinds`, async (req, res, [id]) => {
    unlocked(req)
    const b = await readJson<{ kinds?: unknown }>(req)
    json(res, 200, { kinds: automations.setKinds(id, b.kinds) })
  })
  // watching a project's GitHub: switching things off needs no unlock, switching on does
  route('PATCH', `/api/projects/${ID}/github-watch`, async (req, res, [id]) => {
    const b = await readJson<Record<string, unknown>>(req)
    if (Object.values(b).some((v) => v !== false)) unlocked(req)
    json(res, 200, { github: await githubWatch.set(id, b) })
  })
  route('POST', `/api/projects/${ID}/github-watch/look`, async (req, res, [id]) => {
    unlocked(req)
    // (judging new issues takes minutes: that goes on by itself)
    await soon(githubWatch.look())
    json(res, 200, { github: githubWatch.view(id) })
  })
  // a model about to go on an automation's list: can Claude Code work on it?
  route('POST', '/api/automations/check-model', async (req, res) => {
    unlocked(req)
    const b = await readJson<{ engine?: string; model?: string }>(req)
    const e = engines().find((x) => x.id === b.engine && x.kind === 'openai')
    const model = readModelName(b.model)
    if (!e) throw new HttpError(404, 'That AI agent is gone or switched off.')
    if (!model) throw new HttpError(400, 'That doesn’t look like a model’s name.')
    json(res, 200, await engineChecks.check(e, model))
  })
  // the models a note's to-dos can be given, for their menu
  route('GET', `/api/notes/${ID}/ai-models`, (_req, res, [id]) => json(res, 200, automations.modelsForNote(id)))
  // a to-do just marked Ready for AI: look now instead of at the next minute. No unlock: it starts only what would start by itself a moment later.
  // again (Start now): to-dos a run was already started for, but still ready, start one again
  route('POST', '/api/automations/check', async (req, res) => {
    const body = await readBody(req, 1024)
    let again = false
    try {
      again = (JSON.parse(body.toString('utf8') || '{}') as { again?: unknown }).again === true
    } catch {
      /* no body: an older app */
    }
    const started = await automations.tick(Date.now(), again)
    json(res, 200, { started, running: automations.busyOnReady(), ...(pauseAllOf(store) ? { paused: true } : {}) })
  })
  // how much of the Claude plan is used, now (a tiny Haiku call: Claude Code says only along with an answer)
  route('POST', '/api/automations/limits', async (req, res, _p, url) => {
    unlocked(req)
    const project = url.searchParams.get('project') ?? undefined
    // (Codex tells them for free)
    json(res, 200, { limits: project && url.searchParams.get('agent') === 'codex' ? await automations.checkCodexLimits(project) : await automations.checkLimits(project) })
  })
  route('POST', '/api/automations/caps', async (req, res) => {
    unlocked(req)
    const b = await readJson<{ agent?: unknown; cap?: unknown }>(req)
    json(res, 200, { caps: automations.setCap(b.agent, b.cap) })
  })
  route('POST', `/api/automations/${ID}/run`, async (req, res, [id], url) => {
    unlocked(req)
    automations.runByHand(id, url.searchParams.get('try') === '1')
    json(res, 202, { ok: true })
  })
  route('GET', `/api/projects/${ID}/sessions`, async (req, res, [id]) => {
    unlocked(req)
    json(res, 200, { sessions: await projects.sessions(id) })
  })
  route('DELETE', `/api/projects/${ID}/sessions/([a-z0-9-]{1,80})`, async (req, res, [id, name]) => {
    unlocked(req)
    await projects.killSession(id, name)
    json(res, 200, { ok: true })
  })
  route('GET', '/api/auth/check', (req, res) => json(res, 200, { ok: true, caller: callers.get(req) }))

  // --- Devices (a key per device, switched off on its own when lost) ------
  route('GET', '/api/devices', (req, res) => json(res, 200, { devices: devices.list(), caller: callers.get(req) }))
  route('POST', '/api/devices', async (req, res) => {
    const { name } = await readJson<{ name?: string }>(req)
    json(res, 201, devices.add(String(name ?? '')))
  })
  route('PUT', '/api/devices/([a-f0-9]{8,32})', async (req, res, [id]) => {
    const { name } = await readJson<{ name?: string }>(req)
    if (!devices.rename(id, String(name ?? ''))) throw new HttpError(404, 'device not found')
    json(res, 200, { devices: devices.list() })
  })
  route('POST', '/api/devices/([a-f0-9]{8,32})/revoke', (_req, res, [id]) => {
    if (!devices.revoke(id)) throw new HttpError(404, 'device not found')
    sync.disconnectDevice(id)
    json(res, 200, { devices: devices.list() })
  })
  route('DELETE', '/api/devices/([a-f0-9]{8,32})', (_req, res, [id]) => {
    if (!devices.remove(id)) throw new HttpError(409, 'Switch the device off first')
    json(res, 200, { devices: devices.list() })
  })

  // --- Keys for AI apps (MCP, see mcp.ts) --------------------------------
  const agentKeysPayload = () => {
    const ws = sync.getDoc(WORKSPACE_DOC)
    const folders = ws ? listFolders(ws).filter((f) => !f.trashedAt) : []
    return { keys: agentKeys.list(), folders: folders.map((f) => ({ id: f.id, name: f.name, parentId: f.parentId, locked: Boolean(f.lock) })) }
  }
  const accessIn = (b: Record<string, unknown>) => ({
    all: b.all === undefined ? undefined : b.all === true,
    folders: Array.isArray(b.folders) ? b.folders.map(String) : undefined,
    ...Object.fromEntries(KEY_PERMISSIONS.map((p) => [p, b[p] === undefined ? undefined : b[p] === true])),
  })
  /** what AI apps may do with your AI: the settings, and which of your agents they'd run on */
  const yourAiInfo = async () =>
    yourAi ? { available: yourAi.available, settings: yourAi.appsSettings(), agents: await yourAi.agentsForApps() } : { available: false, settings: null, agents: [] }
  route('GET', '/api/agent-keys', async (_req, res) => json(res, 200, { ...agentKeysPayload(), yourAi: await yourAiInfo() }))
  route('PUT', '/api/ai-apps/settings', async (req, res) => {
    if (!yourAi) throw new HttpError(404, 'not available')
    const b = await readJson<{ ownOnly?: boolean; perHour?: number }>(req)
    yourAi.setAppsSettings({ ownOnly: b.ownOnly, perHour: b.perHour })
    json(res, 200, await yourAiInfo())
  })
  route('POST', '/api/agent-keys', async (req, res) => {
    const b = await readJson<Record<string, unknown>>(req)
    const a = accessIn(b)
    if (!a.all && !a.folders?.length) throw new HttpError(400, 'Choose the folders it may see, or all notes')
    const made = agentKeys.add(String(b.name ?? ''), a)
    json(res, 201, { ...agentKeysPayload(), key: made.key, token: made.token })
  })
  route('PUT', '/api/agent-keys/([a-f0-9]{8,32})', async (req, res, [id]) => {
    const b = await readJson<Record<string, unknown>>(req)
    if (!agentKeys.update(id, { name: b.name === undefined ? undefined : String(b.name), ...accessIn(b) })) throw new HttpError(404, 'key not found')
    json(res, 200, agentKeysPayload())
  })
  route('POST', '/api/agent-keys/([a-f0-9]{8,32})/revoke', (_req, res, [id]) => {
    if (!agentKeys.revoke(id)) throw new HttpError(404, 'key not found')
    json(res, 200, agentKeysPayload())
  })
  route('DELETE', '/api/agent-keys/([a-f0-9]{8,32})', (_req, res, [id]) => {
    if (!agentKeys.remove(id)) throw new HttpError(409, 'Switch the key off first')
    json(res, 200, agentKeysPayload())
  })

  const dictionaries = new Dictionaries(config.dataDir)
  let importingDictionary = false
  route('GET', '/api/dictionaries', (_req, res) => json(res, 200, dictionaries.list()))
  route('DELETE', '/api/dictionaries/([a-f0-9]{24})', (_req, res, [id]) => {
    dictionaries.remove(id)
    json(res, 200, dictionaries.list())
  })
  route('POST', '/api/dictionaries', async (req, res) => {
    if (importingDictionary) throw new HttpError(409, 'Another dictionary is being added.')
    importingDictionary = true
    try {
      await dictionaries.install(await readBody(req, Math.min(config.maxUploadBytes, 160 * 1024 ** 2)))
      json(res, 201, dictionaries.list())
    } catch (err) {
      if (err instanceof DictionaryError) throw new HttpError(400, err.message)
      throw err
    } finally {
      importingDictionary = false
    }
  })
  route('POST', '/api/dictionaries/lookup', async (req, res) => {
    const word = (await readJson<{ word?: string }>(req))?.word
    if (typeof word !== 'string' || !word.trim() || word.length > 256) throw new HttpError(400, 'Select a word or short phrase.')
    json(res, 200, dictionaries.lookup(word))
  })

  // --- Attachments (images, audio, files) ---------------------------------
  route('HEAD', `/api/attachments/${ID}`, (_req, res, [id]) => {
    res.writeHead(store.hasBlob(id) ? 200 : 404)
    res.end()
  })

  route('PUT', `/api/attachments/${ID}`, async (req, res, [id]) => {
    if (store.hasBlob(id)) {
      // Attachments are immutable; a retry after a dropped connection is fine.
      req.resume()
      return json(res, 200, { id, existed: true })
    }
    const data = await readBody(req, config.maxUploadBytes)
    const mime = (req.headers['content-type'] ?? 'application/octet-stream').split(';')[0].trim()
    const name = decodeURIComponent((req.headers['x-file-name'] as string | undefined) ?? '')
    store.putAttachment(
      { id, mime, name, size: data.length, created_at: Date.now() },
      data,
      initialTextStatus(config, ai, mime, name),
    )
    queueAttachment(config, store, ai, sync, id)
    json(res, 201, { id })
  })

  route('GET', `/api/attachments/${ID}`, (req, res, [id]) => {
    const att = store.getAttachment(id)
    if (!att || !store.hasBlob(id)) throw new HttpError(404, 'not found')
    res.writeHead(200, {
      'Content-Type': att.mime,
      'Content-Length': att.size,
      'Cache-Control': 'private, max-age=31536000, immutable',
      // an uploaded HTML/SVG file must never run as a page on this address
      'Content-Security-Policy': "sandbox; default-src 'none'; img-src 'self' data:; media-src 'self'; style-src 'unsafe-inline'",
      'X-Content-Type-Options': 'nosniff',
    })
    fs.createReadStream(store.blobPath(id)).pipe(res)
  })

  // the readable copy of a file now sealed in an encrypted folder: gone from the server, unless a readable note still uses it
  route('DELETE', `/api/attachments/${ID}`, (_req, res, [id], url) => {
    if (store.notesReferencing(id).length) throw new HttpError(409, 'A readable note still uses this file')
    const by = url.searchParams.get('replacedBy') ?? ''
    store.deleteAttachment(id, new RegExp(`^${ID}$`).test(by) && by !== id ? by : undefined)
    jobs.forgetFile(id)
    json(res, 200, { id, deleted: true })
  })
  // a deleted file's sealed copy (a device that still points at the readable one moves on to it)
  route('GET', `/api/attachments/${ID}/replaced`, (_req, res, [id]) => {
    json(res, 200, { replacedBy: store.getSetting<string>(`replacedBy:${id}`) ?? null })
  })

  // the encrypted files here, each with the folder whose key it's under, and the readable notes still
  // pointing at one (moved out of their encrypted folder without it): a device with the key repairs them
  route('GET', '/api/sealed-files', (_req, res) => {
    const files = store.sealedFiles()
    json(res, 200, { files: Object.fromEntries(files), notes: store.notesWithFiles(new Set(files.keys())) })
  })

  route('GET', `/api/attachments/${ID}/text`, (_req, res, [id]) => {
    const att = store.getAttachment(id)
    if (!att) throw new HttpError(404, 'not found')
    json(res, 200, { status: att.text_status, text: att.text })
  })

  // --- Search ---------------------------------------------------------------
  route('GET', '/api/search', async (_req, res, _p, url) => {
    const q = url.searchParams.get('q') ?? ''
    const meta = sync.noteMeta()
    // not locked folders (unless unlocked on the asking device), not folders left out of search
    const allowed = noteFilter(sync, scopeFromQuery(url.searchParams))
    // has:handwriting / picture / recording / file / checklist / link / table
    const has = (url.searchParams.get('has') ?? '').split(',').filter((k) => HAS_KINDS.has(k)) as (keyof typeof HAS_LABELS)[]
    const pieces = new Map<string, ReturnType<typeof notePieces> | null>()
    const piecesOf = (id: string) => {
      if (!pieces.has(id)) {
        const doc = sync.getDoc(noteDocName(id))
        pieces.set(id, doc ? notePieces(doc, store) : null)
      }
      return pieces.get(id)!
    }
    const hasAll = (id: string) => !has.length || has.every((k) => piecesOf(id)?.has.has(k))
    type Hit = { noteId: string; title: string; snippet: string; rank: number; meaning?: boolean; where?: { kind: string; line: string } }
    let hits: Hit[]
    if (!q.trim() && has.length) {
      // only has: – every note that has it, newest first
      hits = [...meta.values()]
        .filter((m) => !m.trashedAt && !m.template && allowed(m.id) && hasAll(m.id))
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .slice(0, 100)
        .map((m) => ({ noteId: m.id, title: m.title, snippet: m.snippet, rank: 0 }))
    } else {
      const words: Hit[] = store
        .search(q, 500)
        .filter((h) => meta.has(h.noteId) && allowed(h.noteId) && hasAll(h.noteId))
        .slice(0, 50)
      // notes about the same thing in other words (when an embedding model is set up)
      const seen = new Set(words.map((h) => h.noteId))
      const related = sync.meaning?.available && q.trim().length >= 3 ? await sync.meaning.search(q, 200) : []
      hits = [
        ...words,
        ...related
          .filter((h) => meta.has(h.noteId) && !seen.has(h.noteId) && allowed(h.noteId) && hasAll(h.noteId))
          .slice(0, 12)
          .map((h) => ({ noteId: h.noteId, title: meta.get(h.noteId)!.title, snippet: h.passage.replace(/\s+/g, ' ').slice(0, 180), rank: -h.score, meaning: true })),
      ]
      // a rule number on its own ("G301"): the note that defines it first, showing the rule
      const rule = /^\s*[a-z]{1,3}[- ]?\d{2,4}\s*$/i.test(q) ? ruleIds(q)[0] : undefined
      if (rule) {
        const defines = new Map<string, string>()
        for (const h of hits) {
          const doc = sync.getDoc(noteDocName(h.noteId))
          const line = doc
            ? noteToMarkdown(doc)
                .split('\n')
                .find((l) => definesRule(l, rule))
            : undefined
          if (line) defines.set(h.noteId, line.replace(/^[\s#>*-]+/, '').replace(/\*\*/g, '').trim().slice(0, 200))
        }
        hits.sort((a, b) => Number(defines.has(b.noteId)) - Number(defines.has(a.noteId)))
        for (const h of hits) if (defines.has(h.noteId)) h.where = { kind: 'text', line: defines.get(h.noteId)! }
      }
      // where each matched: typed text, handwriting, a picture, a recording, a file
      const terms = q.toLowerCase().match(/[\p{L}\p{N}]{2,}/gu) ?? []
      for (const h of hits.slice(0, 50)) {
        if (h.meaning || h.where) continue
        const p = piecesOf(h.noteId)
        const w = p && whereMatched(p.pieces, terms)
        if (w) h.where = w
      }
    }
    // archived=1: what's in the archive too, after the rest and marked, so it takes no one's place
    if (url.searchParams.get('archived') === '1') {
      const inArchive = noteFilter(sync, { ...scopeFromQuery(url.searchParams), archived: true })
      const have = new Set(hits.map((h) => h.noteId))
      const usable = (id: string) => meta.has(id) && !have.has(id) && inArchive(id) && hasAll(id)
      const more: Hit[] = q.trim()
        ? store.search(q, 500).filter((h) => usable(h.noteId))
        : has.length
          ? [...meta.values()].filter((m) => !m.template && usable(m.id)).sort((a, b) => b.updatedAt - a.updatedAt).map((m) => ({ noteId: m.id, title: m.title, snippet: m.snippet, rank: 0 }))
          : []
      hits.push(...more.slice(0, 50))
    }
    json(res, 200, { hits: hits.map((h) => ({ ...h, trashed: Boolean(meta.get(h.noteId)!.trashedAt) })) })
  })

  // --- AI -----------------------------------------------------------------
  route('POST', '/api/ai/handwriting', async (req, res) => {
    const { noteId, drawingId } = await readJson<{ noteId: string; drawingId: string }>(req)
    if (!/^[a-z0-9]{8,64}$/.test(noteId ?? '') || !/^[a-z0-9]{8,64}$/.test(drawingId ?? ''))
      throw new HttpError(400, 'noteId and drawingId required')
    const title = sync.noteMeta().get(noteId)?.title || 'Untitled'
    const { text, agent } = await jobs.run(
      { kind: 'convert-drawing', title, noteId, input: { noteId, drawingId }, device: deviceName(req) },
      () => sync.recogniseDrawing(noteId, drawingId, { requireText: true }),
      (r) => ({ result: { text: r.text.slice(0, 1500) }, agent: r.agent }),
    )
    json(res, 200, { text, agent })
  })

  /**
   * Convert a picture (photo of notes, screenshot, whiteboard…) to text. The
   * app sends the image itself, already downscaled, so this works even before
   * the attachment has finished uploading.
   */
  route('POST', '/api/ai/image-to-text', async (req, res) => {
    const mime = (req.headers['content-type'] ?? '').split(';')[0].trim()
    if (!isAiImage(mime)) throw new HttpError(415, 'Send a PNG, JPEG, GIF or WebP image')
    const data = await readBody(req, 25 * 1024 * 1024)
    const { text, agent } = await jobs.run(
      { kind: 'convert-picture', title: 'Picture', device: deviceName(req) },
      () => ai.transcribePhoto(data, mime),
      (r) => ({ result: { text: r.text.slice(0, 1500) }, agent: r.agent }),
    )
    json(res, 200, { text, agent })
  })

  // conversations kept from Ask (about a note: ?noteId=; a folder: ?folderId=)
  route('GET', '/api/ask/history', (_req, res, _p, url) => {
    const noteId = url.searchParams.get('noteId')
    const folderId = url.searchParams.get('folderId')
    const scope = noteId ? scopeKey({ notes: [noteId] }) : folderId ? scopeKey({ folders: [folderId] }) : ''
    const conversations = listConversations(store, scope)
    // answers kept before citations had their own links: worked out now, from the notes as they are
    for (const c of conversations)
      for (const t of c.turns) {
        if (t.cites) continue
        const texts = new Map<number, string>()
        for (const s of t.sources) {
          const doc = sync.getDoc(noteDocName(s.noteId))
          if (doc) texts.set(s.n, noteToMarkdown(doc))
        }
        t.cites = citeFinds(t.answer, texts)
        for (const s of t.sources) {
          const first = t.cites.find((x) => x.n === s.n && x.find)
          if (first) s.find = first.find
        }
      }
    json(res, 200, { conversations })
  })
  // every chat in brief, for the chats browser
  route('GET', '/api/ask/chats', (_req, res) => json(res, 200, { chats: listAllChats(store) }))
  // an "Edit" from the chat taken back – or put back again
  for (const [action, revert] of [['revert', true], ['reapply', false]] as const)
    route('POST', `/api/ask/edit/${ID}/${action}`, async (_req, res, [id]) => {
      const job = jobs.get(id)
      if (!job || job.kind !== 'ask' || job.input.mode !== 'edit') throw new HttpError(404, 'No such change')
      const why = await flipEditJob(job, revert)
      if (why) throw new HttpError(409, why)
      json(res, 200, { ok: true })
    })
  route('POST', `/api/ask/history/${ID}/seen`, (_req, res, [id]) => {
    markChatSeen(store, id)
    json(res, 200, { ok: true })
  })
  route('DELETE', `/api/ask/history/${ID}`, (_req, res, [id]) => {
    deleteConversation(store, id)
    json(res, 200, { ok: true })
  })
  // the notes "Ask about this note" also reads for a note (that it refers to)
  // a note's references – or, without a note, every note's (for the counts in the list)
  route('GET', '/api/ask/refs', (_req, res, _p, url) => {
    const noteId = url.searchParams.get('noteId')
    if (!noteId) return json(res, 200, { all: store.getSetting<Record<string, string[]>>('askRefs') ?? {} })
    json(res, 200, { refs: askRefs(store, noteId) })
  })
  // what a note refers to, found among your notes or missing (see references.ts)
  route('GET', '/api/ask/references', (_req, res, _p, url) => {
    json(res, 200, findReferences(store, sync, url.searchParams.get('noteId') ?? ''))
  })
  // set aside something found (a note, a document, a rule) – or bring it back
  route('PUT', '/api/ask/references/ignore', async (req, res) => {
    const { noteId, key, ignore } = await readJson<{ noteId?: string; key?: string; ignore?: boolean }>(req)
    if (typeof noteId !== 'string' || !noteId || typeof key !== 'string' || !/^(note|doc|rule):/.test(key)) throw new HttpError(400, 'noteId and key are required')
    setIgnoredRef(store, noteId, key.slice(0, 500), ignore !== false)
    json(res, 200, findReferences(store, sync, noteId))
  })
  route('PUT', '/api/ask/refs', async (req, res) => {
    const { noteId, refs } = await readJson<{ noteId?: string; refs?: unknown }>(req)
    if (typeof noteId !== 'string' || !noteId) throw new HttpError(400, 'noteId is required')
    setAskRefs(store, noteId, Array.isArray(refs) ? refs.map(String).filter((id) => /^[a-z0-9]{8,64}$/.test(id)) : [])
    json(res, 200, { refs: askRefs(store, noteId) })
  })

  /** "Ask your notes": an answer from your notes, with the notes it used. */
  route('POST', '/api/ai/ask', async (req, res) => {
    const { question } = await readJson<{ question: string }>(req)
    if (!String(question ?? '').trim()) throw new HttpError(400, 'Ask a question')
    const q = String(question).trim().slice(0, 1000)
    const result = await jobs.run(
      { kind: 'ask', title: q, input: { question: q }, device: deviceName(req) },
      () => askNotes(store, sync, ai, q, sync.meaning),
      (r) => ({ result: r as unknown as Record<string, unknown>, agent: r.agent }),
    )
    json(res, 200, result)
  })

  /**
   * One-tap note actions: summary / to-dos of a note (by id), or cleaned-up
   * wording of some text the app sends.
   */
  route('POST', '/api/ai/note-action', async (req, res) => {
    const { action, noteId, text } = await readJson<{ action: string; noteId?: string; text?: string }>(req)
    if (action !== 'summary' && action !== 'todos' && action !== 'clean') throw new HttpError(400, 'unknown action')
    let markdown = String(text ?? '')
    if (action !== 'clean') {
      const doc = /^[a-z0-9]{8,64}$/.test(noteId ?? '') ? sync.getDoc(noteDocName(noteId!)) : null
      if (!doc) throw new HttpError(404, 'note not found')
      markdown = noteToMarkdown(doc, { attachmentText: true })
    }
    if (!markdown.trim()) throw new HttpError(400, 'There is no text to work with.')
    const title = noteId ? sync.noteMeta().get(noteId)?.title || 'Untitled' : markdown.slice(0, 60)
    const result = await jobs.run(
      { kind: action, title, noteId: noteId ?? null, input: action === 'clean' ? { text: markdown } : { noteId }, device: deviceName(req) },
      () => ai.noteAction(action, markdown),
      (r) => ({ result: { text: r.text.slice(0, 1500) }, agent: r.agent }),
    )
    json(res, 200, result)
  })

  // --- books (bookText.ts): the app sends a book's words the first time something is asked about it
  const bookNote = (noteId: unknown, book: unknown, unlocked: string[]) => {
    if (typeof noteId !== 'string' || !/^[a-z0-9]{8,64}$/.test(noteId)) throw new HttpError(400, 'noteId is required')
    if (typeof book !== 'string' || !/^[a-z0-9-]{3,100}$/.test(book)) throw new HttpError(400, 'Say which book.')
    const no = bookRefusal(sync, noteId, unlocked)
    if (no) throw new HttpError(403, no)
    return { noteId, book }
  }
  route('GET', '/api/books/text', (_req, res, _p, url) => {
    const q = url.searchParams
    const { noteId, book } = bookNote(q.get('note'), q.get('book'), (q.get('unlocked') ?? '').split(',').filter(Boolean))
    json(res, 200, { stored: hasBookText(store, noteId, book) })
  })
  route('POST', '/api/books/text', async (req, res) => {
    const body = await readBody(req, MAX_BOOK_BYTES)
    let b: Record<string, unknown>
    try {
      b = JSON.parse(body.toString('utf8')) as Record<string, unknown>
    } catch {
      throw new HttpError(400, 'invalid JSON')
    }
    const { noteId, book } = bookNote(b.noteId, b.book, Array.isArray(b.unlocked) ? b.unlocked.map(String) : [])
    if (typeof b.attachmentId !== 'string' || !b.attachmentId) throw new HttpError(400, 'attachmentId is required')
    const text = bookTextFrom(b)
    if (!text) throw new HttpError(400, 'There’s no text in this book.')
    saveBookText(store, noteId, book, b.attachmentId.slice(0, 100), text)
    json(res, 200, { passages: text.passages.length })
  })

  /** A book's text, or a chapter's, for what an AI makes from it (`what`, which goes in the book's note): in the parts it reads at once. */
  type FromBook = { noteId?: string; book?: { key?: unknown; chapter?: unknown }; unlocked?: unknown; agentId?: string }
  const bookParts = (b: FromBook, what: 'cards' | 'questions') => {
    const { noteId, book } = bookNote(b.noteId, b.book?.key, Array.isArray(b.unlocked) ? b.unlocked.map(String) : [])
    const ws = sync.getDoc(WORKSPACE_DOC)
    if (ws && noteReadOnly(sync.noteMeta().get(noteId)!, folderRules(listFolders(ws))).readOnly) throw new HttpError(409, `The book’s note is read only, so the ${what} couldn’t go in it.`)
    const text = loadBookText(store, noteId, book)
    if (!text) throw new HttpError(404, 'Your server doesn’t have this book’s text any more. Open the book and try again.')
    const chapter = Number.isInteger(b.book?.chapter) ? Number(b.book!.chapter) : null
    const passages = passagesOf(text, chapter)
    // an AI reads at most 60,000 characters at once: a longer chapter goes in parts
    const parts = textParts(passages, 55_000)
    if (!parts.length) throw new HttpError(400, 'There’s no text in that chapter.')
    if (parts.length > 10) throw new HttpError(400, `That’s too much to make ${what} from at once: choose one of its chapters.`)
    const size = passages.reduce((n, p) => n + p.text.length, 0)
    // studying a card can go back to where the part it's from begins
    const starts: (string | undefined)[] = []
    let at = 0
    for (const part of parts) {
      starts.push(passages[at]?.cfi || undefined)
      for (let left = part.length; left > 0 && at < passages.length; at++) left -= passages[at].text.length + 2
    }
    const label = (chapter !== null && text.chapters[chapter]?.label) || text.title
    const srcOf = (part: number) => (starts[part] ? { noteId, book, cfi: starts[part], label } : { noteId, label })
    return { noteId, book, text, chapter, parts, size, srcOf }
  }
  /** (a book's note can have been moved, or deleted, while the AI was writing) */
  const stillBook = (b: FromBook, noteId: string) => {
    const no = bookRefusal(sync, noteId, Array.isArray(b.unlocked) ? b.unlocked.map(String) : [])
    if (no) throw new Error(no)
  }

  /** Flash cards from a book, or a chapter of it: in a deck of their own, at the end of the book's note. */
  const bookCards = (req: http.IncomingMessage, b: FromBook): string => {
    const { noteId, book, text, chapter, parts, size, srcOf } = bookParts(b, 'cards')
    const each = Math.ceil(Math.max(5, Math.min(30, Math.round(size / 1500))) / parts.length)
    const deckTitle = chapterDeckTitle(text, chapter)
    let jobId = ''
    jobs
      .run(
        { kind: 'flashcards', title: deckTitle || 'Flash cards', noteId, input: { noteId, book: { key: book, chapter } }, device: deviceName(req) },
        async () => {
          const doc = sync.getDoc(noteDocName(noteId))
          const had = doc ? decksIn(doc).find((d) => d.title === deckTitle) : undefined
          const avoid = had ? (deckCards(sync, { noteId, deckId: had.deckId }) ?? []).map((c) => c.front) : []
          const cards: Flashcard[] = []
          let made = { agent: '', by: '' }
          let missed = 0
          for (const [i, source] of parts.entries()) {
            if (parts.length > 1) reportProgress(`Reading part ${i + 1} of ${parts.length}…`)
            try {
              const r = await ai.makeFlashcards({ source, count: each, avoid: [...avoid, ...cards.map((c) => c.front)], agentId: b.agentId, book: text.title || 'Untitled' })
              const src = srcOf(i)
              cards.push(...r.cards.map((c) => ({ ...c, src })))
              made = r
            } catch (e) {
              // one part that fails (or has nothing to ask about) doesn't lose the others' cards
              missed++
              if (jobSignal()?.aborted || (!cards.length && (missed > 1 || i === parts.length - 1))) throw e
            }
          }
          stillBook(b, noteId)
          const put = await addDeck(sync, noteId, deckTitle, cards)
          if (!put) throw new Error('The note with that book was deleted.')
          if (put.added) await refreshMeta({ sync }, noteId, true)
          return { ...made, ...put, cards, missed }
        },
        (r) => ({ result: { count: r.cards.length, cards: r.cards, added: r.added, skipped: r.skipped, by: r.by, ...(r.missed ? { missed: r.missed, parts: parts.length } : {}) }, agent: r.agent }),
        (id) => (jobId = id),
      )
      .catch(() => {}) // the job keeps its error
    return jobId
  }

  /** In an encrypted folder: nothing of it goes to an AI, not even which questions it has. */
  const sealedNote = (id: string | undefined) => {
    const m = id ? sync.noteMeta().get(id) : undefined
    const ws = sync.getDoc(WORKSPACE_DOC)
    return Boolean(m && ws && encryptedFolderOf(m, listFolders(ws)))
  }

  /** The block a quiz is in, when its note is there. */
  const quizRef = (d: { noteId?: string; deckId?: string } | undefined): DeckRef | null =>
    d && /^[a-z0-9]{8,64}$/.test(String(d.noteId)) && sync.noteMeta().has(String(d.noteId)) && /^[A-Za-z0-9_-]{4,64}$/.test(String(d.deckId)) ? { noteId: String(d.noteId), deckId: String(d.deckId) } : null

  /**
   * A short quiz about a chapter that was just read (web: reader/chapterQuiz.tsx), at the end of the book's note, all with
   * choices: marked at once, also offline. The app finds it again by its title.
   */
  const quizzesBeingMade = new Map<string, string>()
  const bookQuiz = (req: http.IncomingMessage, b: FromBook): string => {
    const { noteId, book, text, chapter, parts, size, srcOf } = bookParts(b, 'questions')
    if (chapter === null) throw new HttpError(400, 'Say which chapter.')
    // asked again while it's being made (the book was closed, another device): the same job
    const which = `${noteId} ${book} ${chapter}`
    const going = quizzesBeingMade.get(which)
    if (going) return going
    const title = chapterQuizTitle(text, chapter)
    const count = Math.max(5, Math.min(10, Math.round(size / 4000)))
    let jobId = ''
    jobs
      .run(
        { kind: 'quiz', title, noteId, input: { noteId, book: { key: book, chapter } }, device: deviceName(req) },
        async () => {
          const there = () => {
            const doc = sync.getDoc(noteDocName(noteId))
            return doc ? noteQuizzes(doc).find((q) => q.title === title && q.deckId) : undefined
          }
          const avoid = there()?.questions.map((q) => q.q) ?? []
          const questions: QuizQuestion[] = []
          let made = { agent: '', by: '' }
          for (const [i, source] of parts.entries()) {
            if (parts.length > 1) reportProgress(`Reading part ${i + 1} of ${parts.length}…`)
            try {
              const r = await ai.makeQuiz({ source, count: Math.ceil(count / parts.length), kind: 'choice', avoid: [...avoid, ...questions.map((q) => q.q)], agentId: b.agentId, book: text.title || 'Untitled' })
              questions.push(...r.questions.map((q) => ({ ...q, src: srcOf(i) })))
              made = r
            } catch (e) {
              // (one part without questions doesn't lose the others')
              if (jobSignal()?.aborted || (!questions.length && i === parts.length - 1)) throw e
            }
          }
          stillBook(b, noteId)
          const put = await putQuestions(sync, noteId, there()?.deckId ?? null, title, questions)
          if (!put) throw new Error('The note with that book was deleted.')
          return { ...made, questions, added: put.added }
        },
        (r) => ({ result: { count: r.questions.length, questions: r.questions, added: r.added, by: r.by }, agent: r.agent }),
        (id) => (jobId = id),
      )
      .catch(() => {}) // the job keeps its error
      .finally(() => quizzesBeingMade.delete(which))
    quizzesBeingMade.set(which, jobId)
    return jobId
  }

  /**
   * What flash cards or quiz questions are made from: text selected in a note, a book or a file, a note, or a
   * folder's notes. Refused: a locked note, an encrypted one, and selected text whose note can't be written in.
   */
  type StudyFrom = { noteId?: string; folderId?: string; unlocked?: unknown; text?: unknown }
  const studySource = (b: StudyFrom, what: 'cards' | 'questions') => {
    const unlocked = Array.isArray(b.unlocked) ? b.unlocked.map(String) : []
    const meta = sync.noteMeta()
    let source = ''
    let from = ''
    const readNotes: string[] = []
    const selected = typeof b.text === 'string' ? b.text.trim().slice(0, 60_000) : null
    if (selected !== null && (!selected || !b.noteId)) throw new HttpError(400, `Select the text to make ${what} from.`)
    const add = (id: string) => {
      const doc = sync.getDoc(noteDocName(id))
      if (!doc) return
      const md = noteToMarkdown(doc).trim()
      if (md) readNotes.push(id)
      if (md) source += `\n\n# ${meta.get(id)?.title || 'Untitled'}\n\n${md}`
    }
    if (b.noteId) {
      if (!/^[a-z0-9]{8,64}$/.test(b.noteId) || !meta.has(b.noteId)) throw new HttpError(404, 'note not found')
      // (a note in a locked folder: only once it's unlocked on that device, as for a folder)
      if (!unlockedFilter(sync, unlocked)(b.noteId)) throw new HttpError(403, 'That note is in a locked folder: unlock it first.')
      if (selected === null) add(b.noteId)
      else {
        // (an encrypted note's text never goes to an AI, whatever an app sends)
        const ws = sync.getDoc(WORKSPACE_DOC)
        const m = meta.get(b.noteId)!
        const folders = ws ? listFolders(ws) : []
        if (encryptedFolderOf(m, folders)) throw new HttpError(403, 'That note is in an encrypted folder, so your AI can’t read it.')
        if (noteReadOnly(m, folderRules(folders)).readOnly) throw new HttpError(409, `That note is read only, so the ${what} couldn’t go in it.`)
        source = selected
      }
      from = meta.get(b.noteId)?.title || 'Untitled'
    } else if (b.folderId) {
      if (!/^[a-z0-9]{8,64}$/.test(b.folderId)) throw new HttpError(400, 'bad folder')
      const keep = noteFilter(sync, { folders: [b.folderId], unlocked })
      const ids = [...meta.entries()].filter(([id]) => keep(id)).sort((x, y) => (y[1].updatedAt ?? 0) - (x[1].updatedAt ?? 0)).map(([id]) => id)
      for (const id of ids) {
        if (source.length > 60_000) break
        add(id)
      }
      from = 'a folder'
      const ws = sync.getDoc(WORKSPACE_DOC)
      const folder = ws ? listFolders(ws).find((f) => f.id === b.folderId) : undefined
      if (folder?.name) from = folder.name
    }
    if ((b.noteId || b.folderId) && !source.trim()) throw new HttpError(400, `There is no text in those notes to make ${what} from.`)
    return { source, from, readNotes, selected }
  }

  /**
   * Flash cards from your AI (web: editor/flashcards.tsx): about a topic, from a note, or from a
   * folder's notes (and its subfolders). Locked folders stay out unless unlocked on this device.
   * Or from `text` selected in a note, a book or a file (web: components/MakeCards.tsx), with `src`: where
   * that is. Those go in `deck`, or in the deck called `newDeck` at the end of the note `noteId`.
   */
  route('POST', '/api/ai/flashcards', async (req, res) => {
    const b = await readJson<{ topic?: string; noteId?: string; folderId?: string; count?: number; avoid?: unknown; unlocked?: unknown; background?: boolean; deck?: { noteId?: string; deckId?: string }; agentId?: string; book?: { key?: unknown; chapter?: unknown }; text?: unknown; src?: unknown; newDeck?: unknown }>(req)
    if (b.book) return json(res, 202, { jobId: bookCards(req, b) })
    const topic = String(b.topic ?? '').trim().slice(0, 500)
    const count = Math.max(1, Math.min(50, Math.round(Number(b.count) || 15)))
    const { source, from, readNotes, selected } = studySource(b, 'cards')
    const meta = sync.noteMeta()
    if (!source && !topic) throw new HttpError(400, 'Say what the cards should be about.')
    let avoid = Array.isArray(b.avoid) ? b.avoid.map((f) => String(f)).filter(Boolean) : []
    // one model picked in the deck ('' or absent: as Settings › AI says)
    const agentId = typeof b.agentId === 'string' && b.agentId ? b.agentId : undefined
    if (agentId && !ai.agents.writers().some((a) => a.id === agentId)) throw new HttpError(400, 'The AI picked for these cards is gone or switched off: pick another.')
    // the deck the cards are for (the note it's in may not be the one they're made from):
    // the server adds them there itself, so they arrive even if the deck isn't open any more
    const deck: DeckRef | null =
      b.deck && /^[a-z0-9]{8,64}$/.test(String(b.deck.noteId)) && meta.has(String(b.deck.noteId)) && /^[A-Za-z0-9_-]{4,64}$/.test(String(b.deck.deckId))
        ? { noteId: String(b.deck.noteId), deckId: String(b.deck.deckId) }
        : null
    // its name, if it has none (as the app did): the topic, folder or other note's name; not this note's own
    const deckTitle = b.folderId ? from : b.noteId ? (b.noteId !== deck?.noteId ? from : undefined) : topic
    const newDeck = selected !== null && !deck ? String(b.newDeck ?? '').trim().slice(0, 80) || from : ''
    // where each card is from, when that's one note (not a folder's)
    const src = selected !== null ? cardSource(b.src) : b.noteId ? cardSource({ noteId: b.noteId }) : undefined
    // what the deck has now (it may have more than the app knew of): the AI is told, so it makes different cards
    if (sealedNote(deck?.noteId)) avoid = []
    else if (deck) avoid = [...new Set([...(deckCards(sync, deck)?.map((c) => c.front) ?? []), ...avoid])]
    let jobId = ''
    const running = jobs.run(
      {
        kind: 'flashcards',
        title: topic || from || 'Flash cards',
        // Open note goes to the deck's note (where the cards are), not the one they're made from
        noteId: deck?.noteId ?? b.noteId ?? null,
        input: { topic, fromNoteId: b.noteId, folderId: b.folderId, ...(b.folderId ? { readNotes } : {}), count, ...(agentId ? { agentId } : {}), ...(deck ? { deckNoteId: deck.noteId, deckId: deck.deckId } : {}) },
        device: deviceName(req),
      },
      async () => {
        const r = await ai.makeFlashcards({ topic, source: source.trim(), count, avoid, agentId })
        // a question the deck already asks isn't added again, even worded a little differently
        const cards = src ? r.cards.map((c) => ({ ...c, src })) : r.cards
        const put = deck ? await addToDeck(sync, deck, cards, { title: deckTitle, sameFront: true }) : newDeck ? await addDeck(sync, b.noteId!, newDeck, cards) : null
        return { ...r, cards, added: put?.added ?? null, skipped: put?.skipped ?? 0 }
      },
      // the cards are kept with the job too: the app adds them itself when `added` is null (no deck, or it was deleted)
      (r) => ({ result: { count: r.cards.length, cards: r.cards, added: r.added, skipped: r.skipped, by: r.by }, agent: r.agent }),
      (id) => (jobId = id),
    )
    // a long note on a slow model takes minutes, longer than a proxy in front waits (504):
    // the app asks with `background` and waits on the job (/api/jobs/:id/wait) instead
    if (b.background) {
      running.catch(() => {}) // the job keeps its error
      return json(res, 202, { jobId })
    }
    json(res, 200, await running)
  })

  /**
   * Questions from your AI for a quiz (web: editor/quiz.tsx), made from what flash cards are made from. They go
   * in the quiz `deck`, or with selected text in a new one, `newDeck`, at the end of the note `noteId`. With `book`,
   * from a chapter of a book.
   */
  route('POST', '/api/ai/quiz', async (req, res) => {
    const b = await readJson<StudyFrom & { topic?: string; count?: number; kind?: unknown; avoid?: unknown; deck?: { noteId?: string; deckId?: string }; newDeck?: unknown; agentId?: string; src?: unknown; book?: FromBook['book'] }>(req)
    if (b.book) return json(res, 202, { jobId: bookQuiz(req, b) })
    const topic = String(b.topic ?? '').trim().slice(0, 500)
    const count = Math.max(1, Math.min(40, Math.round(Number(b.count) || 10)))
    const kind = b.kind === 'choice' || b.kind === 'words' ? b.kind : undefined
    const { source, from, readNotes, selected } = studySource(b, 'questions')
    if (!source && !topic) throw new HttpError(400, 'Say what the quiz should be about.')
    const agentId = typeof b.agentId === 'string' && b.agentId ? b.agentId : undefined
    if (agentId && !ai.agents.writers().some((a) => a.id === agentId)) throw new HttpError(400, 'The AI picked for this quiz is gone or switched off: pick another.')
    const deck = quizRef(b.deck)
    const title = b.folderId ? from : b.noteId ? (b.noteId !== deck?.noteId ? from : '') : topic
    const newDeck = selected !== null && !deck ? String(b.newDeck ?? '').trim().slice(0, 80) || from : ''
    const src = selected !== null ? cardSource(b.src) : b.noteId ? cardSource({ noteId: b.noteId }) : undefined
    const avoid = Array.isArray(b.avoid) && !sealedNote(deck?.noteId) ? b.avoid.map(String).filter(Boolean) : []
    let jobId = ''
    jobs
      .run(
        {
          kind: 'quiz',
          title: topic || from || 'Quiz',
          noteId: deck?.noteId ?? b.noteId ?? null,
          input: { topic, fromNoteId: b.noteId, folderId: b.folderId, readNotes, count, ...(deck ? { deckNoteId: deck.noteId, deckId: deck.deckId } : {}) },
          device: deviceName(req),
        },
        async () => {
          const r = await ai.makeQuiz({ topic, source: source.trim(), count, kind, avoid, agentId })
          const questions = src ? r.questions.map((q) => ({ ...q, src })) : r.questions
          const put = deck ? await putQuestions(sync, deck.noteId, deck.deckId, title, questions) : newDeck ? await putQuestions(sync, b.noteId!, null, newDeck, questions) : null
          return { ...r, questions, added: put?.added ?? null }
        },
        // (kept with the job too: the app adds them itself when `added` is null)
        (r) => ({ result: { count: r.questions.length, questions: r.questions, added: r.added, by: r.by }, agent: r.agent }),
        (id) => (jobId = id),
      )
      .catch(() => {}) // the job keeps its error
    json(res, 202, { jobId })
  })

  /** Marks from your AI for quiz answers in your own words (`items`), put on the try they're from. */
  route('POST', '/api/ai/quiz/marks', async (req, res) => {
    const b = await readJson<{ deck?: { noteId?: string; deckId?: string }; tryId?: unknown; items?: unknown; unlocked?: unknown }>(req)
    const deck = quizRef(b.deck)
    if (!deck) throw new HttpError(404, 'note not found')
    if (!unlockedFilter(sync, Array.isArray(b.unlocked) ? b.unlocked.map(String) : [])(deck.noteId)) throw new HttpError(403, 'That note is in a locked folder: unlock it first.')
    const ws = sync.getDoc(WORKSPACE_DOC)
    const m = sync.noteMeta().get(deck.noteId)!
    if (sealedNote(deck.noteId)) throw new HttpError(403, 'That note is in an encrypted folder, so your AI can’t read it.')
    const readOnly = noteReadOnly(m, folderRules(ws ? listFolders(ws) : [])).readOnly
    const items = (Array.isArray(b.items) ? (b.items as Record<string, unknown>[]) : [])
      .slice(0, 200)
      .map((x) => ({ id: String(x?.id ?? '').slice(0, 64), q: String(x?.q ?? '').slice(0, 2000), answer: String(x?.answer ?? '').slice(0, 2000), said: String(x?.said ?? '').slice(0, 2000) }))
      .filter((x) => x.id && x.q && x.said)
    if (!items.length) throw new HttpError(400, 'There are no answers to mark.')
    const tryId = String(b.tryId ?? '').slice(0, 64)
    let jobId = ''
    jobs
      .run(
        { kind: 'quiz-marks', title: m.title || 'Quiz', noteId: deck.noteId, input: { deckId: deck.deckId, tryId, count: items.length }, device: deviceName(req) },
        async () => {
          const marks: Awaited<ReturnType<typeof ai.markAnswers>>['marks'] = {}
          let made = { agent: '', by: '' }
          // (a few at a time: a small model loses count of a long list)
          for (let i = 0; i < items.length; i += 10) {
            const r = await ai.markAnswers(items.slice(i, i + 10))
            Object.assign(marks, r.marks)
            made = r
          }
          return { ...made, marks, saved: !readOnly && (await putMarks(sync, deck, tryId, marks, made.by)) }
        },
        (r) => ({ result: { marks: r.marks, saved: r.saved, by: r.by, count: Object.keys(r.marks).length }, agent: r.agent }),
        (id) => (jobId = id),
      )
      .catch(() => {}) // the job keeps its error
    json(res, 202, { jobId })
  })

  /** Refuses a note whose text may not go to your AI from this device: gone, locked there, or encrypted. */
  const readableNote = (noteId: unknown, ok: (id: string) => boolean) => {
    const id = String(noteId ?? '')
    const m = /^[a-z0-9]{8,64}$/.test(id) ? sync.noteMeta().get(id) : undefined
    if (!m) throw new HttpError(404, 'note not found')
    if (!ok(id)) throw new HttpError(403, 'That note is in a locked folder: unlock it first.')
    if (sealedNote(id)) throw new HttpError(403, 'That note is in an encrypted folder, so your AI can’t read it.')
    return m
  }
  const unlockedIn = (v: unknown) => unlockedFilter(sync, Array.isArray(v) ? v.map(String) : [])

  /** What words saved in a note mean (web: lib/words.ts), by their place in `words`. The app puts them on their cards. */
  route('POST', '/api/ai/words', async (req, res) => {
    const b = await readJson<{ noteId?: unknown; words?: unknown; unlocked?: unknown }>(req)
    const m = readableNote(b.noteId, unlockedIn(b.unlocked))
    const words = (Array.isArray(b.words) ? (b.words as Record<string, unknown>[]) : []).slice(0, 100).map((x) => ({ word: String(x?.word ?? '').trim().slice(0, 200), sentence: String(x?.sentence ?? '').trim().slice(0, 600) }))
    if (!words.length || words.some((w) => !w.word)) throw new HttpError(400, 'Say which words.')
    let jobId = ''
    jobs
      .run(
        { kind: 'words', title: words.length === 1 ? words[0].word.slice(0, 80) : m.title || 'Words', noteId: String(b.noteId), input: { count: words.length }, device: deviceName(req) },
        async () => {
          const meanings: Record<number, string> = {}
          let made = { agent: '', by: '' }
          // (a few at a time: a small model loses count of a long list)
          for (let i = 0; i < words.length; i += 10) {
            try {
              const r = await ai.defineWords(words.slice(i, i + 10))
              for (const [n, meaning] of Object.entries(r.meanings)) meanings[i + Number(n)] = meaning
              made = r
            } catch (e) {
              // (ten that couldn't be had don't lose the others)
              if (jobSignal()?.aborted || (!made.agent && i + 10 >= words.length)) throw e
            }
          }
          return { ...made, meanings }
        },
        (r) => ({ result: { meanings: r.meanings, by: r.by, count: Object.keys(r.meanings).length }, agent: r.agent }),
        (id) => (jobId = id),
      )
      .catch(() => {}) // the job keeps its error
    json(res, 202, { jobId })
  })

  /** A summary of highlights (web: components/MarksPage.tsx). It names them [1], [2]… in the order sent; `used`: how many fitted. */
  route('POST', '/api/ai/highlights', async (req, res) => {
    const b = await readJson<{ items?: unknown; unlocked?: unknown }>(req)
    const ok = unlockedIn(b.unlocked)
    const items = (Array.isArray(b.items) ? (b.items as Record<string, unknown>[]) : []).slice(0, 2000)
    const notes = new Map<string, string>()
    let source = ''
    let used = 0
    for (const x of items) {
      const id = String(x?.noteId ?? '')
      if (!notes.has(id)) notes.set(id, readableNote(id, ok).title || 'Untitled')
      const text = String(x?.text ?? '').trim().slice(0, 4000)
      const from = [notes.get(id), String(x?.label ?? '').trim().slice(0, 200)].filter(Boolean).join(', ')
      const note = String(x?.note ?? '').trim().slice(0, 2000)
      const part = `=== ${used + 1} === ${from}\n${text}${note ? `\n(Their note: ${note})` : ''}\n\n`
      if (source.length + part.length > 60_000) break
      source += part
      used++
    }
    if (!used) throw new HttpError(400, 'There are no highlights to sum up.')
    let jobId = ''
    jobs
      .run(
        { kind: 'highlights', title: notes.size === 1 ? [...notes.values()][0] : 'Highlights', noteId: notes.size === 1 ? [...notes.keys()][0] : null, input: { count: used, readNotes: [...notes.keys()] }, device: deviceName(req) },
        () => ai.summarizeHighlights(source.trim()),
        (r) => ({ result: { answer: r.answer, used }, agent: r.agent }),
        (id) => (jobId = id),
      )
      .catch(() => {}) // the job keeps its error
    json(res, 202, { jobId })
  })

  /**
   * The flash card decks in your notes, for "Move to another deck" (web: editor/flashcards.tsx).
   * Only notes this device may see (locked folders: once unlocked there).
   */
  route('GET', '/api/flashcards/decks', (_req, res, _p, url) => {
    const unlocked = (url.searchParams.get('unlocked') ?? '').split(',').filter(Boolean)
    const ok = unlockedFilter(sync, unlocked)
    const archived = archivedNotes(sync)
    const decks: { noteId: string; noteTitle: string; deckId: string; title: string; count: number }[] = []
    for (const [id, n] of sync.noteMeta()) {
      if (n.trashedAt || archived(id) || !ok(id)) continue
      // most notes have no deck: look for the word in the stored bytes before reading the note
      const name = noteDocName(id)
      const state = store.loadDocument(name)
      if (!state || Buffer.from(state.buffer, state.byteOffset, state.byteLength).indexOf('flashcards') < 0) continue
      const doc = sync.getDoc(name)
      if (doc) for (const d of decksIn(doc)) decks.push({ noteId: id, noteTitle: n.title || 'Untitled', ...d })
    }
    json(res, 200, { decks })
  })

  /**
   * Cards from an Anki package (.apkg/.colpkg, sent as the request body): every field of each
   * note, its pictures (saved as attachments) and its progress. The app adds them to the deck.
   */
  route('POST', '/api/flashcards/anki', async (req, res) => {
    const data = await readBody(req, config.maxUploadBytes)
    try {
      json(res, 200, readAnkiPackage(store, data))
    } catch (e) {
      throw new HttpError(400, (e as Error).message)
    }
  })

  /**
   * Cards put into another deck (moved there: the app takes them out of the deck they were in once
   * this succeeds). They keep their progress; ones that deck already has are left out.
   */
  route('POST', '/api/flashcards/add', async (req, res) => {
    const b = await readJson<{ deck?: { noteId?: string; deckId?: string }; cards?: unknown }>(req)
    const noteId = String(b.deck?.noteId ?? '')
    const deckId = String(b.deck?.deckId ?? '')
    if (!/^[a-z0-9]{8,64}$/.test(noteId) || !/^[A-Za-z0-9_-]{4,64}$/.test(deckId)) throw new HttpError(400, 'Say which deck.')
    const cards = readCards(b.cards)
    const r = await addToDeck(sync, { noteId, deckId }, cards, { keepIds: true })
    if (!r) throw new HttpError(404, 'That deck isn’t there any more.')
    json(res, 200, r)
  })

  /**
   * Transcribe a recording or audio file that has been uploaded. Reuses the
   * transcript when the server already made one (for search).
   */
  route('POST', '/api/ai/audio-to-text', async (req, res) => {
    const { attachmentId } = await readJson<{ attachmentId: string }>(req)
    const att = /^[a-zA-Z0-9_-]{8,64}$/.test(attachmentId ?? '') ? store.getAttachment(attachmentId) : undefined
    if (!att || !store.hasBlob(att.id)) throw new HttpError(409, "This recording hasn't reached the server yet – try again once it has synced.")
    if (att.text_status === 'done' && att.text?.trim()) return json(res, 200, { text: att.text, agent: null })
    const data = fs.readFileSync(store.blobPath(att.id))
    const { text, agent } = await jobs.run(
      { kind: 'transcribe', title: att.name || 'Recording', device: deviceName(req) },
      () => ai.transcribeAudio(data, att.mime, att.name, attendeesFor(store, sync, att.id), groupOfAttachment(store, sync, att.id)),
      (r) => ({ result: { text: r.text.slice(0, 1500) }, agent: r.agent }),
    )
    store.setAttachmentText(att.id, text, 'done')
    sync.reindexNotesFor(att.id)
    json(res, 200, { text, agent })
  })

  /**
   * Run only the clean-up pass on text recognised elsewhere (e.g. by
   * Apple's on-device recognizer on an iPad). Returns the text unchanged
   * when no clean-up agent is set up.
   */
  route('POST', '/api/ai/tidy', async (req, res) => {
    const body = await readBody(req, 25 * 1024 * 1024)
    let input: { text?: string; image?: string; mime?: string }
    try {
      input = JSON.parse(body.toString('utf8'))
    } catch {
      throw new HttpError(400, 'invalid JSON')
    }
    const text = String(input.text ?? '')
    const image = input.image ? Buffer.from(input.image, 'base64') : null
    const mime = input.mime && isAiImage(input.mime) ? input.mime : 'image/png'
    const tidied = await jobs.run({ kind: 'tidy', title: text.slice(0, 60) || 'Text', device: deviceName(req) }, () => ai.tidy(text, image, mime), (t) => ({ result: { text: t.slice(0, 1500) } }))
    json(res, 200, { text: tidied, cleaned: tidied !== text })
  })

  /** The exact image sent to the AI for a drawing – handy when recognition goes wrong. */
  route('GET', '/api/ai/drawing-image', (_req, res, _p, url) => {
    const noteId = url.searchParams.get('noteId') ?? ''
    const drawingId = url.searchParams.get('drawingId') ?? ''
    const doc = /^[a-z0-9]{8,64}$/.test(noteId) ? sync.getDoc(noteDocName(noteId)) : null
    if (!doc || !/^[a-z0-9]{8,64}$/.test(drawingId)) throw new HttpError(404, 'drawing not found')
    const png = renderDrawingPng(getStrokes(doc, drawingId).toArray())
    if (!png) throw new HttpError(404, 'this drawing has no ink on the server')
    res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'no-store' })
    res.end(png)
  })

  route('POST', '/api/ai/compile', async (req, res) => {
    const { noteId } = await readJson<{ noteId: string }>(req)
    const doc = sync.getDoc(noteDocName(noteId))
    if (!doc) throw new HttpError(404, 'note not found')
    const out = await jobs.run(
      { kind: 'compile', title: extractNote(doc).title || 'Untitled', noteId, device: deviceName(req) },
      () => compileMarkdown(store, ai, doc),
      (r) => ({ result: { text: r.markdown.slice(0, 1500) } }),
    )
    json(res, 200, { markdown: out.markdown, title: out.title })
  })

  // --- Jobs: every AI request and background step ---------------------------
  const deviceName = (req: http.IncomingMessage): string | null => {
    const c = callers.get(req)
    return c?.kind === 'device' ? (devices.list().find((d) => d.id === c.id)?.name ?? 'Device') : null
  }
  const jobsPayload = () => ({ jobs: jobs.list(), paused: jobs.queuePaused, version: jobs.version, counts: jobs.counts(), kinds: JOB_KINDS, automations: automations.runningNow(), projectWork: automations.projectWork() })
  const jobOr404 = (id: string) => {
    const j = jobs.get(id)
    if (!j) throw new HttpError(404, 'job not found')
    return j
  }

  // (tz: the time zone the device is in, said by the app when it opens, comes back or travels: timeZone.ts)
  route('GET', '/api/jobs', (req, res, _p, url) => {
    setTimeZone(store, url.searchParams.get('tz'))
    notifier.seen(deviceName(req))
    json(res, 200, jobsPayload())
  })

  /** Wait (up to 25 s) for any change to the jobs, then send the list. */
  route('GET', '/api/jobs/changes', async (req, res, _p, url) => {
    setTimeZone(store, url.searchParams.get('tz'))
    // this device is open and following its jobs: it notifies itself
    const away = url.searchParams.get('away') === '1'
    if (!away) notifier.seen(deviceName(req))
    await jobs.nextChange(Number(url.searchParams.get('since') ?? 0), 25_000)
    if (!away) notifier.seen(deviceName(req))
    json(res, 200, jobsPayload())
  })

  /** Ask for a job. A picture or image to work on can come along (base64). */
  route('POST', '/api/jobs', async (req, res) => {
    const body = await readBody(req, 30 * 1024 * 1024)
    let spec: { kind?: string; title?: string; noteId?: string; input?: Record<string, unknown>; prompt?: string; file?: string }
    try {
      spec = JSON.parse(body.toString('utf8'))
    } catch {
      throw new HttpError(400, 'invalid JSON')
    }
    const kind = String(spec.kind ?? '')
    if (!JOB_KINDS[kind] || kind === 'recognise' || kind === 'extract-text' || kind === 'overview' || kind === 'scene' || kind === 'video') throw new HttpError(400, 'unknown job kind')
    const noteId = spec.noteId && /^[a-z0-9]{8,64}$/.test(spec.noteId) ? spec.noteId : null
    const title = String(spec.title ?? '').trim() || (noteId ? sync.noteMeta().get(noteId)?.title : '') || JOB_KINDS[kind]
    const job = jobs.submit({ kind, title, noteId, input: { ...(spec.input ?? {}), ...(noteId ? { noteId } : {}) }, prompt: spec.prompt ?? null, device: deviceName(req) })
    // the job starts on the next tick, so the file is in place first
    if (spec.file) fs.writeFileSync(jobs.filePath(job.id), Buffer.from(spec.file, 'base64'))
    json(res, 201, { job })
  })

  /** Work done on a device (e.g. Apple's recognizer), shown in the list too. */
  route('POST', '/api/jobs/record', async (req, res) => {
    const b = await readJson<{ id?: string; kind: string; title: string; noteId?: string; input?: Record<string, unknown>; result?: Record<string, unknown>; agent?: string; error?: string; startedAt?: number; finishedAt?: number }>(req)
    if (!JOB_KINDS[b.kind]) throw new HttpError(400, 'unknown job kind')
    const job = jobs.record({ ...b, title: String(b.title ?? JOB_KINDS[b.kind]), noteId: b.noteId ?? null, device: deviceName(req) })
    json(res, 201, { job })
  })

  route('GET', `/api/jobs/${ID}`, (_req, res, [id]) => json(res, 200, { job: jobOr404(id) }))

  /** Wait (up to 25 s) for a job to finish. */
  route('GET', `/api/jobs/${ID}/wait`, async (_req, res, [id]) => {
    jobOr404(id)
    // 25 s: shorter than the timeout of any proxy in front (some give up at 30 s with a 504); the app asks again
    const job = await Promise.race([jobs.wait(id), new Promise<null>((r) => setTimeout(() => r(null), 25_000))])
    json(res, 200, { job: job ?? jobs.get(id) })
  })

  route('POST', `/api/jobs/${ID}/cancel`, (_req, res, [id]) => json(res, 200, { job: jobs.cancel(jobOr404(id).id) }))
  route('POST', `/api/jobs/${ID}/pause`, (_req, res, [id]) => json(res, 200, { job: jobs.pause(jobOr404(id).id) }))
  route('POST', `/api/jobs/${ID}/resume`, (_req, res, [id]) => json(res, 200, { job: jobs.resume(jobOr404(id).id) }))
  route('POST', `/api/jobs/${ID}/run-next`, (_req, res, [id]) => json(res, 200, { job: jobs.runNext(jobOr404(id).id) }))
  route('POST', `/api/jobs/${ID}/redo`, async (req, res, [id]) => {
    const { prompt, fresh } = await readJson<{ prompt?: string; fresh?: boolean }>(req)
    jobOr404(id)
    try {
      // fresh: read the recording again too (a meeting), rather than its saved transcript
      json(res, 201, { job: jobs.redo(id, prompt?.trim() ? prompt.trim().slice(0, 2000) : null, deviceName(req), fresh ? { retranscribe: true } : {}) })
    } catch (e) {
      throw new HttpError(400, (e as Error).message)
    }
  })
  route('POST', `/api/jobs/${ID}/remove-result`, async (_req, res, [id]) => {
    const job = jobOr404(id)
    if (job.status !== 'done') throw new HttpError(400, 'This job has no result to remove.')
    await removeJobResult(sync, jobs, job)
    json(res, 200, { job: jobs.get(id) })
  })
  route('DELETE', `/api/jobs/${ID}`, (_req, res, [id]) => {
    jobs.remove(id)
    json(res, 200, { ok: true })
  })
  route('POST', '/api/jobs/clear-finished', (_req, res) => {
    jobs.clearFinished()
    json(res, 200, jobsPayload())
  })
  route('POST', '/api/jobs/away', (req, res) => {
    notifier.away(deviceName(req))
    json(res, 200, { ok: true })
  })

  /**
   * Load the handwriting model now (you opened a note with handwriting or
   * pictures), so "Convert to text" doesn't wait for it to load. Skipped while
   * a job is running (it would push that job's model out of the GPU).
   */
  const warmed = new Map<string, number>()
  /**
   * Read all handwriting and pictures again for search, with the current
   * agents (e.g. after switching models or improving how they read).
   */
  route('POST', '/api/ai/reread', (_req, res) => {
    let drawings = 0
    let pictures = 0
    if (ai.canHandwriting) {
      store.clearDrawingHashes()
      const meta = sync.noteMeta()
      for (const name of store.listDocuments('note:')) {
        const doc = sync.getDoc(name)
        const noteId = name.slice('note:'.length)
        if (!doc || meta.get(noteId)?.trashedAt) continue
        for (const drawingId of extractNote(doc).drawings) {
          if (isCanvas(doc, drawingId)) continue
          jobs.submit({ kind: 'recognise', title: meta.get(noteId)?.title || 'Untitled', noteId, input: { noteId, drawingId }, origin: 'auto', dedupeKey: `recognise:${noteId}/${drawingId}` })
          drawings++
        }
      }
    }
    if (ai.canImages) {
      for (const att of store.attachmentsWithStatus(['done', 'error', 'skipped'])) {
        if (!isAiImage(att.mime)) continue
        // keep the old text searchable until the new reading arrives
        store.setAttachmentText(att.id, att.text, 'pending')
        queueAttachment(config, store, ai, sync, att.id)
        pictures++
      }
    }
    sync.embedMissing()
    json(res, 202, { drawings, pictures })
  })

  // --- your words: names and terms the AI should spell right -----------------
  route('GET', '/api/ai/vocabulary', (_req, res) => json(res, 200, ai.vocabulary?.get() ?? { words: [], learned: [] }))
  route('PUT', '/api/ai/vocabulary', async (req, res) => {
    const { words } = await readJson<{ words: string[] }>(req)
    ai.vocabulary?.setWords(Array.isArray(words) ? words.map(String) : [])
    json(res, 200, ai.vocabulary?.get())
  })
  route('POST', '/api/ai/vocabulary/forget', async (req, res) => {
    const { from, to } = await readJson<{ from: string; to: string }>(req)
    ai.vocabulary?.forget(String(from), String(to))
    json(res, 200, ai.vocabulary?.get())
  })

  // --- the prompts you can change (and reset) --------------------------------
  route('GET', '/api/ai/prompts', (_req, res) => json(res, 200, { prompts: listPrompts() }))
  route('PUT', '/api/ai/prompts', async (req, res) => {
    const { key, value } = await readJson<{ key: string; value: string | null }>(req)
    if (!PROMPTS.some((p) => p.key === key)) throw new HttpError(404, 'no such prompt')
    setPrompt(key, typeof value === 'string' ? value : null)
    json(res, 200, { prompts: listPrompts() })
  })

  // --- a word speech-to-text misheard, fixed by you ---------------------------
  route('POST', '/api/ai/transcript-fix', async (req, res) => {
    const body = await readJson<{ attachmentId?: string; from?: string; to?: string; everywhere?: boolean }>(req)
    const from = String(body.from ?? '').trim()
    const to = String(body.to ?? '').trim()
    if (!body.attachmentId || !store.getAttachment(String(body.attachmentId))) throw new HttpError(404, 'recording not found')
    if (!from || !to || from.length > 60 || to.length > 60) throw new HttpError(400, 'say what it heard and what it should be (up to 60 characters each)')
    if (from === to) throw new HttpError(400, 'that’s the same')
    json(res, 200, fixTranscripts(store, sync, ai.vocabulary, { attachmentId: String(body.attachmentId), from, to, everywhere: body.everywhere !== false }))
  })

  // --- voices recognised across recordings ------------------------------------
  // per group (a note's top-level folder): ?note=<id> – just that note's group
  const groupOf = (att: string) => groupOfAttachment(store, sync, att)
  const groupName = (g: string) => {
    const ws = sync.getDoc(WORKSPACE_DOC)
    const f = g && ws ? getFolders(ws).get(g) : undefined
    return f ? readFolder(f).name : ''
  }
  const voicesList = (only?: string) => knownVoices(store, groupOf, only).map((v) => ({ ...v, groupName: groupName(v.group) }))
  route('GET', '/api/voices', (_req, res, _p, url) => {
    const note = url.searchParams.get('note')
    const ws = sync.getDoc(WORKSPACE_DOC)
    json(res, 200, { voices: voicesList(note && ws ? noteGroup(ws, note) : undefined) })
  })
  route('POST', '/api/voices/forget', async (req, res) => {
    const { name, group } = await readJson<{ name: string; group?: string }>(req)
    forgetVoice(store, String(name ?? ''), typeof group === 'string' ? group : undefined, groupOf)
    json(res, 200, { voices: voicesList() })
  })

  // --- is the AI working? ----------------------------------------------------
  route('GET', '/api/ai/health', async (_req, res, _p, url) => json(res, 200, await aiHealth(ai.agents, jobs, url.searchParams.get('fresh') === '1')))

  // --- test samples: your handwriting with the right text, to compare models --
  const benchSamples = () => {
    if (!samples) throw new HttpError(404, 'not available')
    return samples
  }
  route('GET', '/api/ai/samples', (_req, res) => json(res, 200, { samples: benchSamples().list() }))
  route('POST', '/api/ai/samples', async (req, res) => {
    const { jobId } = await readJson<{ jobId: string }>(req)
    try {
      json(res, 201, { sample: benchSamples().fromJob(jobOr404(String(jobId)), sync, jobs) })
    } catch (e) {
      if (e instanceof HttpError) throw e
      throw new HttpError(400, (e as Error).message)
    }
  })
  route('GET', `/api/ai/samples/${ID}/image`, (_req, res, [id]) => {
    const img = benchSamples().image(id)
    if (!img) throw new HttpError(404, 'sample not found')
    res.writeHead(200, { 'Content-Type': img.mime, 'Cache-Control': 'private, max-age=86400' })
    res.end(img.image)
  })
  route('PUT', `/api/ai/samples/${ID}`, async (req, res, [id]) => {
    const { truth } = await readJson<{ truth: string }>(req)
    if (!String(truth ?? '').trim()) throw new HttpError(400, 'The right text can’t be empty.')
    benchSamples().setTruth(id, String(truth))
    json(res, 200, { samples: benchSamples().list() })
  })
  route('DELETE', `/api/ai/samples/${ID}`, (_req, res, [id]) => {
    benchSamples().remove(id)
    json(res, 200, { samples: benchSamples().list() })
  })

  route('POST', '/api/ai/warm', async (_req, res) => {
    const agent = ai.agents.chain('handwriting')[0]
    const key = agent ? `${agent.baseUrl}|${agent.model}` : ''
    if (!agent || agent.kind !== 'ollama' || jobs.counts().running || Date.now() - (warmed.get(key) ?? 0) < 120_000) return json(res, 200, { warmed: false })
    warmed.set(key, Date.now())
    void warmOllama(agent)
    json(res, 202, { warmed: true })
  })

  // --- Notifications when jobs finish (ntfy / Home Assistant / webhook) -------
  route('GET', '/api/notify', (_req, res) => json(res, 200, notifier.view()))
  route('PUT', '/api/notify', async (req, res) => {
    notifier.save(await readJson(req))
    json(res, 200, notifier.view())
  })
  // --- push notifications to the iPhone / iPad app (through Apple, no other service) --
  const pushDevice = (req: http.IncomingMessage) => {
    const c = callers.get(req)
    return c?.kind === 'device' ? c.id : 'main'
  }
  const apns = () => {
    if (!notifier.apns) throw new HttpError(404, 'not available')
    return notifier.apns
  }
  route('GET', '/api/push', (req, res) => json(res, 200, apns().view(pushDevice(req))))
  route('PUT', '/api/push', async (req, res) => {
    try {
      apns().save(await readJson(req))
    } catch (e) {
      throw new HttpError(400, (e as Error).message)
    }
    json(res, 200, apns().view(pushDevice(req)))
  })
  /** The app on this device can receive pushes at this token. */
  route('POST', '/api/push/register', async (req, res) => {
    const { token, name } = await readJson<{ token: string; name?: string }>(req)
    try {
      apns().register(String(token ?? ''), pushDevice(req), deviceName(req) ?? (String(name ?? '').trim() || 'iPhone / iPad'))
    } catch (e) {
      throw new HttpError(400, (e as Error).message)
    }
    json(res, 200, apns().view(pushDevice(req)))
  })
  route('POST', '/api/push/unregister', async (req, res) => {
    const { token } = await readJson<{ token: string }>(req)
    apns().unregister(String(token ?? ''))
    json(res, 200, apns().view(pushDevice(req)))
  })
  /** A test notification to this device's app. */
  route('POST', '/api/push/test', async (req, res) => {
    const mine = apns().devices().filter((d) => d.deviceId === pushDevice(req))
    if (!mine.length) throw new HttpError(400, 'This device hasn’t registered for notifications yet – turn them on in the app first.')
    let sent = 0
    try {
      for (const d of mine) if (await apns().sendTo(d, { title: 'Nodaro', body: 'Notifications work. You’ll get one when a job you started finishes.' })) sent++
    } catch (e) {
      throw new HttpError(400, (e as Error).message)
    }
    if (!sent) throw new HttpError(400, 'Apple didn’t accept the notification – see the server log.')
    json(res, 200, { sent })
  })

  route('POST', '/api/notify/test', async (_req, res) => {
    try {
      await notifier.send({ title: 'Nodaro', message: 'Notifications work. You’ll get one when a job you started finishes.', link: 'nodaro://open', failed: false })
    } catch (e) {
      throw new HttpError(400, `Couldn’t send the test notification: ${(e as Error).message}`)
    }
    json(res, 200, { ok: true })
  })

  route('POST', '/api/jobs/pause-all', async (req, res) => {
    const { paused } = await readJson<{ paused: boolean }>(req)
    jobs.setPaused(Boolean(paused))
    json(res, 200, jobsPayload())
  })

  // --- AI agent management ------------------------------------------------
  const agentsPayload = () => ({
    agents: ai.agents.view(),
    settings: ai.agents.settings(),
    tasks: AI_TASKS.map((id) => ({ id, label: TASK_LABELS[id] })),
  })

  route('GET', '/api/ai/agents', (_req, res) => json(res, 200, agentsPayload()))

  route('POST', '/api/ai/agents', async (req, res) => {
    const body = await readJson<Partial<AgentConfig>>(req)
    const { id: _ignored, ...input } = body
    const agent = ai.agents.save(input)
    retryAttachments(config, store, ai, sync)
    sync.embedMissing()
    json(res, 201, { agent: ai.agents.viewOf(agent.id), ...agentsPayload() })
  })

  route('PUT', `/api/ai/agents/${ID}`, async (req, res, [id]) => {
    if (!ai.agents.get(id)) throw new HttpError(404, 'agent not found')
    const body = await readJson<Partial<AgentConfig>>(req)
    ai.agents.save({ ...body, id })
    retryAttachments(config, store, ai, sync)
    sync.embedMissing()
    json(res, 200, { agent: ai.agents.viewOf(id), ...agentsPayload() })
  })

  route('DELETE', `/api/ai/agents/${ID}`, (_req, res, [id]) => {
    ai.agents.remove(id)
    json(res, 200, agentsPayload())
  })

  route('PUT', '/api/ai/settings', async (req, res) => {
    ai.agents.updateSettings(await readJson<Partial<AiSettings>>(req))
    retryAttachments(config, store, ai, sync)
    sync.embedMissing()
    json(res, 200, agentsPayload())
  })

  /**
   * Test an agent's connection, saved or not. For a saved agent, fields that
   * are left out (like the API key) come from the stored configuration.
   */
  route('POST', '/api/ai/probe', async (req, res) => {
    const body = await readJson<Partial<AgentConfig>>(req)
    const saved = body.id ? ai.agents.get(body.id) : undefined
    const merged = { ...(saved ?? {}), ...Object.fromEntries(Object.entries(body).filter(([, v]) => v !== undefined)) }
    const agent = validateAgent(merged)
    const result = await probeAgent(agent)
    if (saved) ai.agents.recordProbe(saved.id, result)
    json(res, 200, result)
  })

  /** The models available on an agent's server (saved or being edited), for the picker. */
  route('POST', '/api/ai/models', async (req, res) => {
    const body = await readJson<Partial<AgentConfig>>(req)
    const saved = body.id ? ai.agents.get(body.id) : undefined
    const agent = validateAgent({ ...(saved ?? {}), ...Object.fromEntries(Object.entries(body).filter(([, v]) => v !== undefined)) })
    json(res, 200, await listModels(agent))
  })

  /** Ask an agent (saved or being edited) to read a sample handwritten word. */
  route('POST', '/api/ai/try-handwriting', async (req, res) => {
    const body = await readJson<Partial<AgentConfig>>(req)
    const saved = body.id ? ai.agents.get(body.id) : undefined
    const agent = validateAgent({ ...(saved ?? {}), ...Object.fromEntries(Object.entries(body).filter(([, v]) => v !== undefined)) })
    const started = Date.now()
    try {
      const text = await ai.transcribeWith(makeBackend(agent), agent, sampleHandwritingPng(), { requireText: true })
      const ok = /hello/i.test(text)
      json(res, 200, {
        ok,
        text,
        seconds: Math.round((Date.now() - started) / 100) / 10,
        message: ok ? 'It read the sample word correctly.' : 'It answered, but didn’t read the sample word (HELLO) correctly.',
      })
    } catch (err) {
      json(res, 200, { ok: false, text: '', seconds: Math.round((Date.now() - started) / 100) / 10, message: (err as Error).message })
    }
  })

  route('GET', '/api/ai/sample-handwriting.png', (_req, res) => {
    res.writeHead(200, { 'Content-Type': 'image/png' })
    res.end(sampleHandwritingPng())
  })

  // --- Backups & export ---------------------------------------------------
  route('GET', '/api/backups', (_req, res) =>
    json(res, 200, { backups: listBackups(config), details: describeBackups(config, listBackups(config)), intervalHours: config.backupIntervalHours, check: lastBackupCheck(store) }),
  )
  // read the newest backup back as a restore would (the live notes aren't touched)
  route('POST', '/api/backups/check', (_req, res) => json(res, 200, { check: checkBackup(config, store) }))
  route('POST', '/api/backups', async (_req, res) => {
    const dir = await runBackup(config, store, sync)
    json(res, 201, { backup: path.basename(dir) })
  })
  const BACKUP = '(\\d{4}-\\d{2}-\\d{2}T[\\d-]+Z)'
  // offsite copies of backups: where to (secrets never sent back), test, copy the latest now
  const offsiteView = () => {
    const s = offsiteSettings(store)
    return {
      ...s,
      s3: { ...s.s3, secretAccessKey: '' },
      passphrase: '',
      hasSecret: Boolean(s.s3.secretAccessKey),
      hasPassphrase: Boolean(s.passphrase),
      status: store.getSetting<OffsiteStatus>('offsiteStatus'),
    }
  }
  const offsiteFrom = (b: Partial<OffsiteSettings>): OffsiteSettings => {
    const cur = offsiteSettings(store)
    const str = (v: unknown, d: string) => (typeof v === 'string' ? v.trim() : d)
    const s3 = (b.s3 ?? {}) as Partial<OffsiteSettings['s3']>
    return {
      kind: b.kind === 'folder' || b.kind === 's3' || b.kind === 'off' ? b.kind : cur.kind,
      folder: str(b.folder, cur.folder),
      s3: {
        endpoint: str(s3.endpoint, cur.s3.endpoint),
        region: str(s3.region, cur.s3.region) || 'us-east-1',
        bucket: str(s3.bucket, cur.s3.bucket),
        prefix: str(s3.prefix, cur.s3.prefix),
        accessKeyId: str(s3.accessKeyId, cur.s3.accessKeyId),
        // empty = keep the saved one
        secretAccessKey: str(s3.secretAccessKey, '') || cur.s3.secretAccessKey,
      },
      passphrase: typeof b.passphrase === 'string' && b.passphrase ? b.passphrase : (b as { clearPassphrase?: boolean }).clearPassphrase ? '' : cur.passphrase,
      keep: Number.isInteger(b.keep) && b.keep! >= 1 && b.keep! <= 365 ? b.keep! : cur.keep,
    }
  }
  route('GET', '/api/offsite', (_req, res) => json(res, 200, offsiteView()))
  route('PUT', '/api/offsite', async (req, res) => {
    store.setSetting('offsite', offsiteFrom(await readJson<Partial<OffsiteSettings>>(req)))
    json(res, 200, offsiteView())
  })
  route('POST', '/api/offsite/test', async (req, res) => {
    try {
      await testOffsite(offsiteFrom(await readJson<Partial<OffsiteSettings>>(req)))
      json(res, 200, { ok: true })
    } catch (err) {
      json(res, 200, { ok: false, error: (err as Error).message })
    }
  })
  route('POST', '/api/offsite/run', async (_req, res) => {
    const latest = listBackups(config)[0]
    if (!latest) throw new HttpError(400, 'There’s no backup yet – make one first.')
    json(res, 200, await copyOffsite(store, path.join(config.backupDir, latest), store.blobDir))
  })

  // --- reading progress with KOReader (koreader.ts): its settings; KOReader itself asks at /koreader
  route('GET', '/api/koreader', (_req, res) => json(res, 200, koreader.view()))
  route('POST', '/api/koreader', (_req, res) => json(res, 200, koreader.setUp()))
  route('DELETE', '/api/koreader', (_req, res) => json(res, 200, koreader.turnOff()))
  route('PUT', '/api/koreader/catalog', async (req, res) => json(res, 200, koreader.setCatalog((await readJson<{ on?: unknown }>(req)).on === true)))
  route('PUT', '/api/koreader/book', async (req, res) => {
    const b = await readJson<{ id?: unknown; book?: unknown } | null>(req)
    if (typeof b?.id !== 'string' || (b.book !== null && typeof b.book !== 'string')) throw new HttpError(400, 'Which book?')
    json(res, 200, await koreader.link(b.id, b.book))
  })

  // --- your own newspaper, from news feeds (newspaper.ts)
  const paper = (res: http.ServerResponse, pid?: string, status = 200, extra: Record<string, unknown> = {}) => json(res, status, { ...paperView(store, sync, pid), ...extra })
  route('POST', '/api/newspaper/papers', async (req, res) => {
    const { name } = await readJson<{ name?: unknown }>(req)
    paper(res, createPaper(store, name), 201)
  })
  route('DELETE', '/api/newspaper/papers/([a-z0-9]+)', (_req, res, [pid]) => {
    removePaper(store, pid)
    paper(res)
  })
  route('GET', '/api/newspaper(?:/papers/([a-z0-9]+))?', (_req, res, [pid]) => paper(res, pid))
  route('PUT', '/api/newspaper(?:/papers/([a-z0-9]+))?', async (req, res, [pid]) => {
    savePaper(store, await readJson(req), pid)
    paper(res, pid)
  })
  route('POST', '/api/newspaper(?:/papers/([a-z0-9]+))?/feeds', async (req, res, [pid]) => {
    const b = await readJson<{ url?: unknown; opml?: unknown }>(req)
    if (typeof b.opml === 'string') {
      const r = await addOpml(store, b.opml, pid)
      return paper(res, pid, 201, r)
    }
    if (typeof b.url !== 'string' || !b.url.trim()) throw new HttpError(400, 'Enter the address of a website or a feed.')
    await addFeed(store, b.url, pid)
    paper(res, pid, 201, { added: 1 })
  })
  route('PUT', '/api/newspaper(?:/papers/([a-z0-9]+))?/feeds/([a-z0-9]{8,64})', async (req, res, [pid, id]) => {
    changeFeed(store, id, await readJson(req), pid)
    paper(res, pid)
  })
  route('DELETE', '/api/newspaper(?:/papers/([a-z0-9]+))?/feeds/([a-z0-9]{8,64})', (_req, res, [pid, id]) => {
    removeFeed(store, id, pid)
    paper(res, pid)
  })
  // (a page to read later: the browser clipper, the iPhone's share sheet and Import send it)
  route('POST', '/api/newspaper/pages', async (req, res) => json(res, 201, await savePage(store, await readJson(req))))
  route('DELETE', '/api/newspaper(?:/papers/([a-z0-9]+))?/pages/([a-z0-9]{8,64})', (_req, res, [pid, id]) => {
    removePage(store, id)
    paper(res, pid)
  })
  route('POST', '/api/newspaper(?:/papers/([a-z0-9]+))?/run', (req, res, [pid]) => {
    const { name } = paperView(store, sync, pid)
    if (!hasSources(store, pid)) throw new HttpError(400, 'Add a news feed or save a web page first.')
    json(res, 201, { job: jobs.submit({ ...paperJob(pid), title: name, device: deviceName(req) }) })
  })

  // --- skills: the notes AI apps follow (mcpSkills.ts), and adding some from GitHub (skillImport.ts)
  const skillLog = new SkillLog(store)
  skillLog.begin()
  const mySkills = () => skillsFor(sync, ownView(sync))
  /** not needed for this long: Settings offers to archive it */
  const SKILL_UNUSED_MS = 60 * 86_400_000
  const ideaView = (i: SkillIdea) => {
    const of = i.replaces ? sync.noteMeta().get(i.replaces.id) : null
    return { id: i.id, ...(i.memory ? { memory: true } : {}), name: i.name, when: i.when, steps: i.steps, why: i.why, by: i.by, at: i.at, replaces: i.replaces ? { id: i.replaces.id, title: of?.title || i.name } : null }
  }
  route('GET', '/api/skills', (_req, res) => {
    const uses = skillLog.uses()
    const list = likeliest(mySkills(), [], uses)
    json(res, 200, {
      skills: list.map((s) => ({ id: s.note.id, title: s.note.title, summary: s.summary, used: uses[s.note.id] ?? null, madeBy: skillLog.madeBy(s.note.id), unused: Date.now() - skillLog.lastNeeded(s.note) > SKILL_UNUSED_MS })),
      ideas: listIdeas(store, sync).map(ideaView),
      announced: announced(list),
      auto: skillLog.auto,
    })
  })
  route('PUT', '/api/skills/auto', async (req, res) => {
    const b = await readJson<{ on?: unknown } | null>(req)
    if (typeof b?.on !== 'boolean') throw new HttpError(400, 'On or off?')
    skillLog.auto = b.on
    json(res, 200, { auto: skillLog.auto })
  })
  // what an AI suggested (skillIdeas.ts): read it, then add it or not
  const GONE = 'This suggestion isn’t there any more: it was decided, a newer one took its place, or its folder is locked.'
  route('GET', '/api/skills/ideas/([a-z0-9]{6,64})', (_req, res, [id]) => {
    const idea = listIdeas(store, sync).find((i) => i.id === id)
    if (!idea) throw new HttpError(404, GONE)
    json(res, 200, ideaView(idea))
  })
  route('POST', '/api/skills/ideas/([a-z0-9]{6,64})', async (req, res, [id]) => {
    const b = await readJson<{ add?: unknown } | null>(req)
    if (typeof b?.add !== 'boolean') throw new HttpError(400, 'Add it or not?')
    // (taken first: a second tap can't add it twice)
    const idea = listIdeas(store, sync).some((i) => i.id === id) ? takeIdea(store, id) : null
    if (!idea) throw new HttpError(404, GONE)
    let added: { id: string; title: string } | null = null
    if (b.add) {
      try {
        added = idea.memory ? await acceptMemory({ store, sync }, idea) : await acceptIdea({ store, sync, log: skillLog }, idea, mySkills())
      } catch (e) {
        putBack(store, idea)
        throw e
      }
      await refreshMeta({ sync }, added.id, true)
    }
    await settleLine(sync, idea, { added })
    json(res, 200, { noteId: added?.id ?? null })
  })
  route('POST', '/api/skills/look', async (req, res) => {
    const b = await readJson<{ url?: unknown } | null>(req)
    if (typeof b?.url !== 'string' || !b.url.trim()) throw new HttpError(400, 'Enter the address of a GitHub repository.')
    const found = await lookForSkills(b.url)
    json(res, 200, { ...found, skills: found.skills.map(({ text: _, files, ...s }) => ({ ...s, files: files.length })) })
  })
  route('POST', '/api/skills/read', async (req, res) => {
    const b = await readJson<{ key?: unknown; path?: unknown } | null>(req)
    json(res, 200, { text: foundSkill(String(b?.key ?? ''), String(b?.path ?? '')).skill.text })
  })
  route('POST', '/api/skills/add', async (req, res) => {
    const b = await readJson<{ key?: unknown; path?: unknown } | null>(req)
    json(res, 201, { noteId: await addSkill(sync, String(b?.key ?? ''), String(b?.path ?? ''), mySkills().map((s) => s.note)) })
  })

  // --- the file library (fileLibrary.ts): a big folder on the server, searched and opened where it is
  const files = () => {
    if (!library) throw new HttpError(404, 'not found')
    return library
  }
  route('GET', '/api/library', (_req, res) => json(res, 200, files().view()))
  route('POST', '/api/library', async (req, res) => {
    const b = await readJson<{ action?: string } | null>(req)
    if (b?.action === 'pause' || b?.action === 'resume') files().setPaused(b.action === 'pause')
    else if (b?.action === 'scan') void files().scan(true)
    else throw new HttpError(400, 'pause, resume or scan')
    json(res, 200, files().view())
  })
  route('GET', '/api/library/search', async (_req, res, _p, url) => {
    // (typed on since: the app has dropped this one)
    const gone = new AbortController()
    res.on('close', () => gone.abort())
    const get = (k: string) => url.searchParams.get(k)?.slice(0, 300) || undefined
    json(res, 200, await files().search({ q: get('q'), folder: get('folder'), work: get('work'), year: Number(get('year')) || null, offset: Math.max(0, Math.floor(Number(get('offset'))) || 0) }, gone.signal))
  })
  route('GET', '/api/library/file/(\\d{1,15})', async (_req, res, [id]) => {
    const { handle, size } = await files().open(Number(id))
    res.writeHead(200, {
      'Content-Type': 'application/octet-stream',
      'Content-Length': size,
      'Content-Disposition': 'attachment',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    })
    // (no more than was said, if it's growing; cut off on an error, so the app doesn't take half a file for a whole one)
    if (!size) return void (await handle.close(), res.end())
    await pipeline(handle.createReadStream({ start: 0, end: size - 1 }), res).catch(() => res.destroy())
  })

  // --- your Calibre library (calibre.ts): Import browses it and takes books from it
  const calibre = () => {
    const s = calibreSettings(store)
    if (!s) throw new HttpError(404, 'No Calibre library is connected. Add it in Settings › Sharing & backups.')
    return s
  }
  /** a link in the catalogue, by its path */
  const calibrePath = (url: URL) => {
    const p = url.searchParams.get('path') ?? ''
    if (!/^\/(?![/\\])/.test(p)) throw new HttpError(400, 'Which page of the catalogue?')
    return p
  }
  route('GET', '/api/calibre', (_req, res) => json(res, 200, calibreView(store)))
  route('PUT', '/api/calibre', async (req, res) => json(res, 200, await saveCalibre(store, await readJson(req))))
  route('DELETE', '/api/calibre', (_req, res) => {
    forgetCalibre(store)
    json(res, 200, calibreView(store))
  })
  route('GET', '/api/calibre/page', async (_req, res, _p, url) => {
    const q = url.searchParams.get('q')?.trim().slice(0, 300)
    json(res, 200, q ? await calibreSearch(calibre(), q) : await calibrePage(calibre(), url.searchParams.has('path') ? calibrePath(url) : null))
  })
  route('GET', '/api/calibre/cover', async (_req, res, _p, url) => {
    const { data, type } = await calibreCover(calibre(), calibrePath(url))
    res.writeHead(200, { 'Content-Type': type, 'Content-Length': data.length, 'Cache-Control': 'private, max-age=3600', 'X-Content-Type-Options': 'nosniff' })
    res.end(data)
  })
  route('GET', '/api/calibre/book', async (_req, res, _p, url) => {
    // (stopped when the app goes away, or it takes far too long)
    const gone = new AbortController()
    res.on('close', () => gone.abort())
    const { body, size } = await calibreBook(calibre(), calibrePath(url), config.maxUploadBytes, AbortSignal.any([gone.signal, AbortSignal.timeout(15 * 60_000)]))
    res.writeHead(200, {
      'Content-Type': 'application/octet-stream',
      ...(size ? { 'Content-Length': size } : {}),
      'Content-Disposition': 'attachment',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    })
    // cut off on an error, so the app doesn't take half a book for a whole one
    await pipeline(body, res).catch(() => res.destroy())
  })

  /** The notes in a backup, and whether each has changed since. */
  route('GET', `/api/backups/${BACKUP}/notes`, (_req, res, [name]) => {
    if (!listBackups(config).includes(name)) throw new HttpError(404, 'backup not found')
    json(res, 200, { notes: backupNotes(config, sync, name) })
  })
  /** Restore some notes ({ noteIds }) or everything ({ all: true }) from a backup. */
  route('POST', `/api/backups/${BACKUP}/restore`, async (req, res, [name]) => {
    if (!listBackups(config).includes(name)) throw new HttpError(404, 'backup not found')
    const body = await readJson<{ noteIds?: string[]; all?: boolean }>(req)
    const ids = body.all ? null : (body.noteIds ?? []).filter((id) => /^[a-z0-9]{8,64}$/.test(id))
    if (ids && !ids.length) throw new HttpError(400, 'Choose notes to restore')
    json(res, 200, await restoreFromBackup(config, store, sync, name, ids))
  })

  /** Everything as a zip of Markdown files with their pictures, files and drawings. */
  route('GET', '/api/export', (_req, res) => {
    const { zip } = exportZip(store, sync)
    const day = isoDate(new Date())
    res.writeHead(200, {
      'Content-Type': 'application/zip',
      'Content-Length': zip.length,
      'Content-Disposition': `attachment; filename="Nodaro ${day}.zip"`,
      'Cache-Control': 'no-store',
    })
    res.end(zip)
  })

  /** The folders, for pickers outside the app (the clipper extension): never a password-protected one, or one in the archive. */
  route('GET', '/api/folders', (_req, res) => {
    const ws = sync.getDoc(WORKSPACE_DOC)
    const all = ws ? listFolders(ws).filter((f) => !f.trashedAt) : []
    const rules = folderRules(all)
    const folders = all.filter((f) => !rules.get(f.id)?.lockedBy && !rules.get(f.id)?.archivedBy).map((f) => ({ id: f.id, name: f.name, parentId: f.parentId, order: f.order }))
    json(res, 200, { folders })
  })

  /** Import a Markdown file, or a zip of them (with folders, pictures and files). */
  route('POST', '/api/import', async (req, res, _p, url) => {
    const data = await readBody(req, config.maxUploadBytes)
    const name = decodeURIComponent((req.headers['x-file-name'] as string | undefined) ?? 'Imported.md')
    const folderId = url.searchParams.get('folderId')
    if (folderId && !/^[a-z0-9]{8,64}$/.test(folderId)) throw new HttpError(400, 'bad folder')
    let files
    try {
      files = unpack(name, data)
    } catch {
      throw new HttpError(400, 'That zip couldn’t be read.')
    }
    json(res, 200, await importNotes(config, store, ai, sync, files, folderId))
  })

  // --- Version history ------------------------------------------------------
  // every to-do of yours in every note: ?state=open|done|all, scoped like search (the ones for AI are in /api/ai-queue)
  route('GET', '/api/tasks', (_req, res, _p, url) => {
    const state = url.searchParams.get('state') ?? 'open'
    const list = tasks.list(noteFilter(sync, { ...scopeFromQuery(url.searchParams), folders: null }), state === 'all' ? {} : { done: state === 'done' })
    json(res, 200, { tasks: list.filter((t) => !t.ai && !t.go) })
  })
  // every to-do handed to AI, across the notes: a question for you, being worked on, queued, waiting, finished lately
  route('GET', '/api/ai-queue', (_req, res, _p, url) => {
    const allowed = noteFilter(sync, { ...scopeFromQuery(url.searchParams), folders: null })
    // can an AI pick up what's in this note? (your own AI: any but locked ones; without any AI app connected, only a lock is told)
    const views = agentKeys.list().map((k) => viewFor(sync, k))
    const open = unlockedFilter(sync)
    const reach = (noteId: string, yourAi: boolean) => {
      const n = sync.noteMeta().get(noteId)
      return Boolean(n && open(noteId) && (yourAi || !views.length || views.some((v) => v.canRead(n))))
    }
    const items = aiQueue(sync, allowed, { visible: unlockedFilter(sync, scopeFromQuery(url.searchParams).unlocked), reach })
    const token = String(_req.headers['x-terminal-unlock'] ?? '')
    if (token && isSecure(_req) && terminal.stillUnlocked(token, callers.get(_req))) {
      void review.refreshPushes(items).catch(() => {})
    }
    // (a model its automation doesn't have, or no longer: it runs on Auto)
    const offered = new Map<string, ReturnType<Automations['modelsForNote']>>()
    for (const i of items) {
      if (!i.model) continue
      const o = offered.get(i.noteId) ?? automations.modelsForNote(i.noteId)
      offered.set(i.noteId, o)
      if (!(o.claude && readAiModel(i.model)) && !o.models.some((m) => m.id === i.model)) i.model = null
    }
    const stillOpen = new Set(items.filter((i) => ['queued', 'waiting', 'question', 'working'].includes(i.state)).map((i) => i.aiId))
    const autos = automations.list().filter((a) => a.enabled && a.onReady)
    // per workspace project, for its Jobs tab: which of these to-dos are its, and its runs
    const projectJobs = projects.list().map((p) => {
      const j = automations.jobsOf(p.id)
      return { id: p.id, name: p.name, ...j, notes: j.notes.filter(allowed), next: j.next.filter((r) => allowed(r.split(':')[0])) }
    })
    // in a For AI list but not handed over yet: not in Tasks › To do, so the AI tab lists them
    const mine = tasks.list(allowed, { done: false })
    // …nor those that wait for your go-ahead before an AI does them
    const goAhead = mine.flatMap(({ noteId, title, folder, go }) => (go ? [{ noteId, title, folder, aiId: go.id, text: itemLabel(go.text) }] : []))
    const notHanded = mine.filter((t) => t.ai === 'list' && !t.go).map(({ noteId, title, folder, i, text }) => ({ noteId, title, folder, i, text }))
    json(res, 200, { items, notHanded, goAhead, pausedAll: pauseAllOf(store), planQuestions: automations.planQuestions(allowed, stillOpen), automations: { onReady: autos.map((a) => a.name), running: autos.filter((a) => a.running).map((a) => a.name) }, projects: projectJobs })
  })
  // where a to-do is now (a link to it names the note it was in; it may have been moved or put away since)
  route('GET', '/api/items/where', (_req, res, _p, url) => {
    // or the to-do a result note was written for (one from before results linked to the to-do itself)
    const result = url.searchParams.get('result')
    const index = ItemIndex.get(sync)
    const aiId = result ? index.resultOf(result) : (url.searchParams.get('aiId') ?? '')
    if (result && !aiId) return json(res, 200, { noteId: null })
    if (!aiId || !/^[a-z0-9]{6,64}$/.test(aiId)) throw new HttpError(400, 'aiId is needed')
    // in any note: also a locked folder's or one left out of search. Only the note's id is told, and opening it asks for the password
    const hint = url.searchParams.get('note') ?? undefined
    const found = index.find(aiId, () => true, hint)
    const binned = !found && Boolean(index.find(aiId, () => true, hint, true))
    json(res, 200, { noteId: found?.noteId ?? null, ...(result ? { aiId } : {}), ...(binned ? { binned } : {}) })
  })
  // the to-dos that links on screen point at ("noteId:aiId"), as they are now: their text, and whether they're done.
  // Nothing about one in a folder that's locked on the asking device (the link keeps the text it was saved with)
  route('POST', '/api/items/now', async (req, res) => {
    const b = await readJson<{ refs?: unknown; unlocked?: unknown }>(req)
    const refs = (Array.isArray(b.refs) ? b.refs : []).map(String).filter((r) => ITEM_REF.test(r)).slice(0, 300)
    const allowed = unlockedFilter(sync, scopeFromInput({ unlocked: b.unlocked }).unlocked)
    const index = ItemIndex.get(sync)
    const items: Record<string, { noteId: string; label: string; done: boolean }> = {}
    for (const ref of refs) {
      const [noteId, aiId] = ref.split(':')
      const f = index.find(aiId, allowed, noteId)
      if (f) items[ref] = { noteId: f.noteId, label: itemLabel(f.text), done: f.done }
    }
    json(res, 200, { items })
  })
  // to-dos by their words, for the [[ picker
  route('POST', '/api/items/search', async (req, res) => {
    const b = await readJson<{ q?: unknown; unlocked?: unknown }>(req)
    const allowed = noteFilter(sync, { unlocked: scopeFromInput({ unlocked: b.unlocked }).unlocked })
    const found = ItemIndex.get(sync).search(String(b.q ?? '').slice(0, 200), allowed)
    json(res, 200, { items: found.map((f) => ({ ...f, label: itemLabel(f.text) })) })
  })
  // …and the id of the one picked, given one when it has none yet
  route('POST', '/api/items/id', async (req, res) => {
    const b = await readJson<{ noteId?: unknown; i?: unknown; text?: unknown; unlocked?: unknown }>(req)
    const noteId = String(b.noteId ?? '')
    const meta = sync.noteMeta().get(noteId)
    if (!meta || !unlockedFilter(sync, scopeFromInput({ unlocked: b.unlocked }).unlocked)(noteId)) throw new HttpError(404, 'No such note.')
    const ws = sync.getDoc(WORKSPACE_DOC)
    if (ws && noteReadOnly(meta, folderRules(listFolders(ws))).readOnly) throw new HttpError(403, 'That note is read only.')
    const aiId = await giveItemId(sync, noteId, Number(b.i), String(b.text ?? ''))
    if (!aiId) throw new HttpError(409, 'That to-do has changed.')
    json(res, 200, { aiId })
  })
  // done what an AI to-do left for you (👉 For you): its flag goes; the line stays, as a record
  route('POST', '/api/ai-queue/handled', async (req, res, _p, url) => {
    const b = await readJson<{ noteId?: string; aiId?: string }>(req)
    if (!b.noteId || !/^[a-z0-9]{6,64}$/.test(b.noteId) || !b.aiId || !/^[a-z0-9]{6,64}$/.test(b.aiId)) throw new HttpError(400, 'noteId and aiId are needed')
    const meta = sync.noteMeta().get(b.noteId)
    if (!meta || !noteFilter(sync, { ...scopeFromQuery(url.searchParams), folders: null })(b.noteId)) throw new HttpError(404, 'No such note.')
    const ws = sync.getDoc(WORKSPACE_DOC)
    if (ws && noteReadOnly(meta, folderRules(listFolders(ws))).readOnly) throw new HttpError(403, 'That note is read only.')
    await changeTask({ store, sync }, b.noteId, b.aiId, (t) => setAiAttrs(t.el, { needs: null, later: null, laterWhy: null })).catch(() => {
      throw new HttpError(409, 'That to-do is gone.')
    })
    json(res, 200, { ok: true })
  })
  // what's over to you (a question, or a 👉 For you), saved for later with a reason of your own – or brought back
  route('POST', '/api/ai-queue/later', async (req, res, _p, url) => {
    const b = await readJson<{ noteId?: string; aiId?: string; later?: unknown; why?: unknown }>(req)
    if (typeof b.later !== 'boolean') throw new HttpError(400, 'later is true or false')
    queueNote(url, b.noteId, b.aiId)
    const why = typeof b.why === 'string' ? b.why.replace(/\s+/g, ' ').trim().slice(0, MAX_LATER_WHY) : ''
    const ok = await changeTask({ store, sync }, b.noteId!, b.aiId!, (t) => {
      if (b.later && !canSaveForLater(t.status, t.needs)) return false
      setAiAttrs(t.el, { later: b.later ? Date.now() : null, laterWhy: b.later && why ? why : null })
      return true
    }).catch(() => {
      throw new HttpError(409, 'That to-do is gone.')
    })
    if (!ok) throw new HttpError(409, 'Nothing there is waiting on you any more.')
    json(res, 200, { ok: true })
  })
  // up or down the queue: a to-do Ready for AI made force, high, normal or low priority (the ⋯ menu in Jobs and Tasks › AI)
  route('POST', '/api/ai-queue/priority', async (req, res, _p, url) => {
    const b = await readJson<{ noteId?: string; aiId?: string; priority?: string | null }>(req)
    if (!b.noteId || !/^[a-z0-9]{6,64}$/.test(b.noteId) || !b.aiId || !/^[a-z0-9]{6,64}$/.test(b.aiId)) throw new HttpError(400, 'noteId and aiId are needed')
    if (b.priority != null && !['force', 'high', 'low'].includes(b.priority)) throw new HttpError(400, 'priority is force, high, low or null')
    const meta = sync.noteMeta().get(b.noteId)
    if (!meta || !noteFilter(sync, { ...scopeFromQuery(url.searchParams), folders: null })(b.noteId)) throw new HttpError(404, 'No such note.')
    const ws = sync.getDoc(WORKSPACE_DOC)
    if (ws && noteReadOnly(meta, folderRules(listFolders(ws))).readOnly) throw new HttpError(403, 'That note is read only.')
    await changeTask({ store, sync }, b.noteId, b.aiId, (t) => (b.priority ? t.el.setAttribute(AI_ATTRS.priority, b.priority) : t.el.removeAttribute(AI_ATTRS.priority))).catch(() => {
      throw new HttpError(409, 'That to-do is gone.')
    })
    json(res, 200, { ok: true })
  })
  // a to-do in the Jobs tab writable by this caller: its note (else 400 / 404 / 403)
  const queueNote = (url: URL, noteId: unknown, aiId: unknown) => {
    if (typeof noteId !== 'string' || !/^[a-z0-9]{6,64}$/.test(noteId) || typeof aiId !== 'string' || !/^[a-z0-9]{6,64}$/.test(aiId)) throw new HttpError(400, 'noteId and aiId are needed')
    const meta = sync.noteMeta().get(noteId)
    if (!meta || !noteFilter(sync, { ...scopeFromQuery(url.searchParams), folders: null })(noteId)) throw new HttpError(404, 'No such note.')
    const ws = sync.getDoc(WORKSPACE_DOC)
    if (ws && noteReadOnly(meta, folderRules(listFolders(ws))).readOnly) throw new HttpError(403, 'That note is read only.')
    return meta
  }
  // a pause point before a to-do Ready for AI (the Jobs tab): runs stop before it; off (continue) starts the next run now
  route('POST', '/api/ai-queue/pause', async (req, res, _p, url) => {
    const b = await readJson<{ noteId?: string; aiId?: string; pause?: boolean }>(req)
    queueNote(url, b.noteId, b.aiId)
    await changeTask({ store, sync }, b.noteId!, b.aiId!, (t) => (b.pause ? t.el.setAttribute(AI_ATTRS.pause, true as unknown as string) : t.el.removeAttribute(AI_ATTRS.pause))).catch(() => {
      throw new HttpError(409, 'That to-do is gone.')
    })
    // only starts what's due anyway (like Start now's check): no unlock needed
    if (!b.pause) void automations.tick().catch(() => {})
    json(res, 200, { ok: true })
  })
  // every to-do for AI, paused or going on again (aiPauseAll.ts); only starts what would start by itself: no unlock
  route('POST', '/api/ai-queue/pause-all', async (req, res) => {
    const b = await readJson<{ paused?: boolean }>(req)
    automations.pauseAll(Boolean(b.paused))
    if (!b.paused) {
      yourAi?.queueWaiting()
      void automations.tick().catch(() => {})
    }
    json(res, 200, { ok: true })
  })
  // one to-do let through while all are paused ("Run during the pause"), or held with the rest again
  route('POST', '/api/ai-queue/through', async (req, res, _p, url) => {
    const b = await readJson<{ noteId?: string; aiId?: string; through?: boolean }>(req)
    queueNote(url, b.noteId, b.aiId)
    const doc = sync.getDoc(noteDocName(b.noteId!))
    const task = doc && findAiTasks(doc).find((t) => t.id === b.aiId)
    if (!task) throw new HttpError(409, 'That to-do is gone.')
    if (task.for === YOUR_AI) {
      setLetThrough(store, b.aiId!, Boolean(b.through))
      if (b.through) yourAi?.queueWaiting()
    } else {
      automations.letThrough(b.noteId!, b.aiId!, Boolean(b.through))
      if (b.through) void automations.tick().catch(() => {})
    }
    json(res, 200, { ok: true })
  })
  // what holds other to-dos up, settled from the list ("Held up by you"). The one holding them up: 'tick' it, 'hand' it to AI,
  // or 'skip' it (nothing waits for it any more). A waiting one: 'start' (it no longer waits for anything).
  // 'done': you mark an AI to-do done yourself, whatever it was doing (a question you won't answer, say)
  route('POST', '/api/ai-queue/unblock', async (req, res, _p, url) => {
    const b = await readJson<{ noteId?: string; aiId?: string; how?: string }>(req)
    if (!['tick', 'hand', 'skip', 'start', 'done'].includes(b.how ?? '')) throw new HttpError(400, 'how is tick, hand, skip, start or done')
    const { noteId, aiId, how } = b as { noteId: string; aiId: string; how: string }
    const gone = () => new HttpError(409, 'that to-do has changed')
    const seen = unlockedFilter(sync, scopeFromQuery(url.searchParams).unlocked)
    const ws = sync.getDoc(WORKSPACE_DOC)
    const rules = ws ? folderRules(listFolders(ws)) : null
    // (also in a folder left out of search: you got to it by what waits for it)
    const writable = (note: string) => {
      const meta = sync.noteMeta().get(note)
      return Boolean(meta && !meta.trashedAt && seen(note) && !(rules && noteReadOnly(meta, rules).readOnly))
    }
    const change = async (note: string, id: string, fn: (t: ReturnType<typeof taskNodes>[number], doc: Y.Doc) => boolean) => {
      let ok = false
      await sync.change(noteDocName(note), (doc) => {
        const t = taskNodes(doc).find((x) => x.id === id)
        ok = Boolean(t && fn(t, doc))
      })
      forgetNote(sync, note)
      return ok
    }
    // nothing waits for it any more: its links go from the open to-dos in the notes you can see and change
    const skip = async (ref: string) => {
      const graph = TaskGraph.build(sync)
      let freed = 0
      const open = graph.dependents(ref).filter((d) => !d.done)
      // going in a circle: only the links that close it go, not those of what rightly comes after it
      const at = graph.get(ref)
      const circle = at && at.status !== null && at.status !== 'question' && at.status !== 'dropped' ? open.filter((d) => graph.waitsOn(ref, d.ref)) : []
      for (const d of circle.length ? circle : open) {
        if (!writable(d.noteId)) continue
        const did = await change(d.noteId, d.id, (t) => {
          const left = t.after.filter((r) => graph.get(fullRef(r, d.noteId))?.ref !== ref)
          if (left.length === t.after.length) return false
          setAiAttrs(t.el, { after: left.join(' ') || null })
          return true
        })
        if (did) freed++
      }
      return freed
    }
    if (!/^[a-z0-9]{6,64}$/.test(String(noteId)) || !/^[a-z0-9]{6,64}$/.test(String(aiId))) throw new HttpError(400, 'noteId and aiId are needed')
    if (how === 'skip') {
      // (it may be in a locked note: only the ones waiting for it change)
      if (!(await skip(`${noteId}:${aiId}`))) throw gone()
    } else {
      if (!seen(noteId)) throw new HttpError(404, 'no such note')
      if (!writable(noteId)) throw new HttpError(403, 'that note is read only')
      // a repeating one goes to its next date instead of being ticked, and is open again: done this once is enough for what waits
      const doc = how === 'tick' || how === 'done' ? sync.getDoc(noteDocName(noteId)) : null
      const now = doc ? taskNodes(doc).find((x) => x.id === aiId) : undefined
      const repeats = Boolean(now && !now.done && (how === 'done' || now.status === null || now.status === 'dropped') && repeatingDue(now.el))
      // ('done' is said of any to-do, also one nothing waits for)
      if (repeats && !(await skip(`${noteId}:${aiId}`)) && how === 'tick') throw new HttpError(409, 'what waits for it is in a note that can’t be changed')
      const ok = await change(noteId, aiId, (t, doc) => {
        if (how === 'done') {
          // (ticked by hand, a question still asks: only its tick is settled then)
          if (t.status === 'done') setAiAttrs(t.el, { needs: null, later: null, laterWhy: null })
          else if (t.status !== null) setAiAttrs(t.el, doneByYou())
          const due = t.done ? null : repeatingDue(t.el)
          if (due) {
            // on to its next date, open again and no longer AI's
            completeDue(doc, due)
            setAiAttrs(t.el, { status: null, by: null, at: null })
          } else t.el.setAttribute('checked', true as unknown as string)
          return true
        }
        if (t.done) return how !== 'start'
        if (how === 'start') {
          setAiAttrs(t.el, { after: null })
          return true
        }
        // an AI has it by now, or asks something: not to be ticked or handed over from here
        if (t.status !== null && t.status !== 'dropped') return false
        if (how === 'hand') {
          setAiAttrs(t.el, { status: 'ready', at: Date.now(), lease: null, key: null, note: null, ask: null, needs: null })
          return true
        }
        const due = repeatingDue(t.el)
        if (due) completeDue(doc, due)
        else t.el.setAttribute('checked', true as unknown as string)
        return true
      })
      if (!ok) throw gone()
    }
    // only starts what's due anyway, as with Continue above
    void automations.tick().catch(() => {})
    json(res, 200, { ok: true })
  })
  // a to-do dragged to another place in the Jobs tab's Up next: refs as shown ("noteId:aiId"), the moved one, its new index
  route('POST', '/api/ai-queue/reorder', async (req, res, _p, url) => {
    const b = await readJson<{ refs?: string[]; ref?: string; to?: number }>(req)
    if (!Array.isArray(b.refs) || b.refs.length > 500 || typeof b.ref !== 'string' || !b.refs.includes(b.ref) || typeof b.to !== 'number') throw new HttpError(400, 'refs, ref and to are needed')
    const allowed = noteFilter(sync, { ...scopeFromQuery(url.searchParams), folders: null })
    // each one as it is now (one that's gone or hidden is left out)
    const list = b.refs.flatMap((ref) => {
      const [noteId, aiId] = String(ref).split(':')
      if (!noteId || !aiId || !allowed(noteId)) return []
      const doc = sync.getDoc(noteDocName(noteId))
      const t = doc ? findAiTasks(doc).find((x) => x.id === aiId) : undefined
      return t ? [{ ref: `${noteId}:${aiId}`, priority: t.priority, order: t.order, at: t.at }] : []
    })
    if (!list.some((t) => t.ref === b.ref)) throw new HttpError(409, 'That to-do is gone.')
    const writes = reorderQueue(list, b.ref, Math.round(b.to))
    for (const [ref, w] of writes) {
      const [noteId, aiId] = ref.split(':')
      queueNote(url, noteId, aiId)
      await changeTask({ store, sync }, noteId, aiId, (t) => {
        if (w.priority) t.el.setAttribute(AI_ATTRS.priority, w.priority)
        else t.el.removeAttribute(AI_ATTRS.priority)
        t.el.setAttribute(AI_ATTRS.order, w.order as unknown as string)
      }).catch(() => {})
    }
    // the priority it took on from its new neighbours, to say so
    json(res, 200, { ok: true, wrote: writes.size, priority: writes.get(b.ref)?.priority ?? null })
  })
  route('POST', '/api/tasks/done', async (req, res) => {
    const b = await readJson<{ noteId?: string; i?: number; text?: string; done?: boolean }>(req)
    if (!b.noteId || !/^[a-z0-9]{8,64}$/.test(b.noteId) || typeof b.i !== 'number' || typeof b.text !== 'string') throw new HttpError(400, 'noteId, i and text are needed')
    const ok = await tasks.setDone(b.noteId, b.i, b.text, b.done !== false)
    if (!ok) throw new HttpError(409, 'That to-do has changed – refresh and try again.')
    json(res, 200, { ok })
  })

  // a project's board: the to-dos of one note (?note=) or of folders (?folders=; without either, of every note) as cards in columns; &links=1: with what each comes after; &related=: only those related to one to-do (or made from a note), wherever they are
  route('GET', '/api/board', (_req, res, _p, url) => {
    const note = url.searchParams.get('note')
    if (note !== null && !/^[a-z0-9]{8,64}$/.test(note)) throw new HttpError(400, 'No such note.')
    const scope = scopeFromQuery(url.searchParams)
    const related = url.searchParams.get('related')
    if (related !== null) {
      if (!/^[a-z0-9]{8,64}(:[a-z0-9]{6,64})?$/.test(related)) throw new HttpError(400, 'No such to-do.')
      const open = unlockedFilter(sync, scope.unlocked)
      return json(res, 200, tasks.board(open, open, true, related))
    }
    json(res, 200, tasks.board(noteFilter(sync, { ...scope, ...(note ? { notes: [note] } : {}) }), unlockedFilter(sync, scope.unlocked), url.searchParams.get('links') === '1'))
  })
  // how many to-dos came from each to-do of a note, for the button that shows them
  route('GET', '/api/related-todos', (_req, res, _p, url) => {
    const note = url.searchParams.get('note') ?? ''
    const open = unlockedFilter(sync, scopeFromQuery(url.searchParams).unlocked)
    if (!/^[a-z0-9]{8,64}$/.test(note) || !open(note)) throw new HttpError(404, 'No such note.')
    json(res, 200, tasks.related(note, open))
  })
  const readOnlyNote = (noteId: string) => {
    const ws = sync.getDoc(WORKSPACE_DOC)
    const meta = sync.noteMeta().get(noteId)
    return Boolean(ws && meta && noteReadOnly(meta, folderRules(listFolders(ws))).readOnly)
  }
  const placeOf = (p: unknown): TaskPlace => {
    const { noteId, i, text } = (p ?? {}) as Partial<TaskPlace>
    if (typeof noteId !== 'string' || !/^[a-z0-9]{8,64}$/.test(noteId) || typeof i !== 'number' || typeof text !== 'string') throw new HttpError(400, 'noteId, i and text are needed')
    if (!sync.noteMeta().get(noteId)) throw new HttpError(404, 'No such note.')
    return { noteId, i, text }
  }
  // the timeline: when a to-do starts and is due (null clears one, left out keeps it)
  route('POST', '/api/board/dates', async (req, res) => {
    const b = await readJson<{ start?: unknown; due?: unknown }>(req)
    const at = placeOf(b)
    if (readOnlyNote(at.noteId)) throw new HttpError(403, 'That note is read only.')
    const day = (v: unknown): string | null | undefined => {
      if (v !== undefined && v !== null && !isDay(v)) throw new HttpError(400, 'A date is YYYY-MM-DD.')
      return v
    }
    const r = await tasks.setDates(at, { start: day(b.start), due: day(b.due) })
    if (r === 'order') throw new HttpError(400, 'It can’t start after it’s due.')
    if (r === 'changed') throw new HttpError(409, 'That to-do has changed – refresh and try again.')
    json(res, 200, { ok: true })
  })
  // …and what it comes after: another to-do (`after`, by its place), or not any more (`remove`, its "noteId:aiId")
  route('POST', '/api/board/after', async (req, res) => {
    const b = await readJson<{ after?: unknown; remove?: unknown }>(req)
    const at = placeOf(b)
    if (readOnlyNote(at.noteId)) throw new HttpError(403, 'That note is read only.')
    const after = b.remove === undefined ? placeOf(b.after) : null
    if (b.remove !== undefined && (typeof b.remove !== 'string' || !/^[a-z0-9]{8,64}:[a-z0-9]{6,64}$/.test(b.remove))) throw new HttpError(400, 'No such to-do.')
    const r = after ? await tasks.linkAfter(at, after, readOnlyNote(after.noteId)) : await tasks.unlinkAfter(at, b.remove as string)
    if (r === 'readonly') throw new HttpError(403, 'The note that one is in is read only.')
    if (r === 'loop') throw new HttpError(409, 'That one already comes after this one, so they would wait for each other.')
    if (r === 'changed') throw new HttpError(409, 'That to-do has changed – refresh and try again.')
    json(res, 200, { ok: true })
  })
  route('POST', '/api/board/move', async (req, res) => {
    const b = await readJson<{ noteId?: string; i?: number; text?: string; column?: string }>(req)
    if (!b.noteId || !/^[a-z0-9]{8,64}$/.test(b.noteId) || typeof b.i !== 'number' || typeof b.text !== 'string' || typeof b.column !== 'string') throw new HttpError(400, 'noteId, i, text and column are needed')
    const note = sync.noteMeta().get(b.noteId)
    if (!note) throw new HttpError(404, 'No such note.')
    // its own columns, or those of a project it's in
    const ws = sync.getDoc(WORKSPACE_DOC)
    if (!isBoardColumn(b.column) && !projectsOf(ws ? listFolders(ws) : [], note.folderId).some((p) => projectColumns(p.project).some((c) => c.id === b.column))) throw new HttpError(400, 'No such column.')
    const r = await tasks.moveCard(b.noteId, b.i, b.text, b.column)
    if (r === 'ai') throw new HttpError(409, 'That to-do is with AI: its column follows how the AI is getting on.')
    if (r === 'changed') throw new HttpError(409, 'That to-do has changed – refresh and try again.')
    json(res, 200, { ok: true })
  })

  // weekly digest: when (day, hour, time zone), on or off, or one now
  route('GET', '/api/digest', (_req, res) => json(res, 200, digestSettings(store)))
  route('PUT', '/api/digest', async (req, res) => {
    const b = await readJson<Partial<DigestSettings>>(req)
    const cur = digestSettings(store)
    const next: DigestSettings = {
      ...cur,
      enabled: typeof b.enabled === 'boolean' ? b.enabled : cur.enabled,
      day: Number.isInteger(b.day) && b.day! >= 0 && b.day! <= 6 ? b.day! : cur.day,
      hour: Number.isInteger(b.hour) && b.hour! >= 0 && b.hour! <= 23 ? b.hour! : cur.hour,
      tzOffset: typeof b.tzOffset === 'number' && Math.abs(b.tzOffset) <= 840 ? b.tzOffset : cur.tzOffset,
    }
    // turning it on (or moving it) doesn't send one for a time already past
    if (next.enabled && (!cur.enabled || next.day !== cur.day || next.hour !== cur.hour || next.tzOffset !== cur.tzOffset)) next.lastRun = Date.now()
    store.setSetting('weeklyDigest', next)
    json(res, 200, next)
  })
  route('POST', '/api/digest/run', async (req, res) => {
    const b = await readJson<{ tzOffset?: number }>(req).catch(() => ({}) as { tzOffset?: number })
    const job = jobs.submit({ kind: 'digest', title: 'Weekly digest', input: { tzOffset: typeof b.tzOffset === 'number' ? b.tzOffset : digestSettings(store).tzOffset }, device: deviceName(req) })
    json(res, 201, { job })
  })

  // calendar feed of due dates: its (secret) address, or a new one
  route('GET', '/api/calendar', (req, res) => json(res, 200, { url: `${linkBase(req)}/calendar/${tasks.feedToken()}.ics` }))
  route('POST', '/api/calendar/reset', (req, res) => json(res, 200, { url: `${linkBase(req)}/calendar/${tasks.feedToken(true)}.ics` }))

  // notes about the same things (by meaning; needs an embedding model)
  route('GET', `/api/notes/${ID}/related`, (_req, res, [id], url) => {
    const meta = sync.noteMeta()
    const allowed = noteFilter(sync, scopeFromQuery(url.searchParams))
    const usable = (n: string) => {
      const m = meta.get(n)
      return Boolean(m && !m.trashedAt && !m.template && !aiSkips(m) && allowed(n))
    }
    const related = (sync.meaning?.related(id, 10) ?? [])
      .filter((h) => usable(h.noteId))
      .slice(0, 5)
      .map((h) => ({ noteId: h.noteId, title: meta.get(h.noteId)!.title, score: Math.round(h.score * 100) / 100, passage: h.passage.replace(/\s+/g, ' ').slice(0, 160) }))
    json(res, 200, { available: Boolean(sync.meaning?.available), related })
  })

  route('GET', `/api/notes/${ID}/versions`, (_req, res, [id]) => {
    json(res, 200, { versions: store.listVersions(noteDocName(id)) })
  })

  /** One version as Markdown (with recognised handwriting and picture text) for the preview. */
  route('GET', `/api/notes/${ID}/versions/([0-9]+)`, (_req, res, [id, vid]) => {
    const doc = loadVersion(store, noteDocName(id), Number(vid))
    if (!doc) throw new HttpError(404, 'version not found')
    json(res, 200, { markdown: noteToMarkdown(doc, { attachmentText: true, attachmentUrl: (a) => `/api/attachments/${a}` }) })
  })

  /** Make the note look like this version again (the current state is kept as a version first). */
  route('POST', `/api/notes/${ID}/versions/([0-9]+)/restore`, async (_req, res, [id, vid]) => {
    const name = noteDocName(id)
    const old = loadVersion(store, name, Number(vid))
    const current = sync.getDoc(name)
    if (!old || !current) throw new HttpError(404, 'version not found')
    snapshotNow(store, name, current, 'Before restoring')
    await sync.change(name, (doc) => restoreNoteContent(doc, old))
    json(res, 200, { ok: true })
  })

  // --- Share links (read-only, public) ---------------------------------------
  /**
   * The address links are given with: the one set in the app (or NODARO_SHARE_URL), else this server's
   * name as the device reached it, on the share port (or this port, when there's no share port).
   */
  const shareBase = (req: http.IncomingMessage) => {
    const set = store.getSetting<string>('shareAddress') || config.shareUrl
    if (set) return set.replace(/\/+$/, '')
    if (!config.sharePort) return origin(req)
    const host = String(req.headers['x-forwarded-host'] ?? req.headers.host ?? 'localhost').replace(/:\d+$/, '')
    return `http://${host}:${config.sharePort}`
  }
  const stopPruning = setupQuizLinks(store)
  route('POST', `/api/notes/${ID}/quiz-links/([A-Za-z0-9_-]{4,64})`, async (req, res, [note, deck]) => {
    const input = await readJson<Parameters<typeof manageQuiz>[4]>(req)
    if (!input || typeof input !== 'object') throw new HttpError(400, 'Invalid request.')
    const response = manageQuiz({ store, sync, shares }, shareBase(req), note, deck, input)
    if (response.error) throw new HttpError(400, response.error)
    json(res, 200, response)
  })
  // a folder's package, to download (its own copy: see packageLinks.ts)
  setupPackageLinks(store)
  route('GET', `/api/folders/${ID}/package-link`, (req, res, [id]) => json(res, 200, { link: packageLink({ store, sync }, shareBase(req), id) }))
  route('PUT', `/api/folders/${ID}/package-link`, async (req, res, [id]) => {
    const wrong = putPackage({ store, sync }, id, await readBody(req, config.maxUploadBytes))
    if (wrong) throw new HttpError(400, wrong)
    json(res, 200, { link: packageLink({ store, sync }, shareBase(req), id) })
  })
  route('DELETE', `/api/folders/${ID}/package-link`, (_req, res, [id]) => {
    stopPackage(store, id)
    json(res, 200, { link: null })
  })
  const shareJson = (req: http.IncomingMessage, r: ShareRow) => ({ ...r, url: `${shareBase(req)}/s/${r.id}` })
  const shareView = (req: http.IncomingMessage, noteId: string) => {
    const row = shares.forNote(noteId)
    return { shared: Boolean(row), path: row ? `/s/${row.id}` : null, url: row ? `${shareBase(req)}/s/${row.id}` : null, createdAt: row?.createdAt ?? null }
  }
  route('GET', `/api/notes/${ID}/share`, (req, res, [id]) => json(res, 200, shareView(req, id)))
  route('POST', `/api/notes/${ID}/share`, (req, res, [id]) => {
    if (!sync.getDoc(noteDocName(id))) throw new HttpError(409, 'This note hasn’t reached the server yet – try again once it has synced.')
    shares.share(id)
    json(res, 200, shareView(req, id))
  })
  route('DELETE', `/api/notes/${ID}/share`, (req, res, [id]) => {
    shares.stop(id)
    json(res, 200, shareView(req, id))
  })
  // shared folders: a link per person, each with its own passcode (or none)
  const passcode = (v: unknown): string | null => {
    if (v === null || v === undefined || v === '') return null
    if (typeof v !== 'string' || v.length < 4 || v.length > 200) throw new HttpError(400, 'A passcode needs at least 4 characters.')
    return v
  }
  const personJson = (req: http.IncomingMessage, p: PersonRow) => ({ ...p, url: `${shareBase(req)}/s/${p.id}` })
  const sharesPayload = (req: http.IncomingMessage) => ({
    quizzes: quizLinks(store),
    packages: packageLinks({ store, sync }, shareBase(req)),
    shares: shares.all().map((r) => shareJson(req, r)),
    people: shares.people().map((p) => personJson(req, p)),
    pools: shares.pools(),
    address: shareBase(req),
    port: config.sharePort,
    addressSet: Boolean(store.getSetting<string>('shareAddress') || config.shareUrl),
  })
  /** A folder or note that may go in a pool: on the server, not deleted, not behind a password. */
  const shareable = (kind: unknown, id: unknown): { kind: 'folder' | 'note'; id: string } => {
    const ws = sync.getDoc(WORKSPACE_DOC)
    const folders = ws ? [...getFolders(ws).values()].map(readFolder) : []
    const rules = folderRules(folders)
    if (kind === 'folder' && typeof id === 'string') {
      if (!folders.some((f) => f.id === id && !f.trashedAt)) throw new HttpError(404, 'This folder hasn’t reached the server yet – try again once it has synced.')
      if (rules.get(id)?.lockedBy) throw new HttpError(409, 'A folder with a password (or in one) can’t be shared.')
      return { kind, id }
    }
    if (kind === 'note' && typeof id === 'string') {
      const m = ws ? getNotes(ws).get(id) : undefined
      const n = m ? readNote(m) : null
      if (!n || n.trashedAt || !sync.getDoc(noteDocName(id))) throw new HttpError(404, 'This note hasn’t reached the server yet – try again once it has synced.')
      if (n.folderId && rules.get(n.folderId)?.lockedBy) throw new HttpError(409, 'A note in a folder with a password can’t be shared.')
      return { kind, id }
    }
    throw new HttpError(400, 'A folder or a note')
  }
  const LINK_ID = '([A-Za-z0-9_-]{16,40})'
  const POOL_ID = '([A-Za-z0-9_-]{6,40})'
  route('GET', '/api/shares', (req, res) => json(res, 200, sharesPayload(req)))
  // people: one link each, for good; what they see is in the pools they're in
  route('POST', '/api/share-people', async (req, res) => {
    const b = await readJson<{ name?: string; passcode?: string | null; pools?: string[]; item?: { kind?: string; id?: string } }>(req)
    if (!String(b.name ?? '').trim()) throw new HttpError(400, 'Who is it for?')
    const item = b.item ? shareable(b.item.kind, b.item.id) : undefined
    const p = shares.addPerson(String(b.name), passcode(b.passcode), { pools: Array.isArray(b.pools) ? b.pools.map(String) : undefined, item })
    json(res, 200, { person: personJson(req, p), ...sharesPayload(req) })
  })
  route('PATCH', `/api/share-people/${LINK_ID}`, async (req, res, [id]) => {
    if (!shares.person(id)) throw new HttpError(404, 'This link isn’t shared any more.')
    const b = await readJson<{ name?: string; passcode?: string | null; pools?: string[] }>(req)
    if (typeof b.name === 'string') shares.rename(id, b.name)
    if ('passcode' in b) shares.setPasscode(id, passcode(b.passcode))
    if (Array.isArray(b.pools)) shares.setPersonPools(id, b.pools.map(String))
    json(res, 200, sharesPayload(req))
  })
  route('DELETE', `/api/share-people/${LINK_ID}`, (req, res, [id]) => {
    shares.revoke(id)
    json(res, 200, sharesPayload(req))
  })
  // pools: sets of shared folders and notes
  route('POST', '/api/share-pools', async (req, res) => {
    const b = await readJson<{ name?: string; members?: string[] }>(req)
    const pool = shares.addPool(String(b.name ?? ''))
    for (const m of Array.isArray(b.members) ? b.members.map(String) : []) {
      const p = shares.person(m)
      if (p) shares.setPersonPools(m, [...p.pools, pool.id])
    }
    json(res, 200, { pool: shares.pools().find((p) => p.id === pool.id), ...sharesPayload(req) })
  })
  route('PATCH', `/api/share-pools/${POOL_ID}`, async (req, res, [id]) => {
    if (!shares.hasPool(id)) throw new HttpError(404, 'That pool is gone.')
    const b = await readJson<{ name?: string }>(req)
    if (typeof b.name === 'string') shares.renamePool(id, b.name)
    json(res, 200, sharesPayload(req))
  })
  route('DELETE', `/api/share-pools/${POOL_ID}`, (req, res, [id]) => {
    shares.deletePool(id)
    json(res, 200, sharesPayload(req))
  })
  route('PUT', `/api/share-pools/${POOL_ID}/items`, async (req, res, [id]) => {
    if (!shares.hasPool(id)) throw new HttpError(404, 'That pool is gone.')
    const b = await readJson<{ kind?: string; id?: string; shared?: boolean }>(req)
    // taking something out needs no checks (it may be deleted already)
    const item: { kind: 'folder' | 'note'; id: string } =
      b.shared === false && (b.kind === 'folder' || b.kind === 'note') && typeof b.id === 'string' ? { kind: b.kind, id: b.id } : shareable(b.kind, b.id)
    shares.setPoolItem(id, item.kind, item.id, b.shared !== false)
    json(res, 200, sharesPayload(req))
  })
  route('DELETE', `/api/shares/${LINK_ID}`, (req, res, [id]) => {
    shares.revoke(id)
    json(res, 200, sharesPayload(req))
  })
  route('PUT', '/api/share-address', async (req, res) => {
    const b = await readJson<{ address?: string | null }>(req)
    const a = (b.address ?? '').trim().replace(/\/+$/, '')
    if (a && !/^https?:\/\/[^\s/]+$/i.test(a)) throw new HttpError(400, 'An address like https://notes.example.com or http://192.168.1.20:8790')
    store.setSetting('shareAddress', a || null)
    json(res, 200, { address: shareBase(req) })
  })

  route('GET', `/api/notes/${ID}/markdown`, (_req, res, [id]) => {
    const doc = sync.getDoc(noteDocName(id))
    if (!doc) throw new HttpError(404, 'note not found')
    res.writeHead(200, { 'Content-Type': 'text/markdown; charset=utf-8' })
    res.end(fieldReader(sync).frontMatter(id) + noteToMarkdown(doc, { attachmentUrl: (a) => `/api/attachments/${a}` }))
  })

  const isAuthorized = (req: http.IncomingMessage, url: URL) => {
    const header = req.headers.authorization ?? ''
    const token = header.startsWith('Bearer ') ? header.slice(7) : (url.searchParams.get('token') ?? '')
    const caller = devices.check(token)
    if (caller) callers.set(req, caller)
    return Boolean(caller)
  }

  const serveStatic = (req: http.IncomingMessage, res: http.ServerResponse, url: URL) => {
    if (!config.webDir) {
      res.writeHead(200, { 'Content-Type': 'text/plain' })
      res.end('Nodaro server is running. Point the app at this address.\n')
      return
    }
    const rel = path.normalize(decodeURIComponent(url.pathname)).replace(/^(\.\.[/\\])+/, '')
    let file = path.join(config.webDir, rel)
    if (!file.startsWith(config.webDir) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      file = path.join(config.webDir, 'index.html') // single-page app fallback
    }
    const ext = path.extname(file)
    res.writeHead(200, {
      'Content-Type': MIME[ext] ?? 'application/octet-stream',
      'Cache-Control': rel.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
    })
    fs.createReadStream(file).pipe(res)
  }

  const handle = async (req: http.IncomingMessage, res: http.ServerResponse) => {
    const url = new URL(req.url ?? '/', 'http://localhost')
    // The web app may be served from a different origin (dev server, iOS app).
    res.setHeader('Access-Control-Allow-Origin', '*')
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-File-Name, X-Terminal-Unlock')
    res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, PUT, POST, PATCH, DELETE, OPTIONS')
    if (req.method === 'OPTIONS') {
      res.writeHead(204)
      return res.end()
    }
    // the public demo: only the web app and the health check, a visitor at a time (demo.ts)
    if (config.demo) {
      res.setHeader('X-Content-Type-Options', 'nosniff')
      res.setHeader('Referrer-Policy', 'same-origin')
      res.setHeader('X-Frame-Options', 'DENY')
      if (!demoLimit.allow(clientIp(req))) return json(res, 429, { error: 'Too many requests: try again in a minute.' })
      if (!demoAllows(req.method ?? '', url.pathname)) return json(res, 403, { error: DEMO_REFUSED })
    }
    try {
      // share links (also on the share port, which serves nothing else – shareServer.ts)
      if (url.pathname.startsWith('/s/') && ['GET', 'HEAD', 'POST'].includes(req.method ?? '') && (await serveShare({ store, sync, shares }, req, res, url))) return
      // the private CA's certificate, to install on a device so it trusts this server's HTTPS (public: it's a certificate, not a secret)
      if (url.pathname === '/ca.crt' && (req.method === 'GET' || req.method === 'HEAD')) {
        const ca = caCertificate(config)
        if (!ca) throw new HttpError(404, 'No private CA yet – run: nodaro-server https-setup')
        res.writeHead(200, { 'Content-Type': 'application/x-x509-ca-cert', 'Content-Disposition': 'attachment; filename="Nodaro-CA.crt"' })
        return res.end(req.method === 'HEAD' ? undefined : ca)
      }
      // the calendar feed: calendar apps can't send a key, so the address itself is the secret
      const feed = /^\/calendar\/([A-Za-z0-9_-]{16,64})\.ics$/.exec(url.pathname)
      if (feed && (req.method === 'GET' || req.method === 'HEAD')) {
        const want = Buffer.from(tasks.feedToken())
        const got = Buffer.from(feed[1])
        if (got.length !== want.length || !crypto.timingSafeEqual(got, want)) throw new HttpError(404, 'not found')
        res.writeHead(200, { 'Content-Type': 'text/calendar; charset=utf-8', 'Cache-Control': 'no-cache' })
        return res.end(req.method === 'HEAD' ? undefined : tasks.ics(noteFilter(sync), linkBase(req)))
      }
      // AI apps (MCP), with keys of their own
      if (url.pathname.startsWith('/mcp') && (await serveMcp({ store, sync, keys: agentKeys, version: BUILD.commit ? `${VERSION}+${BUILD.commit.slice(0, 7)}` : VERSION, notifier, yourAi, updates, projectContext: (key, assigned) => projects.context(key, assigned), pictures, models3d, jobs, agentName: (keyId, ref) => automations.agentName(keyId, ref, url.searchParams.get('automation')), otherRun: (keyId, ref) => automations.otherRunOn(keyId, ref, url.searchParams.get('automation')), runTask: (keyId) => automations.taskOfRun(keyId, url.searchParams.get('automation')), models: (keyId) => automations.modelsForKey(keyId), usage: (key) => automations.usageFor(key), commitMessage: (ref, message) => commits.wrote(ref, message), computers: { of: (key) => projects.computersFor(key), run: (key, c, cmd, o) => projects.runOn(key, c, cmd, o) } }, req, res, url))) return
      // KOReader's progress sync, with a password of its own
      if (url.pathname.startsWith('/koreader/')) return await koreader.serve(req, res, url.pathname.slice('/koreader'.length), () => readBody(req, 64 * 1024), url.searchParams)
      // plain files of a project, sandboxed: the address is the sign-in (previewServer.ts)
      if (url.pathname.startsWith(PLAY)) return await previews.play(req, res)
      if (!url.pathname.startsWith('/api/')) return serveStatic(req, res, url)
      for (const [method, re, handler] of routes) {
        const m = re.exec(url.pathname)
        if (!m || method !== req.method) continue
        if (url.pathname !== '/api/health' && !isAuthorized(req, url)) throw new HttpError(401, 'unauthorized')
        return await handler(req, res, m.slice(1), url)
      }
      throw new HttpError(404, 'not found')
    } catch (err) {
      const status =
        err instanceof HttpError || err instanceof ProjectError || err instanceof TerminalError || err instanceof AutomationError || err instanceof MachineError || err instanceof SshError || err instanceof LibraryError
          ? err.status
          : err instanceof AgentValidationError || err instanceof CalibreError || err instanceof KoreaderError || err instanceof FeedError || err instanceof SkillError
            ? 400
            : err instanceof EmptyDrawingError
              ? 409
            : err instanceof NoAgentError
              ? 503
              : err instanceof AllAgentsFailedError
                ? 502
                : 500
      if (status === 502 || status === 503) log.warn(`${req.method} ${url.pathname}: ${(err as Error).message}`)
      else if (status >= 500) log.error(req.method, url.pathname, err)
      if (!res.headersSent) json(res, status, { error: (err as Error).message })
      else res.end()
    }
  }
  const server = http.createServer(handle)
  // HTTPS too, when there's a certificate (`nodaro-server https-setup`, see tls.ts)
  const tls = loadTls(config)
  const secure = tls ? https.createServer({ cert: tls.cert, key: tls.key }, handle) : null

  // --- WebSocket sync -------------------------------------------------------
  const relay = presentationRelay((token) => Boolean(devices.check(token)))
  const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 * 1024 })
  const onUpgrade = (req: http.IncomingMessage, socket: import('node:stream').Duplex, head: Buffer) => {
    // the public demo has no sync and no terminal: visitors' notes stay in their browser
    if (config.demo) return socket.destroy()
    const url = new URL(req.url ?? '/', 'http://localhost')
    // the terminal: its ticket (from POST /api/terminal/open) is its key
    if (url.pathname === '/terminal') return terminal.upgrade(req, socket, head, url)
    if (url.pathname !== '/sync') return socket.destroy()
    if (url.searchParams.has('present')) return relay.handleUpgrade(req, socket, head, (ws) => relay.emit('connection', ws))
    wss.handleUpgrade(req, socket, head, (ws) => {
      const headers = new Headers()
      for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers.set(k, v)
      const request = new Request(`http://localhost${req.url}`, { headers })
      const client = sync.hocuspocus.handleConnection(ws as unknown as WebSocket, request)
      ws.on('message', (data: Buffer) => client.handleMessage(new Uint8Array(data)))
      ws.on('close', (code, reason) => client.handleClose({ code, reason: reason.toString() } as CloseEvent))
      ws.on('error', (err) => log.warn('websocket error', err.message))
    })
  }
  server.on('upgrade', onUpgrade)
  secure?.on('upgrade', onUpgrade)

  /** Drop every connection so shutdown is immediate; devices reconnect later. */
  const closeSockets = () => {
    stopPruning()
    for (const ws of relay.clients) ws.terminate()
    relay.close()
    for (const ws of wss.clients) ws.terminate()
    wss.close()
    terminal.close()
    previews.close()
    autoUpdate.close()
    automations.stop()
    githubWatch.stop()
    models3d.sculta.stop()
    userSsh.close()
    machines.close()
    claudeSignIn.close()
    codexSignIn.close()
    server.closeAllConnections()
    secure?.closeAllConnections()
  }

  return { server, secure, closeSockets, shares, previews, settle: (ms: number) => automations.settle(ms) }
}
