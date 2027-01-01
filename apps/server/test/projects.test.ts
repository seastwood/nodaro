import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import * as Y from 'yjs'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { WORKSPACE_DOC, createFolder, createNote, getContent, noteDocName, updateNote } from '@nodaro/core'
import { loadConfig } from '../src/config'
import { createApp, type App } from '../src/app'
import { hashPassword, terminalPaths } from '../src/terminal'
import { cloneSource, inside, parseStatus, webOf, withHook } from '../src/projects'
import { UserSsh } from '../src/userSsh'
import { sh } from '../src/userSsh'
import { checkWorkspace } from '../src/workspaceCheck'
import { newSshKey } from '../src/sshKey'

describe('project pieces', () => {
  it('keeps every path inside the project', () => {
    expect(inside('/home/sam/p', 'src/a.ts')).toBe('/home/sam/p/src/a.ts')
    expect(inside('/home/sam/p', '../../etc/passwd')).toBe('/home/sam/p/etc/passwd')
    expect(inside('/home/sam/p', '/etc/passwd')).toBe('/home/sam/p/etc/passwd')
    expect(inside('/home/sam/p', '')).toBe('/home/sam/p')
  })

  it('clones only real repository addresses – never an option or a command transport', () => {
    expect(cloneSource('sam/site')).toEqual({ kind: 'github', repo: 'sam/site' })
    expect(cloneSource('https://github.com/sam/site.git')).toEqual({ kind: 'url', url: 'https://github.com/sam/site.git' })
    expect(cloneSource('git@github.com:sam/site.git')).toEqual({ kind: 'url', url: 'git@github.com:sam/site.git' })
    for (const bad of ['--upload-pack=touch /tmp/x', '-u x/y', 'ext::sh -c touch% /tmp/x', 'file:///etc', '/etc/passwd', 'http://x/y', 'a/b; rm -rf ~', '../x/y'])
      expect(cloneSource(bad), bad).toBeNull()
  })

  it('gives up on an SSH server it can’t reach – and tries afresh next time, never hanging', async () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-ssh-'))
    const p = terminalPaths(d)
    fs.mkdirSync(p.dir, { recursive: true })
    fs.writeFileSync(p.key, newSshKey().private)
    fs.writeFileSync(p.hostKey, newSshKey().public)
    const u = new UserSsh({ dataDir: d, terminalUser: 'sam', terminalHost: '127.0.0.1', terminalPort: 1 })
    await expect(u.exec('true')).rejects.toThrow()
    await expect(u.exec('true')).rejects.toThrow(/ECONNREFUSED/)
    u.close()
    fs.rmSync(d, { recursive: true, force: true })
  })

  it('quotes anything for the shell', () => {
    expect(sh(`it's "x" $(rm -rf /)`)).toBe(`'it'\\''s "x" $(rm -rf /)'`)
  })

  it('reads git’s status: branch, upstream, ahead/behind, changes and renames', () => {
    const z = ['## main...origin/main [ahead 2, behind 1]', ' M src/app.ts', '?? notes with spaces.md', 'R  new.ts', 'old.ts', 'A  added.ts', ''].join('\0')
    expect(parseStatus(z)).toEqual({
      branch: 'main',
      upstream: 'origin/main',
      ahead: 2,
      behind: 1,
      files: [
        { path: 'src/app.ts', x: ' ', y: 'M' },
        { path: 'notes with spaces.md', x: '?', y: '?' },
        { path: 'new.ts', x: 'R', y: ' ', from: 'old.ts' },
        { path: 'added.ts', x: 'A', y: ' ' },
      ],
    })
    expect(parseStatus('## No commits yet on main\0')).toMatchObject({ branch: 'main', upstream: null })
  })

  it('finds the repository’s web page from its remote', () => {
    expect(webOf('git@github.com:sam/site.git')).toBe('https://github.com/sam/site')
    expect(webOf('https://github.com/sam/site.git')).toBe('https://github.com/sam/site')
    expect(webOf('https://token@gitlab.com/sam/group/site')).toBe('https://gitlab.com/sam/group/site')
    expect(webOf('/srv/git/site.git')).toBeNull()
  })

  it('adds its SessionStart hook to Claude’s local settings, once, keeping the rest', () => {
    const first = withHook('{"permissions":{"allow":["Bash(ls)"]}}', 'curl http://127.0.0.1:8787/mcp/context')
    const again = JSON.parse(withHook(first, 'curl http://127.0.0.1:8787/mcp/context -v'))
    expect(again.permissions.allow).toEqual(['Bash(ls)'])
    expect(again.hooks.SessionStart).toHaveLength(1)
    expect(again.hooks.SessionStart[0].hooks[0].command).toContain('-v')
    expect(JSON.parse(withHook('not json', 'x/mcp/context')).hooks.SessionStart).toHaveLength(1)
  })
})

