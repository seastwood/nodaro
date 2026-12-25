import crypto from 'node:crypto'
import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import { Client } from 'ssh2'
import type { Store } from './store'
import { log } from './log'
import { OTHER_MACHINE, UserSsh, sh, sshProblem, type SshTarget } from './userSsh'
import { isWindowsUname, windowsSetup, windowsShellProblem } from './windowsSetup'
import { newSshKey, sshKeyWorks } from './sshKey'

/**
 * Machines: projects on another computer
 * ======================================
 *
 * A project's code can live on another computer (your MacBook) instead of the
 * server. The server logs in to it over SSH, the way it logs in to itself for
 * the workspace (userSsh.ts): its files, git, terminal tabs (tmux there) and
 * Automation runs all happen on that machine.
 *
 *   - A key only Nodaro has (in the server's data folder). You add its one
 *     public line to ~/.ssh/authorized_keys on the machine: nothing else gets in.
 *   - The machine's host key is pinned the first time: Nodaro shows its
 *     fingerprint, you confirm it, and from then on only that machine is trusted.
 *   - Claude on the machine reaches your notes through a tunnel inside the same
 *     SSH connection: 127.0.0.1:<tunnelPort> on the machine is the Nodaro
 *     server. No certificates, no firewall rules. While a machine has projects
 *     its connection is kept open (and made again when it comes back online).
 *   - Asleep or away: its projects say "MacBook is offline" until it's back.
 *   - A Windows PC works the same way once Git Bash is its SSH shell: one
 *     PowerShell block sets that up (windowsSetup.ts).
 *   - More than one user on a computer: each is a machine of its own (same
 *     address, another user). The host key confirmed for one is the computer's,
 *     so the others take it over without asking again.
 */

export interface Machine {
  id: string
  name: string
  host: string
  port: number
  user: string
  /** 'windows': a Windows PC (Git Bash as its SSH shell, its own setup); unset: a Mac or Linux */
  os?: 'windows'
  /** the confirmed host key's blob (base64); null until you confirm its fingerprint */
  hostKey: string | null
  /** on the machine, 127.0.0.1:tunnelPort reaches this server (for Claude's notes tools) */
  tunnelPort: number
  createdAt: number
}

export interface MachineStatus {
  online: boolean | null
  error: string | null
  /** the notes tunnel is open on the machine */
  tunnel: boolean
  tunnelError: string | null
  at: number | null
}

const SETTING = 'workspace.machines'
const TUNNEL_PORT = 47787
const TICK_MS = 60_000
/** after a failed login, say it's offline straight away for this long (instead of waiting 10 s each time) */
const FAIL_FAST_MS = 20_000

export class MachineError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message)
  }
}

/** "SHA256:…", as `ssh-keygen -lf` prints it. */
export function fingerprint(blob: Buffer): string {
  return `SHA256:${crypto.createHash('sha256').update(blob).digest('base64').replace(/=+$/, '')}`
}

/** The name a computer gets when none is given: macbook.local → macbook; an IP address stays whole (not "192"). */
export function defaultName(host: string): string {
  if (/^[\d.]+$/.test(host) || host.includes(':')) return host
  return host.split('.')[0] || host
}

/** A host name or address, without anything sh or ssh would read as more. */
export function cleanHost(s: unknown): string {
  const h = String(s ?? '').trim()
  if (!/^[A-Za-z0-9._:-]{1,253}$/.test(h) || h.startsWith('-')) throw new MachineError(400, 'Give the machine’s host name or address (like macbook.local, 192.168.1.20 or its Tailscale/WireGuard name).')
  return h
}

export function cleanUser(s: unknown): string {
  const u = String(s ?? '').trim()
  if (!/^[A-Za-z0-9._][A-Za-z0-9._-]{0,63}$/.test(u)) throw new MachineError(400, 'Give your user name on that machine (on a Mac: the short name, as `whoami` prints it).')
  return u
}

export class Machines {
  private conns = new Map<string, UserSsh>()
  private status = new Map<string, MachineStatus>()
  private timer: NodeJS.Timeout | null = null
  private firstTick: NodeJS.Timeout | null = null
  private keyDir: string

  constructor(
    private ctx: {
      store: Store
      dataDir: string
      /** where the tunnel's connections go: this server */
      localPort: number
      localHost: string
      /** machine ids that have projects (their connection is kept open) */
      inUse: () => Set<string>
    },
  ) {
    this.keyDir = path.join(ctx.dataDir, 'machines')
  }

  list(): Machine[] {
    return this.ctx.store.getSetting<Machine[]>(SETTING) ?? []
  }

