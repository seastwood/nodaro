import { execFileSync, spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import type { Duplex } from 'node:stream'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Project, RunConfig } from '../src/projects'
import { Runs, plainLog, portOf, portsIn, suggestRuns } from '../src/runs'

describe('what a project can be run with', () => {
  it('suggests its scripts, with its package manager and the port they use', () => {
    const pkg = JSON.stringify({ scripts: { build: 'vite build', dev: 'vite', start: 'node server.js --port 4000', 'dev:api': 'tsx api.ts', 'x; rm': 'y' } })
    expect(suggestRuns({ files: ['package.json', 'pnpm-lock.yaml', 'node_modules'], pkg, makefile: '', html: [''] })).toEqual([
      { kind: 'command', command: 'pnpm run dev', port: 5173, dir: '', from: 'package.json: dev' },
      { kind: 'command', command: 'pnpm run start', port: 4000, dir: '', from: 'package.json: start' },
      { kind: 'command', command: 'pnpm run dev:api', port: null, dir: '', from: 'package.json: dev:api' },
      { kind: 'files', command: '', port: null, dir: '', from: 'index.html' },
    ])
    expect(suggestRuns({ files: [], pkg, makefile: '', html: [] })[0].command).toBe('npm install && npm run dev')
  })
  it('knows other kinds, and nothing for a folder it can’t tell', () => {
    expect(suggestRuns({ files: ['manage.py', 'Makefile'], pkg: '', makefile: 'dev: x\n\tgo\nrun := 1\n', html: ['public'] }).map((s) => s.command || s.dir)).toEqual(['make dev', 'python3 manage.py runserver', 'public'])
    expect(suggestRuns({ files: ['a.txt'], pkg: 'not json', makefile: '', html: [] })).toEqual([])
  })
  it('reads ports from scripts and output', () => {
    expect([portOf('next dev -p 3001'), portOf('PORT=8080 node x'), portOf('vite preview'), portOf('node x')]).toEqual([3001, 8080, 4173, null])
    const out = plainLog('\x1b[32m➜\x1b[0m Local: \x1b[36mhttp://localhost:\x1b[1m5174\x1b[22m/\x1b[0m\r\nNetwork: http://192.168.1.2:9999/\r\n10%\r100%\r\napi http://127.0.0.1:3000')
    expect(out).toBe('➜ Local: http://localhost:5174/\nNetwork: http://192.168.1.2:9999/\n100%\napi http://127.0.0.1:3000')
    expect(portsIn(out)).toEqual([5174, 3000])
  })
})

const freePort = () =>
  new Promise<number>((r) => {
    const s = net.createServer().listen(0, '127.0.0.1', () => {
      const { port } = s.address() as net.AddressInfo
      s.close(() => r(port))
    })
  })