describe('the workspace’s setup checklist', () => {
  const status = { enabled: true, ready: true, user: 'sam', secure: true, lockedUntil: null, log: [], remembered: [] }
  const ssh = (stdout: string) => ({ exec: async () => ({ code: 0, stdout, stderr: '' }) }) as never
  it('lists the tools the user has', async () => {
    expect((await checkWorkspace(status, ssh('tmux\ngit\ngh\n'), false)).tools).toEqual({ tmux: true, git: true, claude: false, codex: false, gh: true, ghSignedIn: false })
  })
  it('says when the server can’t log in, and doesn’t try before the terminal is set up', async () => {
    const failing = { exec: async () => Promise.reject(new Error('connect ECONNREFUSED')) } as never
    expect((await checkWorkspace(status, failing, false)).sshError).toContain('ECONNREFUSED')
    const c = await checkWorkspace({ ...status, ready: false }, failing, false)
    expect(c).toMatchObject({ ready: false, sshError: null, tools: null })
  })
  it('knows Docker can’t have it', async () => {
    expect((await checkWorkspace({ ...status, enabled: false, ready: false }, ssh(''), true)).docker).toBe(true)
  })
})

describe('the workspace on the server', () => {
  const TOKEN = 'test-token-0123456789abcdef'
  let app: App
  let base: string
  let dir: string
  const FOLDER = 'folderprojwork01'

  beforeAll(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-proj-'))
    const p = terminalPaths(dir)
    fs.mkdirSync(p.dir, { recursive: true })
    const host = newSshKey()
    fs.writeFileSync(p.key, newSshKey().private)
    fs.writeFileSync(p.hostKey, host.public)
    fs.writeFileSync(p.password, hashPassword('the terminal password'))
    app = createApp(loadConfig({ NODARO_TOKEN: TOKEN, NODARO_DATA_DIR: dir, NODARO_AUTO_HANDWRITING: 'false', NODARO_TERMINAL: 'true', NODARO_TERMINAL_USER: 'sam', NODARO_TERMINAL_PORT: '1' }), { backups: false })
    await new Promise<void>((r) => app.server.listen(0, '127.0.0.1', () => r()))
    base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`
  })
  afterAll(async () => {
    await app.close()
    fs.rmSync(dir, { recursive: true, force: true })
  })

  const call = (method: string, p: string, body?: unknown, headers: Record<string, string> = {}) =>
    fetch(base + p, { method, headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json', 'X-Forwarded-Proto': 'https', ...headers }, body: body ? JSON.stringify(body) : undefined }).then(async (r) => ({
      status: r.status,
      body: await r.json(),
    }))

  it('answers the setup checklist without the unlock', async () => {
    const r = await call('GET', '/api/workspace/check')
    expect(r.status).toBe(200)
    expect(r.body).toMatchObject({ enabled: true, ready: true, user: 'sam', secure: true, tools: null })
    expect(r.body.sshError).toContain('ECONNREFUSED')
  })

  it('stays locked without the terminal’s password; an unlock opens it, and locking closes it again', async () => {
    expect((await call('GET', '/api/projects')).status).toBe(423)
    expect((await call('GET', '/api/projects', undefined, { 'X-Terminal-Unlock': 'made-up' })).status).toBe(423)
    expect((await call('POST', '/api/terminal/unlock', { password: 'wrong' })).status).toBe(401)
    const u = await call('POST', '/api/terminal/unlock', { password: 'the terminal password' })
    expect(u.body.token).toBeTruthy()
    // the files are reached over SSH as the user: here there is no SSH server, so it fails – but it got past the lock
    expect((await call('GET', '/api/projects', undefined, { 'X-Terminal-Unlock': u.body.token })).status).not.toBe(423)
    // not over plain http
    expect((await call('GET', '/api/projects', undefined, { 'X-Terminal-Unlock': u.body.token, 'X-Forwarded-Proto': 'http' })).status).toBe(423)
    await call('POST', '/api/terminal/lock', undefined, { 'X-Terminal-Unlock': u.body.token })
    expect((await call('GET', '/api/projects', undefined, { 'X-Terminal-Unlock': u.body.token })).status).toBe(423)
  })

  it('remembers a device when asked, until it’s forgotten', async () => {
    const u = await call('POST', '/api/terminal/unlock', { password: 'the terminal password', remember: true })
    expect(u.body.remembered).toBe(true)
    const h = { 'X-Terminal-Unlock': u.body.token }
    expect((await call('GET', '/api/projects', undefined, h)).status).not.toBe(423)
    const st = await call('GET', '/api/terminal')
    expect(st.body.remembered).toHaveLength(1)
    // the token is kept hashed on the server, never as it is
    expect(fs.readFileSync(terminalPaths(dir).remembered, 'utf8')).not.toContain(u.body.token)
    await call('POST', '/api/terminal/forget', { id: st.body.remembered[0].id })
    expect((await call('GET', '/api/projects', undefined, h)).status).toBe(423)
  })

  it('lets anyone switch an automation off, but not on, without the unlock', async () => {
    expect((await call('POST', '/api/automations', { projectId: 'x' })).status).toBe(423)
    expect((await call('GET', '/api/automations')).status).toBe(200)
  })

  it('hands Claude, as a session starts, the project’s context, memory and to-dos – for its own key only', async () => {
    const para = (t: string) => {
      const p = new Y.XmlElement('paragraph')
      p.insert(0, [new Y.XmlText(t)])
      return p
    }
    await app.sync.change(WORKSPACE_DOC, (ws) => {
      createFolder(ws, { id: FOLDER, name: 'Website' })
      createNote(ws, { id: 'noteprojctx00001', title: 'How we work', folderId: FOLDER })
      createNote(ws, { id: 'noteprojmem00001', title: 'Website – memory', folderId: FOLDER })
      createNote(ws, { id: 'noteprojtodo0001', title: 'Todo', folderId: FOLDER })
      updateNote(ws, 'noteprojctx00001', { tags: ['ai-context'] })
    })
    await app.sync.change(noteDocName('noteprojctx00001'), (d) => getContent(d).insert(0, [para('How we work'), para('Tests before pushing.')]))
    await app.sync.change(noteDocName('noteprojmem00001'), (d) => getContent(d).insert(0, [para('Website – memory'), para('2026-12-10: the login fix needed a cache bust.')]))
    const item = new Y.XmlElement('taskItem')
    item.setAttribute('aiId', 'aitaskproj0001')
    item.setAttribute('aiStatus', 'ready')
    item.insert(0, [para('Make the footer sticky')])
    const list = new Y.XmlElement('taskList')
    list.insert(0, [item])
    await app.sync.change(noteDocName('noteprojtodo0001'), (d) => getContent(d).insert(0, [para('Todo'), list]))
    // a project, as create() leaves it (its folder on disk is made over SSH, which a test can't reach)
    const made = (await call('POST', '/api/agent-keys', { name: 'Claude – Website', folders: [FOLDER], tasks: true, write: true })).body
    const { key, token } = made as { key: { id: string }; token: string }
    app.store.setSetting('projects', [{ id: 'proj000000000001', name: 'Website', dir: '/home/sam/projects/website', folderId: FOLDER, memoryNoteId: 'noteprojmem00001', keyId: key.id, createdAt: Date.now() }])
    const ctx = await fetch(`${base}/mcp/context`, { headers: { Authorization: `Bearer ${token}` } })
    expect(ctx.status).toBe(200)
    const text = await ctx.text()
    expect(text).toContain('the project “Website”')
    expect(text).toContain('Tests before pushing.')
    expect(text).toContain('the login fix needed a cache bust')
    expect(text).toContain('append_to_note')
    expect(text).toContain('noteprojtodo0001:aitaskproj0001 – Make the footer sticky')
    expect(text).toContain('Notes edited in the last day')
    const assigned = await (await fetch(`${base}/mcp/context?assigned=1`, { headers: { Authorization: `Bearer ${token}` } })).text()
    expect(assigned).toContain('Tests before pushing.')
    expect(assigned).toContain('the login fix needed a cache bust')
    expect(assigned).toContain('create_task')
    expect(assigned).not.toContain('Make the footer sticky')
    expect(assigned).not.toContain('Notes edited in the last day')
    expect(assigned.length).toBeLessThan(text.length)
    // however much there is, it stays within what Claude Code takes from a hook, with the newest memory in it, once
    const { START_CHARS } = await import('../src/projects')
    await app.sync.change(noteDocName('noteprojctx00001'), (d) => getContent(d).push([para('rule '.repeat(800))]))
    await app.sync.change(WORKSPACE_DOC, (ws) => {
      createNote(ws, { id: 'noteprojctx00002', title: 'More rules', folderId: FOLDER })
      updateNote(ws, 'noteprojctx00002', { tags: ['ai-context'] })
      updateNote(ws, 'noteprojmem00001', { tags: ['ai-context'] })
    })
    await app.sync.change(noteDocName('noteprojctx00002'), (d) => getContent(d).insert(0, [para('More rules'), para('more '.repeat(1100))]))
    await app.sync.change(noteDocName('noteprojmem00001'), (d) => getContent(d).push([...Array.from({ length: 60 }, (_, i) => para(`- Entry ${i}: the #ai-context tag ${'z'.repeat(200)}`)), para('- The newest entry')]))
    await app.sync.change(noteDocName('noteprojtodo0001'), (d) => {
      const many = new Y.XmlElement('taskList')
      many.insert(0, Array.from({ length: 40 }, (_, i) => {
        const t = new Y.XmlElement('taskItem')
        t.setAttribute('aiId', `aitaskmany${String(i).padStart(4, '0')}`)
        t.setAttribute('aiStatus', 'ready')
        t.insert(0, [para(`Long ${i} ${'w '.repeat(300)}`)])
        return t
      }))
      getContent(d).push([many])
    })
    const full = await (await fetch(`${base}/mcp/context`, { headers: { Authorization: `Bearer ${token}` } })).text()
    expect(full.length).toBeLessThanOrEqual(START_CHARS + 1)
    expect(full).toContain('- The newest entry')
    expect(full.split('- The newest entry')).toHaveLength(2)
    expect(full).toContain('Tests before pushing.')
    expect(full).toContain('More rules (id: noteprojctx00002)')
    expect(full).toContain('33 more can start too')
    const focused = await (await fetch(`${base}/mcp/context?assigned=1`, { headers: { Authorization: `Bearer ${token}` } })).text()
    expect(focused.length).toBeLessThanOrEqual(START_CHARS + 1)
    expect(focused).toContain('- The newest entry')
    expect(focused).not.toContain('more can start too')
    // the memory only mentions the tag, so it's no context note for a to-do's brief either; on a line of its own it is
    const { allContext } = await import('../src/mcpContext')
    const { viewFor } = await import('../src/mcp')
    const row = { ...key, all: true, folders: [] }
    const ids = () => allContext(app.sync, viewFor(app.sync, row as never), 1e6).map((c) => c.note.id)
    expect(ids()).toContain('noteprojctx00001')
    expect(ids()).not.toContain('noteprojmem00001')
    await app.sync.change(noteDocName('noteprojmem00001'), (d) => getContent(d).insert(1, [para('#ai-context')]))
    expect(ids()).toContain('noteprojmem00001')
    // another app's key isn't a project's; no key, nothing
    const other = (await call('POST', '/api/agent-keys', { name: 'Other', all: true })).body.token as string
    expect((await fetch(`${base}/mcp/context`, { headers: { Authorization: `Bearer ${other}` } })).status).toBe(404)
    expect((await fetch(`${base}/mcp/context`)).status).toBe(401)
  })
})

