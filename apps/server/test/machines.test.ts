import fs from 'node:fs'
import http from 'node:http'
import net, { type AddressInfo } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Server, utils } from 'ssh2'
import { Machines, cleanHost, cleanUser, defaultName, fingerprint } from '../src/machines'
import { Projects } from '../src/projects'
import { SshError } from '../src/userSsh'
import { keyBlob } from '../src/terminal'

const keyBlobOf = (line: string) => keyBlob(line)!

/** A pretend MacBook: an SSH server that lets in one key, runs commands with bash, and does remote port forwarding (the notes tunnel). */
function fakeMachine(allowed: () => Buffer | null) {
  const hostKey = utils.generateKeyPairSync('ed25519')
  const forwards: net.Server[] = []
  const server = new Server({ hostKeys: [hostKey.private] }, (client) => {
    client
      .on('authentication', (ctx) => {
        const want = allowed()
        if (ctx.method === 'publickey' && want && ctx.key.data.equals(want)) return ctx.accept()
        ctx.reject(['publickey'])
      })
      .on('ready', () => {
        client.on('session', (accept) => {
          const session = accept()
          session.on('exec', (acc, _rej, info) => {
            const ch = acc()
            const p = spawn('bash', ['-c', info.command])
            p.stdout.pipe(ch)
            p.stderr.pipe(ch.stderr)
            p.on('close', (code) => (ch.exit(code ?? 1), ch.end()))
          })
          session.on('sftp', (acc) => acc())
        })
        client.on('request', (accept, reject, name, info) => {
          if (name !== 'tcpip-forward' || !accept || !reject) return reject?.()
          const i = info as { bindAddr: string; bindPort: number }
          const l = net.createServer((sock) => {
            client.forwardOut(i.bindAddr, i.bindPort, sock.remoteAddress ?? '127.0.0.1', sock.remotePort ?? 0, (err, ch) => {
              if (err) return sock.destroy()
              sock.pipe(ch).pipe(sock)
            })
          })
          l.on('error', () => reject())
          l.listen(i.bindPort, '127.0.0.1', () => (forwards.push(l), accept()))
        })
      })
      .on('error', () => {})
  })
  return {
    server,
    print: fingerprint(keyBlobOf(hostKey.public)),
    close: () => (forwards.forEach((f) => f.close()), server.close()),
  }
}

const freePort = () =>
  new Promise<number>((r) => {
    const s = net.createServer().listen(0, '127.0.0.1', () => {
      const p = (s.address() as AddressInfo).port
      s.close(() => r(p))
    })
  })

const memStore = () => {
  const m = new Map<string, unknown>()
  return { getSetting: (k: string) => m.get(k), setSetting: (k: string, v: unknown) => void m.set(k, v) } as never
}