  get(id: string): Machine {
    const m = this.list().find((x) => x.id === id)
    if (!m) throw new MachineError(404, 'No such machine (it was removed?).')
    return m
  }

  private save(list: Machine[]) {
    this.ctx.store.setSetting(SETTING, list)
  }

  /** Nodaro' own key for machines: made the first time it's needed. */
  private key(): { privateKey: Buffer; publicLine: string } {
    const priv = path.join(this.keyDir, 'id_ed25519')
    const pub = `${priv}.pub`
    // (a pair that can't be read never let anyone in: older versions could make one, see sshKey.ts)
    if (!fs.existsSync(priv) || !fs.existsSync(pub) || !sshKeyWorks({ private: fs.readFileSync(priv), public: fs.readFileSync(pub) })) {
      const k = newSshKey('nodaro-workspace')
      fs.mkdirSync(this.keyDir, { recursive: true, mode: 0o700 })
      fs.writeFileSync(priv, k.private, { mode: 0o600 })
      fs.writeFileSync(pub, `${k.public.trim()}\n`, { mode: 0o644 })
    }
    return { privateKey: fs.readFileSync(priv), publicLine: fs.readFileSync(pub, 'utf8').trim() }
  }

  /** The line to add to ~/.ssh/authorized_keys on a machine (and a command that adds it). */
  publicKey(): { line: string; command: string } {
    const line = this.key().publicLine
    return { line, command: `mkdir -p ~/.ssh && chmod 700 ~/.ssh && echo ${sh(line)} >> ~/.ssh/authorized_keys && chmod 600 ~/.ssh/authorized_keys` }
  }

  view(): { machines: (Machine & { fingerprint: string | null; status: MachineStatus; windowsSetup?: string })[]; publicKey: { line: string; command: string } } {
    return {
      machines: this.list().map((m) => ({
        ...m,
        fingerprint: m.hostKey ? fingerprint(Buffer.from(m.hostKey, 'base64')) : null,
        status: this.statusOf(m.id),
        ...(m.os === 'windows' ? { windowsSetup: windowsSetup(this.key().publicLine, m.user) } : {}),
      })),
      publicKey: this.publicKey(),
    }
  }

  private statusOf(id: string): MachineStatus {
    return this.status.get(id) ?? { online: null, error: null, tunnel: false, tunnelError: null, at: null }
  }

  private setStatus(id: string, patch: Partial<MachineStatus>) {
    this.status.set(id, { ...this.statusOf(id), ...patch, at: Date.now() })
  }

  add(o: { name?: unknown; host?: unknown; port?: unknown; user?: unknown; os?: unknown }): Machine {
    const host = cleanHost(o.host)
    const user = cleanUser(o.user)
    const port = Number(o.port ?? 22) || 22
    if (port < 1 || port > 65535) throw new MachineError(400, 'The SSH port is a number from 1 to 65535 (usually 22).')
    // the same computer as one already here (another user on it): its confirmed host key and kind carry over
    const same = this.list().filter((m) => m.host.toLowerCase() === host.toLowerCase() && m.port === port)
    if (same.some((m) => m.user.toLowerCase() === user.toLowerCase())) throw new MachineError(409, `${user} on ${host} is here already.`)
    const name = String(o.name ?? '').trim().slice(0, 60) || (same.length ? `${same[0].name} (${user})` : defaultName(host))
    this.nameFree(name)
    const os = o.os === 'windows' || (o.os === undefined && same.some((m) => m.os === 'windows')) ? 'windows' : undefined
    const hostKey = same.find((m) => m.hostKey)?.hostKey ?? null
    const m: Machine = { id: crypto.randomBytes(8).toString('hex'), name, host, port, user, ...(os ? { os } : {}), hostKey, tunnelPort: TUNNEL_PORT, createdAt: Date.now() }
    this.key()
    this.save([...this.list(), m])
    return m
  }

  update(id: string, o: { name?: unknown; host?: unknown; port?: unknown; user?: unknown; tunnelPort?: unknown; os?: unknown }): Machine {
    const m = this.get(id)
    const next: Machine = { ...m }
    if (o.name !== undefined) {
      next.name = String(o.name).trim().slice(0, 60) || m.name
      this.nameFree(next.name, id)
    }
    // a different computer: its host key is asked for again
    if (o.host !== undefined && cleanHost(o.host) !== m.host) ((next.host = cleanHost(o.host)), (next.hostKey = null))
    if (o.port !== undefined) next.port = Number(o.port) || 22
    if (o.user !== undefined) next.user = cleanUser(o.user)
    if (o.os !== undefined) {
      if (o.os === 'windows') next.os = 'windows'
      else delete next.os
    }
    if (o.tunnelPort !== undefined) {
      const t = Number(o.tunnelPort)
      if (!(t >= 1024 && t <= 65535)) throw new MachineError(400, 'The tunnel’s port is a number from 1024 to 65535.')
      next.tunnelPort = t
    }
    this.save(this.list().map((x) => (x.id === id ? next : x)))
    this.drop(id)
    return next
  }

