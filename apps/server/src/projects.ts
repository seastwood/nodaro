import crypto from 'node:crypto'
import path from 'node:path'
import { WORKSPACE_DOC, createFolder, createNote, effectiveFolderId, findAiTasks, getContent, listFolders, moveFolder, noteDocName, noteToMarkdown, setWorkspaceFolderId, workspaceFolderId, type AiTask } from '@nodaro/core'
import { TaskGraph, byPriority } from './taskGraph'
import { fromWindowsPath } from './windowsSetup'
import type { AgentKeyRow, AgentKeys } from './agentKeys'
import type { Store } from './store'
import type { SyncEngine } from './sync'
import { refreshMeta } from './aiTaskWrite'
import { markdownToNodes } from './importNotes'
import { contextFor, contextMarkdown, type ContextNote } from './mcpContext'
import { viewFor } from './mcp'
import { likeliest, skillsFor, skillsIndex } from './mcpSkills'
import { SkillLog } from './skillLog'
import { ALWAYS, ALWAYS_RULE, DIARY, alwaysSection, alwaysText, dueWords, memoryDue } from './projectMemory'
import { codexTabScript } from './codingAgents'
import { CODEX_HOME_ENV, OTHER_MACHINE, sh, type UserSsh } from './userSsh'
import { identityOf } from './githubLogin'

/**
 * Projects: code and notes in one place
 * =====================================
 *
 * A project pairs a folder of code on the server (usually a git repository in
 * ~/projects) with a folder of notes. The app's workspace shows both: the
 * files, terminal tabs that keep running (tmux sessions named after the
 * project), git's changes, and the project's notes.
 *
 * Claude in a project is connected to its notes: a key for AI apps that sees
 * the project's notes folder (and may work on its to-dos and write notes),
 * added to Claude Code for that folder only (`claude mcp add --scope local`),
 * and a SessionStart hook that hands Claude, as each session starts, what to
 * know: the #ai-context notes, the project's memory note, its open to-dos and
 * what changed lately (GET /mcp/context). The key lives in the user's
 * ~/.config/nodaro, never in the repository; the hook in
 * .claude/settings.local.json, which git is told to ignore.
 *
 * A project can have more repositories next to its main folder (`repos`: a
 * frontend and a backend, say), all on the project's computer. Claude, its key
 * and the terminal tabs start in the main folder; files, git and the commits of
 * Automations work in each.
 *
 * Everything on disk is done as the terminal's user over SSH (userSsh.ts).
 */

/** What happens when an Automation finishes one of the project's to-dos (autoCommit.ts). */
export type CommitMode = 'main' | 'branch' | 'off'
export const COMMIT_MODES: readonly CommitMode[] = ['main', 'branch', 'off']

/** Another repository of a project, on the same computer as its main folder. */
export interface ProjectRepo {
  id: string
  /** unique in the project; in the commit line under a to-do ("committed abc1234 in api pushed to main") */
  name: string
  dir: string
}

/** A repository being cloned or checked, or that couldn't be added. */
export interface RepoAdding {
  id: string
  name: string
  state: 'adding' | 'failed'
  error?: string
}

/** How a project is run and previewed (runs.ts, previewServer.ts). */
export interface RunConfig {
  /** a command that serves it on a port, or plain HTML files that need none */
  kind: 'command' | 'files'
  command: string
  /** where it answers; null: the port its own output names */
  port: number | null
  /** the computer it runs on: null, the project's own; 'server', or a machine's id */
  where: string | null
  /** the folder: inside the project (none: its top folder), or on another computer the copy of it there */
  dir: string
  /** get the latest from git before it starts */
  pull: boolean
}

export interface Project {
  id: string
  name: string
  /** the code: an absolute path on the server (or on its machine) */
  dir: string
  /** its other repositories, next to `dir` (the main one) */
  repos?: ProjectRepo[]
  /** on another computer (machines.ts); none: on the server */
  machineId?: string | null
  /** other computers Claude working on it may also run commands on (run_on_computer): machine ids, or 'server' */
  alsoOn?: string[]
  /** the AI its terminal tabs and new automations start with (codingAgents.ts); none: Claude Code */
  ai?: 'codex'
  /** the notes */
  folderId: string | null
  /** where Claude keeps what it learned */
  memoryNoteId: string | null
  /** Claude's key for this project (agentKeys.ts) */
  keyId: string | null
  createdAt: number
  /** its notes folder was made with it (so it's filed in the Workspace folder); undefined: from before that */
  madeFolder?: boolean
  /** when an Automation finishes one of its to-dos: commit to the branch it's on and push, a branch per to-do, or nothing
   * (autoCommit.ts); undefined: the branch it's on when the project has CI, else nothing */
  commitMode?: CommitMode
  /** also commit changes no AI to-do made, on their own, after a to-do's commit (only when that goes on the branch it's on) */
  commitRest?: boolean
  /** commits are made, but only pushed once you've approved them under the to-do (reviewChanges.ts) */
  reviewFirst?: boolean
  /** how to run it, once that's been set */
  run?: RunConfig
}

export interface GitStatus {
  git: boolean
  branch: string | null
  upstream: string | null
  ahead: number
  behind: number
  files: { path: string; x: string; y: string; from?: string }[]
  remote: string | null
  /** the repository's page (GitHub, GitLab…), when the remote is a known host */
  web: string | null
  pr: { url: string; number: number; title: string; state: string } | null
  /** the latest commits, newest first; `pushed: false` when the remote branch doesn't have it yet */
  log: { hash: string; subject: string; author: string; at: number; pushed: boolean }[]
  /** the local branches */
  branches: string[]
  /** the remote's main branch (origin/HEAD), e.g. "main" */
  defaultBranch: string | null
  /** for a GitHub remote: is gh signed in on this machine ('missing': gh isn't installed) */
  github: 'ok' | 'signed-out' | 'missing' | null
  /** the other computer the project is on, by name; null: the server */
  computer: string | null
  /** git knows who commits (user.email is set) */
  identity: boolean
}

/** git push that can't hang on a password prompt; a new branch is pushed and linked to origin. */
const PUSH = `GIT_TERMINAL_PROMPT=0 GIT_SSH_COMMAND="\${GIT_SSH_COMMAND:-ssh -o BatchMode=yes}" timeout 90 git push -u origin HEAD 2>&1`

/** The same without sending anything (or running the project's pre-push hook): would the remote take it? */
const PUSH_CHECK = `GIT_TERMINAL_PROMPT=0 GIT_SSH_COMMAND="\${GIT_SSH_COMMAND:-ssh -o BatchMode=yes}" timeout 45 git push --dry-run --no-verify origin HEAD 2>&1`

/** What git said when the remote turned the push down because it's behind (the remote has commits this copy doesn't). */
export const behindRemote = (said: string) => /\[rejected\]|non-fast-forward|fetch first/i.test(said)

/** GitHub refused the push because a commit carries the user's private email (GH007). */
export const privateEmail = (said: string) => /GH007|email privacy restrictions/i.test(said)

/**
 * Give every commit not on the remote yet the current identity (author and
 * committer), keeping their messages; uncommitted changes are put aside and
 * back. Needs an upstream; exits 6 without one.
 */
export const REAUTHOR = `git rev-parse -q --verify '@{u}' >/dev/null || exit 6; GIT_EDITOR=true git rebase -q --autostash --rebase-merges --exec 'git commit -q --amend --no-edit --reset-author --no-verify' '@{u}' 2>&1 || { git rebase --abort >/dev/null 2>&1; exit 7; }`

/** What git said when it couldn't sign in to the remote. */
export const authFailed = (said: string) => /Authentication failed|could not read Username|terminal prompts disabled|Permission denied \(publickey\)|Invalid username or token|403/i.test(said)

/** `git log --format=%h%x1f%s%x1f%an%x1f%ct` lines → commits (those in `unpushed` marked). */
export function parseLog(out: string, unpushed: Set<string>): GitStatus['log'] {
  return out
    .split('\n')
    .map((l) => l.split('\x1f'))
    .filter((f) => f.length >= 4 && f[0])
    .map(([hash, subject, author, at]) => ({ hash, subject, author, at: Number(at) * 1000, pushed: !unpushed.has(hash) }))
}

const SETTING = 'projects'
const PARENT_SETTING = 'projectsFolder'
/** every project's notes folder goes in this one */
export const PROJECTS_FOLDER = 'Workspace'
const MAX_FILE = 2 * 1024 * 1024
const MAX_DIFF = 512 * 1024
const MAX_FILES = 20_000

export class ProjectError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message)
  }
}

/** git pull that can't hang or merge: fast-forward only, no password prompts, a minute at most. */
export const PULL = `GIT_TERMINAL_PROMPT=0 GIT_SSH_COMMAND="\${GIT_SSH_COMMAND:-ssh -o BatchMode=yes}" timeout 60 git pull --ff-only 2>&1`

const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40) || 'project'

/**
 * A repository to clone: owner/name (GitHub), or an https:// / ssh:// / git@host: address – never
 * anything git would read as an option (--upload-pack=…) or a transport that runs commands (ext::).
 */
export function cloneSource(s: string): { kind: 'github'; repo: string } | { kind: 'url'; url: string } | null {
  const t = s.trim()
  if (/^[\w.-]+\/[\w.-]+$/.test(t) && !t.startsWith('-') && !t.includes('..')) return { kind: 'github', repo: t }
  if (/^https:\/\/[\w.-]+(:\d+)?\/[\w./~%+-]+$/.test(t)) return { kind: 'url', url: t }
  if (/^ssh:\/\/[\w.-]+@[\w.-]+(:\d+)?\/[\w./~%+-]+$/.test(t)) return { kind: 'url', url: t }
  if (/^[\w.-]+@[\w.-]+:[\w./~%+-]+$/.test(t) && !t.startsWith('-')) return { kind: 'url', url: t }
  return null
}

type CloneFrom = NonNullable<ReturnType<typeof cloneSource>>

/** The shell command that clones it into `dir`, never asking for a password. */
function cloneCommand(src: CloneFrom, dir: string): string {
  const parent = `mkdir -p ${sh(path.posix.dirname(dir))}`
  return src.kind === 'github'
    ? `${parent} && (command -v gh >/dev/null && gh repo clone ${sh(src.repo)} ${sh(dir)} || GIT_TERMINAL_PROMPT=0 git clone -- ${sh(`https://github.com/${src.repo}.git`)} ${sh(dir)})`
    : `${parent} && GIT_TERMINAL_PROMPT=0 git clone -- ${sh(src.url)} ${sh(dir)}`
}

const BAD_SOURCE = 'That isn’t a repository address: use owner/name (GitHub), https://…, ssh://… or git@host:owner/name.'

/** A repository's name: one plain line, without the marks the commit line under a to-do is read by (aiQueue.ts). */
const repoName = (s: string) =>
  s
    .replace(/[·()[\]\s]+/g, ' ')
    .trim()
    .slice(0, 60)