describe('machines: projects on another computer', () => {
  let dir: string
  let machines: Machines
  let fake: ReturnType<typeof fakeMachine>
  let sshPort: number
  let notes: http.Server
  let notesPort: number
  const inUse = new Set<string>()

  beforeAll(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-machines-'))
    notes = http.createServer((_req, res) => res.end('nodaro here'))
    await new Promise<void>((r) => notes.listen(0, '127.0.0.1', r))
    notesPort = (notes.address() as AddressInfo).port
    machines = new Machines({ store: memStore(), dataDir: dir, localPort: notesPort, localHost: '127.0.0.1', inUse: () => inUse })
    fake = fakeMachine(() => keyBlobOf(machines.publicKey().line))
    await new Promise<void>((r) => fake.server.listen(0, '127.0.0.1', r))
    sshPort = (fake.server.address() as AddressInfo).port
  })

  afterAll(() => {
    machines.close()
    fake.close()
    notes.close()
    fs.rmSync(dir, { recursive: true, force: true })
  })

  it('takes only a real host name and user name', () => {
    expect(cleanHost(' macbook.local ')).toBe('macbook.local')
    expect(cleanHost('100.64.0.2')).toBe('100.64.0.2')
    for (const bad of ['-oProxyCommand=x', 'a b', 'x;rm', '', '$(id)']) expect(() => cleanHost(bad), bad).toThrow()
    expect(cleanUser('seth')).toBe('seth')
    for (const bad of ['-l', 'a b', '', 'x;y']) expect(() => cleanUser(bad), bad).toThrow()
  })

  it('names a computer by its address without cutting an IP to “192”, and can rename it', () => {
    expect(defaultName('macbook.local')).toBe('macbook')
    expect(defaultName('192.168.1.203')).toBe('192.168.1.203')
    expect(defaultName('fd00::2')).toBe('fd00::2')
    const a = machines.add({ host: '192.168.1.203', user: 'seth' })
    const b = machines.add({ name: 'Mini', host: 'mini.local', user: 'seth' })
    expect(a.name).toBe('192.168.1.203')
    expect(machines.update(a.id, { name: ' MacBook ' }).name).toBe('MacBook')
    expect(machines.get(a.id).name).toBe('MacBook')
    expect(() => machines.update(a.id, { name: 'mini' })).toThrow(/already/)
    expect(machines.update(a.id, { name: 'macbook' }).name).toBe('macbook') // its own name in another case
    machines.remove(a.id)
    machines.remove(b.id)
  })

  it('makes a key only Nodaro has, with a line to paste on the machine', () => {
    const k = machines.publicKey()
    expect(k.line).toMatch(/^ssh-ed25519 \S+ nodaro-workspace$/)
    expect(k.command).toContain('authorized_keys')
    expect(fs.statSync(path.join(dir, 'machines', 'id_ed25519')).mode & 0o777).toBe(0o600)
    // the same key each time
    expect(machines.publicKey().line).toBe(k.line)
  })

  it('logs in only once its host key is confirmed, then runs commands, and opens the notes tunnel', async () => {
    const m = machines.add({ name: 'MacBook', host: '127.0.0.1', port: sshPort, user: os.userInfo().username })
    const tunnelPort = await freePort()
    machines.update(m.id, { tunnelPort })
    // nothing trusted yet
    await expect(machines.sshFor(m.id).exec('true')).rejects.toThrow(/isn’t confirmed yet/)
    const { fingerprint: seen } = await machines.scan(m.id)
    expect(seen).toBe(fake.print)
    await expect(machines.trust(m.id, 'SHA256:somethingelse')).rejects.toThrow(/isn’t the one you confirmed/)
    await machines.trust(m.id, seen)
    expect(machines.view().machines[0].fingerprint).toBe(fake.print)

    const r = await machines.check(m.id)
    expect(r.home).toBe(os.homedir())
    expect(Object.keys(r.tools).sort()).toEqual(['claude', 'gh', 'git', 'tmux'])
    // the tunnel opens with the connection: on the machine, 127.0.0.1:tunnelPort is this server
    await new Promise((res) => setTimeout(res, 200))
    expect(machines.view().machines[0].status).toMatchObject({ online: true, tunnel: true })
    const said = await machines.sshFor(m.id).exec(`exec 3<>/dev/tcp/127.0.0.1/${tunnelPort}; printf 'GET / HTTP/1.0\\r\\n\\r\\n' >&3; cat <&3`)
    expect(said.stdout).toContain('nodaro here')
    expect(machines.mcpUrl(m.id)).toBe(`http://127.0.0.1:${tunnelPort}/mcp`)
  })

  it('runs commands with the PATH a Mac has (Homebrew, ~/.local/bin) and a stand-in for timeout', async () => {
    const m = machines.list()[0]
    const r = await machines.sshFor(m.id).exec('echo "$PATH"; timeout 5 echo ok')
    expect(r.stdout).toContain('/opt/homebrew/bin')
    expect(r.stdout).toContain(`${os.homedir()}/.local/bin`)
    expect(r.stdout.trim().split('\n').pop()).toBe('ok')
  })

  it('a project on a machine works there: its files, and terminal tabs with the Mac’s PATH', async () => {
    const m = machines.list()[0]
    const store = memStore() as unknown as { setSetting: (k: string, v: unknown) => void }
    const code = fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-mac-project-'))
    fs.writeFileSync(path.join(code, 'hello.txt'), 'from the mac')
    store.setSetting('projects', [{ id: 'p1', name: 'Nokcandu', dir: code, machineId: m.id, folderId: null, memoryNoteId: null, keyId: null, createdAt: 1 }])
    const server = { exec: async () => ({ code: 1, stdout: '', stderr: 'the server, not the machine' }) } as never
    const projects = new Projects({ store, ssh: server, machines, mcpUrl: 'http://127.0.0.1:8787/mcp' } as never)
    expect([...projects.machinesInUse()]).toEqual([m.id])
    expect(projects.sshOf(projects.get('p1'))).toBe(machines.sshFor(m.id))
    expect(await projects.allFiles('p1')).toEqual(['hello.txt'])
    const tab = projects.terminalCommand('p1', 'main')
    expect(tab.machineId).toBe(m.id)
    expect(tab.command).toContain('/opt/homebrew/bin')
    expect(tab.command).not.toContain('paste-detection')
    // a Windows PC (psmux): Git Bash asked for by name, and text the app types isn't taken for a paste
    const pc = new Projects({ store, ssh: server, machines: { get: () => ({ name: 'PC', os: 'windows' }) }, mcpUrl: '' } as never)
    for (const l of ['main', 'auto-x']) expect(pc.terminalCommand('p1', l).command).toContain('set-option -q paste-detection off')
    expect(pc.terminalCommand('p1', 'main').command).toContain('bash -l')
    fs.rmSync(code, { recursive: true, force: true })
  })

  it('won’t remove a machine projects are on', () => {
    const m = machines.list()[0]
    inUse.add(m.id)
    expect(() => machines.remove(m.id)).toThrow(/Projects are on this machine/)
    inUse.delete(m.id)
  })

  it('says plainly when a machine is offline, and doesn’t wait again straight away', async () => {
    const port = await freePort()
    const m = machines.add({ name: 'Away', host: '127.0.0.1', port, user: 'sam' })
    // pinned by hand: the "Mac" is switched off
    const store = machines.list().map((x) => (x.id === m.id ? { ...x, hostKey: Buffer.from('x').toString('base64') } : x))
    ;(machines as unknown as { save: (l: unknown) => void }).save(store)
    const u = machines.sshFor(m.id)
    const e = await u.exec('true').catch((x: Error) => x)
    expect(e).toBeInstanceOf(SshError)
    expect((e as Error).message).toMatch(/Away refused the SSH connection: switch on Remote Login/)
    const t0 = Date.now()
    await expect(u.exec('true')).rejects.toThrow(/Remote Login/)
    expect(Date.now() - t0).toBeLessThan(50)
    expect(machines.view().machines.find((x) => x.id === m.id)?.status.online).toBe(false)
    machines.remove(m.id)
  })

  it('turns down a machine whose host key changed', async () => {
    const m = machines.list()[0]
    const other = utils.generateKeyPairSync('ed25519')
    ;(machines as unknown as { save: (l: unknown) => void }).save(machines.list().map((x) => (x.id === m.id ? { ...x, hostKey: keyBlobOf(other.public).toString('base64') } : x)))
    machines.update(m.id, { name: 'MacBook' }) // drops the open connection
    await expect(machines.sshFor(m.id).exec('true')).rejects.toThrow(/different host key/)
  })
})