  /** no two computers with the same name (any case) */
  private nameFree(name: string, except?: string) {
    if (this.list().some((m) => m.id !== except && m.name.toLowerCase() === name.toLowerCase())) throw new MachineError(409, `There’s a machine called “${name}” already.`)
  }

  remove(id: string) {
    this.get(id)
    if (this.ctx.inUse().has(id)) throw new MachineError(409, 'Projects are on this machine, or run there: remove them first, or run them elsewhere (their files stay on the machine).')
    this.drop(id)
    this.status.delete(id)
    this.save(this.list().filter((m) => m.id !== id))
  }

  private drop(id: string) {
    this.conns.get(id)?.close()
    this.conns.delete(id)
  }

  /**
   * The machine's host key, as it answers now (nothing is logged in to, nothing trusted yet): its fingerprint,
   * for you to compare with `ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub` on the machine.
   */
  scan(id: string): Promise<{ fingerprint: string }> {
    const m = this.get(id)
    return new Promise((resolve, reject) => {
      const c = new Client()
      let done = false
      const finish = (f: () => void) => {
        if (done) return
        done = true
        clearTimeout(timer)
        f()
        c.end()
      }
      const timer = setTimeout(() => finish(() => reject(new MachineError(504, `${m.name} is offline: it can’t be reached (asleep, or away from this network?).`))), 15_000)
      c.on('error', (e) => finish(() => reject(new MachineError(502, sshProblem(m.name, e, m.os === 'windows')))))
      c.connect({
        host: m.host,
        port: m.port,
        username: m.user,
        readyTimeout: 12_000,
        algorithms: { serverHostKey: ['ssh-ed25519'] },
        hostVerifier: (key: Buffer) => {
          finish(() => resolve({ fingerprint: fingerprint(key) }))
          return false
        },
      })
    })
  }

  /** You confirmed this fingerprint: the host key that has it is pinned (scanned again, so it's the one there now). */
  async trust(id: string, print: string): Promise<Machine> {
    const m = this.get(id)
    const blob = await new Promise<Buffer>((resolve, reject) => {
      const c = new Client()
      let got: Buffer | null = null
      const timer = setTimeout(() => (c.end(), reject(new MachineError(504, `${m.name} is offline.`))), 15_000)
      c.on('error', () => (clearTimeout(timer), got ? resolve(got) : reject(new MachineError(502, `Couldn’t reach ${m.name}.`))))
      c.on('close', () => (clearTimeout(timer), got ? resolve(got) : reject(new MachineError(502, `Couldn’t reach ${m.name}.`))))
      c.connect({
        host: m.host,
        port: m.port,
        username: m.user,
        readyTimeout: 12_000,
        algorithms: { serverHostKey: ['ssh-ed25519'] },
        hostVerifier: (key: Buffer) => {
          got = Buffer.from(key)
          return false
        },
      })
    })
    if (fingerprint(blob) !== String(print).trim()) throw new MachineError(409, `${m.name}’s host key isn’t the one you confirmed any more: scan it again.`)
    const next = { ...m, hostKey: blob.toString('base64') }
    this.save(this.list().map((x) => (x.id === id ? next : x)))
    this.drop(id)
    return next
  }

  /** How to log in to it (for its terminal tabs too). */
  targetFor(id: string): SshTarget {
    const m = this.get(id)
    if (!m.hostKey) throw new MachineError(409, `${m.name} isn’t confirmed yet: confirm its fingerprint in the Workspace: ⋯ › Computers.`)
    return { host: m.host, port: m.port, username: m.user, privateKey: this.key().privateKey, hostKey: Buffer.from(m.hostKey, 'base64'), label: m.name, prefix: OTHER_MACHINE, windows: m.os === 'windows' }
  }

  /** The machine's connection (made when first used). */
  sshFor(id: string): UserSsh {
    const known = this.conns.get(id)
    if (known) return known
    this.get(id)
    const u = new UserSsh(() => this.targetFor(id))
    u.failFastMs = FAIL_FAST_MS
    u.keepOpen = this.ctx.inUse().has(id)
    u.onConnect = (client) => {
      this.setStatus(id, { online: true, error: null })
      this.openTunnel(id, client)
    }
    u.onFail = (e) => this.setStatus(id, { online: false, error: e.message, tunnel: false })
    this.conns.set(id, u)
    return u
  }

