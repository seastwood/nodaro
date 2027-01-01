import { StringDecoder } from 'node:string_decoder'
import fs from 'node:fs'
import net from 'node:net'
import type { Duplex } from 'node:stream'
import { Client, type SFTPWrapper } from 'ssh2'
import type { Config } from './config'
import { keyBlob, terminalPaths } from './terminal'
import { windowsPtyCommand, winSftpPath } from './windowsSetup'

/**
 * The terminal's user, for the workspace
 * ======================================
 *
 * The Nodaro service is sandboxed: it can't see your home folder, your
 * projects or your git. The workspace (projects.ts) reaches them the way the
 * terminal does – logged in to this machine over SSH as the user set up for
 * the terminal (terminal-setup) – to list and read files, save them, and run
 * git. One connection is kept while it's used and closed after a few idle
 * minutes.
 */

const IDLE_MS = 5 * 60_000
const EXEC_MS = 30_000
const MAX_OUTPUT = 4 * 1024 * 1024
/** SSH servers allow about 10 channels on one connection (MaxSessions): stay well under, and queue the rest */
const MAX_CHANNELS = 6

/** Another machine couldn't be reached or logged in to (offline, asleep, its key not added…). */
export class SshError extends Error {
  readonly status = 503
}

/** What went wrong reaching another machine, said plainly. */
export function sshProblem(where: string, e: Error, windows = false): string {
  const m = e.message
  if (/ECONNREFUSED/.test(m))
    return windows
      ? `${where} refused the SSH connection: OpenSSH Server isn’t running there. Run the Windows setup (Workspace: ⋯ › Computers) in PowerShell as administrator.`
      : `${where} refused the SSH connection: switch on Remote Login (on a Mac: System Settings › General › Sharing).`
  if (/EHOSTUNREACH|ENETUNREACH|ETIMEDOUT|EHOSTDOWN|ENOTFOUND|EAI_AGAIN|Timed out/i.test(m))
    return windows
      ? `${where} can’t be reached: asleep, away from this network, or Windows Firewall is blocking port 22 (the Windows setup opens it).`
      : `${where} is offline: it can’t be reached (asleep, or away from this network?).`
  if (/authentication/i.test(m))
    return windows
      ? `${where} turned down Nodaro’s key. On Windows an administrator’s key must be in C:\\ProgramData\\ssh\\administrators_authorized_keys (not ~/.ssh), with strict permissions: the Windows setup (Workspace: ⋯ › Computers) puts it in the right place. Check the user name too.`
      : `${where} turned down Nodaro’s key: add its line to ~/.ssh/authorized_keys there (Workspace: ⋯ › Computers).`
  if (/host.*(verif|key)|Handshake failed/i.test(m)) return `${where} answered with a different host key than the one you confirmed. If you reinstalled it, remove the machine and add it again; otherwise something is in the way.`
  return `${where}: ${m}`
}

