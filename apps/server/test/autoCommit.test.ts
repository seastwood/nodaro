import { execFileSync, spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import * as Y from 'yjs'
import { getContent, noteDocName } from '@nodaro/core'
import { afterAll, describe, expect, it } from 'vitest'
import { AutoCommit, branchFor, changedPaths, cleanMessage, commitMessage, isSecret, manyMessage, modeFor, parseSnapshot, subjectOf, summaryOf } from '../src/autoCommit'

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

  it('isn’t pushed when it doesn’t work without changes left uncommitted, and those come back', async () => {
    const { dir, remote } = repo('alone')
    // a project with a typecheck: it needs helper.txt, and app.txt must say "uses helper"
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'x', scripts: { typecheck: 'grep -q "uses helper" app.txt && { test -f helper.txt || { echo "error: cannot find helper.txt"; exit 2; }; } || true' } }))
    fs.mkdirSync(path.join(dir, 'node_modules'))
    fs.writeFileSync(path.join(dir, '.gitignore'), 'node_modules\n')
    git(dir, 'add', 'package.json', '.gitignore')
    git(dir, 'commit', '-q', '-m', 'pkg')
    git(dir, 'push', '-q')
    // an earlier to-do left this uncommitted: a new helper, and app.txt using it
    fs.writeFileSync(path.join(dir, 'helper.txt'), 'help\n')
    fs.writeFileSync(path.join(dir, 'app.txt'), 'uses helper\n')
    git(dir, 'add', 'app.txt')
    const before = (await commits.snapshot(local, dir))!
    // this run changes app.txt again: it's committed whole, helper.txt isn't
    fs.writeFileSync(path.join(dir, 'app.txt'), 'uses helper\nand more\n')
    const c = await commits.afterRun({ ssh: local, dir, mode: 'main', before, done: ['n1:t1'] })
    if (!c || 'error' in c) throw new Error(JSON.stringify(c))
    expect(c.pushed).toBe(false)
    expect(c.problem).toMatch(/doesn’t pass typecheck without other changes/)
    expect(c.problem).toContain('cannot find helper.txt')
    expect(git(remote, 'rev-parse', 'main')).not.toBe(c.hash)
    // everything left out is back, as it was
    expect(fs.readFileSync(path.join(dir, 'helper.txt'), 'utf8')).toBe('help\n')
    expect(fs.readFileSync(path.join(dir, 'mine.txt'), 'utf8')).toBe('my own work\n')
    expect(git(dir, 'stash', 'list')).toBe('')

    // once helper.txt is committed too, the next one goes through
    git(dir, 'add', 'helper.txt')
    git(dir, 'commit', '-q', '-m', 'helper')
    const before2 = (await commits.snapshot(local, dir))!
    fs.writeFileSync(path.join(dir, 'app.txt'), 'uses helper\nand even more\n')
    const c2 = await commits.afterRun({ ssh: local, dir, mode: 'main', before: before2, done: ['n1:t2'] })
    if (!c2 || 'error' in c2) throw new Error(JSON.stringify(c2))
    expect(c2.pushed).toBe(true)
    expect(git(remote, 'rev-parse', 'main')).toBe(c2.hash)
    expect(fs.existsSync(path.join(dir, 'mine.txt'))).toBe(true)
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