  /** On the machine, 127.0.0.1:tunnelPort → this server, for as long as the connection lasts. */
  private openTunnel(id: string, client: Client) {
    const m = this.get(id)
    client.on('tcp connection', (_info, accept) => {
      const ch = accept()
      const s = net.connect(this.ctx.localPort, this.ctx.localHost)
      ch.on('error', () => s.destroy())
      s.on('error', () => ch.close())
      ch.pipe(s).pipe(ch)
    })
    client.on('close', () => this.setStatus(id, { tunnel: false }))
    client.forwardIn('127.0.0.1', m.tunnelPort, (err) => {
      if (err) {
        this.setStatus(id, { tunnel: false, tunnelError: `Couldn’t open the notes tunnel on ${m.name} (port ${m.tunnelPort}): ${err.message}. Is AllowTcpForwarding off in its sshd_config, or the port taken?` })
        log.warn(`machines: tunnel on ${m.name}: ${err.message}`)
      } else this.setStatus(id, { tunnel: true, tunnelError: null })
    })
  }

  /** Where Claude on the machine reaches the server's MCP (through the tunnel). */
  mcpUrl(id: string): string {
    return `http://127.0.0.1:${this.get(id).tunnelPort}/mcp`
  }

  /**
   * Logged in and the tools there: tmux, git, claude, gh (and what the machine is). A computer found to be
   * Windows is marked so; one whose commands don't reach Git Bash says exactly why.
   */
  async check(id: string): Promise<{ home: string; system: string; tools: Record<string, boolean>; tunnel: boolean; tunnelError: string | null; windows: boolean }> {
    let m = this.get(id)
    const u = this.sshFor(id)
    let r
    try {
      r = await u.exec(`printf '%s\\n' "$HOME"; uname -sr; for t in tmux git claude gh; do command -v "$t" >/dev/null && echo "$t yes" || echo "$t no"; done`, { timeoutMs: 20_000 })
    } catch (e) {
      throw new MachineError(502, (e as Error).message)
    }
    const lines = r.stdout.trim().split('\n')
    const system = lines[1] ?? ''
    const said = `${r.stdout}\n${r.stderr}`
    const problem = windowsShellProblem(m.name, said, m.os === 'windows' ? system : '')
    if (problem) {
      // it's Windows, whatever it was added as: its setup is shown from now on
      if (m.os !== 'windows') this.mark(id, 'windows')
      throw new MachineError(502, problem)
    }
    if (r.code !== 0 && lines.length < 3) throw new MachineError(502, `Logged in to ${m.name}, but a bash command failed there: ${said.trim().slice(0, 300) || `exit ${r.code}`}`)
    const windows = isWindowsUname(system)
    if (windows !== (m.os === 'windows')) m = this.mark(id, windows ? 'windows' : undefined)
    const tools: Record<string, boolean> = {}
    for (const l of lines.slice(2)) {
      const [t, yes] = l.split(' ')
      if (t) tools[t] = yes === 'yes'
    }
    const st = this.statusOf(m.id)
    return { home: lines[0] ?? '', system, tools, tunnel: st.tunnel, tunnelError: st.tunnelError, windows }
  }

  /** Found out what kind of computer it is (its SFTP paths change with it, so its connection is made again). */
  private mark(id: string, os: 'windows' | undefined): Machine {
    const m = this.get(id)
    const next: Machine = { ...m }
    if (os) next.os = os
    else delete next.os
    this.save(this.list().map((x) => (x.id === id ? next : x)))
    this.drop(id)
    return next
  }

  /** Keep the connection (and its tunnel) of each machine with projects open: made again once it's back online. */
  start() {
    this.timer ??= setInterval(() => void this.safeTick(), TICK_MS)
    this.timer.unref?.()
    this.firstTick ??= setTimeout(() => void this.safeTick(), 3_000)
    this.firstTick.unref?.()
  }

  /** A timed check: one that fails (the server shutting down, its database closed) is only logged, never an unhandled error. */
  private async safeTick() {
    if (!this.timer) return
    await this.tick().catch((e) => log.warn(`machines check: ${(e as Error).message}`))
  }

  async tick() {
    const used = this.ctx.inUse()
    for (const m of this.list()) {
      if (!m.hostKey) continue
      const u = this.sshFor(m.id)
      u.keepOpen = used.has(m.id)
      if (!u.keepOpen) continue
      await u.exec('true', { timeoutMs: 15_000 }).catch(() => {})
    }
  }

  close() {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    if (this.firstTick) clearTimeout(this.firstTick)
    this.firstTick = null
    for (const u of this.conns.values()) u.close()
    this.conns.clear()
  }
}
