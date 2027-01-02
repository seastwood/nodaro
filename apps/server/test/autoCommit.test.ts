import { execFileSync, spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import * as Y from 'yjs'
import { getContent, noteDocName } from '@nodaro/core'
import { afterAll, describe, expect, it } from 'vitest'
import { AutoCommit, branchFor, changedPaths, cleanMessage, commitMessage, isSecret, manyMessage, maybeSecret, modeFor, nameFiles, parseSnapshot, resumeFrom, subjectOf, summaryOf, tryAfterCommit } from '../src/autoCommit'

/** runs commands here, like the terminal user's SSH would */
const local = {
  exec: (command: string, opts: { input?: string } = {}) =>
    new Promise<{ code: number; stdout: string; stderr: string }>((resolve) => {
      const c = spawn('bash', ['-c', command], { env: { ...process.env, GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@x', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@x' } })
      let stdout = ''
      let stderr = ''
      c.stdout.on('data', (d) => (stdout += d))
      c.stderr.on('data', (d) => (stderr += d))
      c.on('close', (code) => resolve({ code: code ?? 1, stdout, stderr }))
      // (a command that doesn't read its input may be gone before it's written)
      c.stdin.on('error', () => {})
      c.stdin.end(opts.input ?? '')
    }),
} as never

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'autocommit-'))
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }))

const git = (dir: string, ...args: string[]) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8' }).trim()

/** a repository with a bare remote, one commit pushed, and some work of yours not committed */
function repo(name: string) {
  const remote = path.join(tmp, `${name}.git`)
  const dir = path.join(tmp, name)
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', remote])
  execFileSync('git', ['clone', '-q', remote, dir], { stdio: 'ignore' })
  git(dir, 'config', 'user.email', 't@x')
  git(dir, 'config', 'user.name', 'T')
  git(dir, 'switch', '-q', '-c', 'main')
  fs.writeFileSync(path.join(dir, 'a.txt'), 'a\n')
  fs.writeFileSync(path.join(dir, 'gone.txt'), 'g\n')
  git(dir, 'add', '-A')
  git(dir, 'commit', '-q', '-m', 'start')
  git(dir, 'push', '-q', '-u', 'origin', 'main')
  fs.writeFileSync(path.join(dir, 'mine.txt'), 'my own work\n')
  return { dir, remote }
}

const commits = new AutoCommit({ store: { getSetting: () => null, setSetting: () => {} } as never, sync: { getDoc: () => null, noteMeta: () => new Map(), hocuspocus: { documents: new Map() }, store: { db: { prepare: () => ({ all: () => [] }) } } } as never })

