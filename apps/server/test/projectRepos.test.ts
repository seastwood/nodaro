import { execFileSync, spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import * as Y from 'yjs'
import { getContent, noteDocName } from '@nodaro/core'
import { afterAll, describe, expect, it } from 'vitest'
import { Projects, type Project } from '../src/projects'
import { AutoCommit, saveSnapshot } from '../src/autoCommit'
import { Automations, claudeCommand, runScript } from '../src/automations'
import { replyOf } from '../src/aiQueue'

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'repos-')))
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }))
const git = (dir: string, ...args: string[]) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8' }).trim()

/** the user's computer: commands run here, with a home folder of its own */
const computer = (home: string) => ({
  homeDir: async () => home,
  stat: async (f: string) => (fs.existsSync(f) ? { dir: fs.statSync(f).isDirectory(), size: 0, mtime: 0 } : null),
  list: async (f: string) => fs.readdirSync(f, { withFileTypes: true }).map((e) => ({ name: e.name, dir: e.isDirectory(), size: 0, mtime: 0 })),
  exec: (command: string, opts: { input?: string } = {}) =>
    new Promise<{ code: number; stdout: string; stderr: string }>((resolve) => {
      const c = spawn('bash', ['-c', command], { env: { ...process.env, HOME: home, PATH: '/usr/bin:/bin' } })
      let stdout = ''
      let stderr = ''
      c.stdout.on('data', (d) => (stdout += d))
      c.stderr.on('data', (d) => (stderr += d))
      c.on('close', (code) => resolve({ code: code ?? 1, stdout, stderr }))
      // (a command that doesn't read its input may be gone before it's written)
      c.stdin.on('error', () => {})
      c.stdin.end(opts.input ?? '')
    }),
})

function repo(home: string, name: string) {
  const remote = path.join(tmp, `${path.basename(home)}-${name}.git`)
  const dir = path.join(home, 'projects', name)
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', remote])
  execFileSync('git', ['clone', '-q', remote, dir], { stdio: 'ignore' })
  git(dir, 'config', 'user.email', 't@x')
  git(dir, 'config', 'user.name', 'T')
  git(dir, 'switch', '-q', '-c', 'main')
  fs.mkdirSync(path.join(dir, 'src'))
  fs.writeFileSync(path.join(dir, 'src', 'a.txt'), `${name}\n`)
  git(dir, 'add', '-A')
  git(dir, 'commit', '-q', '-m', 'first')
  git(dir, 'push', '-q', '-u', 'origin', 'main')
  return { dir, remote }
}

function setup(name: string) {
  const home = path.join(tmp, name)
  fs.mkdirSync(path.join(home, 'projects'), { recursive: true })
  const web = repo(home, 'web')
  const api = repo(home, 'api')
  const settings = new Map<string, unknown>([['projects', [{ id: 'project1', name: 'Shop', dir: web.dir, folderId: null, memoryNoteId: null, keyId: null, createdAt: 1, commitMode: 'main' } satisfies Project]]])
  const store = { getSetting: (k: string) => settings.get(k) ?? null, setSetting: (k: string, v: unknown) => settings.set(k, v) }
  const ssh = computer(home)
  const macHome = path.join(tmp, `${name}-mac`)
  fs.mkdirSync(path.join(macHome, 'projects'), { recursive: true })
  const mac = computer(macHome)
  const projects = new Projects({ store, sync: {}, keys: {}, ssh, mcpUrl: '', machines: { sshFor: () => mac, mcpUrl: () => '', get: () => ({ name: 'MacBook' }) } } as never)
  projects.connectClaude = async () => []
  return { home, macHome, web, api, settings, store, ssh, projects }
}