/** A path inside the project, never above it. */
export function inside(dir: string, rel: unknown): string {
  const clean = path.posix.normalize('/' + String(rel ?? '')).slice(1)
  return clean ? path.posix.join(dir, clean) : dir
}

/** `git status --porcelain=v1 -b -z` → branch, upstream, ahead/behind and the changed files. */
export function parseStatus(z: string): Pick<GitStatus, 'branch' | 'upstream' | 'ahead' | 'behind' | 'files'> {
  const parts = z.split('\0')
  const out: Pick<GitStatus, 'branch' | 'upstream' | 'ahead' | 'behind' | 'files'> = { branch: null, upstream: null, ahead: 0, behind: 0, files: [] }
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i]
    if (!p) continue
    if (p.startsWith('## ')) {
      const m = /^## (?:No commits yet on )?([^.\s]+)(?:\.\.\.(\S+))?(?: \[(.*)\])?/.exec(p)
      if (m) {
        out.branch = m[1] === 'HEAD' ? null : m[1]
        out.upstream = m[2] ?? null
        out.ahead = Number(/ahead (\d+)/.exec(m[3] ?? '')?.[1] ?? 0)
        out.behind = Number(/behind (\d+)/.exec(m[3] ?? '')?.[1] ?? 0)
      }
      continue
    }
    const x = p[0]
    const y = p[1]
    const file = p.slice(3)
    // a rename or copy: the old path follows
    if (x === 'R' || x === 'C') out.files.push({ path: file, x, y, from: parts[++i] })
    else out.files.push({ path: file, x, y })
  }
  return out
}

/** A remote's web page: git@github.com:o/r.git or https://github.com/o/r → https://github.com/o/r */
export function webOf(remote: string | null): string | null {
  if (!remote) return null
  const m = /^(?:git@([^:]+):|https?:\/\/(?:[^@/]+@)?([^/]+)\/|ssh:\/\/git@([^/:]+)(?::\d+)?\/)(.+?)(?:\.git)?\/?$/.exec(remote.trim())
  if (!m) return null
  return `https://${m[1] ?? m[2] ?? m[3]}/${m[4]}`
}

/** .claude/settings.local.json with our SessionStart hook (and whatever else was there). */
export function withHook(existing: string, command: string): string {
  let s: { hooks?: Record<string, { matcher?: string; hooks: { type: string; command: string }[] }[]> } & Record<string, unknown> = {}
  try {
    s = existing.trim() ? JSON.parse(existing) : {}
  } catch {
    s = {}
  }
  const hooks = (s.hooks ??= {})
  const start = (hooks.SessionStart ?? []).filter((g) => !g.hooks?.some((h) => h.command?.includes('/mcp/context')))
  start.push({ hooks: [{ type: 'command', command }] })
  hooks.SessionStart = start
  return JSON.stringify(s, null, 2) + '\n'
}

interface Ctx {
  store: Store
  sync: SyncEngine
  keys: AgentKeys
  ssh: UserSsh
  /** where Claude on this machine reaches the server's MCP */
  mcpUrl: string
  /** other computers projects can be on (machines.ts) */
  machines?: { sshFor(id: string): UserSsh; mcpUrl(id: string): string; get(id: string): { name: string; os?: 'windows' } }
}

/** Where an automation's screen goes on a computer without tmux, for its terminal tab to follow (a shell word: $HOME is expanded there). */
export const runLog = (session: string) => `"$HOME/.cache/nodaro/runs/"${sh(`${session}.log`)}`

/**
 * Without tmux, a tab named after an automation shows its run instead of an empty shell: what it showed so far,
 * then live until it ends (or Ctrl-C), then a shell. A Mac has no tmux until `brew install tmux`.
 */
export function followRun(session: string): string {
  const log = runLog(session)
  return [
    `if [ -f ${log} ]; then`,
    `  case "$(uname -s)" in MINGW*|MSYS*|CYGWIN*) echo '(This shows the run’s output as it comes. For a full live terminal, tap Install tmux in the Workspace.)'; echo;; *)`,
    `  echo '(tmux isn’t installed here, so this shows the run’s output. For a full live terminal, tap Install tmux in the Workspace (or run brew install tmux on a Mac, sudo apt install tmux on Linux).)'; echo;; esac`,
    `  if [ -f ${log}.done ]; then cat ${log}; echo; echo '— Finished (it ran by itself).'`,
    `  else tail -n +1 -f ${log} & t=$!; trap 'kill $t 2>/dev/null' INT; while [ ! -f ${log}.done ] && kill -0 $t 2>/dev/null; do sleep 1; done; sleep 1; kill $t 2>/dev/null; trap - INT; echo; echo '— Finished (it ran by itself).'; fi`,
    'fi; ',
  ].join('\n')
}

/**
 * Set as a tab opens. psmux (tmux on Windows, tmuxSetup.ts) takes text that comes all at once for a paste, and then
 * its Enter doesn't run it (`claude⏎`, as the app types it): off. A real paste still arrives marked as one.
 */
const tabOptions = (windows: boolean) => `\\; set-option -q mouse on${windows ? ' \\; set-option -q paste-detection off' : ''}`

/**
 * With a Codex sign-in made in Nodaro, the tab's shell is told where that is. Only that shell: tmux itself is started without
 * it, as it would pass it on to every session, your own too.
 */
const CODEX_TAB = ` \${CODEX_HOME:+"exec env CODEX_HOME='$CODEX_HOME' \${SHELL:-bash} -l"}`

/**
 * An automation's tab where there's tmux: attached to its run's session, never to a new empty one (which looked like
 * the run, dead). Not made yet (wait: the run is just starting): waits for it a little. Gone: what the run showed,
 * and the tab ends.
 */
export function attachRun(session: string, wait: boolean, windows = false): string {
  const exact = sh(`=${session}`)
  return [
    `n=0; while ! tmux has-session -t ${exact} 2>/dev/null; do [ "$n" -lt ${wait ? 60 : 0} ] || break; [ "$n" = 0 ] && echo 'Waiting for the run’s terminal…'; n=$((n+1)); sleep 1; done`,
    `tmux has-session -t ${exact} 2>/dev/null && exec tmux attach-session -t ${exact} ${tabOptions(windows)}`,
    `old=$(cat ${runLog(session)}.run 2>/dev/null)`,
    `if [ -n "$old" ] && [ -f "$old/out" ]; then cat "$old/out"; echo; fi`,
    `echo '— This run has ended and its terminal is closed. Past runs are under Auto.'`,
    'exit 0',
  ].join('\n')
}

/** Which AI a project is set to work with, as asked for. */
function aiOf(v: unknown): 'claude' | 'codex' {
  if (v === undefined || v === null || v === 'claude') return 'claude'
  if (v === 'codex') return v
  throw new ProjectError(400, 'Choose Claude or Codex.')
}

export class Projects {
  constructor(private ctx: Ctx) {}

  list(): Project[] {
    return this.ctx.store.getSetting<Project[]>(SETTING) ?? []
  }

  get(id: string): Project {
    const p = this.list().find((x) => x.id === id)
    if (!p) throw new ProjectError(404, 'No such project.')
    return p
  }

  /** The project as seen from one of its repositories: `dir` is that one's folder (none given: the main one). */
  private at(id: string, repo?: string | null): Project {
    const p = this.get(id)
    if (!repo) return p
    const r = p.repos?.find((x) => x.id === repo)
    if (!r) throw new ProjectError(404, 'That repository isn’t in this project any more.')
    return { ...p, dir: r.dir }
  }

  /** Where a project's code is: its machine's connection, or the server's. */
  sshOf(p: { machineId?: string | null } | null | undefined): UserSsh {
    if (!p?.machineId) return this.ctx.ssh
    if (!this.ctx.machines) throw new ProjectError(409, 'This project is on another machine, and machines aren’t available here.')
    try {
      return this.ctx.machines.sshFor(p.machineId)
    } catch (e) {
      throw new ProjectError(404, (e as Error).message)
    }
  }

  /** The other computer a project is on, by name ("MacBook"), or null: the server. */
  machineName(p: { machineId?: string | null }): string | null {
    if (!p.machineId) return null
    try {
      return this.ctx.machines?.get(p.machineId).name ?? 'the other computer'
    } catch {
      return 'the other computer'
    }
  }

  /** machine ids that have projects, or run one */
  machinesInUse(): Set<string> {
    return new Set(this.list().flatMap((p) => [p.machineId, p.run?.where]).filter((m): m is string => Boolean(m) && m !== 'server'))
  }

  private save(list: Project[]) {
    this.ctx.store.setSetting(SETTING, list)
  }

  private patch(id: string, patch: Partial<Project>): Project {
    const list = this.list().map((p) => (p.id === id ? { ...p, ...patch } : p))
    this.save(list)
    return this.get(id)
  }

  /** Folders in ~/projects, to offer when making a project. */
  async suggestions(machineId: string | null = null): Promise<{ home: string; dirs: string[] }> {
    const ssh = this.sshOf({ machineId })
    const home = await ssh.homeDir()
    const taken = new Set(this.list().filter((p) => (p.machineId ?? null) === machineId).map((p) => p.dir))
    const dirs = await ssh.list(`${home}/projects`).catch(() => [])
    return {
      home,
      dirs: dirs
        .filter((d) => d.dir && !d.name.startsWith('.'))
        .map((d) => `${home}/projects/${d.name}`)
        .filter((d) => !taken.has(d))
        .sort(),
    }
  }