/** A word for sh, safely quoted. */
export const sh = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`

export interface ExecResult {
  code: number
  stdout: string
  stderr: string
  /** the connection went away under it: how it ended isn't known, and it may still be going there */
  lost?: true
}

/** A command took longer than it may (it was given up on; what it started may still be going). */
export class ExecTimeout extends Error {}

/** A command running in a terminal of its own (UserSsh.pty). */
export interface PtyChannel {
  onData(fn: (text: string) => void): void
  onClose(fn: () => void): void
  write(text: string): void
  close(): void
}

export interface DirEntry {
  name: string
  dir: boolean
  size: number
  mtime: number
}

/** Where a UserSsh logs in: a host, as whom, with which key, and the host key it must have. */
export interface SshTarget {
  host: string
  port: number
  username: string
  privateKey: Buffer
  /** the pinned host key's blob (null: nothing pinned, so nothing is trusted) */
  hostKey: Buffer | null
  /** what to call it in messages ("the server", "MacBook") */
  label?: string
  /** run before each command (OTHER_MACHINE) */
  prefix?: string
  /** a Windows PC (bash there is Git Bash): its SFTP paths are C:/…, not /c/… */
  windows?: boolean
}

/**
 * Before each command on another computer: bash there (a Mac's login shell is zsh) doesn't read zsh's
 * PATH, so Homebrew's and ~/.local/bin (claude) are added; and macOS has no `timeout` (git push and
 * pull use it): coreutils' gtimeout if it's there, or else the command without a time limit.
 * Claude Code on a Mac keeps its sign-in in the Keychain, which a login over SSH usually can't open
 * ("Not logged in · Please run /login"): a token from `claude setup-token` saved in CLAUDE_TOKEN_FILE is used instead.
 */
export const CLAUDE_TOKEN_FILE = '~/.config/nodaro/claude-token'
/** Before the rename the folder was ~/.config/reconnotes: move it, and leave a link so old project hooks still find their keys. */
export const LEGACY_CONFIG = `[ -d "$HOME/.config/reconnotes" ] && [ ! -L "$HOME/.config/reconnotes" ] && [ ! -e "$HOME/.config/nodaro" ] && mv "$HOME/.config/reconnotes" "$HOME/.config/nodaro" && ln -s nodaro "$HOME/.config/reconnotes"; `
/** That token, when it's there (the file wins over an older one already in the environment, e.g. tmux's). */
export const CLAUDE_TOKEN_ENV = `${LEGACY_CONFIG}[ -s "$HOME/.config/nodaro/claude-token" ] && export CLAUDE_CODE_OAUTH_TOKEN="$(tr -d ' \\n\\r' < "$HOME/.config/nodaro/claude-token")"; `
/**
 * Codex's sign-in made in Nodaro is in a folder of its own, used once it's there (codexSignIn.ts). So it can be another
 * ChatGPT account than the one in ~/.codex, which the ChatGPT and Codex apps and your own terminal on that computer go on using.
 */
export const CODEX_OWN_HOME = '"$HOME/.config/nodaro/codex"'
export const CODEX_HOME_ENV = `[ -s ${CODEX_OWN_HOME}/auth.json ] && export CODEX_HOME=${CODEX_OWN_HOME}; `
export const OTHER_MACHINE = `export PATH="$HOME/.local/bin:$HOME/bin:/opt/homebrew/bin:/opt/homebrew/sbin:/usr/local/bin:$PATH"; command -v timeout >/dev/null || { timeout() { if command -v gtimeout >/dev/null; then gtimeout "$@"; else shift; "$@"; fi; }; export -f timeout; }; ${CLAUDE_TOKEN_ENV}${CODEX_HOME_ENV}`

/**
 * Before each command on the server: ~/.local/bin (claude, codex) is put on the PATH rather than left to the
 * user's dotfiles. ~/.profile adds it, but bash skips that file when there's a ~/.bash_profile (even an empty
 * one), and ~/.bashrc stops at once in a shell nobody types in: Claude then looked uninstalled however often
 * it was installed.
 */
export const SERVER_PATH = 'export PATH="$HOME/.local/bin:$HOME/bin:$PATH"; '

/** The server itself, as terminal-setup left it. */
export function serverTarget(config: Pick<Config, 'dataDir' | 'terminalUser' | 'terminalHost' | 'terminalPort'>): SshTarget {
  const p = terminalPaths(config.dataDir)
  return { host: config.terminalHost, port: config.terminalPort, username: config.terminalUser!, privateKey: fs.readFileSync(p.key), hostKey: keyBlob(fs.readFileSync(p.hostKey, 'utf8')), label: 'the server', prefix: SERVER_PATH + CLAUDE_TOKEN_ENV + CODEX_HOME_ENV }
}

/** This machine's port, on IPv4 or IPv6 (Vite on some systems listens on ::1 only). */
async function localPort(port: number): Promise<Duplex> {
  const to = (host: string) =>
    new Promise<net.Socket>((resolve, reject) => {
      const s = net.connect(port, host)
      s.once('connect', () => (s.off('error', reject), resolve(s)))
      s.once('error', reject)
    })
  return to('127.0.0.1').catch((e: Error) => to('::1').catch(() => Promise.reject(e)))
}

export class UserSsh {
  private conn: Promise<{ client: Client; sftp: SFTPWrapper }> | null = null
  private idle: NodeJS.Timeout | null = null
  private home: string | null = null
  private open = 0
  /** connections to its ports, and files being streamed, for previews (they aren't among SSH's ~10 sessions) */
  private through = 0
  private waiting: (() => void)[] = []

  /** One of the connection's channels, for as long as `fn` runs (the rest wait their turn). */
  private async channel<T>(fn: () => Promise<T>): Promise<T> {
    if (this.open >= MAX_CHANNELS) await new Promise<void>((r) => this.waiting.push(r))
    this.open++
    try {
      return await fn()
    } finally {
      this.open--
      this.waiting.shift()?.()
    }
  }

  private target: () => SshTarget

  /** The server itself (the terminal's user), or another machine (machines.ts). */
  constructor(where: Pick<Config, 'dataDir' | 'terminalUser' | 'terminalHost' | 'terminalPort'> | (() => SshTarget)) {
    this.target = typeof where === 'function' ? where : () => serverTarget(where)
  }

  /** called with the connection each time one is made (machines.ts opens its notes tunnel on it) */
  onConnect: ((client: Client) => void) | null = null
  /** don't close it when idle (a machine's notes tunnel lives on it) */
  keepOpen = false
  /** after a failed login, fail at once for this long with the same error (a machine that's offline) */
  failFastMs = 0
  /** told when a login fails */
  onFail: ((e: Error) => void) | null = null
  private lastFail: { at: number; error: Error } | null = null

  private prefix = ''
  /** a path as Nodaro has it (bash's) → as the SFTP server takes it */
  private fsPath = (p: string) => p
  private windows = false

  private connect(): Promise<{ client: Client; sftp: SFTPWrapper }> {
    if (this.conn) return this.conn
    if (this.failFastMs && this.lastFail && Date.now() - this.lastFail.at < this.failFastMs) return Promise.reject(this.lastFail.error)
    let t: SshTarget
    try {
      t = this.target()
    } catch (e) {
      return Promise.reject(e)
    }
    this.prefix = t.prefix ?? ''
    this.windows = Boolean(t.windows)
    this.fsPath = t.windows ? winSftpPath : (p) => p
    const pinned = t.hostKey
    const where = t.label ?? 'the server'
    const attempt: Promise<{ client: Client; sftp: SFTPWrapper }> = new Promise((resolve, reject) => {
      const client = new Client()
      let settled = false
      const fail = (e: Error) => {
        if (!settled) ((settled = true), reject(e))
      }
      // only this attempt is forgotten: a late "closed" from an old connection mustn't drop a newer one
      const drop = () => {
        if (this.conn === attempt) this.conn = null
      }
      const timer = setTimeout(() => (fail(where === 'the server' ? new Error('The server couldn’t log in over SSH in time.') : new SshError(`${where} is offline: it didn’t answer over SSH in time (asleep, or away from this network?).`)), client.end()), 20_000)
      client
        .on('ready', () =>
          client.sftp((err, sftp) => {
            clearTimeout(timer)
            if (err) {
              fail(err)
              client.end()
              return
            }
            settled = true
            resolve({ client, sftp })
            try {
              this.onConnect?.(client)
            } catch {
              /* its own business */
            }
          }),
        )
        .on('error', (e) => (clearTimeout(timer), drop(), fail(where === 'the server' ? e : new SshError(sshProblem(where, e, t.windows)))))
        // closed before it was ready (no error said why): fail, never hang
        .on('close', () => (clearTimeout(timer), drop(), fail(where === 'the server' ? new Error('The SSH connection closed.') : new SshError(`${where} closed the SSH connection.`))))
        .connect({
          host: t.host,
          port: t.port,
          username: t.username,
          privateKey: t.privateKey,
          readyTimeout: 10_000,
          keepaliveInterval: 30_000,
          algorithms: { serverHostKey: ['ssh-ed25519'] },
          hostVerifier: (key: Buffer) => Boolean(pinned && key.equals(pinned)),
        })
    })
    this.conn = attempt
    // a failed attempt isn't kept: the next call tries again
    attempt.then(
      () => (this.lastFail = null),
      (e: Error) => {
        if (this.conn === attempt) this.conn = null
        this.lastFail = { at: Date.now(), error: e }
        this.onFail?.(e)
      },
    )
    return this.conn
  }

  private touch() {
    if (this.idle) clearTimeout(this.idle)
    if (this.keepOpen) return
    // idle means nothing running on it: a long command (an automation's run, a terminal tab) keeps it open.
    // Closing it under one cut that run off: the server thought it ended while Claude went on working, and
    // the next run started for the project killed it mid-work (its tokens wasted)
    this.idle = setTimeout(() => (this.open > 0 || this.through > 0 ? this.touch() : this.close()), IDLE_MS)
    this.idle.unref?.()
  }

  close() {
    const c = this.conn
    this.conn = null
    void c?.then(({ client }) => client.end()).catch(() => {})
  }

  /** Run a command as the user (through their login shell, so their PATH: git, gh, claude). */
  async exec(command: string, opts: { input?: string; timeoutMs?: number; onStderr?: (chunk: string) => void } = {}): Promise<ExecResult> {
    const { client } = await this.connect()
    this.touch()
    return this.channel(() => new Promise<ExecResult>((resolve, reject) => {
      client.exec(`bash -lc ${sh(this.prefix + command)}`, (err, stream) => {
        // the connection closed before the server answered: it may have started
        if (err && /No response from server/.test(err.message)) return resolve({ code: 1, stdout: '', stderr: '', lost: true })
        if (err) return reject(err)
        const out: Buffer[] = []
        const errs: Buffer[] = []
        let size = 0
        const timer = setTimeout(() => {
          stream.close()
          reject(new ExecTimeout(`took longer than ${Math.round((opts.timeoutMs ?? EXEC_MS) / 1000)} seconds`))
        }, opts.timeoutMs ?? EXEC_MS)
        stream.on('data', (d: Buffer) => {
          size += d.length
          if (size <= MAX_OUTPUT) out.push(d)
        })
        let errSize = 0
        const dec = new StringDecoder('utf8')
        stream.stderr.on('data', (d: Buffer) => {
          if (opts.onStderr) opts.onStderr(dec.write(d))
          errSize += d.length
          if (errSize <= MAX_OUTPUT) errs.push(d)
        })
        // killed by a signal: no exit code – that's a failure, not a success. Neither code nor signal: the connection dropped
        stream.on('close', (code?: number | null, signal?: string) => {
          clearTimeout(timer)
          resolve({ code: typeof code === 'number' ? code : 1, stdout: Buffer.concat(out).toString('utf8'), stderr: Buffer.concat(errs).toString('utf8'), ...(typeof code !== 'number' && !signal ? { lost: true as const } : {}) })
        })
        if (opts.input !== undefined) stream.end(opts.input)
        else stream.end()
      })
    }))
  }

  /**
   * Run a command in a terminal of its own (a pty), to talk to it: what it prints comes in as data (stdout and
   * stderr together, as on a screen), and what's written goes to it as typed. Holds one of the connection's channels until it ends.
   */
  async pty(command: string, size: { cols: number; rows: number } = { cols: 200, rows: 50 }): Promise<PtyChannel> {
    const { client } = await this.connect()
    this.touch()
    let release!: () => void
    const held = new Promise<void>((r) => (release = r))
    void this.channel(() => held)
    const line = `bash -lc ${sh(this.prefix + command)}`
    return new Promise((resolve, reject) =>
      client.exec(this.windows ? windowsPtyCommand(line) : line, { pty: { term: 'xterm-256color', ...size } }, (err, stream) => {
        if (err) return (release(), reject(err))
        stream.on('close', () => (release(), this.touch()))
        resolve({
          onData: (fn) => {
            const out = new StringDecoder('utf8')
            const errs = new StringDecoder('utf8')
            stream.on('data', (d: Buffer) => fn(out.write(d)))
            stream.stderr.on('data', (d: Buffer) => fn(errs.write(d)))
          },
          onClose: (fn) => stream.on('close', () => fn()),
          write: (s) => void stream.write(s),
          close: () => stream.close(),
        })
      }),
    )
  }

  /**
   * A connection to a port of that computer's own (a dev server on its localhost), for a preview. On this
   * machine straight to it: the terminal's key may not forward ports (terminal-setup says so in authorized_keys).
   */
  async forward(port: number): Promise<Duplex> {
    const t = this.target()
    if (!t.prefix?.startsWith(OTHER_MACHINE) && /^(127\.|::1$|localhost$)/.test(t.host)) return localPort(port)
    const { client } = await this.connect()
    this.touch()
    return new Promise((resolve, reject) =>
      client.forwardOut('127.0.0.1', 0, 'localhost', port, (err, ch) => {
        if (err) return reject(/prohibited/i.test(err.message) ? new SshError(`SSH on ${t.label ?? 'the server'} doesn’t let Nodaro reach its ports: allow AllowTcpForwarding in its sshd_config.`) : err)
        this.hold(ch)
        // what node's http expects of a socket
        const s = ch as unknown as Record<string, unknown>
        for (const k of ['setKeepAlive', 'setNoDelay', 'setTimeout', 'ref', 'unref']) s[k] ??= () => ch
        s.destroySoon ??= () => ch.destroy()
        resolve(ch)
      }),
    )
  }

  /** keep the connection while this is going */
  private hold(s: Duplex | NodeJS.ReadableStream) {
    this.through++
    let done = false
    s.once('close', () => {
      if (done) return
      done = true
      this.through--
      this.touch()
    })
  }

  /** A path with its links followed, as the SFTP server has it (null: not there). */
  async realpath(file: string): Promise<string | null> {
    const { sftp } = await this.connect()
    this.touch()
    return new Promise((resolve) => sftp.realpath(this.fsPath(file), (err, p) => resolve(err || !p ? null : p)))
  }

  /** A file from byte `start` to `end` (both included), as it's read. */
  async stream(file: string, start: number, end: number): Promise<NodeJS.ReadableStream> {
    const { sftp } = await this.connect()
    this.touch()
    const s = sftp.createReadStream(this.fsPath(file), { start, end })
    this.hold(s)
    return s
  }

  /** The user's home folder. */
  async homeDir(): Promise<string> {
    if (this.home) return this.home
    const r = await this.exec('printf %s "$HOME"')
    this.home = r.stdout.trim() || `/home/${this.target().username}`
    return this.home
  }

  async list(dir: string): Promise<DirEntry[]> {
    const { sftp } = await this.connect()
    this.touch()
    return new Promise((resolve, reject) =>
      sftp.readdir(this.fsPath(dir), (err, list) => {
        if (err) return reject(new Error(err.message === 'No such file' ? 'That folder doesn’t exist.' : err.message))
        resolve(list.map((e) => ({ name: e.filename, dir: e.attrs.isDirectory(), size: e.attrs.size, mtime: e.attrs.mtime * 1000 })))
      }),
    )
  }

  async stat(file: string): Promise<{ dir: boolean; file: boolean; size: number; mtime: number } | null> {
    const { sftp } = await this.connect()
    this.touch()
    return new Promise((resolve) => sftp.stat(this.fsPath(file), (err, a) => resolve(err ? null : { dir: a.isDirectory(), file: a.isFile(), size: a.size, mtime: a.mtime * 1000 })))
  }

  async read(file: string, max: number): Promise<Buffer> {
    const { sftp } = await this.connect()
    this.touch()
    return new Promise((resolve, reject) => {
      const chunks: Buffer[] = []
      let size = 0
      const s = sftp.createReadStream(this.fsPath(file), { start: 0, end: max - 1 })
      s.on('data', (d: Buffer) => {
        size += d.length
        chunks.push(d)
      })
      s.on('error', (e: Error) => reject(e))
      s.on('close', () => resolve(Buffer.concat(chunks, size)))
    })
  }

  /**
   * Save a file safely: written beside it first, with its permissions, then put in its place in one
   * step – a dropped connection never leaves half a file. A link is followed (the file it points at is
   * saved). Where that can't be done – a folder you can't add files to, an SFTP server without
   * OpenSSH's one-step rename – it's written in place, as an editor would; the file is never deleted first.
   */
  async write(file: string, data: Buffer): Promise<void> {
    const { sftp } = await this.connect()
    this.touch()
    const call = (fn: (cb: (err: Error | null | undefined) => void) => void) => new Promise<void>((resolve, reject) => fn((err) => (err ? reject(err) : resolve())))
    const asked = this.fsPath(file)
    const target = await new Promise<string>((r) => sftp.realpath(asked, (err, p) => r(err || !p ? asked : p)))
    const mode = await new Promise<number | null>((r) => sftp.stat(target, (err, a) => r(err ? null : a.mode & 0o7777)))
    const inPlace = () => call((cb) => sftp.writeFile(target, data, mode === null ? {} : { mode }, cb))
    const tmp = `${target}.nodaro-${Date.now().toString(36)}.tmp`
    try {
      await call((cb) => sftp.writeFile(tmp, data, { mode: mode ?? 0o644 }, cb))
    } catch {
      return inPlace()
    }
    try {
      if (mode !== null) await call((cb) => sftp.chmod(tmp, mode, cb))
      await call((cb) => sftp.ext_openssh_rename(tmp, target, cb))
    } catch {
      try {
        await inPlace()
      } finally {
        sftp.unlink(tmp, () => {})
      }
    }
  }
}