describe('a project with several repositories', () => {
  it('adds a folder that’s there, and refuses one twice, a subfolder and a plain folder', async () => {
    const { projects, api, web, home } = setup('add')
    const add = async (o: object) => {
      await projects.startAdd('project1', o).done
      return projects.repos('project1').adding.at(-1)?.error ?? null
    }
    expect(await add({ dir: '~/projects/api' })).toBeNull()
    expect(projects.get('project1').repos).toMatchObject([{ name: 'api', dir: api.dir }])
    expect(await add({ dir: api.dir })).toMatch(/already/)
    expect(await add({ dir: web.dir })).toMatch(/already/)
    fs.symlinkSync(api.dir, path.join(home, 'link'))
    expect(await add({ dir: '~/link' })).toMatch(/already/)
    expect(await add({ dir: `${api.dir}/src` })).toMatch(/top folder/)
    fs.mkdirSync(path.join(home, 'plain'))
    expect(await add({ dir: '~/plain' })).toMatch(/isn’t a git repository/)
    expect(await add({ dir: '~/nowhere' })).toMatch(/no folder/)
    expect(() => projects.startAdd('project1', {})).toThrow(/Give a repository/)
    expect(() => projects.startAdd('project1', { clone: '--upload-pack=x' })).toThrow(/isn’t a repository address/)
    expect(projects.get('project1').repos).toHaveLength(1)
  })

  it('makes another one the main one, keeping the old one only if it’s a repository', async () => {
    const { projects, api, web, home } = setup('main')
    await projects.startAdd('project1', { dir: api.dir }).done
    const add = projects.get('project1').repos![0]
    await expect(projects.makeMain('project1', add.id, { busy: () => true })).rejects.toThrow(/is working/)
    let was: string | null | undefined
    await projects.makeMain('project1', add.id, { swapped: (id) => (was = id) })
    expect(projects.get('project1')).toMatchObject({ dir: api.dir, repos: [{ id: was, name: 'web', dir: web.dir }] })

    // a project started on a plain folder, with its code added after
    const plain = path.join(home, 'projects', 'plain')
    fs.mkdirSync(plain)
    const p = projects.get('project1')
    const [other] = p.repos!
    ;(projects as never as { save(l: Project[]): void }).save([{ ...p, dir: plain, repos: [other], run: { kind: 'files', command: '', port: null, where: null, dir: 'public', pull: false } }])
    const r = await projects.makeMain('project1', other.id, { swapped: (id) => (was = id) })
    expect(was).toBeNull()
    expect(r.project).toMatchObject({ dir: web.dir, repos: [], run: { dir: path.join(plain, 'public') } })
    expect(r.messages.join(' ')).toMatch(/isn’t a git repository/)
    expect(fs.existsSync(plain)).toBe(true)
    // nothing to commit in a folder that isn't a repository, so nothing is asked of you
    const commits = new AutoCommit({ sync: {} as never, store: { getSetting: () => null, setSetting: () => {} } as never })
    await expect(commits.notCommitted('note:item', 'why', { ssh: computer(home) as never, dir: plain })).resolves.toBeUndefined()
  })

  it('reads files and git in the one asked for, and taking it out leaves its folder', async () => {
    const { projects, api } = setup('read')
    await projects.startAdd('project1', { dir: api.dir }).done
    const { id } = projects.get('project1').repos![0]
    fs.writeFileSync(path.join(api.dir, 'new.txt'), 'x\n')
    expect((await projects.files('project1', '', id)).map((e) => e.name)).toContain('new.txt')
    expect((await projects.files('project1', '')).map((e) => e.name)).not.toContain('new.txt')
    expect((await projects.git('project1', { quick: true, repo: id })).files.map((f) => f.path)).toEqual(['new.txt'])
    expect((await projects.git('project1', { quick: true })).files).toEqual([])
    expect(await projects.diff('project1', 'new.txt', id)).toContain('+x')
    await expect(projects.files('project1', '', 'unknown0')).rejects.toThrow(/isn’t in this project/)
    projects.removeRepo('project1', id)
    expect(projects.get('project1').repos).toEqual([])
    expect(fs.existsSync(api.dir)).toBe(true)
  })

  it('moving to another computer brings the others: cloned from their origin', async () => {
    const { projects, api, macHome } = setup('move')
    await projects.startAdd('project1', { dir: api.dir }).done
    fs.writeFileSync(path.join(api.dir, 'new.txt'), 'x\n')
    const r = await projects.update('project1', { machineId: 'mac00001' })
    expect(r.project.dir).toBe(path.join(macHome, 'projects/web'))
    expect(r.messages.join('\n')).toMatch(/repository api is being cloned/)
    expect(r.messages.join('\n')).toMatch(/old copy of api .* 1 uncommitted change /)
    await expect.poll(() => projects.repos('project1'), { timeout: 5000 }).toMatchObject({ repos: [{ name: 'api', dir: path.join(macHome, 'projects/api') }], adding: [] })
    expect(fs.existsSync(path.join(macHome, 'projects/api/src/a.txt'))).toBe(true)
  })

  it('Claude may work in all of them, and they’re brought up to date before a run', () => {
    expect(claudeCommand('x', 'all', null, '', { dirs: ['/a b', '/c'] })).toBe(`claude -p 'x' --dangerously-skip-permissions --add-dir '/a b' '/c'`)
    const s = runScript({ dir: '/w', command: 'claude', session: 's', pull: true, title: 't', repos: ['/srv/api'] })
    expect(s).toContain('/srv/api')
    expect(s).toContain('Getting the latest from git in api')
  })
})