  /** A new project: its code (a folder there, made, or cloned from GitHub) and its notes (a folder, made if not given). */
  async create(o: { name?: string; dir?: string; clone?: string; folderId?: string | null; machineId?: string | null; ai?: unknown }): Promise<{ project: Project; messages: string[] }> {
    const ai = aiOf(o.ai)
    const messages: string[] = []
    const machineId = o.machineId ? String(o.machineId) : null
    if (machineId) this.ctx.machines?.get(machineId)
    const p = { machineId }
    const clone = String(o.clone ?? '').trim()
    const fromRepo = clone ? (clone.replace(/\.git$/, '').split(/[/:]/).pop() ?? '') : ''
    const name = String(o.name ?? '').trim().slice(0, 80) || fromRepo || path.posix.basename(String(o.dir ?? '')) || ''
    if (!name) throw new ProjectError(400, 'Give the project a name, a folder or a repository to clone.')
    const dir = await this.resolveDir(this.sshOf(p), String(o.dir ?? ''), name)
    if (this.list().some((x) => x.dir === dir && (x.machineId ?? null) === machineId)) throw new ProjectError(409, `${dir} is already a project.`)

    const there = await this.sshOf(p).stat(dir)
    if (clone) {
      if (there) throw new ProjectError(409, `${dir} already exists: leave out the repository to use the folder as it is.`)
      // owner/name from GitHub (with gh, signed in) or a git address – checked, and after `--` so it's never an option
      const src = cloneSource(clone)
      if (!src) throw new ProjectError(400, BAD_SOURCE)
      const r = await this.sshOf(p).exec(cloneCommand(src, dir), { timeoutMs: 10 * 60_000 })
      if (r.code !== 0) throw new ProjectError(400, `Couldn’t clone ${clone}: ${(r.stderr || r.stdout).trim().split('\n').slice(-3).join(' ')}`)
      messages.push(`Cloned ${clone} into ${dir}.`)
    } else if (!there) {
      const r = await this.sshOf(p).exec(`mkdir -p ${sh(dir)}`)
      if (r.code !== 0) throw new ProjectError(400, `Couldn’t make ${dir}: ${r.stderr.trim()}`)
      messages.push(`Made the folder ${dir}.`)
    } else if (!there.dir) throw new ProjectError(400, `${dir} is a file, not a folder.`)

    // its notes: the folder given, or a new one named after it, in the Workspace folder
    let folderId = o.folderId ?? null
    const folders = listFolders(this.ctx.sync.getDoc(WORKSPACE_DOC)!).filter((f) => !f.trashedAt)
    if (folderId && !folders.some((f) => f.id === folderId)) folderId = null
    const madeFolder = !folderId
    if (!folderId) {
      const parentId = await this.parentFolder()
      await this.ctx.sync.change(WORKSPACE_DOC, (ws) => void (folderId = createFolder(ws, { name, parentId })))
      messages.push(`Made the notes folder “${PROJECTS_FOLDER} › ${name}”.`)
    }
    const memoryNoteId = await this.makeMemory(name, folderId)
    const project: Project = { id: crypto.randomBytes(8).toString('hex'), name, dir, ...(machineId ? { machineId } : {}), ...(ai === 'codex' ? { ai } : {}), folderId, memoryNoteId, keyId: null, createdAt: Date.now(), madeFolder }
    this.save([...this.list(), project])
    messages.push(...(await this.connectClaude(project.id)))
    return { project: this.get(project.id), messages }
  }

  /** The Workspace folder, where projects' notes folders go: the one used before, one by that name at the top, or a new one. */
  async parentFolder(): Promise<string> {
    const folders = listFolders(this.ctx.sync.getDoc(WORKSPACE_DOC)!).filter((f) => !f.trashedAt && !f.archivedAt)
    const known = this.ctx.store.getSetting<string>(PARENT_SETTING)
    const found = folders.find((f) => f.id === known) ?? folders.find((f) => !f.parentId && f.name === PROJECTS_FOLDER)
    let id = found?.id ?? ''
    if (!id) await this.ctx.sync.change(WORKSPACE_DOC, (ws) => void (id = createFolder(ws, { name: PROJECTS_FOLDER })))
    if (id !== known) this.ctx.store.setSetting(PARENT_SETTING, id)
    await this.markParent()
    return id
  }

  /** Says in the notes which folder is the Workspace folder, so the apps can show it as such even when it's renamed. */
  async markParent(): Promise<void> {
    const ws = this.ctx.sync.getDoc(WORKSPACE_DOC)
    const id = this.ctx.store.getSetting<string>(PARENT_SETTING)
    if (!ws || !id || workspaceFolderId(ws) === id || !listFolders(ws).some((f) => f.id === id)) return
    await this.ctx.sync.change(WORKSPACE_DOC, (doc) => setWorkspaceFolderId(doc, id))
  }

  /** Projects from before the Workspace folder: their notes folders (made with them, at the top) are moved into it, once. */
  async fileOldFolders(): Promise<void> {
    const old = this.list().filter((p) => p.madeFolder === undefined)
    if (!old.length) return
    const folders = listFolders(this.ctx.sync.getDoc(WORKSPACE_DOC)!)
    const move = old.filter((p) => {
      const f = folders.find((x) => x.id === p.folderId)
      return f && !f.trashedAt && !f.parentId && f.name === p.name
    })
    if (move.length) {
      const parentId = await this.parentFolder()
      await this.ctx.sync.change(WORKSPACE_DOC, (ws) => {
        for (const p of move) moveFolder(ws, p.folderId!, parentId)
      })
    }
    this.save(this.list().map((p) => (p.madeFolder === undefined ? { ...p, madeFolder: move.includes(p) } : p)))
  }

  private async makeMemory(name: string, folderId: string | null): Promise<string> {
    const title = `${name} – memory`
    let id = ''
    await this.ctx.sync.change(WORKSPACE_DOC, (ws) => void (id = createNote(ws, { title, folderId })))
    const md = `# ${title}\n\nWhat AI learned and decided while working on ${name}, newest last. What’s under “${ALWAYS}” (rules, traps, where things are) is given to AI in every session; the diary is for looking things up. Edit it as you like.\n\n## ${ALWAYS}\n\n## ${DIARY}\n`
    await this.ctx.sync.change(noteDocName(id), (doc) => getContent(doc).insert(0, markdownToNodes(md, { attach: () => null, noteFor: () => null })))
    await refreshMeta(this.ctx, id, true)
    return id
  }

  setRun(id: string, run: RunConfig): Project {
    this.get(id)
    return this.patch(id, { run })
  }

  /**
   * Where something of the project runs (runs.ts): on its own computer, `dir` inside its folder ('' the folder itself;
   * a ~/ or absolute path is taken as given), or on another one, `dir` there ('' the same folder under that one's home).
   */
  async place(id: string, where: string | null, dir: string): Promise<{ ssh: UserSsh; machineId: string | null; name: string; windows: boolean; dir: string }> {
    const p = this.get(id)
    const own = p.machineId ?? null
    const machineId = where === null ? own : where === 'server' ? null : where
    const ssh = this.sshOf({ machineId })
    const given = dir.trim()
    const at = machineId === own && !/^(~|\/|[a-zA-Z]:[\\/])/.test(given) ? inside(p.dir, given) : await this.resolveDir(ssh, given || (machineId === own ? p.dir : await this.underHome(p, p.dir)), p.name)
    return { ssh, machineId, name: this.machineName({ machineId }) ?? 'the server', windows: Boolean(machineId && this.ctx.machines?.get(machineId).os === 'windows'), dir: at }
  }

  /** A project's folder as given ("~/x", "x" or "/x") on the computer `ssh` reaches, made absolute. */
  private async resolveDir(ssh: UserSsh, given: string, name: string): Promise<string> {
    const home = await ssh.homeDir()
    // on a Windows PC, C:\\Users\\me\\x as typed there is /c/Users/me/x for bash
    let dir = fromWindowsPath(given.trim()) || `~/projects/${slug(name)}`
    if (dir.startsWith('~/')) dir = `${home}/${dir.slice(2)}`
    else if (!dir.startsWith('/')) dir = `${home}/${dir}`
    return path.posix.normalize(dir).replace(/\/+$/, '')
  }

  /**
   * Change a project: its name, its notes folder, and where its code is (another
   * computer, another folder). Moving it doesn't copy files: the folder must be
   * there already, or it's cloned from the old copy's origin. Claude is connected
   * again where it now is (a new key; the old one is switched off).
   */
  async update(id: string, o: { name?: string; folderId?: string | null; machineId?: string | null; dir?: string; alsoOn?: unknown; commitMode?: unknown; commitRest?: unknown; reviewFirst?: unknown; ai?: unknown }): Promise<{ project: Project; messages: string[] }> {
    const p = this.get(id)
    const messages: string[] = []
    if (o.alsoOn !== undefined) this.setAlsoOn(id, o.alsoOn)
    if (o.ai !== undefined) {
      const ai = aiOf(o.ai)
      this.save(this.list().map((x) => (x.id === id ? (({ ai: _, ...rest }) => (ai === 'codex' ? { ...rest, ai } : rest))(x) : x)))
    }
    if (o.commitRest !== undefined) this.save(this.list().map((x) => (x.id === id ? (({ commitRest: _, ...rest }) => (o.commitRest === true ? { ...rest, commitRest: true } : rest))(x) : x)))
    if (o.reviewFirst !== undefined) this.save(this.list().map((x) => (x.id === id ? (({ reviewFirst: _, ...rest }) => (o.reviewFirst === true ? { ...rest, reviewFirst: true } : rest))(x) : x)))
    if (o.commitMode !== undefined) {
      if (o.commitMode !== null && !COMMIT_MODES.includes(o.commitMode as CommitMode)) throw new ProjectError(400, 'Choose: commit and push, a branch per to-do, or off.')
      this.save(this.list().map((x) => (x.id === id ? (({ commitMode: _, ...rest }) => (o.commitMode ? { ...rest, commitMode: o.commitMode as CommitMode } : rest))(x) : x)))
    }
    const name = String(o.name ?? p.name).trim().slice(0, 80) || p.name
    let folderId = o.folderId === undefined ? p.folderId : o.folderId || null
    if (folderId && folderId !== p.folderId) {
      const folders = listFolders(this.ctx.sync.getDoc(WORKSPACE_DOC)!).filter((f) => !f.trashedAt)
      if (!folders.some((f) => f.id === folderId)) throw new ProjectError(400, 'That notes folder isn’t there any more.')
    }
    const machineId = o.machineId === undefined ? (p.machineId ?? null) : o.machineId ? String(o.machineId) : null
    if (machineId) {
      try {
        this.ctx.machines?.get(machineId)
      } catch (e) {
        throw new ProjectError(404, (e as Error).message)
      }
    }
    const to = { machineId }
    const moving = machineId !== (p.machineId ?? null) || (o.dir !== undefined && String(o.dir).trim() !== p.dir)
    let dir = p.dir
    /** its other repositories where it's going (undefined: as they are), and those to clone there */
    let repos: ProjectRepo[] | undefined
    const bring: { name: string; dir: string; from: CloneFrom }[] = []
    if (moving) {
      const ssh = this.sshOf(to)
      // the same folder name, under the new computer's home, unless another is given
      let given = o.dir !== undefined ? String(o.dir).trim() : ''
      if (!given) {
        given = await this.underHome(p, p.dir)
      }
      dir = await this.resolveDir(ssh, given, name)
      if (this.list().some((x) => x.id !== id && x.dir === dir && (x.machineId ?? null) === machineId)) throw new ProjectError(409, `${dir} is already a project.`)
      if (machineId === (p.machineId ?? null) && p.repos?.some((r) => r.dir === dir)) throw new ProjectError(409, `${dir} is one of this project’s other repositories: choose “Make main” beside it under Repositories.`)
      const there = await ssh.stat(dir)
      const where = machineId ? this.ctx.machines!.get(machineId).name : 'the server'
      const { origin, unsaved } = await this.oldCopy(p, p.dir)
      if (!there) {
        if (!origin) throw new ProjectError(400, `${dir} isn’t on ${where}, and the old copy has no git origin to clone it from. Copy the code there first (or choose its folder), then move the project.`)
        const r = await ssh.exec(`mkdir -p ${sh(path.posix.dirname(dir))} && GIT_TERMINAL_PROMPT=0 git clone -- ${sh(origin)} ${sh(dir)}`, { timeoutMs: 10 * 60_000 })
        if (r.code !== 0) throw new ProjectError(400, `${dir} isn’t on ${where}, and cloning ${origin} there failed: ${(r.stderr || r.stdout).trim().split('\n').slice(-3).join(' ')}`)
        messages.push(`Cloned ${origin} into ${dir} on ${where}.`)
      } else if (!there.dir) throw new ProjectError(400, `${dir} on ${where} is a file, not a folder.`)
      if (unsaved) messages.push(`⚠ The old copy (${p.dir}) has ${unsaved} that the new one doesn’t have: commit and push them there, then pull here.`)
      messages.push(`The project is now on ${where}, in ${dir}. Its files, git, terminal tabs and Automations run there; the old folder is left as it was.`)
      if (machineId !== (p.machineId ?? null) && p.repos?.length) {
        // its other repositories come along: used where they're there already, else cloned (in the background, below)
        repos = []
        for (const r of p.repos) {
          const to = await this.resolveDir(ssh, await this.underHome(p, r.dir), r.name)
          const { origin, unsaved } = await this.oldCopy(p, r.dir)
          const st = await ssh.stat(to)
          if (st?.dir) {
            repos.push({ ...r, dir: to })
            messages.push(`Its repository ${r.name} is used from ${to} on ${where}.`)
          } else if (!st && origin) {
            bring.push({ name: r.name, dir: to, from: { kind: 'url', url: origin } })
            messages.push(`Its repository ${r.name} is being cloned into ${to} on ${where}: Edit project shows when it’s there.`)
          } else messages.push(`⚠ Its repository ${r.name} (${r.dir}) didn’t come along: ${st ? `${to} on ${where} is a file` : 'it has no git origin to clone it from'}. Copy it to ${where}, then add it in Edit project.`)
          if (unsaved) messages.push(`⚠ The old copy of ${r.name} (${r.dir}) has ${unsaved} that the new one doesn’t have: commit and push them there, then pull here.`)
        }
      }
    }
    this.save(this.list().map((x) => (x.id === id ? (({ machineId: _, ...rest }) => ({ ...rest, name, folderId, dir, ...(machineId ? { machineId } : {}), ...(repos ? { repos } : {}) }))(x) : x)))
    for (const b of bring) void this.beginAdd(id, b)
    if (o.alsoOn !== undefined && o.alsoOn !== null) messages.push(this.alsoOnMessage(this.get(id)))
    // Claude's key covers the notes folder, and its config lives in the code's folder: set up again when either moved
    if (machineId !== (p.machineId ?? null)) this.dropContext(p).catch(() => {})
    if (moving || folderId !== p.folderId || name !== p.name) messages.push(...(await this.connectClaude(id)))
    // (it may have been installed since; the key stays, so what's running goes on)
    else if (p.ai === 'codex' && !this.get(id).ai) messages.push(...(await this.addToClaude(this.get(id))))
    return { project: this.get(id), messages }
  }

