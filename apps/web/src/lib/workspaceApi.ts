import { api } from './api'
import { Store } from './store'
import { settings } from './settings'
import { biometricSecrets } from './biometric'

/**
 * The workspace's side of the server (projects.ts): calls carry the unlock
 * the terminal's password gave, kept for this tab only (sessionStorage), and
 * forgotten when the server says it's locked again.
 */

/** Another repository of a project, on the same computer. */
export interface ProjectRepo {
  id: string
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
/** How a project is run and previewed (server: runs.ts) */
export interface RunConfig {
  /** a command that serves it on a port, or plain HTML files */
  kind: 'command' | 'files'
  command: string
  /** null: the one its output names */
  port: number | null
  /** null: the project's own computer; 'server', or a machine's id */
  where: string | null
  /** in the project's folder ('' itself), or a folder on the other computer */
  dir: string
  pull: boolean
}
export interface RunSuggestion {
  kind: RunConfig['kind']
  command: string
  port: number | null
  dir: string
  from: string
}
export interface RunView {
  run: RunConfig | null
  status: { state: 'running' | 'ended' | 'stopped' | 'none' | 'unknown'; code: number | null; log: string; /** the port saved, else the one its output names */ port: number | null; ports: number[]; answering: boolean; error: string | null }
  /** the address previews open at, apart from Nodaro's own (server: previewServer.ts) */
  preview: { address: string; port: number; addressSet: boolean; listening: boolean }
  messages?: string[]
}
/** The run's terminal tab (server: RUN_TAB) */
export const RUN_TAB = 'run'

export interface Project {
  id: string
  name: string
  dir: string
  /** its other repositories; `dir` is the main one */
  repos?: ProjectRepo[]
  /** on another computer (Machines.tsx); none: on the server */
  machineId?: string | null
  /** other computers Claude working on it may run commands on: machine ids, or 'server' */
  alsoOn?: string[]
  /** when an Automation finishes one of its to-dos: commit and push, a branch per to-do, or nothing; none: commit and push when it has CI */
  commitMode?: 'main' | 'branch' | 'off'
  /** also commit changes no AI to-do made, on their own */
  commitRest?: boolean
  /** commits wait for your approval before they're pushed */
  reviewFirst?: boolean
  /** how it's run (PreviewTab.tsx) */
  run?: RunConfig
  /** the AI its terminal tabs and new automations start with; none: Claude Code */
  ai?: 'codex'
  folderId: string | null
  memoryNoteId: string | null
  keyId: string | null
  createdAt: number
}
export interface DirEntry {
  name: string
  dir: boolean
  size: number
  mtime: number
}
export interface FileData {
  path: string
  content: string | null
  binary: boolean
  size: number
  mtime: number
  tooBig: boolean
}
export interface GitStatus {
  git: boolean
  branch: string | null
  upstream: string | null
  ahead: number
  behind: number
  files: { path: string; x: string; y: string; from?: string }[]
  remote: string | null
  web: string | null
  pr: { url: string; number: number; title: string; state: string } | null
  log: { hash: string; subject: string; author: string; at: number; pushed: boolean }[]
  branches: string[]
  defaultBranch: string | null
  github: 'ok' | 'signed-out' | 'missing' | null
  /** the other computer the project is on; null: the server */
  computer: string | null
  /** git knows who commits */
  identity: boolean
}
/** Connect GitHub in the app (server: githubLogin.ts) */
export type GithubLogin =
  | { state: 'idle' }
  | { state: 'waiting'; code: string; url: string; expiresAt: number }
  | { state: 'finishing' }
  | { state: 'done'; login: string | null; identity: string | null }
  | { state: 'failed'; error: string }
export interface Session {
  name: string
  label: string
  windows: number
  attached: boolean
  created: number
}

/*
 * Where the unlock is kept:
 *  - for this visit (sessionStorage) – the usual;
 *  - remembered on this device (30 days unused): in the iPhone / iPad app behind
 *    Face ID in the Keychain, so opening takes a glance; in a browser in
 *    localStorage. The server accepts it only with this device's own key, and a
 *    new terminal password, Lock, or Forget (Settings › Advanced › Workspace) ends it.
 */
const KEY = 'nodaro.workspaceUnlock'
const REMEMBERED = 'nodaro.workspaceRemembered'
const BIO_KEY = 'terminal:unlock'
type Unlock = { token: string | null; until: number }
export const unlockState = new Store<Unlock>(read())

function parse(raw: string | null): Unlock | null {
  try {
    const v = JSON.parse(raw ?? 'null') as { token: string | null; until: number } | null
    if (v && v.until > Date.now()) return v
  } catch {
    /* none */
  }
  return null
}

function read(): Unlock {
  try {
    const r = parse(localStorage.getItem(REMEMBERED))
    if (r?.token) return r
    return parse(sessionStorage.getItem(KEY)) ?? { token: null, until: 0 }
  } catch {
    return { token: null, until: 0 }
  }
}

export function setUnlock(v: Unlock) {
  unlockState.set(v)
  try {
    if (v.token) sessionStorage.setItem(KEY, JSON.stringify(v))
    else {
      sessionStorage.removeItem(KEY)
      localStorage.removeItem(REMEMBERED)
    }
  } catch {
    /* private mode */
  }
}

/** Is there a remembered unlock behind Face ID to ask for? */
export const rememberedWithFaceId = () => {
  const r = parse(localStorage.getItem(REMEMBERED))
  return Boolean(r && !r.token)
}

/** The remembered unlock, after Face ID. */
export async function unlockWithFaceId(): Promise<boolean> {
  const r = parse(localStorage.getItem(REMEMBERED))
  if (!r) return false
  const token = await biometricSecrets.read(BIO_KEY, 'Open the workspace')
  if (!token) return false
  setUnlock({ token, until: r.until })
  return true
}

export async function unlock(password: string, remember: boolean) {
  const r = await api<{ token: string; until: number; remembered: boolean }>('POST', '/api/terminal/unlock', { password, remember })
  setUnlock({ token: r.token, until: r.until })
  if (!r.remembered) return
  if (await biometricSecrets.available()) {
    // the token in the Keychain behind Face ID; here only that there is one
    await biometricSecrets.save(BIO_KEY, r.token)
    localStorage.setItem(REMEMBERED, JSON.stringify({ token: null, until: r.until }))
  } else localStorage.setItem(REMEMBERED, JSON.stringify({ token: r.token, until: r.until }))
}

export async function lock() {
  const token = unlockState.get().token
  setUnlock({ token: null, until: 0 })
  void biometricSecrets.remove(BIO_KEY)
  if (token) await wapi('POST', '/api/terminal/lock', undefined, token).catch(() => {})
}

/** A workspace call: the server's JSON API, with the unlock. */
export async function wapi<T>(method: string, path: string, body?: unknown, unlockToken?: string): Promise<T> {
  const token = unlockToken ?? unlockState.get().token ?? ''
  const res = await fetch(settings.get().serverUrl.replace(/\/$/, '') + path, {
    method,
    headers: { Authorization: `Bearer ${settings.get().token}`, 'X-Terminal-Unlock': token, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
  const json = (await res.json().catch(() => ({}))) as { error?: string }
  if (res.status === 423) {
    setUnlock({ token: null, until: 0 })
    void biometricSecrets.remove(BIO_KEY)
  }
  if (!res.ok) throw Object.assign(new Error(json.error ?? `Server error ${res.status}`), { status: res.status })
  return json as T
}

export const q = (p: string) => encodeURIComponent(p)

/** A project's files or git: `/api/projects/<id>/<what>`, in one of its other repositories when `repo` is given. */
export function projectUrl(project: string, repo: string | null | undefined, what: string, params: Record<string, string> = {}): string {
  const all = Object.entries({ ...params, ...(repo ? { repo } : {}) }).map(([k, v]) => `${k}=${q(v)}`)
  return `/api/projects/${project}/${what}${all.length ? `?${all.join('&')}` : ''}`
}

/** The name of the AI a project works with. */
export const aiName = (p: Pick<Project, 'ai'> | null | undefined) => (p?.ai === 'codex' ? 'Codex' : 'Claude')

/** Said to Claude Code as it starts in a terminal tab: it may work in the project's other repositories too. */
export const addDirs = (p: Pick<Project, 'repos'> | null) => (p?.repos?.length ? ` --add-dir ${p.repos.map((r) => `'${r.dir.replace(/'/g, `'\\''`)}'`).join(' ')}` : '')