describe('git in the workspace: history, commit, push and branches (real git, run here instead of over SSH)', async () => {
  const { execFileSync, spawnSync } = await import('node:child_process')
  const { Projects, authFailed, behindRemote, privateEmail } = await import('../src/projects')
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rn-git-'))
  const dir = path.join(root, 'work')
  const bare = path.join(root, 'origin.git')
  const env = { ...process.env, GIT_CONFIG_GLOBAL: path.join(root, 'gitconfig'), GIT_CONFIG_NOSYSTEM: '1', PATH: `${root}/bin:${process.env.PATH}` }
  // no gh here: the panel shouldn't ask GitHub about a local remote anyway
  fs.mkdirSync(`${root}/bin`)
  fs.writeFileSync(`${root}/bin/gh`, '#!/bin/sh\nexit 1\n', { mode: 0o755 })
  const git = (...a: string[]) => execFileSync('git', a, { cwd: dir, env, encoding: 'utf8' })
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', bare], { env })
  execFileSync('git', ['init', '-q', '-b', 'main', dir], { env })
  git('config', 'user.email', 'sam@example.com')
  git('config', 'user.name', 'Sam')
  git('remote', 'add', 'origin', bare)
  const ssh = {
    exec: async (command: string, opts: { input?: string } = {}) => {
      const r = spawnSync('bash', ['-c', command], { input: opts.input ?? '', env, encoding: 'utf8' })
      return { code: r.status ?? 1, stdout: r.stdout, stderr: r.stderr }
    },
  }
  const store = { getSetting: () => [{ id: 'p1', name: 'site', dir, folderId: null, memoryNoteId: null, keyId: null, createdAt: 0 }] }
  const projects = new Projects({ store, ssh } as never)

  it('commits everything with a message, and shows it in the history as not pushed', async () => {
    fs.writeFileSync(path.join(dir, 'a.txt'), 'one\n')
    await expect(projects.commit('p1', '   ')).rejects.toThrow(/message/)
    expect(await projects.commit('p1', 'First: a "quoted" $HOME `thing`')).toMatch(/^Committed \w+ First: a "quoted" \$HOME `thing`$/)
    await expect(projects.commit('p1', 'again')).rejects.toThrow(/Nothing changed/)
    const s = await projects.git('p1')
    expect(s.branch).toBe('main')
    expect(s.log).toHaveLength(1)
    expect(s.log[0]).toMatchObject({ subject: 'First: a "quoted" $HOME `thing`', author: 'Sam', pushed: false })
    expect(s.branches).toEqual(['main'])
    expect(s.github).toBeNull()
  })
  it('pushes (linking a new branch to origin), after which the commits count as pushed', async () => {
    expect(await projects.push('p1')).toBe('Pushed.')
    const s = await projects.git('p1')
    expect(s.upstream).toBe('origin/main')
    expect(s.log[0].pushed).toBe(true)
    expect(await projects.push('p1')).toMatch(/Nothing to push/)
  })
  it('tries a push without sending it, and says when the remote wouldn’t take one', async () => {
    fs.writeFileSync(path.join(dir, 'try.txt'), 'x\n')
    git('add', '-A')
    git('commit', '-q', '-m', 'Not sent')
    const before = execFileSync('git', ['-C', bare, 'rev-parse', 'main'], { encoding: 'utf8' })
    expect(await projects.pushBlocked('p1')).toBeNull()
    expect(execFileSync('git', ['-C', bare, 'rev-parse', 'main'], { encoding: 'utf8' })).toBe(before)
    git('reset', '-q', '--hard', 'HEAD~1')
    git('remote', 'set-url', 'origin', path.join(root, 'nowhere.git'))
    expect(await projects.pushBlocked('p1')).toMatch(/trying a push failed/)
    git('remote', 'set-url', 'origin', bare)
  })
  it('makes and switches branches, refusing names git can’t take', async () => {
    await expect(projects.switchBranch('p1', 'bad name', true)).rejects.toThrow(/can’t be a branch name/)
    await expect(projects.switchBranch('p1', '--force', true)).rejects.toThrow(/isn’t a branch name/)
    expect(await projects.switchBranch('p1', 'feature/x', true)).toMatch(/new branch/)
    await expect(projects.switchBranch('p1', 'feature/x', true)).rejects.toThrow(/already/)
    fs.writeFileSync(path.join(dir, 'b.txt'), 'two\n')
    await projects.commit('p1', 'Second')
    let s = await projects.git('p1')
    expect(s.branch).toBe('feature/x')
    expect(s.branches.sort()).toEqual(['feature/x', 'main'])
    expect(s.log.map((c) => [c.subject, c.pushed])).toEqual([['Second', false], ['First: a "quoted" $HOME `thing`', true]])
    expect(await projects.switchBranch('p1', 'main', false)).toBe('On main.')
    s = await projects.git('p1')
    expect(s.log).toHaveLength(1)
  })
  it('knows when the remote wants a sign-in', () => {
    expect(authFailed("remote: Invalid username or token. Password authentication is not supported for Git operations.\nfatal: Authentication failed for 'https://github.com/s/r/'")).toBe(true)
    expect(authFailed('fatal: could not read Username for \'https://github.com\': terminal prompts disabled')).toBe(true)
    expect(authFailed('Everything up-to-date')).toBe(false)
  })
  it('tells a private-email refusal apart from being behind', () => {
    const gh007 = 'remote: error: GH007: Your push would publish a private email address.\n ! [remote rejected] HEAD -> main (push declined due to email privacy restrictions)'
    expect(privateEmail(gh007)).toBe(true)
    expect(behindRemote(gh007)).toBe(false)
    expect(behindRemote(' ! [rejected]        HEAD -> main (fetch first)')).toBe(true)
    expect(privateEmail(' ! [rejected]        HEAD -> main (non-fast-forward)')).toBe(false)
  })
  it('on a private-email refusal, switches to the GitHub no-reply address, re-signs the unpushed commits and pushes', async () => {
    // the remote refuses commits by sam@example.com, as GitHub does with GH007
    fs.writeFileSync(
      path.join(bare, 'hooks', 'pre-receive'),
      '#!/bin/sh\nwhile read old new ref; do if git log --format=%ae%n%ce "$old..$new" 2>/dev/null | grep -q sam@example.com; then echo "error: GH007: Your push would publish a private email address."; exit 1; fi; done\n',
      { mode: 0o755 },
    )
    fs.writeFileSync(`${root}/bin/gh`, '#!/bin/sh\nprintf "42\\tsam\\tSam S\\n"\n', { mode: 0o755 })
    fs.writeFileSync(path.join(dir, 'c.txt'), 'three\n')
    fs.writeFileSync(path.join(dir, 'd.txt'), 'four\n')
    await projects.commit('p1', 'Third')
    fs.writeFileSync(path.join(dir, 'e.txt'), 'not committed\n')
    await expect(projects.push('p1')).rejects.toMatchObject({ status: 422 })
    expect(await projects.push('p1', { noreply: true })).toMatch(/42\+sam@users\.noreply\.github\.com.*Pushed\.$/)
    expect(git('log', '-2', '--format=%an <%ae> %s').trim().split('\n')).toEqual(['Sam S <42+sam@users.noreply.github.com> Third', 'Sam <sam@example.com> First: a "quoted" $HOME `thing`'])
    expect(fs.readFileSync(path.join(dir, 'e.txt'), 'utf8')).toBe('not committed\n')
    expect((await projects.git('p1')).log[0].pushed).toBe(true)
  })
  it('the quick look skips GitHub, and with fetch sees commits pushed from elsewhere as behind', async () => {
    const calls: string[] = []
    const spy = new Projects({ store, ssh: { exec: (c: string, o?: { input?: string }) => (calls.push(c), ssh.exec(c, o)) } } as never)
    const other = path.join(root, 'other')
    execFileSync('git', ['clone', '-q', bare, other], { env })
    const og = (...a: string[]) => execFileSync('git', ['-c', 'user.email=o@example.com', '-c', 'user.name=O', ...a], { cwd: other, env, encoding: 'utf8' })
    fs.writeFileSync(path.join(other, 'elsewhere.txt'), 'x\n')
    og('add', '-A')
    og('commit', '-q', '-m', 'From elsewhere')
    og('push', '-q', 'origin', 'main')
    const quick = await spy.git('p1', { quick: true })
    expect(calls[0]).not.toContain('gh ')
    expect(quick.behind).toBe(0)
    expect(quick.log.length).toBeGreaterThan(0)
    expect(quick.pr).toBeNull()
    expect((await spy.git('p1', { quick: true, fetch: true })).behind).toBe(1)
    expect(await projects.pull('p1')).toBeTruthy()
    expect((await projects.git('p1')).behind).toBe(0)
  })

  it('gathers what a commit would take (new files too) without touching the real index', async () => {
    fs.writeFileSync(path.join(dir, 'new.txt'), 'hello\n')
    fs.writeFileSync(path.join(dir, 'a.txt'), 'one\ntwo\n')
    const before = git('diff', '--cached', '--name-only')
    const c = await projects.pending('p1')
    expect(c).not.toBeNull()
    expect(c!.stat).toMatch(/new\.txt/)
    expect(c!.stat).toMatch(/a\.txt/)
    expect(c!.diff).toMatch(/\+hello/)
    expect(c!.recent.length).toBeGreaterThan(0)
    expect(git('diff', '--cached', '--name-only')).toBe(before)
    expect(git('status', '--porcelain')).toMatch(/\?\? new\.txt/)
    git('add', '-A')
    git('commit', '-qm', 'tidy up')
    expect(await projects.pending('p1')).toBeNull()
  })
})