  /** A folder of the project as "~/…" when it's under its computer's home, so it can be found under another's. */
  private async underHome(p: Project, dir: string): Promise<string> {
    const home = await Promise.resolve()
      .then(() => this.sshOf(p).homeDir())
      .catch(() => '')
    return home && dir.startsWith(`${home}/`) ? `~/${dir.slice(home.length + 1)}` : dir.replace(/^\/(Users|home)\/[^/]+\//, '~/')
  }

  /** What a copy being left behind knows: where it came from, and the work that's only there ("2 uncommitted changes", or ''). */
  private async oldCopy(p: Project, dir: string): Promise<{ origin: string; unsaved: string }> {
    const old = await Promise.resolve()
      .then(() => this.sshOf(p).exec(`cd ${sh(dir)} 2>/dev/null && git rev-parse --git-dir >/dev/null 2>&1 || exit 0; printf '@@origin\\n'; git remote get-url origin 2>/dev/null; printf '@@changes\\n'; git status --porcelain 2>/dev/null | wc -l; printf '@@unpushed\\n'; git rev-list --count '@{u}..HEAD' 2>/dev/null || echo 0`, { timeoutMs: 20_000 }))
      .then((r) => r.stdout, () => '')
    const part = (k: string) => (old.split(`@@${k}\n`)[1] ?? '').split('\n@@')[0].trim()
    const some = (k: string, what: string) => {
      const n = Number(part(k)) || 0
      return n ? `${n} ${what}${n === 1 ? '' : 's'}` : ''
    }
    return { origin: part('origin').split('\n')[0] || '', unsaved: [some('changes', 'uncommitted change'), some('unpushed', 'unpushed commit')].filter(Boolean).join(' and ') }
  }

  /**
   * More repositories
   * -----------------
   * Added by cloning, or by choosing a folder that's there (Workspace › Edit project). Cloning can take
   * minutes, and a proxy in front gives up on a request long before (504): it goes on in the background, and
   * the app asks how it's going (repos()).
   */
  private adding = new Map<string, RepoAdding[]>()

  repos(id: string): { repos: ProjectRepo[]; adding: RepoAdding[] } {
    return { repos: this.get(id).repos ?? [], adding: this.adding.get(id) ?? [] }
  }

  /** Add a repository: what's wrong with the request is thrown now; the promise is the work, and never rejects. */
  startAdd(id: string, o: { clone?: unknown; dir?: unknown; name?: unknown }): { done: Promise<void> } {
    this.get(id)
    const clone = String(o.clone ?? '').trim()
    const dir = String(o.dir ?? '').trim()
    if (!clone && !dir) throw new ProjectError(400, 'Give a repository to clone, or the folder of one that’s there.')
    const from = clone ? cloneSource(clone) : null
    if (clone && !from) throw new ProjectError(400, BAD_SOURCE)
    const last = (s: string) => s.replace(/[/\\]+$/, '').replace(/\.git$/, '').split(/[/:\\]/).pop() ?? ''
    const name = repoName(String(o.name ?? '')) || repoName(last(clone || dir)) || 'repository'
    return { done: this.beginAdd(id, { name, dir, from }) }
  }

  private async beginAdd(id: string, o: { name: string; dir: string; from: CloneFrom | null }): Promise<void> {
    const it: RepoAdding = { id: crypto.randomBytes(8).toString('hex'), name: o.name, state: 'adding' }
    const others = () => (this.adding.get(id) ?? []).filter((x) => x.id !== it.id)
    // (one that failed before under this name is being tried again)
    this.adding.set(id, [...others().filter((x) => x.state === 'adding' || x.name !== it.name), it])
    try {
      await this.addRepo(id, o)
      this.adding.set(id, others())
    } catch (e) {
      // taken off the list, or the project forgotten, meanwhile: nobody to tell
      if ((this.adding.get(id) ?? []).some((x) => x.id === it.id)) this.adding.set(id, [...others(), { ...it, state: 'failed', error: (e as Error).message }])
    }
  }

  private async addRepo(id: string, o: { name: string; dir: string; from: CloneFrom | null }): Promise<void> {
    const p = this.get(id)
    const ssh = this.sshOf(p)
    const dir = await this.resolveDir(ssh, o.dir, o.name)
    const already = new ProjectError(409, `${dir} is in this project already.`)
    const taken = (x: Project) => [x.dir, ...(x.repos ?? []).map((r) => r.dir)]
    if (taken(p).includes(dir)) throw already
    const there = await ssh.stat(dir)
    if (o.from) {
      if (there) throw new ProjectError(409, `${dir} already exists: to use it as it is, give the folder without a repository to clone.`)
      const r = await ssh.exec(cloneCommand(o.from, dir), { timeoutMs: 10 * 60_000 })
      if (r.code !== 0) throw new ProjectError(400, `Couldn’t clone it: ${(r.stderr || r.stdout).trim().split('\n').slice(-3).join(' ').slice(0, 400) || 'git failed'}`)
    } else if (!there?.dir) throw new ProjectError(400, `There’s no folder ${dir}.`)
    // a repository's own top folder, and not one that's in the list by another path (a symlink)
    const r = await ssh.exec(
      `cd ${sh(dir)} || exit 3; [ "$(git rev-parse --is-inside-work-tree 2>/dev/null)" = true ] || exit 4; [ -z "$(git rev-parse --show-prefix)" ] || exit 5; me=$(pwd -P); for d in ${taken(p).map(sh).join(' ')}; do [ "$(cd "$d" 2>/dev/null && pwd -P)" = "$me" ] && exit 6; done; exit 0`,
      { timeoutMs: 20_000 },
    )
    if (r.code === 4) throw new ProjectError(400, `${dir} isn’t a git repository.`)
    if (r.code === 5) throw new ProjectError(400, `${dir} is a folder inside a repository: give the repository’s top folder.`)
    if (r.code === 6) throw already
    if (r.code !== 0) throw new ProjectError(400, `Couldn’t look at ${dir}: ${r.stderr.trim().slice(0, 300) || 'git failed'}`)
    // cloning takes a while: the project as it is now
    const now = this.get(id)
    if ((now.machineId ?? null) !== (p.machineId ?? null)) throw new ProjectError(409, 'The project moved to another computer meanwhile: add it again.')
    if (taken(now).includes(dir)) throw already
    const names = new Set((now.repos ?? []).map((x) => x.name))
    let name = o.name
    for (let n = 2; names.has(name); n++) name = `${o.name} ${n}`
    this.patch(id, { repos: [...(now.repos ?? []), { id: crypto.randomBytes(8).toString('hex'), name, dir }] })
  }

  /** Take a repository (or one that couldn't be added) off the project's list. Its folder stays where it is. */
  removeRepo(id: string, repo: string): void {
    const p = this.get(id)
    this.adding.set(id, (this.adding.get(id) ?? []).filter((x) => x.id !== repo || x.state === 'adding'))
    if (p.repos?.some((r) => r.id === repo)) this.patch(id, { repos: p.repos.filter((r) => r.id !== repo) })
  }

  /**
   * Make one of its other repositories the main one: where Claude and the terminal tabs start, and what "the project's
   * own folder" means. The old main folder stays one of its repositories if it is one, else it's only taken off the
   * project (a project started on a plain folder). No files are touched.
   * swapped: called once the folders have changed places (`was`: the old main's id as a repository; null: taken off).
   */
  async makeMain(id: string, repo: string, o: { busy?: () => boolean; swapped?: (was: string | null) => void } = {}): Promise<{ project: Project; messages: string[] }> {
    const working = () => {
      if (o.busy?.()) throw new ProjectError(409, 'An AI is working in this project: change its main repository once it’s done.')
    }
    working()
    const p = this.get(id)
    const to = this.at(id, repo).dir
    const ssh = this.sshOf(p)
    if (!(await ssh.stat(to))?.dir) throw new ProjectError(400, `There’s no folder ${to}.`)
    if (this.list().some((x) => x.id !== id && x.dir === to && (x.machineId ?? null) === (p.machineId ?? null))) throw new ProjectError(409, `${to} is another project’s folder.`)
    // 4: not a repository; 5: a folder inside one; 6: it has a .git that git won't read (never taken for "not one")
    const r = await ssh.exec(`cd ${sh(p.dir)} 2>/dev/null || exit 3; if [ "$(git rev-parse --is-inside-work-tree 2>/dev/null)" != true ]; then [ -e .git ] || exit 4; git rev-parse --git-dir >/dev/null; exit 6; fi; [ -z "$(git rev-parse --show-prefix)" ] || exit 5; exit 0`, { timeoutMs: 20_000 })
    if (![0, 3, 4, 5].includes(r.code)) throw new ProjectError(502, `Couldn’t look at ${p.dir}: ${r.stderr.trim().slice(0, 300) || 'git failed'}`)
    // (that took a moment: as things are now)
    working()
    const now = this.get(id)
    if (now.dir !== p.dir || (now.machineId ?? null) !== (p.machineId ?? null) || !now.repos?.some((x) => x.id === repo && x.dir === to)) throw new ProjectError(409, 'The project changed meanwhile: try again.')
    const others = now.repos.filter((x) => x.id !== repo)
    let was: string | null = null
    if (r.code === 0) {
      const base = repoName(now.dir.split('/').pop() ?? '') || 'repository'
      // (not the new main's name either: commits marked with it are in that folder)
      const names = new Set(now.repos.map((x) => x.name))
      let name = base
      for (let n = 2; names.has(name); n++) name = `${base} ${n}`
      was = crypto.randomBytes(8).toString('hex')
      // (in the place of the one that's now main)
      others.splice(now.repos.findIndex((x) => x.id === repo), 0, { id: was, name, dir: now.dir })
    }
    // a folder inside the old main one, set for running it, stays that folder
    const run = now.run
    const inOld = run && (run.where === null || run.where === (now.machineId ?? 'server')) && run.dir && !/^(~|\/|[a-zA-Z]:[\\/])/.test(run.dir)
    this.patch(id, { dir: to, repos: others, ...(inOld ? { run: { ...run, dir: inside(now.dir, run.dir) } } : {}) })
    o.swapped?.(was)
    const messages = [`${to} is now the main folder.`]
    if (!was) messages.push(`${now.dir} ${r.code === 5 ? 'is only a folder inside a git repository' : r.code === 3 ? 'isn’t there any more' : 'isn’t a git repository'}, so it’s no longer part of the project. The folder is left as it was.`)
    // Claude's config lives in the main folder: set up again there
    try {
      messages.push(...(await this.connectClaude(id)))
    } catch (e) {
      messages.push(`⚠ Couldn’t connect the AI to its notes there (${(e as Error).message}): use “Connect AI to its notes again”.`)
    }
    return { project: this.get(id), messages }
  }

  /**
   * Other computers
   * ---------------
   * A project lives on one computer, but Claude working on it can be let onto others
   * too (Workspace › Edit project › AI can also use). It reaches them with the
   * run_on_computer tool (mcp.ts): the server runs the command there over the same SSH
   * connection the Workspace uses, so nothing has to be installed or opened on them.
   */
  setAlsoOn(id: string, v: unknown) {
    const p = this.get(id)
    const ids = [...new Set((Array.isArray(v) ? v : []).map(String))].filter((m) => m !== (p.machineId ?? 'server'))
    for (const m of ids) {
      if (m === 'server') continue
      try {
        if (!this.ctx.machines) throw new Error('Other computers aren’t available here.')
        this.ctx.machines.get(m)
      } catch (e) {
        throw new ProjectError(404, (e as Error).message)
      }
    }
    this.patch(id, { alsoOn: ids })
  }

  private alsoOnMessage(p: Project): string {
    const names = this.computersOf(p).map((c) => c.name)
    return names.length ? `AI working on it can also run commands on ${names.join(', ')} (run_on_computer).` : 'AI works on this project’s own computer only.'
  }

  /** The other computers a project's Claude may use (ones removed since are left out). */
  computersOf(p: Project): { id: string; name: string }[] {
    const out: { id: string; name: string }[] = []
    for (const id of p.alsoOn ?? []) {
      if (id === (p.machineId ?? 'server')) continue
      if (id === 'server') out.push({ id, name: 'server' })
      else {
        try {
          const m = this.ctx.machines?.get(id)
          if (m) out.push({ id, name: m.name })
        } catch {
          /* removed */
        }
      }
    }
    return out
  }

  /** For a project's key: its other computers, and running a command on one (mcp.ts run_on_computer). */
  computersFor(key: AgentKeyRow): { name: string; here: string; others: { id: string; name: string }[] } | null {
    const p = this.list().find((x) => x.keyId === key.id)
    if (!p) return null
    return { name: p.name, here: this.machineName(p) ?? 'server', others: this.computersOf(p) }
  }

  async runOn(key: AgentKeyRow, computer: string, command: string, opts: { cwd?: string; timeoutMs?: number } = {}): Promise<{ computer: string; code: number; stdout: string; stderr: string }> {
    const p = this.list().find((x) => x.keyId === key.id)
    if (!p) throw new ProjectError(403, 'Only AI working in a Workspace project can run commands on its computers.')
    const want = computer.trim().toLowerCase()
    const c = this.computersOf(p).find((x) => x.name.toLowerCase() === want || x.id === computer)
    if (!c) {
      const names = this.computersOf(p).map((x) => x.name)
      throw new ProjectError(403, names.length ? `“${computer}” isn’t one of this project’s other computers: ${names.join(', ')}.` : 'The user hasn’t let AI use other computers for this project (Workspace › Edit project › AI can also use).')
    }
    const ssh = this.sshOf({ machineId: c.id === 'server' ? null : c.id })
    const cwd = opts.cwd?.trim() ?? ''
    // ~ stays the shell's: "$HOME"/'the rest'
    const cd = !cwd ? '' : cwd === '~' ? 'cd && ' : cwd.startsWith('~/') ? `cd "$HOME"/${sh(cwd.slice(2))} && ` : `cd ${sh(cwd)} && `
    let r
    try {
      r = await ssh.exec(cd + command, { timeoutMs: opts.timeoutMs ?? 120_000 })
    } catch (e) {
      throw new ProjectError(502, (e as Error).message)
    }
    return { computer: c.name, code: r.code, stdout: r.stdout, stderr: r.stderr }
  }

  /** Forget a project: its files and notes stay; Claude's key for it is switched off. */
  remove(id: string) {
    const p = this.get(id)
    if (p.keyId) this.ctx.keys.revoke(p.keyId)
    this.save(this.list().filter((x) => x.id !== id))
    this.adding.delete(id)
    this.dropContext(p).catch(() => {})
  }

  /** How AI working in a project reaches its notes: the server's MCP address from its computer, and the file with its key. */
  notesConnection(p: Pick<Project, 'id' | 'machineId'>): { url: string; keyFile: string } {
    return {
      // on another machine Claude reaches the notes through the tunnel in its SSH connection (machines.ts)
      url: p.machineId && this.ctx.machines ? this.ctx.machines.mcpUrl(p.machineId) : this.ctx.mcpUrl,
      keyFile: `"$HOME/.config/nodaro/${p.id}.key"`,
    }
  }

  private contextHook(p: Project, legacy = false) {
    const { url: mcpUrl, keyFile } = this.notesConnection(p)
    return `curl -fsS -H "Authorization: Bearer $(cat ${keyFile})" ${mcpUrl}/context${legacy ? '' : '"${NODARO_ASSIGNED:+?assigned=1}"'}`
  }

  // Older projects have a fixed URL. Only replace our exact command, leaving custom hooks alone.
  async upgradeContextHook(p: Project) {
    const ssh = this.sshOf(p)
    const file = inside(p.dir, '.claude/settings.local.json')
    const raw = (await ssh.read(file, 1024 * 1024)).toString('utf8')
    const old = JSON.stringify(this.contextHook(p, true))
    if (!raw.includes(old)) return
    JSON.parse(raw)
    await ssh.write(file, Buffer.from(raw.replace(old, () => JSON.stringify(this.contextHook(p)))))
  }

  /**
   * Connect Claude Code in the project's folder to its notes: a key of its own (in
   * ~/.config/nodaro, readable only by the user), Nodaro as an MCP server for
   * that folder, and the hook that hands Claude its context as a session starts.
   */
  async connectClaude(id: string): Promise<string[]> {
    const p = this.get(id)
    const out: string[] = []
    if (p.keyId) this.ctx.keys.revoke(p.keyId)
    const { key, token } = this.ctx.keys.add(`Claude – ${p.name}`, { all: false, folders: p.folderId ? [p.folderId] : [], tasks: true, write: true })
    this.patch(id, { keyId: key.id })
    const { keyFile } = this.notesConnection(p)
    const w = await this.sshOf(p).exec(`umask 077 && mkdir -p "$HOME/.config/nodaro" && cat > ${keyFile}`, { input: token })
    if (w.code !== 0) return [`Couldn’t save the key for its notes: ${w.stderr.trim()}`]

    // the hook: what to know, as each session starts
    const hook = this.contextHook(p)
    const settingsFile = inside(p.dir, '.claude/settings.local.json')
    const existing = (await this.sshOf(p).read(settingsFile, 1024 * 1024).catch(() => Buffer.from(''))).toString('utf8')
    await this.sshOf(p).exec(`mkdir -p ${sh(inside(p.dir, '.claude'))}`)
    await this.sshOf(p).write(settingsFile, Buffer.from(withHook(existing, hook)))
    // never committed: git is told to leave it out (this clone only, nothing in .gitignore changes)
    await this.sshOf(p).exec(
      `cd ${sh(p.dir)} && git rev-parse --git-dir >/dev/null 2>&1 && ! git check-ignore -q .claude/settings.local.json && echo .claude/settings.local.json >> "$(git rev-parse --git-path info/exclude)"; true`,
    )
    const codex = p.ai === 'codex'
    out.push(`${codex ? 'Codex' : 'Claude'} gets your context notes, the project’s memory and its to-dos as each session starts.`)

    // (Codex is given the notes each time it's started: codexCommand, codexTab)
    if (codex) out.push('Codex can read and write the project’s notes and work on its to-dos, in its automations and in terminal tabs you open with “Codex” here.')
    out.push(...(await this.addToClaude(p)))
    return out
  }

  /** Nodaro as an MCP server in Claude Code, for the project's folder only, with the key that's there. */
  private async addToClaude(p: Project): Promise<string[]> {
    const { url, keyFile } = this.notesConnection(p)
    const mcp = await this.sshOf(p).exec(
      `cd ${sh(p.dir)} && command -v claude >/dev/null || exit 42; claude mcp remove --scope local nodaro >/dev/null 2>&1; claude mcp remove --scope local reconnotes >/dev/null 2>&1; claude mcp add --transport http --scope local nodaro ${sh(url)} --header "Authorization: Bearer $(cat ${keyFile})"`,
      { timeoutMs: 60_000 },
    )
    // (a project that works with Codex does without it)
    if (mcp.code === 42) return p.ai === 'codex' ? [] : ['Claude Code isn’t installed for this user yet: install it in a terminal tab (curl -fsSL https://claude.ai/install.sh | bash), then “Connect AI to its notes again”.']
    if (mcp.code !== 0) return [`Couldn’t add Nodaro to Claude Code: ${(mcp.stderr || mcp.stdout).trim().split('\n').pop()}`]
    return p.ai === 'codex' ? [] : ['Claude Code in this folder can read and write the project’s notes and work on its to-dos (MCP).']
  }

  /** The project's notes as Codex read them in a terminal tab, off its computer (if that answers). */
  private async dropContext(p: Project) {
    await this.sshOf(p).exec(`rm -f "$HOME/.config/nodaro/${p.id}-context.md" "$HOME/.config/nodaro/${p.id}-codex.sh"`, { timeoutMs: 20_000 })
  }

  /** The command that starts Codex in a terminal tab of the project, with its notes: a small script on its computer, made afresh each time. */
  async codexTab(id: string): Promise<string> {
    const p = this.get(id)
    const file = `.config/nodaro/${p.id}-codex.sh`
    const w = await this.sshOf(p).exec(`umask 077 && mkdir -p "$HOME/.config/nodaro" && cat > "$HOME/${file}"`, { input: codexTabScript(this.notesConnection(p), p.id, p.repos?.map((r) => r.dir)) })
    if (w.code !== 0) throw new ProjectError(502, `Couldn’t get Codex ready: ${w.stderr.trim()}`)
    return `bash ~/${file}`
  }

  /** What Claude should know as a session starts in a project (the SessionStart hook). */
  context(key: AgentKeyRow, assigned = false, sizes?: (memory: number, other: number) => void): string | null {
    const p = this.list().find((x) => x.keyId === key.id)
    if (!p) return null
    const v = viewFor(this.ctx.sync, key)
    const parts: string[] = [`# Nodaro: the project “${p.name}”`, `Your notes for this project are in the Nodaro folder “${p.folderId ? (v.folders.get(p.folderId)?.path ?? p.name) : p.name}”, reachable with the nodaro MCP tools.`]
    if (p.repos?.length)
      parts.push(
        `## Its repositories\n\nThis project is split over several git repositories:\n\n${[`- ${p.dir} (the main one, where you start)`, ...p.repos.map((r) => `- ${r.name}: ${r.dir}`)].join('\n')}\n\nA task may need changes in more than one. Before working in another one, read its CLAUDE.md if it has one, and run git there (git -C <folder>). When Nodaro commits a run's changes, it makes one commit in each repository that changed, all with the same message.`,
      )
    const top = parts.length
    const memory = p.memoryNoteId ? v.meta.get(p.memoryNoteId) : undefined
    // what the rest leaves room for: the context notes, and the memory: its “Always true”, or else its newest entries (its own part, never one of them)
    let memorySize = 0
    const addNotes = (room: number) => {
      const readable = memory && v.canRead(memory) ? memory : null
      const doc = readable ? this.ctx.sync.getDoc(noteDocName(readable.id)) : null
      const md = doc ? noteToMarkdown(doc).trim() : ''
      const always = doc ? alwaysText(doc) : null
      // (only a session with one to-do is asked: in a terminal there's a button for it)
      const due = assigned && readable && doc && key.write ? memoryDue(this.ctx.store, this.ctx.sync, readable.id, md.length, always) : null
      const section = (text: string) =>
        `## The project's memory (note “${clip(readable!.title, 80)}”, id ${readable!.id})\n\n${text}\n\nWhen you finish a piece of work, or learn something worth keeping about this project, add a short dated entry to this note with append_to_note: what was done, decisions and why, and what to watch out for. Keep it brief; don't repeat what's there.${always === null ? '' : ALWAYS_RULE}${due ? `\n\n${dueWords(due, readable!.id)}` : ''}`
      const words = readable ? section('').length + 4 : 0
      const own = fitContext(contextFor(this.ctx.sync, v, p.folderId, memory?.id), room - words - (always ? alwaysSection(always, readable!.id, MEMORY_CHARS).length : Math.min(md.length, MEMORY_LEAST)))
      const left = room - words - (own ? own.length + 2 : 0)
      const entry = readable ? section(always ? alwaysSection(always, readable.id, left) : recentMemory(md, Math.min(MEMORY_CHARS, Math.max(500, left)))) : ''
      memorySize = entry.length
      return [...(own ? [own] : []), ...(entry ? [entry] : [])]
    }
    const filing = `File work you find along the way with create_task, linking the notes it refers to with [[Note title]]. A to-do you file or mention links as [[noteId:itemId]] (its id): the user can tap it to go to it.`
    if (assigned) {
      parts.push("Use claim_task first for the assigned to-do’s brief. " + filing)
    } else {
      // its open to-dos for AI
      const found: { line: string; priority: AiTask['priority']; order: number | null; at: number | null }[] = []
      let waiting = 0
      const graph = TaskGraph.build(this.ctx.sync)
      for (const n of v.meta.values()) {
        if (!v.canRead(n) || effectiveFolderId(n, v.liveFolders) !== p.folderId) continue
        const doc = this.ctx.sync.getDoc(noteDocName(n.id))
        if (!doc) continue
        for (const t of findAiTasks(doc)) {
          if (!(t.status === 'ready' || t.stale)) continue
          if (graph.blocked(`${n.id}:${t.id}`)) waiting++
          else found.push({ line: `- ${n.id}:${t.id} – ${clip(t.text, TASK_CHARS)}${t.priority ? ` (${t.priority} priority)` : ''} (in “${clip(n.title, 60)}”)`, priority: t.priority, order: t.order, at: t.at })
        }
      }
      const tasks = byPriority(found).map((f) => f.line)
      if (tasks.length || waiting)
        parts.push(
          `## To-dos marked Ready for AI\n\n${tasks.slice(0, TASKS_NAMED).join('\n') || '(none can start yet)'}${tasks.length > TASKS_NAMED ? `\n\n${tasks.length - TASKS_NAMED} more can start too (list_tasks).` : ''}${waiting ? `\n\n${waiting} more wait for other to-dos to be finished first (list_tasks with status "blocked").` : ''}\n\nThe user may ask you to work on these: claim_task first (it gives each one's brief). ${filing}`,
        )
      const day = Date.now() - 86_400_000
      const recent = [...v.meta.values()].filter((n) => v.canRead(n) && n.updatedAt >= day && n.id !== p.memoryNoteId).sort((a, b) => b.updatedAt - a.updatedAt)
      if (recent.length) parts.push(`## Notes edited in the last day\n\n${recent.slice(0, 5).map((n) => `- ${clip(n.title || 'Untitled', 80)} (id: ${n.id})`).join('\n')}`)
    }
    // (a to-do's brief names them itself)
    const skills = assigned ? [] : likeliest(skillsFor(this.ctx.sync, v), [], new SkillLog(this.ctx.store).uses())
    if (skills.length) parts.push(`## Skills\n\nSteps for kinds of work. Before work that one covers, read it with use_skill and follow it.\n\n${skillsIndex(skills, SKILLS_CHARS)}`)
    const others = this.computersOf(p)
    if (others.length)
      parts.push(
        `## Other computers you can use\n\nThis project is on ${this.machineName(p) ?? 'the server'}. The user also lets you run commands on: ${others.map((c) => c.name).join(', ')}. Use the run_on_computer tool (computer, command, optional cwd) – for example to build or test on a Mac, or check something on the server. Each call is a fresh login shell; files there aren't in this project's folder.`,
      )
    parts.splice(top, 0, ...addNotes(START_CHARS - parts.join('\n\n').length))
    const result = parts.join('\n\n') + '\n'
    sizes?.(memorySize, result.length - memorySize)
    return result
  }

  // ---- files -----------------------------------------------------------------

  async files(id: string, rel: string, repo?: string | null) {
    const p = this.at(id, repo)
    const list = await this.sshOf(p).list(inside(p.dir, rel))
    return list.filter((e) => e.name !== '.git').sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }))
  }

  /** Every file's path (git's, or all but .git), for finding one by name. */
  async allFiles(id: string, repo?: string | null): Promise<string[]> {
    const p = this.at(id, repo)
    const r = await this.sshOf(p).exec(
      `cd ${sh(p.dir)} && (git ls-files -co --exclude-standard 2>/dev/null || find . -type f -not -path './.git/*' -not -path '*/node_modules/*' | sed 's|^\\./||') | head -n ${MAX_FILES}`,
    )
    return r.stdout.split('\n').filter(Boolean)
  }

  async read(id: string, rel: string, repo?: string | null): Promise<{ path: string; content: string | null; binary: boolean; size: number; mtime: number; tooBig: boolean }> {
    const p = this.at(id, repo)
    const file = inside(p.dir, rel)
    const st = await this.sshOf(p).stat(file)
    if (!st) throw new ProjectError(404, 'That file doesn’t exist.')
    if (st.dir) throw new ProjectError(400, 'That’s a folder.')
    if (st.size > MAX_FILE) return { path: rel, content: null, binary: false, size: st.size, mtime: st.mtime, tooBig: true }
    const data = await this.sshOf(p).read(file, MAX_FILE)
    const binary = data.subarray(0, 8000).includes(0)
    return { path: rel, content: binary ? null : data.toString('utf8'), binary, size: st.size, mtime: st.mtime, tooBig: false }
  }

  /** Save a file – unless it changed on the server since it was opened (`mtime`), then 409. */
  async write(id: string, rel: string, content: string, mtime: number | null, repo?: string | null): Promise<{ mtime: number }> {
    const p = this.at(id, repo)
    const file = inside(p.dir, rel)
    if (file === p.dir) throw new ProjectError(400, 'Say which file.')
    const st = await this.sshOf(p).stat(file)
    if (st?.dir) throw new ProjectError(400, 'That’s a folder.')
    if (st && mtime !== null && Math.abs(st.mtime - mtime) >= 1000) throw new ProjectError(409, 'The file changed on the server since you opened it (AI, or a terminal?). Reload it first – your text is still here to copy.')
    if (!st) await this.sshOf(p).exec(`mkdir -p ${sh(path.posix.dirname(file))}`)
    await this.sshOf(p).write(file, Buffer.from(content, 'utf8'))
    return { mtime: (await this.sshOf(p).stat(file))?.mtime ?? Date.now() }
  }

  // ---- git -------------------------------------------------------------------

  /**
   * quick: skip the GitHub checks (gh auth, the pull request: network calls of
   * several seconds), for the panel's look every few seconds; github and pr come
   * back null and the panel keeps what its last full look said.
   * fetch: first git fetch origin (quietly, given up after 20s), so "behind" and
   * the history know about commits pushed from elsewhere.
   */
  async git(id: string, o: { quick?: boolean; fetch?: boolean; repo?: string | null } = {}): Promise<GitStatus> {
    const p = this.at(id, o.repo)
    const fetch = o.fetch ? `GIT_TERMINAL_PROMPT=0 timeout 20 git fetch -q --no-tags origin >/dev/null 2>&1 </dev/null; ` : ''
    const gh = o.quick
      ? `printf '@@gh\\n'; printf '@@pr\\n'; `
      : `printf '@@gh\\n'; if command -v gh >/dev/null; then timeout 6 gh auth status -h github.com >/dev/null 2>&1 && echo ok || echo signed-out; else echo missing; fi; ` +
        `printf '@@pr\\n'; command -v gh >/dev/null && timeout 8 gh pr view --json url,number,title,state 2>/dev/null; `
    const none: GitStatus = { git: false, branch: null, upstream: null, ahead: 0, behind: 0, files: [], remote: null, web: null, pr: null, log: [], branches: [], defaultBranch: null, github: null, computer: this.machineName(p), identity: false }
    const r = await this.sshOf(p).exec(
      `cd ${sh(p.dir)} || exit 3; git rev-parse --is-inside-work-tree >/dev/null 2>&1 || { echo NOGIT; exit 0; }; ` +
        fetch +
        `printf '@@status\\n'; git status --porcelain=v1 -b -z; printf '\\n@@remote\\n'; git remote get-url origin 2>/dev/null; ` +
        `printf '@@branches\\n'; git for-each-ref --format='%(refname:short)' refs/heads 2>/dev/null; ` +
        `printf '@@default\\n'; git symbolic-ref --short refs/remotes/origin/HEAD 2>/dev/null; ` +
        `printf '@@unpushed\\n'; git log --format=%h -n 30 HEAD --not --remotes 2>/dev/null; ` +
        `printf '@@who\\n'; git config user.email 2>/dev/null; ` +
        gh +
        `printf '\\n@@log\\n'; git log -n 30 --format='%h%x1f%s%x1f%an%x1f%ct' 2>/dev/null; true`,
    )
    if (r.code === 3) throw new ProjectError(404, `${p.dir} doesn’t exist any more.`)
    if (r.stdout.startsWith('NOGIT')) return none
    const section = (name: string) => {
      // the log is last and its subjects can hold anything, so it runs to the end
      const m = name === 'log' ? /@@log\n([\s\S]*)$/.exec(r.stdout) : new RegExp(`@@${name}\\n([\\s\\S]*?)(?=\\n?@@|$)`).exec(r.stdout)
      return m ? m[1] : ''
    }
    const lines = (name: string) => section(name).split('\n').map((l) => l.trim()).filter(Boolean)
    const remote = section('remote').trim() || null
    let pr: GitStatus['pr'] = null
    try {
      const j = JSON.parse(section('pr').trim() || 'null') as GitStatus['pr']
      if (j?.url) pr = j
    } catch {
      /* no pull request, or no gh */
    }
    const web = webOf(remote)
    const ghSaid = section('gh').trim()
    return {
      git: true,
      ...parseStatus(section('status')),
      remote,
      web,
      pr,
      log: parseLog(section('log'), new Set(lines('unpushed'))),
      branches: lines('branches'),
      defaultBranch: section('default').trim().replace(/^origin\//, '') || null,
      github: o.quick || !web || !/github\.com/.test(web) ? null : ghSaid === 'ok' || ghSaid === 'missing' ? ghSaid : 'signed-out',
      computer: this.machineName(p),
      identity: !!section('who').trim(),
    }
  }

  /** Commit everything that changed (new files too) with this message. */
  async commit(id: string, message: string, repo?: string | null): Promise<string> {
    const p = this.at(id, repo)
    const msg = message.trim()
    if (!msg) throw new ProjectError(400, 'Say what the commit is: write a message.')
    const r = await this.sshOf(p).exec(
      `cd ${sh(p.dir)} || exit 3; git config user.email >/dev/null || exit 4; git add -A && { git diff --cached --quiet && exit 5; git commit -q -F - && git log -1 --format='%h %s'; }`,
      { input: msg, timeoutMs: 60_000 },
    )
    if (r.code === 3) throw new ProjectError(404, `${p.dir} doesn’t exist any more.`)
    if (r.code === 4) throw new ProjectError(409, 'git doesn’t know who you are yet: fill in your name and email above the commit button, then commit again.')
    if (r.code === 5) throw new ProjectError(409, 'Nothing changed since the last commit.')
    const said = (r.stdout + r.stderr).trim()
    if (r.code !== 0) throw new ProjectError(409, `Couldn’t commit: ${said.split('\n').slice(-3).join(' ').slice(0, 400) || 'git failed'}`)
    return `Committed ${said.split('\n').pop()}`
  }

  /** Who commits, for every project of this user (git config --global user.name / user.email). */
  async setIdentity(name: string, email: string, p: { machineId?: string | null } | null = null): Promise<string> {
    const n = name.trim()
    const e = email.trim()
    if (!n || /[\n<>]/.test(n)) throw new ProjectError(400, 'Write your name.')
    if (!/^[^\s@<>]+@[^\s@<>]+$/.test(e)) throw new ProjectError(400, 'That isn’t an email address.')
    const r = await this.sshOf(p).exec(`git config --global user.name ${sh(n)} && git config --global user.email ${sh(e)}`, { timeoutMs: 15_000 })
    if (r.code !== 0) throw new ProjectError(409, `Couldn’t save it: ${(r.stdout + r.stderr).trim().slice(0, 300) || 'git failed'}`)
    return `Commits are now by ${n} <${e}>.`
  }

  /**
   * Send this branch's commits to origin (a new branch is pushed and linked); never asks for a password.
   * With `noreply`, first switch git to the GitHub no-reply address (from gh) and re-sign the commits
   * not pushed yet with it: the fix for GitHub refusing a private email (GH007).
   */
  async push(id: string, opts: { noreply?: boolean; repo?: string | null } = {}): Promise<string> {
    const p = this.at(id, opts.repo)
    let note = ''
    if (opts.noreply) note = await this.useNoreply(p)
    const r = await this.sshOf(p).exec(`cd ${sh(p.dir)} || exit 3; ${PUSH}`, { timeoutMs: 120_000 })
    if (r.code === 3) throw new ProjectError(404, `${p.dir} doesn’t exist any more.`)
    const said = (r.stdout + r.stderr).trim()
    if (r.code !== 0) {
      if (privateEmail(said))
        throw new ProjectError(
          422,
          'GitHub refused the push: the commits carry your private email address, and your GitHub settings block publishing it. Use your GitHub no-reply address for them (below), or allow it at github.com/settings/emails.',
        )
      if (authFailed(said)) throw await this.signInError(p, said)
      if (behindRemote(said)) throw new ProjectError(409, 'The remote has commits this copy doesn’t: get the latest first (↓), then push.')
      const why = said.match(/\[remote rejected\][^\n]*/)?.[0]
      throw new ProjectError(409, `Couldn’t push: ${why ?? (said.split('\n').slice(-3).join(' ').slice(0, 400) || 'git failed')}`)
    }
    return (note ? note + ' ' : '') + (/Everything up-to-date/.test(said) ? 'Nothing to push: the remote has it all.' : 'Pushed.')
  }

  /** The remote turned git down: what to do about it (401: Connect GitHub helps; 409: it signs in with an SSH key, so it doesn't). */
  private async signInError(p: Project, said: string): Promise<ProjectError> {
    const on = this.machineName(p) ?? 'the server'
    if (/Permission denied \(publickey\)/i.test(said)) {
      const web = webOf((await this.sshOf(p).exec(`cd ${sh(p.dir)} && git remote get-url origin`, { timeoutMs: 15_000 })).stdout)
      const fix = web && /^https:\/\/github\.com\//.test(web) ? ` To use your GitHub sign-in instead, run this in a terminal tab: git remote set-url origin ${web}.git` : ''
      return new ProjectError(409, `This project signs in to its remote with an SSH key, and the remote doesn’t accept one from ${on}.${fix}`)
    }
    return new ProjectError(401, `The remote doesn’t accept a sign-in from ${on}. For GitHub: Connect GitHub (in this panel), then try again.`)
  }

  /** Why a push from the project's computer wouldn't get through, or null. Tries one without sending anything. */
  async pushBlocked(id: string, repo?: string | null): Promise<string | null> {
    const p = this.at(id, repo)
    const r = await this.sshOf(p).exec(`cd ${sh(p.dir)} || exit 3; ${PUSH_CHECK}`, { timeoutMs: 60_000 })
    const said = (r.stdout + r.stderr).trim()
    // behind the remote, or nothing committed yet: the sign-in itself is fine
    if (r.code === 0 || behindRemote(said) || /src refspec HEAD/i.test(said)) return null
    const on = this.machineName(p) ?? 'the server'
    if (/Permission denied \(publickey\)/i.test(said)) return (await this.signInError(p, said)).message
    if (authFailed(said) || /repository .*not found/i.test(said)) return `${on === 'the server' ? 'The server' : on} is signed in to GitHub, but GitHub doesn’t let that account push to this project. Was it the right account?`
    return `Signed in to GitHub on ${on}, but trying a push failed: ${said.split('\n').slice(-2).join(' ').slice(0, 300) || 'git failed'}`
  }

  /** git's identity → the GitHub no-reply address (for every project), and the commits not pushed yet re-signed with it. */
  private async useNoreply(p: Project): Promise<string> {
    const dir = p.dir
    const u = await this.sshOf(p).exec(`gh api user --jq '"\\(.id)\\t\\(.login)\\t\\(.name // "")"' 2>&1`, { timeoutMs: 30_000 })
    const [uid, login, name] = u.stdout.trim().split('\t')
    const id = identityOf({ id: Number(uid), login, name })
    if (u.code !== 0 || !id || !/^\d+$/.test(uid ?? '')) throw new ProjectError(401, 'Couldn’t ask GitHub for your no-reply address: Connect GitHub (in this panel) first.')
    await this.setIdentity(id.name, id.email, p)
    // a project-only identity would win over the global one: switch that too
    const local = `if git config --local user.email >/dev/null; then git config --local user.name ${sh(id.name)} && git config --local user.email ${sh(id.email)}; fi`
    const r = await this.sshOf(p).exec(`cd ${sh(dir)} || exit 3; ${local}; ${REAUTHOR}`, { timeoutMs: 120_000 })
    if (r.code === 6) return `Commits are now by ${id.name} <${id.email}>.`
    if (r.code !== 0) throw new ProjectError(409, `Couldn’t re-sign the commits: ${(r.stdout + r.stderr).trim().split('\n').slice(-2).join(' ').slice(0, 300) || 'git failed'}`)
    return `Commits are now by ${id.name} <${id.email}>, and the ones not pushed yet use it.`
  }

  /** Go to a branch, or make a new one from here (changes not committed come along). */
  async switchBranch(id: string, name: string, create: boolean, repo?: string | null): Promise<string> {
    const p = this.at(id, repo)
    const b = name.trim()
    if (!b || b.startsWith('-')) throw new ProjectError(400, 'That isn’t a branch name.')
    const r = await this.sshOf(p).exec(
      `cd ${sh(p.dir)} || exit 3; git check-ref-format --branch ${sh(b)} >/dev/null 2>&1 || exit 4; git switch ${create ? '-c ' : ''}${sh(b)} 2>&1`,
      { timeoutMs: 60_000 },
    )
    if (r.code === 3) throw new ProjectError(404, `${p.dir} doesn’t exist any more.`)
    if (r.code === 4) throw new ProjectError(400, `“${b}” can’t be a branch name (no spaces, ~ ^ : ? * [ or ..).`)
    const said = (r.stdout + r.stderr).trim()
    if (r.code !== 0) throw new ProjectError(409, said.includes('already exists') ? `There’s already a branch “${b}”.` : `Couldn’t switch: ${said.split('\n').slice(-3).join(' ').slice(0, 400) || 'git failed'}`)
    return create ? `On a new branch, ${b}.` : `On ${b}.`
  }

  /**
   * Everything a commit would take right now (as `git add -A` would see it: new files too), for
   * writing its message: the file list with counts, the diff (cut to `max` characters) and the last
   * few subjects (so the message matches the project's style). Staged in a throwaway copy of the
   * index, so what's staged for real doesn't change. null: nothing changed.
   */
  async pending(id: string, repo?: string | null, max = 24_000): Promise<{ stat: string; diff: string; recent: string[] } | null> {
    const p = this.at(id, repo)
    const r = await this.sshOf(p).exec(
      `cd ${sh(p.dir)} || exit 3; ix=$(mktemp) || exit 1; trap 'rm -f "$ix"' EXIT; cp "$(git rev-parse --git-path index)" "$ix" 2>/dev/null || rm -f "$ix"; export GIT_INDEX_FILE="$ix"; git add -A 2>/dev/null; ` +
        `printf '@@stat\n'; git diff --cached --stat=120 --no-color 2>/dev/null; printf '@@recent\n'; git log -n 8 --format=%s 2>/dev/null; printf '@@diff\n'; git diff --cached --no-color --no-ext-diff -U2 2>/dev/null | head -c ${Math.max(1000, max) + 1}; true`,
      { timeoutMs: 30_000 },
    )
    if (r.code === 3) throw new ProjectError(404, `${p.dir} doesn’t exist any more.`)
    const m = /@@stat\n([\s\S]*?)@@recent\n([\s\S]*?)@@diff\n([\s\S]*)$/.exec(r.stdout)
    if (!m || !m[1].trim()) return null
    const diff = m[3].length > max ? m[3].slice(0, max) + '\n…(the rest of the diff was left out)\n' : m[3]
    return { stat: m[1].trimEnd(), diff, recent: m[2].split('\n').map((l) => l.trim()).filter(Boolean) }
  }

  async diff(id: string, rel: string, repo?: string | null): Promise<string> {
    const p = this.at(id, repo)
    const f = path.posix.normalize('/' + rel).slice(1)
    const r = await this.sshOf(p).exec(
      `cd ${sh(p.dir)} && if git ls-files --error-unmatch -- ${sh(f)} >/dev/null 2>&1; then git diff HEAD --no-color -- ${sh(f)}; else git diff --no-color --no-index -- /dev/null ${sh(f)}; fi; true`,
    )
    return r.stdout.length > MAX_DIFF ? r.stdout.slice(0, MAX_DIFF) + '\n…(the rest of the diff was left out)\n' : r.stdout
  }

  // ---- terminal tabs (tmux sessions) ------------------------------------------

  private prefix(p: Project) {
    return `rn-${slug(p.name)}-`
  }

  async sessions(id: string): Promise<{ name: string; label: string; windows: number; attached: boolean; created: number }[]> {
    const p = this.get(id)
    const r = await this.sshOf(p).exec(`command -v tmux >/dev/null || exit 42; tmux list-sessions -F '#{session_name}|#{session_windows}|#{session_attached}|#{session_created}' 2>/dev/null; true`)
    if (r.code === 42) return []
    return r.stdout
      .split('\n')
      .map((l) => l.split('|'))
      .filter(([name]) => name?.startsWith(this.prefix(p)))
      .map(([name, windows, attached, created]) => ({ name, label: name.slice(this.prefix(p).length), windows: Number(windows) || 1, attached: Number(attached) > 0, created: Number(created) * 1000 }))
      .sort((a, b) => a.created - b.created)
  }

  async hasTmux(machineId: string | null = null): Promise<boolean> {
    return (await this.sshOf({ machineId }).exec('command -v tmux >/dev/null')).code === 0
  }

  /** The full tmux session name of a tab's label in this project (as terminalCommand names it). */
  sessionName(id: string, label: string): string {
    return this.prefix(this.get(id)) + (slug(label) || '1')
  }

  /** Get what's new from the project's remote: only a fast-forward (never a merge), and never asking for a password. */
  async pull(id: string, repo?: string | null): Promise<string> {
    const p = this.at(id, repo)
    const r = await this.sshOf(p).exec(`cd ${sh(p.dir)} || exit 3; ${PULL}`, { timeoutMs: 90_000 })
    if (r.code === 3) throw new ProjectError(404, `${p.dir} doesn’t exist any more.`)
    const said = (r.stdout + r.stderr).trim()
    if (r.code !== 0 && authFailed(said)) throw await this.signInError(p, said)
    if (r.code !== 0) throw new ProjectError(409, said.includes('no tracking') || said.includes('no upstream') ? 'This branch isn’t linked to a remote branch, so there’s nothing to get.' : `Couldn’t get the latest: ${said.split('\n').slice(-3).join(' ').slice(0, 400) || 'git failed'}`)
    return said.split('\n').pop() || 'Up to date.'
  }

  /**
   * The command a terminal tab runs: the project's tmux session (made if new), or a shell in its folder without tmux.
   * tmux's mouse mode is on so scrolling scrolls its history (without it, tmux's screen has no scrollback and the
   * terminal turns a scroll into arrow keys, typed into the shell).
   * An automation's tab (auto-…) only ever shows its run (see attachRun); running: it's going now.
   */
  terminalCommand(id: string, label: unknown, running = false): { command: string; name: string; machineId: string | null } {
    const p = this.get(id)
    const l = slug(String(label ?? '')) || '1'
    const name = this.prefix(p) + l
    const windows = Boolean(p.machineId && this.ctx.machines?.get(p.machineId).os === 'windows')
    // (on Windows it's told to open Git Bash: psmux's own choice may be PowerShell)
    const command = `bash -lc ${sh(`${p.machineId ? OTHER_MACHINE : CODEX_HOME_ENV}cd ${sh(p.dir)} 2>/dev/null || cd; if command -v tmux >/dev/null; then ${l.startsWith('auto-') ? attachRun(name, running, windows) : `exec env -u CODEX_HOME tmux new-session -A -s ${sh(name)} -c ${sh(p.dir)}${windows ? " 'bash -l'" : CODEX_TAB} ${tabOptions(windows)}`}; else ${followRun(name)}exec "\${SHELL:-bash}" -l; fi`)}`
    return { command, name, machineId: p.machineId ?? null }
  }

  async killSession(id: string, name: string) {
    const p = this.get(id)
    if (!name.startsWith(this.prefix(p))) throw new ProjectError(400, 'Not one of this project’s sessions.')
    await this.sshOf(p).exec(`tmux kill-session -t ${sh(name)} 2>/dev/null; true`)
  }
}