describe('an automation’s commits in several repositories', () => {
  const para = (t: string) => {
    const p = new Y.XmlElement('paragraph')
    p.insert(0, [new Y.XmlText(t)])
    return p
  }
  async function make(name: string) {
    const s = setup(name)
    await s.projects.startAdd('project1', { dir: s.api.dir }).done
    const doc = new Y.Doc()
    const item = new Y.XmlElement('taskItem')
    item.setAttribute('aiId', 'task01')
    item.setAttribute('aiStatus', 'done')
    item.insert(0, [para('Prices'), para('✅ Claude – Shop: Added prices.')])
    const list = new Y.XmlElement('taskList')
    list.insert(0, [item])
    getContent(doc).insert(0, [list])
    const sync = { getDoc: (n: string) => (n === noteDocName('note1') ? doc : null), change: async (_n: string, f: (d: Y.Doc) => void) => doc.transact(() => f(doc)) }
    const commits = new AutoCommit({ store: s.store, sync } as never)
    commits.wrote('note1:task01', 'Add prices')
    /** what Claude does in the run */
    const work = { do: () => {}, out: 'Done.' }
    const ssh = { ...s.ssh, exec: async (c: string, o?: { input?: string }) => (c.includes('command -v claude') ? (work.do(), { code: 0, stdout: work.out, stderr: '' }) : s.ssh.exec(c, o)) }
    ;(s.projects as unknown as { ctx: { ssh: unknown } }).ctx.ssh = ssh
    const a = new Automations({ store: s.store, sync, keys: {}, ssh, projects: s.projects, notifier: { alert: () => {} }, ready: () => true, commits } as never)
    a.readyItems = () => []
    const auto = a.create({ projectId: 'project1', name: 'Work', prompt: 'x', onReady: true, permission: 'edit', engine: 'claude' } as never)
    return { ...s, a, auto, work, item, commits }
  }
  const task = [{ ref: 'note1:task01', text: 'Prices' }]
  const change = (dir: string) => fs.writeFileSync(path.join(dir, 'src', 'a.txt'), 'prices\n')

  it('each changed one gets a commit with the same message, linked under the to-do', async () => {
    const { a, auto, work, web, api, item } = await make('both')
    work.do = () => (change(web.dir), change(api.dir))
    await a.run(auto.id, 'ready', task)
    for (const r of [web, api]) {
      expect(git(r.dir, 'log', '-1', '--format=%s')).toBe('Add prices')
      expect(git(r.remote, 'rev-parse', 'main')).toBe(git(r.dir, 'rev-parse', 'HEAD'))
    }
    const got = replyOf(item)
    expect(got.summary).toBe('Claude – Shop: Added prices.')
    expect(got.commits).toMatchObject([
      { repo: null, branch: 'main', pushed: true },
      { repo: 'api', branch: 'main', pushed: true },
    ])
    expect(got.commit).toEqual(got.commits[0])
  })

  it('a push that fails in one doesn’t stop the other', async () => {
    const { a, auto, work, web, api, item } = await make('fails')
    git(web.dir, 'remote', 'set-url', 'origin', path.join(tmp, 'gone.git'))
    work.do = () => (change(web.dir), change(api.dir))
    await a.run(auto.id, 'ready', task)
    expect(replyOf(item).commits).toMatchObject([
      { repo: null, pushed: false },
      { repo: 'api', pushed: true },
    ])
    expect(git(api.remote, 'log', '-1', '--format=%s', 'main')).toBe('Add prices')
  })

  it('one that only got newer commits with the pull isn’t said to be committed', async () => {
    const { a, auto, work, web, api, item } = await make('pulled')
    const other = path.join(tmp, 'pulled-other')
    execFileSync('git', ['clone', '-q', api.remote, other], { stdio: 'ignore' })
    git(other, '-c', 'user.email=o@x', '-c', 'user.name=O', 'commit', '-q', '--allow-empty', '-m', 'theirs')
    git(other, 'push', '-q')
    work.do = () => (git(api.dir, 'pull', '-q', '--ff-only'), change(web.dir))
    await a.run(auto.id, 'ready', task)
    expect(git(api.dir, 'log', '-1', '--format=%s')).toBe('theirs')
    expect(replyOf(item).commits).toMatchObject([{ repo: null, pushed: true }])
  })

  it('says nothing about the half-done work of a to-do that isn’t finished, until that’s dropped', async () => {
    const { a, auto, work, web, api, item, projects } = await make('halfdone')
    const { id } = projects.get('project1').repos![0]
    // another to-do in the same note, cut off
    const other = item.clone() as Y.XmlElement
    other.setAttribute('aiId', 'task02')
    other.setAttribute('aiStatus', 'ready')
    ;(item.parent as Y.XmlElement).push([other])
    work.do = () => fs.writeFileSync(path.join(api.dir, 'half.txt'), 'half\n')
    await a.run(auto.id, 'ready', [{ ref: 'note1:task02', text: 'Other' }])
    const { carried } = a as unknown as { carried: Map<string, { endRepos: Map<string, unknown> }> }
    expect(carried.get('note1:task02')?.endRepos.has(id)).toBe(true)
    work.do = () => change(api.dir)
    await a.run(auto.id, 'ready', task)
    expect(replyOf(item).commits).toMatchObject([{ repo: 'api', pushed: true }])
    expect(item.getAttribute('aiNeeds')).toBeFalsy()
    other.setAttribute('aiStatus', 'dropped')
    work.do = () => change(web.dir)
    await a.run(auto.id, 'ready', task)
    work.do = () => fs.writeFileSync(path.join(api.dir, 'src', 'a.txt'), 'more\n')
    await a.run(auto.id, 'ready', task)
    expect(item.getAttribute('aiNeeds')).toContain('half.txt')
  })

  it('after a restart each is committed by its own snapshot from before the run', async () => {
    const { a, auto, work, web, api, item, settings, commits, projects, ssh } = await make('restart')
    const { id } = projects.get('project1').repos![0]
    settings.set('automationPending', {
      [auto.id]: { at: 1, tasks: task, before: saveSnapshot((await commits.snapshot(ssh as never, web.dir))!), repos: { [id]: saveSnapshot((await commits.snapshot(ssh as never, api.dir))!) } },
    })
    change(api.dir)
    work.out = '@@nothing-to-pick-up'
    await a.run(auto.id, 'still going from before Nodaro restarted', [], { adoptOnly: true })
    expect(replyOf(item).commits).toMatchObject([{ repo: 'api', pushed: true }])
  })

  it('reads commit lines from before there could be several', () => {
    const doc = new Y.Doc()
    const item = new Y.XmlElement('taskItem')
    getContent(doc).insert(0, [item])
    item.insert(0, [para('x'), para('✅ Claude: Did it. · committed abc1234 on ai/x (pull request)')])
    expect(replyOf(item)).toMatchObject({ summary: 'Claude: Did it.', commit: { repo: null, hash: 'abc1234', branch: 'ai/x', pr: true, pushed: false }, commits: [{}] })
  })
})