describe('moving a project to another computer (two "computers": folders here, run with bash)', async () => {
  const { execFileSync, spawnSync } = await import('node:child_process')
  const { Projects } = await import('../src/projects')
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rn-move-'))
  const env = { ...process.env, GIT_CONFIG_GLOBAL: path.join(root, 'gitconfig'), GIT_CONFIG_NOSYSTEM: '1' }
  const bare = path.join(root, 'origin.git')
  const fake = (home: string) => {
    fs.mkdirSync(home, { recursive: true })
    return {
      homeDir: async () => home,
      exec: async (command: string, opts: { input?: string } = {}) => {
        const r = spawnSync('bash', ['-c', command], { input: opts.input ?? '', env: { ...env, HOME: home, PATH: `${root}/bin:${process.env.PATH}` }, encoding: 'utf8' })
        return { code: r.status ?? 1, stdout: r.stdout, stderr: r.stderr }
      },
      stat: async (f: string) => (fs.existsSync(f) ? { dir: fs.statSync(f).isDirectory(), size: 0, mtime: 0 } : null),
      read: async (f: string) => fs.readFileSync(f),
      write: async (f: string, b: Buffer) => fs.writeFileSync(f, b),
    }
  }
  // a stand-in claude, so the real one (if installed) isn't touched
  fs.mkdirSync(`${root}/bin`)
  fs.writeFileSync(`${root}/bin/claude`, '#!/bin/sh\nexit 0\n', { mode: 0o755 })
  const server = fake(path.join(root, 'server'))
  const mac = fake(path.join(root, 'mac'))
  const work = path.join(root, 'server/projects/site')
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', bare], { env })
  execFileSync('git', ['clone', '-q', bare, work], { env })
  const git = (...a: string[]) => execFileSync('git', ['-c', 'user.name=Sam', '-c', 'user.email=s@x', ...a], { cwd: work, env, encoding: 'utf8' })
  fs.writeFileSync(path.join(work, 'a.txt'), '1\n')
  git('add', '.')
  git('commit', '-qm', 'one')
  git('push', '-q', 'origin', 'HEAD')
  let settings: unknown = [{ id: 'p1', name: 'site', dir: work, folderId: null, memoryNoteId: null, keyId: null, createdAt: 0 }]
  const store = { getSetting: () => settings, setSetting: (_k: string, v: unknown) => void (settings = v) }
  const revoked: string[] = []
  let n = 0
  const keys = { add: () => ({ key: { id: `k${++n}` }, token: `t${n}` }), revoke: (id: string) => void revoked.push(id) }
  const machines = { sshFor: (id: string) => (id === 'mac' ? mac : (() => { throw new Error('No such computer.') })()), mcpUrl: () => 'http://127.0.0.1:9/mcp', get: (id: string) => (id === 'mac' ? { name: 'MacBook' } : (() => { throw new Error('No such computer.') })()) }
  const projects = new Projects({ store, ssh: server, keys, machines, mcpUrl: 'http://x/mcp' } as never)

  it('moves it to the MacBook: same folder under its home, cloned from origin, warning about work left behind, Claude connected there', async () => {
    fs.writeFileSync(path.join(work, 'b.txt'), 'not committed\n')
    git('commit', '-qam', 'unpushed', '--allow-empty')
    const r = await projects.update('p1', { machineId: 'mac' })
    const there = path.join(root, 'mac/projects/site')
    expect(r.project).toMatchObject({ machineId: 'mac', dir: there, name: 'site', keyId: 'k1' })
    expect(fs.readFileSync(path.join(there, 'a.txt'), 'utf8')).toBe('1\n')
    expect(r.messages.join('\n')).toMatch(/Cloned .*origin\.git into .* on MacBook/)
    expect(r.messages.join('\n')).toMatch(/1 uncommitted change and 1 unpushed commit/)
    const settings = path.join(there, '.claude/settings.local.json')
    const saved = fs.readFileSync(settings, 'utf8')
    expect(saved).toContain('127.0.0.1:9/mcp/context')
    expect(saved).toContain('NODARO_ASSIGNED')
    const old = JSON.parse(saved)
    const hook = old.hooks.SessionStart[0].hooks[0]
    hook.command = hook.command.split('/context')[0] + '/context'
    fs.writeFileSync(settings, JSON.stringify(old))
    await projects.upgradeContextHook(r.project)
    expect(JSON.parse(fs.readFileSync(settings, 'utf8'))).toEqual(JSON.parse(saved))
    expect(fs.existsSync(path.join(root, 'mac/.config/nodaro/p1.key'))).toBe(true)
  })
  it('just renames without touching the code or its key', async () => {
    const r = await projects.update('p1', { name: 'Site' })
    expect(r.project).toMatchObject({ name: 'Site', machineId: 'mac' })
    expect(r.messages.some((m) => /now on/.test(m))).toBe(false)
  })
  it('moves it back to the server, where its folder already is, and drops the machine', async () => {
    const r = await projects.update('p1', { machineId: null })
    expect(r.project.dir).toBe(work)
    expect('machineId' in r.project).toBe(false)
    expect(r.messages.join('\n')).not.toMatch(/Cloned/)
    expect(revoked.length).toBeGreaterThan(0)
  })
  it('refuses a folder that isn’t there with nothing to clone it from, and an unknown computer', async () => {
    settings = [{ id: 'p2', name: 'loose', dir: path.join(root, 'server/loose'), folderId: null, memoryNoteId: null, keyId: null, createdAt: 0 }]
    fs.mkdirSync(path.join(root, 'server/loose'))
    await expect(projects.update('p2', { machineId: 'mac', dir: '~/loose' })).rejects.toThrow(/isn’t on MacBook, and the old copy has no git origin/)
    await expect(projects.update('p2', { machineId: 'nope' })).rejects.toThrow(/No such computer/)
  })
  it('works with Codex when that’s chosen: says so, and makes the script for its terminal tab', async () => {
    settings = [{ id: 'p4', name: 'app', dir: path.join(root, 'server/loose'), folderId: null, memoryNoteId: null, keyId: 'k8', createdAt: 0 }]
    await expect(projects.update('p4', { ai: 'gemini' })).rejects.toThrow(/Claude or Codex/)
    expect((await projects.update('p4', { ai: 'codex' })).project.ai).toBe('codex')
    // (something else changed: it stays)
    expect((await projects.update('p4', { name: 'App' })).project.ai).toBe('codex')
    const said = (await projects.connectClaude('p4')).join('\n')
    expect(said).toContain('Codex gets your context notes')
    expect(said).not.toContain('Claude')
    expect(await projects.codexTab('p4')).toBe('bash ~/.config/nodaro/p4-codex.sh')
    const script = fs.readFileSync(path.join(root, 'server/.config/nodaro/p4-codex.sh'), 'utf8')
    expect(script).toContain('http://x/mcp')
    // what its notes told Codex doesn't stay behind, and Claude gets the notes' tools when it takes over (on the same key)
    const context = path.join(root, 'server/.config/nodaro/p4-context.md')
    fs.writeFileSync(context, 'private')
    const was = projects.get('p4').keyId
    const back = await projects.update('p4', { ai: 'claude' })
    expect('ai' in back.project).toBe(false)
    expect(back.project.keyId).toBe(was)
    expect(back.messages.join('\n')).toContain('Claude Code in this folder can read and write')
    projects.remove('p4')
    await new Promise((r) => setTimeout(r, 20))
    expect(fs.existsSync(context)).toBe(false)
  })
  it('lets Claude on a server project also run commands on the MacBook, and nowhere else', async () => {
    settings = [{ id: 'p3', name: 'app', dir: path.join(root, 'server/loose'), folderId: null, memoryNoteId: null, keyId: 'k9', createdAt: 0 }]
    const key = { id: 'k9' } as never
    await expect(projects.runOn(key, 'MacBook', 'true')).rejects.toThrow(/hasn’t let AI use other computers/)
    await expect(projects.update('p3', { alsoOn: ['nope'] })).rejects.toThrow(/No such computer/)
    const r = await projects.update('p3', { alsoOn: ['mac', 'server'] })
    // its own computer is left out
    expect(r.project.alsoOn).toEqual(['mac'])
    expect(r.messages.join('\n')).toMatch(/also run commands on MacBook/)
    expect(projects.computersFor(key)).toEqual({ name: 'app', here: 'server', others: [{ id: 'mac', name: 'MacBook' }] })
    fs.mkdirSync(path.join(root, 'mac/code'), { recursive: true })
    const out = await projects.runOn(key, 'macbook', 'pwd; echo oops >&2; exit 3', { cwd: '~/code' })
    expect(out).toMatchObject({ computer: 'MacBook', code: 3 })
    expect(out.stdout.trim()).toBe(fs.realpathSync(path.join(root, 'mac/code')))
    expect(out.stderr).toContain('oops')
    await expect(projects.runOn(key, 'server', 'true')).rejects.toThrow(/isn’t one of this project’s other computers: MacBook/)
  })
})