/**
 * How long what a session starts with may be. Claude Code takes at most 10,000 characters from a hook: of anything
 * longer, the session only sees the first 2,000 and the name of a file with the rest, so the newest memory is lost.
 */
export const START_CHARS = 9_500
const SKILLS_CHARS = 1_200
/** how much of the memory note may be in it, and how much always is */
const MEMORY_CHARS = 6_000
const MEMORY_LEAST = 2_000
/** the to-dos named in it (a run is told its own; list_tasks has them all), and how much of each */
const TASKS_NAMED = 8
const TASK_CHARS = 140

const clip = (s: string, max: number) => (s.length > max ? s.slice(0, max - 1).trimEnd() + '…' : s)

/** The context notes in at most max characters: one too long for what's left is cut, and those after it are named. */
export function fitContext(list: ContextNote[], max: number): string {
  if (!list.length) return ''
  const NAMED = 5
  const name = (c: ContextNote) => `- ${clip(c.note.title || 'Untitled', 60)} (id: ${c.note.id})`
  const named = (rest: ContextNote[]) =>
    rest.length ? `Not shown, as there's no room: read these too before you start (get_context, or read_note):\n${rest.slice(0, NAMED).map(name).join('\n')}${rest.length > NAMED ? `\n- and ${rest.length - NAMED} more (get_context)` : ''}` : ''
  const CUT = '\n…(cut here: read_note has the rest, read it before you start)'
  let out = '## What the user wants you to know'
  for (let i = 0; i < list.length; i++) {
    const full = contextMarkdown([list[i]])
    const after = named(list.slice(i + 1))
    const room = max - out.length - 2
    // it fits whole, and so does naming the ones after it
    if (full.length + (after ? after.length + 2 : 0) <= room) {
      out += `\n\n${full}`
      continue
    }
    const part = room - CUT.length - (after ? after.length + 2 : 0)
    if (part >= 500) return `${out}\n\n${full.slice(0, part).trimEnd()}${CUT}${after ? `\n\n${after}` : ''}`
    return `${out}\n\n${named(list.slice(i))}`
  }
  return out
}

/** The memory note's newest entries that fit in max characters, cut between entries (lines starting "- " or "## "), with the start of what's above them kept. */
export function recentMemory(md: string, max: number): string {
  if (md.length <= max) return md
  const lines = md.split('\n')
  const isEntry = (l: string) => /^(- |## )/.test(l)
  const firstEntry = lines.findIndex(isEntry)
  const note = '…(older entries left out: read_note has them all)'
  if (firstEntry < 0) return `${note}\n\n${md.slice(-Math.max(0, max - note.length - 2))}`
  const head = clip(lines.slice(0, firstEntry).join('\n').trim(), Math.floor(max / 4))
  const room = max - note.length - 2 - (head ? head.length + 2 : 0)
  let from = lines.length
  let last = -1
  for (let i = lines.length - 1, size = 0; i >= firstEntry; i--) {
    size += lines[i].length + 1
    if (!isEntry(lines[i])) continue
    if (last < 0) last = i
    if (size > room) break
    from = i
  }
  // (the newest entry alone can be longer: its start says what it's about)
  const kept = from < lines.length ? lines.slice(from).join('\n').trim() : clip(lines.slice(last).join('\n').trim(), room)
  return [head, from > firstEntry ? note : '', kept].filter(Boolean).join('\n\n')
}