// really run, in a home folder of its own: with tmux where it's installed, and without
const hasTmux = spawnSync('tmux', ['-V']).status === 0
for (const tmux of hasTmux ? [true, false] : [false])
  describe(`running a project ${tmux ? 'in tmux' : 'without tmux'}`, () => {
    let home: string
    let bin: string
    let env: NodeJS.ProcessEnv
    let project: Project
    let runs: Runs
    const id = `test${process.pid}${tmux ? 't' : 'n'}`
    beforeAll(() => {
      home = fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-runs-'))
      bin = path.join(home, 'bin')
      fs.mkdirSync(bin)
      fs.mkdirSync(path.join(home, 'app'))
      // only what the scripts use, so tmux can be left out
      for (const t of ['bash', 'sh', 'cat', 'mkdir', 'rm', 'ps', 'awk', 'sleep', 'head', 'tail', 'wc', 'nohup', 'node', 'ls', 'env', ...(tmux ? ['tmux'] : [])]) fs.symlinkSync(execFileSync('sh', ['-c', `command -v ${t}`]).toString().trim(), path.join(bin, t))
      fs.writeFileSync(path.join(home, 'app/server.js'), "const s=require('http').createServer((q,r)=>r.end('hi'));s.listen(+process.argv[2],'127.0.0.1',()=>console.log('on http://localhost:'+process.argv[2]+'/'));process.on('SIGHUP',()=>{})")
      env = { HOME: home, PATH: bin, TMUX_TMPDIR: home, TERM: 'xterm', SHELL: path.join(bin, 'bash'), CLAUDE_CODE_OAUTH_TOKEN: 'secret' }
      project = { id, name: 'App', dir: path.join(home, 'app'), folderId: null, memoryNoteId: null, keyId: null, createdAt: 1 }
      const ssh = {
        exec: (command: string) =>
          new Promise((resolve) => {
            const c = spawn(path.join(bin, 'bash'), ['-c', command], { env })
            let stdout = ''
            let stderr = ''
            c.stdout.on('data', (d) => (stdout += d))
            c.stderr.on('data', (d) => (stderr += d))
            c.on('close', (code) => resolve({ code: code ?? 1, stdout, stderr }))
          }),
        stat: async (f: string) => (fs.existsSync(f) ? { dir: true } : null),
        forward: (port: number) =>
          new Promise<Duplex>((resolve, reject) => {
            const s = net.connect(port, '127.0.0.1', () => resolve(s))
            s.once('error', reject)
          }),
      }
      runs = new Runs({
        projects: {
          get: () => project,
          list: () => [project],
          place: async (_id: string, _w: string | null, dir: string) => ({ ssh, machineId: null, name: 'the server', windows: false, dir: path.join(project.dir, dir) }),
          setRun: (_id: string, run: RunConfig) => (project = { ...project, run }),
        } as never,
        refusePort: (p) => (p === 8787 ? 'Nodaro’s own' : null),
      })
    })
    afterAll(async () => {
      await runs.stop(id).catch(() => {})
      if (tmux) spawnSync('tmux', ['kill-server'], { env })
      fs.rmSync(home, { recursive: true, force: true })
    })
    const until = async (state: string, answering?: boolean) => {
      for (let i = 0; i < 80; i++) {
        const s = await runs.status(id)
        if (s.state === state && (answering === undefined || s.answering === answering)) return s
        await new Promise((r) => setTimeout(r, 100))
      }
      throw new Error(`never ${state}: ${JSON.stringify(await runs.status(id))}`)
    }

    it('refuses what can’t work', async () => {
      await expect(runs.start(id)).rejects.toThrow('Say how to run')
      await expect(runs.save(id, { command: 'x', port: 8787 })).rejects.toThrow('own')
      await expect(runs.save(id, { command: '', port: 1 })).rejects.toThrow('command')
      await expect(runs.save(id, { command: 'x', dir: 'nowhere' })).rejects.toThrow('no folder')
    })

    it('starts it, learns its port from what it says, and stops everything it started', async () => {
      const [a, b] = [await freePort(), await freePort()]
      // a second one in the background, in a group of its own
      await runs.save(id, { command: `echo "token=[$CLAUDE_CODE_OAUTH_TOKEN] umask=$(umask)"; bash -c 'set -m; node server.js ${b} >/dev/null & wait' & node server.js ${a}` })
      await runs.start(id)
      const s = await until('running', true)
      expect([s.port, s.ports, project.run?.port]).toEqual([a, [a], null])
      expect(await runs.target(id)).toMatchObject({ kind: 'port', port: a })
      expect(s.log).toContain(`umask=${process.umask().toString(8).padStart(4, '0')}`)
      expect(s.log).toContain('token=[]')
      const up = (port: number) => new Promise<boolean>((r) => net.connect(port, '127.0.0.1').once('connect', function (this: net.Socket) { this.destroy(); r(true) }).once('error', () => r(false)))
      for (let i = 0; i < 50 && !(await up(b)); i++) await new Promise((r) => setTimeout(r, 100))
      expect([await up(a), await up(b)]).toEqual([true, true])
      await runs.stop(id)
      expect([await up(a), await up(b)]).toEqual([false, false])
      expect((await runs.status(id)).state).toBe('stopped')
    }, 30_000)

    it('says how it ended by itself, and starts afresh', async () => {
      await runs.save(id, { command: 'echo broken; exit 7', port: 5000 })
      await runs.start(id)
      const s = await until('ended')
      expect(s.code).toBe(7)
      expect(s.log).toContain('broken')
      await runs.save(id, { command: 'sleep 30', port: 5000 })
      await runs.start(id)
      expect((await until('running')).log).not.toContain('broken')
      // changed while it runs: that one stops
      expect(await runs.save(id, { command: 'sleep 31', port: 5000 })).toEqual([])
      expect((await runs.status(id)).state).toBe('stopped')
    }, 30_000)
  })