describe('committing what an AI to-do changed', () => {
  it('commits only what the run changed, never secrets, and pushes', async () => {
    const { dir, remote } = repo('main')
    const before = (await commits.snapshot(local, dir))!
    expect(before.files.has('mine.txt')).toBe(true)
    // the run: changes a file, adds one, deletes one, writes a secret
    fs.writeFileSync(path.join(dir, 'a.txt'), 'a changed\n')
    fs.mkdirSync(path.join(dir, 'src'))
    fs.writeFileSync(path.join(dir, 'src', 'new file.ts'), 'x\n')
    fs.rmSync(path.join(dir, 'gone.txt'))
    fs.writeFileSync(path.join(dir, '.env'), 'TOKEN=1\n')
    const c = await commits.afterRun({ ssh: local, dir, mode: 'main', before, done: ['n1:t1'] })
    if (!c || 'error' in c) throw new Error(JSON.stringify(c))
    expect(c.pushed).toBe(true)
    expect(c.skipped).toEqual(['.env'])
    expect(git(dir, 'show', '--name-status', '--format=', 'HEAD').split('\n').sort()).toEqual(['D\tgone.txt', 'M\ta.txt', 'A\tsrc/new file.ts'].sort())
    expect(git(remote, 'rev-parse', 'main')).toBe(c.hash)
    expect(git(dir, 'log', '-1', '--format=%B')).toContain('Nodaro-Todo: n1:t1')
    // your own work and the secret are still there, not committed
    expect(git(dir, 'status', '--porcelain').split('\n').sort()).toEqual(['?? .env', '?? mine.txt'])
  })

  it('takes only the run’s lines from a file an earlier, uncommitted to-do also changed', async () => {
    const { dir, remote } = repo('hunks')
    const lines = (n: number, f: (i: number) => string) => Array.from({ length: n }, (_, i) => f(i)).join('\n') + '\n'
    fs.writeFileSync(path.join(dir, 'mcp.ts'), lines(30, (i) => `line ${i}`))
    fs.writeFileSync(path.join(dir, 'b.txt'), 'b\n')
    git(dir, 'add', '-A')
    git(dir, 'commit', '-q', '-m', 'files')
    git(dir, 'push', '-q')
    // an earlier to-do changed the top of mcp.ts and staged b.txt, and wasn't committed
    fs.writeFileSync(path.join(dir, 'mcp.ts'), lines(30, (i) => (i === 2 ? 'earlier to-do' : `line ${i}`)))
    fs.writeFileSync(path.join(dir, 'b.txt'), 'b staged\n')
    git(dir, 'add', 'b.txt')
    // and wrote a file nobody committed yet, which this run changes too
    fs.writeFileSync(path.join(dir, 'new.txt'), 'earlier\n')
    const before = (await commits.snapshot(local, dir))!
    // this run changes the bottom of mcp.ts
    fs.writeFileSync(path.join(dir, 'mcp.ts'), lines(30, (i) => (i === 2 ? 'earlier to-do' : i === 27 ? 'this run' : `line ${i}`)))
    fs.writeFileSync(path.join(dir, 'new.txt'), 'earlier\nthis run\n')
    const c = await commits.afterRun({ ssh: local, dir, mode: 'main', before, done: ['n1:t1'] })
    if (!c || 'error' in c) throw new Error(JSON.stringify(c))
    expect(c.pushed).toBe(true)
    expect(git(remote, 'rev-parse', 'main')).toBe(c.hash)
    const committed = git(dir, 'show', 'HEAD:mcp.ts')
    expect(committed).toContain('this run')
    expect(committed).not.toContain('earlier to-do')
    expect(committed).toContain('line 2')
    // the file nobody had committed goes in whole, and the message says so
    expect(c.carried).toEqual(['new.txt'])
    expect(git(dir, 'log', '-1', '--format=%B')).toMatch(/Also carries changes made before this run .* in: new\.txt\n\nNodaro-Todo: n1:t1$/)
    // the earlier to-do's line is still in the folder, not committed; what you staged stays staged
    expect(fs.readFileSync(path.join(dir, 'mcp.ts'), 'utf8')).toContain('earlier to-do')
    expect(git(dir, 'diff', 'HEAD', '--', 'mcp.ts')).toMatch(/^-line 2\n\+earlier to-do$/m)
    expect(git(dir, 'status', '--porcelain').split('\n').sort()).toEqual([' M mcp.ts', 'M  b.txt'].sort())
  })

  it('takes the whole file, and names it, when the run’s lines and the earlier ones overlap', async () => {
    const { dir } = repo('overlap')
    fs.writeFileSync(path.join(dir, 'a.txt'), 'earlier\n')
    const before = (await commits.snapshot(local, dir))!
    fs.writeFileSync(path.join(dir, 'a.txt'), 'this run\n')
    const c = await commits.afterRun({ ssh: local, dir, mode: 'main', before, done: ['n1:t1'] })
    if (!c || 'error' in c) throw new Error(JSON.stringify(c))
    expect(c.carried).toEqual(['a.txt'])
    expect(git(dir, 'show', 'HEAD:a.txt')).toBe('this run')
    expect(git(dir, 'status', '--porcelain')).toBe('?? mine.txt')
  })

  it('also takes files left uncommitted from before the run when the run’s changes name them', async () => {
    const { dir, remote } = repo('leftover')
    // an earlier run that didn't finish left these behind
    fs.mkdirSync(path.join(dir, 'docs', 'brand'), { recursive: true })
    fs.writeFileSync(path.join(dir, 'docs', 'brand', 'logo.svg'), '<svg/>\n')
    fs.writeFileSync(path.join(dir, '.env.local'), 'TOKEN=1\n')
    const before = (await commits.snapshot(local, dir))!
    // this run: a README showing the logo (and naming the secret file)
    fs.writeFileSync(path.join(dir, 'README.md'), '<img src="docs/brand/logo.svg"> see .env.local\n')
    const c = await commits.afterRun({ ssh: local, dir, mode: 'main', before, done: ['n1:t1'] })
    if (!c || 'error' in c) throw new Error(JSON.stringify(c))
    expect(c.named).toEqual(['docs/brand/logo.svg'])
    expect(git(dir, 'show', '--name-status', '--format=', 'HEAD').split('\n').sort()).toEqual(['A\tREADME.md', 'A\tdocs/brand/logo.svg'])
    expect(git(remote, 'rev-parse', 'main')).toBe(c.hash)
    expect(git(dir, 'log', '-1', '--format=%B')).not.toContain('Also carries')
    // mine.txt isn't named, so it stays yours
    expect(git(dir, 'status', '--porcelain').split('\n').sort()).toEqual(['?? .env.local', '?? mine.txt'])
  })

  it('names what still has changes from before the run, those it changed too first, never secrets', async () => {
    const { dir } = repo('left')
    const lines = (f: (i: number) => string) => Array.from({ length: 30 }, (_, i) => f(i)).join('\n') + '\n'
    fs.writeFileSync(path.join(dir, 'z.ts'), lines((i) => `line ${i}`))
    git(dir, 'add', 'z.ts')
    git(dir, 'commit', '-q', '-m', 'z')
    fs.writeFileSync(path.join(dir, 'z.ts'), lines((i) => (i === 2 ? 'earlier' : `line ${i}`)))
    fs.writeFileSync(path.join(dir, '.env'), 'TOKEN=1\n')
    const before = (await commits.snapshot(local, dir))!
    fs.writeFileSync(path.join(dir, 'z.ts'), lines((i) => (i === 2 ? 'earlier' : i === 27 ? 'this run' : `line ${i}`)))
    const c = await commits.afterRun({ ssh: local, dir, mode: 'main', before, done: ['n1:t1'] })
    if (!c || 'error' in c) throw new Error(JSON.stringify(c))
    expect(c.left).toEqual(['z.ts', 'mine.txt'])
  })

  /** AutoCommit with settings that are kept */
  const keeping = () => {
    const kept = new Map<string, unknown>()
    return new AutoCommit({ store: { getSetting: (k: string) => kept.get(k) ?? null, setSetting: (k: string, v: unknown) => kept.set(k, v) } as never, sync: { getDoc: () => null, noteMeta: () => new Map(), hocuspocus: { documents: new Map() }, store: { db: { prepare: () => ({ all: () => [] }) } } } as never })
  }

  it('names other changes once, and again only after they were committed', async () => {
    const ac = keeping()
    const { dir } = repo('once')
    const run = async (n: number, meanwhile = () => {}) => {
      const before = (await ac.snapshot(local, dir))!
      fs.writeFileSync(path.join(dir, 'a.txt'), `run ${n}\n`)
      meanwhile()
      const c = await ac.afterRun({ ssh: local, dir, mode: 'main', before, done: ['n1:t1'] })
      if (!c || 'error' in c) throw new Error(JSON.stringify(c))
      return c
    }
    expect((await run(1)).say).toEqual(['mine.txt'])
    const again = await run(2)
    expect(again.say).toEqual([])
    expect(again.left).toEqual(['mine.txt'])
    fs.writeFileSync(path.join(dir, 'mine.txt'), 'you go on with it\n')
    expect((await run(3)).say).toEqual([])
    git(dir, 'add', 'mine.txt')
    git(dir, 'commit', '-q', '-m', 'yours')
    await run(4)
    fs.writeFileSync(path.join(dir, 'mine.txt'), 'changed since\n')
    expect((await run(5)).say).toEqual(['mine.txt'])
  })

  it('leaves the work of an unfinished to-do for its own commit, also in a file this run changed too', async () => {
    const ac = keeping()
    const { dir } = repo('waits')
    const lines = (f: (i: number) => string) => Array.from({ length: 30 }, (_, i) => f(i)).join('\n') + '\n'
    fs.writeFileSync(path.join(dir, 'z.ts'), lines((i) => `line ${i}`))
    git(dir, 'add', 'z.ts')
    git(dir, 'commit', '-q', '-m', 'z')
    // a to-do that was cut off
    const start = (await ac.snapshot(local, dir))!
    fs.writeFileSync(path.join(dir, 'z.ts'), lines((i) => (i === 2 ? 'cut off' : `line ${i}`)))
    let cut = { before: start, end: await ac.snapshot(local, dir) }
    // another one, finished
    const before = (await ac.snapshot(local, dir))!
    fs.writeFileSync(path.join(dir, 'z.ts'), lines((i) => (i === 2 ? 'cut off' : i === 27 ? 'finished' : `line ${i}`)))
    const c = await ac.afterRun({ ssh: local, dir, mode: 'main', before, done: ['n1:t1'], rest: true, waiting: (now, committed) => ((cut = tryAfterCommit(cut, before, now, committed)), { files: new Set(changedPaths(cut.before, cut.end!)), keepOut: new Set(changedPaths(cut.before, cut.end!)) }) })
    if (!c || 'error' in c) throw new Error(JSON.stringify(c))
    expect(c.waiting).toEqual(['z.ts'])
    expect(c.left).toEqual([])
    expect(git(dir, 'show', 'HEAD:z.ts')).not.toContain('cut off')
    // the first to-do goes on: all of it is known to be its own, nothing is put aside
    const from = resumeFrom((await ac.snapshot(local, dir))!, [cut])
    expect(from.aside).toBeUndefined()
    fs.writeFileSync(path.join(dir, 'a.txt'), 'the rest of it\n')
    const c2 = await ac.afterRun({ ssh: local, dir, mode: 'main', before: from, done: ['n1:t2'] })
    if (!c2 || 'error' in c2) throw new Error(JSON.stringify(c2))
    expect(c2.files.sort()).toEqual(['a.txt', 'z.ts'])
    expect(git(dir, 'status', '--porcelain')).toBe('')
  })

  it('commits other changes on their own when asked, never secrets, and brings a to-do’s waiting commit along', async () => {
    const ac = keeping()
    const { dir, remote } = repo('rest')
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'x', scripts: { typecheck: 'test ! -f broken.txt && { ! grep -q helper app.txt 2>/dev/null || test -f helper.txt; } || { echo "error: does not build"; exit 2; }' } }))
    fs.mkdirSync(path.join(dir, 'node_modules'))
    fs.writeFileSync(path.join(dir, '.gitignore'), 'node_modules\n')
    git(dir, 'add', 'package.json', '.gitignore')
    git(dir, 'commit', '-q', '-m', 'pkg')
    git(dir, 'push', '-q')
    fs.writeFileSync(path.join(dir, 'helper.txt'), 'yours\n')
    fs.writeFileSync(path.join(dir, '.env'), 'TOKEN=1\n')
    const before = (await ac.snapshot(local, dir))!
    // it needs your helper.txt, which it didn't change
    fs.writeFileSync(path.join(dir, 'app.txt'), 'uses helper\n')
    const c = await ac.afterRun({ ssh: local, dir, mode: 'main', before, done: ['n1:t1'], rest: true })
    if (!c || 'error' in c) throw new Error(JSON.stringify(c))
    expect(c).toMatchObject({ pushed: true, problem: null, left: [], say: [], rest: { pushed: true } })
    expect(git(remote, 'rev-parse', 'main')).toBe((c.rest as { hash: string }).hash)
    expect(git(dir, 'rev-parse', 'HEAD~1')).toBe(c.hash)
    expect(git(dir, 'show', '--name-only', '--format=%s', 'HEAD').split('\n').filter(Boolean)).toContain('Add changes left uncommitted in the project')
    expect(git(dir, 'status', '--porcelain')).toBe('?? .env')

    // changes the project doesn't build with: taken back, what you staged is still staged, nothing in the stash
    fs.writeFileSync(path.join(dir, 'broken.txt'), 'half done\n')
    git(dir, 'add', 'broken.txt')
    const before2 = (await ac.snapshot(local, dir))!
    fs.writeFileSync(path.join(dir, 'a.txt'), 'fine\n')
    const c2 = await ac.afterRun({ ssh: local, dir, mode: 'main', before: before2, done: ['n1:t2'], rest: true })
    if (!c2 || 'error' in c2) throw new Error(JSON.stringify(c2))
    expect(c2).toMatchObject({ pushed: true, left: ['broken.txt'], say: ['broken.txt'], rest: { problem: expect.stringContaining('does not build') } })
    expect(git(remote, 'rev-parse', 'main')).toBe(git(dir, 'rev-parse', 'HEAD'))
    expect(git(dir, 'status', '--porcelain').split('\n').sort()).toEqual(['?? .env', 'A  broken.txt'])
    expect(git(dir, 'stash', 'list')).toBe('')
  })

  it('other changes: nothing that may be a to-do’s, a secret or a repository inside this one, and never takes back your commit', async () => {
    const ac = keeping()
    const { dir, remote } = repo('restout')
    execFileSync('git', ['init', '-q', path.join(dir, 'inner')])
    git(path.join(dir, 'inner'), '-c', 'user.email=o@x', '-c', 'user.name=O', 'commit', '-q', '--allow-empty', '-m', 'x')
    fs.writeFileSync(path.join(dir, 'prod.env'), 'TOKEN=1\n')
    fs.writeFileSync(path.join(dir, 'half.txt'), 'a to-do’s, and yours\n')
    const before = (await ac.snapshot(local, dir))!
    // the AI committed its own work: the other changes still go
    fs.writeFileSync(path.join(dir, 'a.txt'), 'by the AI\n')
    git(dir, 'commit', '-q', '-m', 'its own', 'a.txt')
    const c = await ac.afterRun({ ssh: local, dir, mode: 'main', before, done: ['n1:t1'], rest: true, waiting: () => ({ files: new Set<string>(), keepOut: new Set(['half.txt']) }) })
    if (!c || 'error' in c) throw new Error(JSON.stringify(c))
    expect(c.rest).toMatchObject({ pushed: true, files: ['mine.txt'] })
    expect(git(dir, 'show', '--name-only', '--format=', 'HEAD')).toBe('mine.txt')
    expect(c.say.sort()).toEqual(['half.txt', 'inner/', 'prod.env'])
    // not known what an unfinished to-do changed: nothing extra goes
    const unsure = async (keepOut: Set<string> | null, text: string) => {
      fs.writeFileSync(path.join(dir, 'mine.txt'), text)
      const b = (await ac.snapshot(local, dir))!
      fs.writeFileSync(path.join(dir, 'a.txt'), text)
      return ac.afterRun({ ssh: local, dir, mode: 'main', before: b, done: ['n1:t1'], rest: true, waiting: () => ({ files: new Set<string>(), keepOut }) })
    }
    expect(await unsure(null, 'x\n')).toMatchObject({ pushed: true, left: expect.arrayContaining(['mine.txt']) })
    git(dir, 'commit', '-q', '-m', 'yours', 'mine.txt')
    git(dir, 'push', '-q')
    // you commit while the typecheck (which fails with mine.txt) is still going
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'x', scripts: { typecheck: 'if grep -q bad mine.txt; then git commit -q --allow-empty -m meanwhile; exit 2; fi' } }))
    fs.mkdirSync(path.join(dir, 'node_modules'))
    fs.writeFileSync(path.join(dir, '.gitignore'), 'node_modules\n')
    git(dir, 'add', 'package.json', '.gitignore')
    git(dir, 'commit', '-q', '-m', 'pkg')
    git(dir, 'push', '-q')
    const m = await unsure(new Set(['half.txt']), 'bad\n')
    if (!m || 'error' in m) throw new Error(JSON.stringify(m))
    expect(m.rest).toMatchObject({ pushed: false, problem: expect.stringContaining('meanwhile') })
    expect(git(dir, 'log', '-1', '--format=%s')).toBe('meanwhile')
    expect(git(remote, 'rev-parse', 'main')).toBe(m.hash)
    expect(['prod.env', '.envrc', 'service-account.json', '.htpasswd', 'secrets/db.txt', 'token.txt', 'dump.sql'].filter((f) => !maybeSecret(f))).toEqual([])
    expect(['src/token.ts', 'README.md', 'a.txt', 'package.json'].filter(maybeSecret)).toEqual([])
  })

  it('a second try commits what the first one left, but not what was changed in between', async () => {
    const { dir } = repo('tries')
    const before = (await commits.snapshot(local, dir))!
    // the first try: cut off
    fs.writeFileSync(path.join(dir, 'a.txt'), 'the fix\n')
    fs.writeFileSync(path.join(dir, 'both.txt'), 'first try\n')
    const end = (await commits.snapshot(local, dir))!
    // you, before the second: a commit, and a file the first try had changed
    fs.writeFileSync(path.join(dir, 'gone.txt'), 'yours\n')
    git(dir, 'commit', '-q', '-m', 'yours', 'gone.txt')
    fs.writeFileSync(path.join(dir, 'both.txt'), 'first try\nand you\n')
    const now = (await commits.snapshot(local, dir))!
    const from = resumeFrom(now, [{ before, end }])
    expect(from.head).toBe(now.head)
    expect(from.aside).toEqual(['both.txt'])
    // nothing more to change but a test
    fs.writeFileSync(path.join(dir, 'test.txt'), 't\n')
    const c = await commits.afterRun({ ssh: local, dir, mode: 'main', before: from, done: ['n1:t1'] })
    if (!c || 'error' in c) throw new Error(JSON.stringify(c))
    expect(git(dir, 'show', '--name-only', '--format=', 'HEAD').split('\n').sort()).toEqual(['a.txt', 'test.txt'])
    expect(c.left).toEqual(['both.txt', 'mine.txt'])
    // the next try changes nothing at all: what stays behind is still said
    const again = resumeFrom((await commits.snapshot(local, dir))!, [{ before, end }])
    expect(await commits.afterRun({ ssh: local, dir, mode: 'main', before: again, done: ['n1:t1'] })).toEqual({ error: expect.stringContaining('both.txt changed between two tries') })
  })

  it('never pushes your commit made after the AI’s own, but says that one isn’t pushed', async () => {
    const { dir, remote } = repo('since')
    const start = git(remote, 'rev-parse', 'main')
    const before = (await commits.snapshot(local, dir))!
    fs.writeFileSync(path.join(dir, 'a.txt'), 'by the AI\n')
    git(dir, 'commit', '-q', '-m', 'its own', 'a.txt')
    const end = (await commits.snapshot(local, dir))!
    git(dir, 'commit', '-q', '--allow-empty', '-m', 'yours')
    const from = resumeFrom((await commits.snapshot(local, dir))!, [{ before, end }])
    expect(await commits.afterRun({ ssh: local, dir, mode: 'main', before: from, done: ['n1:t1'] })).toEqual({ error: expect.stringContaining(`${end.head.slice(0, 7)} isn’t pushed`) })
    expect(git(remote, 'rev-parse', 'main')).toBe(start)
    git(dir, 'push', '-q')
    expect(await commits.afterRun({ ssh: local, dir, mode: 'main', before: from, done: ['n1:t1'] })).toBeNull()
  })

  it('names a file put aside also when a secret changed', async () => {
    const { dir } = repo('asidesecret')
    const before = (await commits.snapshot(local, dir))!
    fs.writeFileSync(path.join(dir, 'a.txt'), 'try\n')
    fs.writeFileSync(path.join(dir, '.env'), 'TOKEN=1\n')
    const end = (await commits.snapshot(local, dir))!
    fs.writeFileSync(path.join(dir, 'a.txt'), 'you\n')
    const from = resumeFrom((await commits.snapshot(local, dir))!, [{ before, end }])
    expect(await commits.afterRun({ ssh: local, dir, mode: 'main', before: from, done: ['n1:t1'] })).toEqual({ error: expect.stringMatching(/: a\.txt changed between/) })
  })

  it('what a try is compared with', () => {
    const s = (head: string, files: Record<string, string>) => ({ head, branch: 'main', ci: true, origin: '', files: new Map(Object.entries(files)) })
    // it committed itself: from its first commit on
    expect(resumeFrom(s('h2', {}), [{ before: s('h1', {}), end: s('h2', {}) }]).head).toBe('h1')
    // changed by both tries: not put aside, as the later one is known
    const chain = resumeFrom(s('h', { a: '3' }), [{ before: s('h', {}), end: s('h', { a: '2' }) }, { before: s('h', {}), end: s('h', { a: '3' }) }])
    expect([...chain.files]).toEqual([])
    expect(chain.aside).toBeUndefined()
    // not known how it ended: nothing is claimed
    const unread = resumeFrom(s('h', { a: '2', b: '1' }), [{ before: s('h', { b: '1' }), end: null }])
    expect([...unread.files]).toEqual([['a', '2'], ['b', '1']])
    expect(unread.aside).toEqual(['a'])
    // committed since: nothing left of it
    expect(resumeFrom(s('h3', {}), [{ before: s('h', {}), end: s('h', { a: '2' }) }]).files.size).toBe(0)
    expect(nameFiles(['a', 'b', 'c', 'd', 'e'])).toBe('a, b, c and 2 more')
    expect(nameFiles(['a', 'b'])).toBe('a and b')
  })

  it('puts the commit on top when the remote moved on meanwhile', async () => {
    const { dir, remote } = repo('behind')
    const other = path.join(tmp, 'behind-other')
    execFileSync('git', ['clone', '-q', remote, other], { stdio: 'ignore' })
    fs.writeFileSync(path.join(other, 'b.txt'), 'b\n')
    git(other, '-c', 'user.email=o@x', '-c', 'user.name=O', 'commit', '-q', '-am', 'x', '--allow-empty')
    git(other, 'add', '-A')
    git(other, '-c', 'user.email=o@x', '-c', 'user.name=O', 'commit', '-q', '-m', 'other')
    git(other, 'push', '-q')
    const before = (await commits.snapshot(local, dir))!
    fs.writeFileSync(path.join(dir, 'a.txt'), 'mine\n')
    const c = await commits.afterRun({ ssh: local, dir, mode: 'main', before, done: ['n1:t1'] })
    if (!c || 'error' in c) throw new Error(JSON.stringify(c))
    expect(c.pushed).toBe(true)
    expect(git(remote, 'rev-parse', 'main')).toBe(c.hash)
    expect(git(dir, 'log', '--format=%s', '-3')).toBe('Update from an AI to-do\nother\nx')
  })

  it('a branch per to-do: pushed there, and the copy goes back to where it was', async () => {
    const { dir, remote } = repo('branch')
    const before = (await commits.snapshot(local, dir))!
    fs.writeFileSync(path.join(dir, 'a.txt'), 'on a branch\n')
    const c = await commits.afterRun({ ssh: local, dir, mode: 'branch', before, done: ['n1:abcdefgh'] })
    if (!c || 'error' in c) throw new Error(JSON.stringify(c))
    expect(c.branch).toBe('ai/update-from-an-ai-to-do-abcdef')
    expect(c.pushed).toBe(true)
    expect(git(remote, 'rev-parse', c.branch)).toBe(c.hash)
    expect(git(dir, 'symbolic-ref', '--short', 'HEAD')).toBe('main')
    expect(fs.readFileSync(path.join(dir, 'a.txt'), 'utf8')).toBe('a\n')
    expect(fs.existsSync(path.join(dir, 'mine.txt'))).toBe(true)
  })

  it('adds what a commit needs to pass by itself, also an unfinished to-do’s work, and pushes both', async () => {
    const ac = keeping()
    const { dir, remote } = repo('needs')
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'x', scripts: { typecheck: '! grep -q helper app.txt 2>/dev/null || test -f helper.txt || { echo "error: cannot find helper.txt"; exit 2; }' } }))
    fs.mkdirSync(path.join(dir, 'node_modules'))
    fs.writeFileSync(path.join(dir, '.gitignore'), 'node_modules\n')
    git(dir, 'add', 'package.json', '.gitignore')
    git(dir, 'commit', '-q', '-m', 'pkg')
    git(dir, 'push', '-q')
    // your own notes, which nothing names: not taken along
    fs.writeFileSync(path.join(dir, 'private.txt'), 'only here\n')
    // helper.txt is the work of a to-do that isn't finished
    fs.writeFileSync(path.join(dir, 'helper.txt'), 'half done\n')
    const before = (await ac.snapshot(local, dir))!
    fs.writeFileSync(path.join(dir, 'app.txt'), 'uses helper\n')
    const theirs = new Set(['helper.txt'])
    const c = await ac.afterRun({ ssh: local, dir, mode: 'main', before, done: ['n1:t1'], waiting: () => ({ files: theirs, keepOut: theirs, busy: new Set<string>() }) })
    if (!c || 'error' in c) throw new Error(JSON.stringify(c))
    expect(c).toMatchObject({ pushed: true, problem: null, waiting: [], rest: { pushed: true, files: expect.arrayContaining(['helper.txt']) } })
    expect(c.broken).toBeUndefined()
    expect(git(dir, 'rev-parse', 'HEAD~1')).toBe(c.hash)
    expect(git(remote, 'rev-parse', 'main')).toBe(git(dir, 'rev-parse', 'HEAD'))
    expect(git(dir, 'log', '-1', '--format=%B')).toContain('needs them to pass the typecheck')
    expect(git(dir, 'status', '--porcelain')).toContain('?? private.txt')

    // but never what a run going now is in the middle of
    fs.writeFileSync(path.join(dir, 'app.txt'), 'nothing\n')
    git(dir, 'rm', '-q', 'helper.txt')
    git(dir, 'commit', '-q', '-am', 'without')
    git(dir, 'push', '-q')
    const start = git(remote, 'rev-parse', 'main')
    fs.writeFileSync(path.join(dir, 'helper.txt'), 'being written\n')
    const before2 = (await ac.snapshot(local, dir))!
    fs.writeFileSync(path.join(dir, 'app.txt'), 'uses helper\n')
    const c2 = await ac.afterRun({ ssh: local, dir, mode: 'main', before: before2, done: ['n1:t2'], waiting: () => ({ files: theirs, keepOut: theirs, busy: theirs }) })
    if (!c2 || 'error' in c2) throw new Error(JSON.stringify(c2))
    expect(c2).toMatchObject({ pushed: false, broken: true })
    expect(git(remote, 'rev-parse', 'main')).toBe(start)
    expect(git(dir, 'status', '--porcelain')).toContain('?? helper.txt')
  })

  it('pushes again when the connection failed for a moment', async () => {
    const { dir, remote } = repo('flaky')
    const before = (await commits.snapshot(local, dir))!
    fs.writeFileSync(path.join(dir, 'a.txt'), 'again\n')
    // the first push can't reach the remote
    const mark = path.join(tmp, 'flaky-once')
    fs.writeFileSync(path.join(dir, '.git', 'hooks', 'pre-push'), `#!/bin/sh\n[ -f ${mark} ] && exit 0\ntouch ${mark}\necho 'ssh: Could not resolve hostname x; could not resolve host' >&2\nexit 1\n`, { mode: 0o755 })
    const c = await commits.afterRun({ ssh: local, dir, mode: 'main', before, done: ['n1:t1'] })
    expect(c).toMatchObject({ pushed: true, problem: null })
    expect(git(remote, 'rev-parse', 'main')).toBe(git(dir, 'rev-parse', 'HEAD'))
  }, 20_000)

  it('isn’t pushed when it doesn’t work even with the changes left uncommitted, and those stay', async () => {
    const { dir, remote } = repo('alone')
    // a project with a typecheck: it needs helper.secret.txt, and app.txt must say "uses helper"
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'x', scripts: { typecheck: 'grep -q "uses helper" app.txt && { test -f helper.secret.txt || { echo "error: cannot find helper.secret.txt"; exit 2; }; } || true' } }))
    fs.mkdirSync(path.join(dir, 'node_modules'))
    fs.writeFileSync(path.join(dir, '.gitignore'), 'node_modules\n')
    git(dir, 'add', 'package.json', '.gitignore')
    git(dir, 'commit', '-q', '-m', 'pkg')
    git(dir, 'push', '-q')
    // an earlier to-do left this uncommitted: a new helper, and app.txt using it
    fs.writeFileSync(path.join(dir, 'helper.secret.txt'), 'help\n')
    fs.writeFileSync(path.join(dir, 'app.txt'), 'uses helper\n')
    git(dir, 'add', 'app.txt')
    const before = (await commits.snapshot(local, dir))!
    // this run changes app.txt again: it's committed whole, helper.secret.txt isn't
    fs.writeFileSync(path.join(dir, 'app.txt'), 'uses helper\nand more\n')
    const c = await commits.afterRun({ ssh: local, dir, mode: 'main', before, done: ['n1:t1'] })
    if (!c || 'error' in c) throw new Error(JSON.stringify(c))
    expect(c.pushed).toBe(false)
    expect(c.problem).toMatch(/doesn’t pass typecheck/)
    expect(c.problem).toContain('cannot find helper.secret.txt')
    expect(git(remote, 'rev-parse', 'main')).not.toBe(c.hash)
    // everything left out is back, as it was
    expect(fs.readFileSync(path.join(dir, 'helper.secret.txt'), 'utf8')).toBe('help\n')
    expect(fs.readFileSync(path.join(dir, 'mine.txt'), 'utf8')).toBe('my own work\n')
    expect(git(dir, 'stash', 'list')).toBe('')

    // once helper.secret.txt is committed too, the next one goes through
    git(dir, 'add', 'helper.secret.txt')
    git(dir, 'commit', '-q', '-m', 'helper')
    const before2 = (await commits.snapshot(local, dir))!
    fs.writeFileSync(path.join(dir, 'app.txt'), 'uses helper\nand even more\n')
    const c2 = await commits.afterRun({ ssh: local, dir, mode: 'main', before: before2, done: ['n1:t2'] })
    if (!c2 || 'error' in c2) throw new Error(JSON.stringify(c2))
    expect(c2.pushed).toBe(true)
    expect(git(remote, 'rev-parse', 'main')).toBe(c2.hash)
    expect(fs.existsSync(path.join(dir, 'mine.txt'))).toBe(true)
  })

  it('handed back for a held-back commit: checked again and pushed when nothing more had to change, never when it still fails', async () => {
    const { dir, remote } = repo('fixing')
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'x', scripts: { typecheck: 'test -f helper.txt || { echo "error: cannot find helper.txt"; exit 2; }' } }))
    fs.mkdirSync(path.join(dir, 'node_modules'))
    fs.writeFileSync(path.join(dir, '.gitignore'), 'node_modules\n')
    git(dir, 'add', 'package.json', '.gitignore')
    git(dir, 'commit', '-q', '-m', 'needs helper')
    const start = git(remote, 'rev-parse', 'main')
    const again = async (o: object = {}) => {
      const before = (await commits.snapshot(local, dir))!
      return commits.afterRun({ ssh: local, dir, mode: 'main', before, done: ['n1:t1'], fixing: true, ...o })
    }
    // (in the folder but not committed: what's committed doesn't pass)
    fs.writeFileSync(path.join(dir, 'helper.txt'), 'help\n')
    expect(await again()).toMatchObject({ pushed: false, broken: true, problem: expect.stringContaining('cannot find helper.txt') })
    expect(await again({ review: true })).toMatchObject({ pushed: false, held: true, broken: true })
    expect(git(remote, 'rev-parse', 'main')).toBe(start)
    expect(git(dir, 'status', '--porcelain')).toContain('?? helper.txt')
    expect(await again({ mode: 'branch' })).toMatchObject({ error: expect.stringContaining('still held back') })
    git(dir, 'add', 'helper.txt')
    git(dir, 'commit', '-q', '-m', 'helper')
    expect(await again({ review: true })).toMatchObject({ pushed: false, held: true, problem: null })
    expect(git(remote, 'rev-parse', 'main')).toBe(start)
    expect(await again()).toMatchObject({ pushed: true, problem: null })
    expect(git(remote, 'rev-parse', 'main')).toBe(git(dir, 'rev-parse', 'HEAD'))
    // it's there already: nothing to say
    expect(await again()).toBeNull()
  })

  it('does nothing when off, with no CI, or when nothing changed', async () => {
    const { dir } = repo('off')
    const before = (await commits.snapshot(local, dir))!
    fs.writeFileSync(path.join(dir, 'a.txt'), 'x\n')
    expect(await commits.afterRun({ ssh: local, dir, mode: 'off', before, done: ['n:t'] })).toBeNull()
    expect(await commits.afterRun({ ssh: local, dir, mode: undefined, before, done: ['n:t'] })).toBeNull()
    expect(await commits.afterRun({ ssh: local, dir, mode: 'main', before, done: [] })).toBeNull()
    const again = (await commits.snapshot(local, dir))!
    expect(await commits.afterRun({ ssh: local, dir, mode: 'main', before: again, done: ['n:t'] })).toBeNull()
    expect(git(dir, 'rev-list', '--count', 'HEAD')).toBe('1')
  })

  it('links the commit at the end of the ✅ line, and writes the message without the to-do’s words', async () => {
    const doc = new Y.Doc()
    const para = (t: string) => {
      const p = new Y.XmlElement('paragraph')
      p.insert(0, [new Y.XmlText(t)])
      return p
    }
    const item = new Y.XmlElement('taskItem')
    item.setAttribute('aiId', 'task01')
    item.setAttribute('aiStatus', 'done')
    item.insert(0, [para('Make the [[Thing]] work'), para('✅ Claude – site: Made it work.')])
    const list = new Y.XmlElement('taskList')
    list.insert(0, [item])
    getContent(doc).insert(0, [list])
    const sync = { getDoc: (n: string) => (n === noteDocName('note1') ? doc : null), change: async (_n: string, f: (d: Y.Doc) => void) => doc.transact(() => f(doc)) }
    const ac = new AutoCommit({ store: { getSetting: () => null, setSetting: () => {} } as never, sync: sync as never })
    const { dir } = repo('named')
    const before = (await ac.snapshot(local, dir))!
    fs.writeFileSync(path.join(dir, 'a.txt'), 'works\n')
    const c = await ac.afterRun({ ssh: local, dir, mode: 'main', before, done: ['note1:task01'] })
    if (!c || 'error' in c) throw new Error(JSON.stringify(c))
    expect(git(dir, 'log', '-1', '--format=%B')).toBe('Made it work\n\nNodaro-Todo: note1:task01')
    // the message the AI wrote in complete_task wins
    ac.wrote('note1:task01', 'Make the thing work on every device\n\nIt failed on phones.')
    const before2 = (await ac.snapshot(local, dir))!
    fs.writeFileSync(path.join(dir, 'a.txt'), 'works best\n')
    const c2 = await ac.afterRun({ ssh: local, dir, mode: 'main', before: before2, done: ['note1:task01'] })
    if (!c2 || 'error' in c2) throw new Error(JSON.stringify(c2))
    expect(git(dir, 'log', '-1', '--format=%B')).toBe('Make the thing work on every device\n\nIt failed on phones.\n\nNodaro-Todo: note1:task01')
    await ac.link('note1:task01', { ...c, url: 'https://github.com/me/site/commit/abc' })
    const line = (item.get(1) as Y.XmlElement).toArray().map((x) => (x as Y.XmlText).toDelta()).flat() as { insert: string; attributes?: { link?: { href: string } } }[]
    expect(line.map((d) => d.insert).join('')).toBe(`✅ Claude – site: Made it work. · committed ${c.hash.slice(0, 7)} pushed to main`)
    expect(line.find((d) => d.attributes?.link)?.attributes?.link?.href).toBe('https://github.com/me/site/commit/abc')
    // your own file from before stays behind: said on a line of its own, after the ✅ line
    expect(c.left).toEqual(['mine.txt'])
    expect(item.toString()).toContain('Not in the commit: mine.txt (changed before this run)')
    expect(item.getAttribute('aiNeeds')).toContain('mine.txt')
  })

  it('pieces', () => {
    expect(['.env', 'x/.env.local', 'id_ed25519', 'k.pem', '.claude/settings.local.json', 'credentials.json', 'secrets.yaml'].filter(isSecret)).toHaveLength(7)
    expect(['.env.example', 'src/env.ts', 'keys.ts', 'README.md'].filter(isSecret)).toEqual([])
    expect(modeFor(undefined, { ci: true })).toBe('main')
    expect(modeFor(undefined, { ci: false })).toBe('off')
    expect(modeFor('branch', { ci: false })).toBe('branch')
    expect(subjectOf('Fix [[My note]] by  !2026-12-20 now')).toBe('Fix My note by now')
    expect(subjectOf('x'.repeat(100))).toHaveLength(72)
    expect(subjectOf('the banner now has an × to close it. It stays closed.')).toBe('The banner now has an × to close it')
    expect(subjectOf('Linked [[n1abcdefgh:i2]] and `code`.')).toBe('Linked to-do and code')
    expect(summaryOf(['some line', '✅ Claude – nodaro: Added the thing. → [[Result: Fix it]]'])).toBe('Added the thing.')
    expect(summaryOf(['✅ Claude: Added it. · committed abc1234 pushed to main'])).toBe('Added it.')
    expect(commitMessage({ summary: 'Did it.', ref: 'n:t' })).toBe('Did it\n\nNodaro-Todo: n:t')
    expect(commitMessage({ summary: 'Did it. Also tests.', ref: 'n:t' })).toBe('Did it\n\nDid it. Also tests.\n\nNodaro-Todo: n:t')
    expect(commitMessage({ written: 'Add a close button.\nBody here.', summary: 'x', ref: 'n:t' })).toBe('Add a close button\n\nBody here.\n\nNodaro-Todo: n:t')
    expect(cleanMessage('   ')).toBe('')
    expect(manyMessage([{ written: 'Fix A', summary: '', ref: 'n:a' }, { summary: 'Did B.', ref: 'n:b' }])).toBe('Changes from 2 AI to-dos\n\n- Fix A\n\n- Did B\n\nNodaro-Todo: n:a, n:b')
    expect(branchFor('Nodaro #1a: commit it!', 'mxtl6erau4')).toBe('ai/nodaro-1a-commit-it-mxtl6e')
    const before = parseSnapshot('@@head\nabc\n@@branch\nmain\n@@ci\nyes\n@@origin\n\n@@files\nh1\ta\0h2\tb\0')!
    const after = parseSnapshot('@@head\nabc\n@@branch\nmain\n@@ci\nyes\n@@origin\n\n@@files\nh1\ta\0h3\tb\0h4\tc d\0')!
    expect(before.ci).toBe(true)
    expect(changedPaths(before, after)).toEqual(['b', 'c d'])
  })
})
