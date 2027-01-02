import { execFileSync, spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import * as Y from 'yjs'
import { extractNote, followUpOf, findAiTasks, getContent, messagesOf, noteDocName, plainOf, setAiAttrs } from '@nodaro/core'
import { afterAll, describe, expect, it } from 'vitest'
import { AutoCommit, REVIEW_ASK } from '../src/autoCommit'
import { allCommitsOf } from '../src/aiQueue'
import { ReviewChanges, reviewLines } from '../src/reviewChanges'

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'review-'))
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }))
const ident = ['-c', 'user.email=t@x', '-c', 'user.name=T']
const git = (dir: string, ...args: string[]) => execFileSync('git', ['-C', dir, ...ident, ...args], { encoding: 'utf8' }).trim()
const ssh = {
  exec: (command: string, opts: { input?: string } = {}) =>
    new Promise((resolve) => {
      // (no gh: a test must never open a pull request)
      const c = spawn('bash', ['-c', `gh() { return 1; }; ${command}`], { env: { ...process.env, GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@x', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@x' } })
      let stdout = ''
      let stderr = ''
      c.stdout.on('data', (d) => (stdout += d))
      c.stderr.on('data', (d) => (stderr += d))
      c.on('close', (code) => resolve({ code: code ?? 1, stdout, stderr }))
      c.stdin.on('error', () => {})
      c.stdin.end(opts.input ?? '')
    }),
} as never

const para = (t: string) => {
  const p = new Y.XmlElement('paragraph')
  p.insert(0, [new Y.XmlText(t)])
  return p
}

/** a project with a remote, a note with two finished to-dos, and the commits waiting for review */
function setup(name: string) {
  const remote = path.join(tmp, `${name}.git`)
  const dir = path.join(tmp, name)
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', remote])
  execFileSync('git', ['clone', '-q', remote, dir], { stdio: 'ignore' })
  git(dir, 'config', 'user.email', 't@x')
  git(dir, 'config', 'user.name', 'T')
  git(dir, 'switch', '-q', '-c', 'main')
  fs.writeFileSync(path.join(dir, 'a.txt'), 'one\ntwo\n')
  git(dir, 'add', '-A')
  git(dir, 'commit', '-q', '-m', 'start')
  git(dir, 'push', '-q', '-u', 'origin', 'main')
  const doc = new Y.Doc()
  const list = new Y.XmlElement('taskList')
  getContent(doc).insert(0, [list])
  for (const id of ['task01', 'task02']) {
    const item = new Y.XmlElement('taskItem')
    item.setAttribute('aiId', id)
    item.setAttribute('aiStatus', 'done')
    item.setAttribute('checked', true as never)
    item.insert(0, [para(`Do ${id}`), para(`✅ Claude: Did ${id}.`)])
    list.push([item])
  }
  const sync = { getDoc: (n: string) => (n === noteDocName('note01') ? doc : null), noteMeta: () => new Map(), change: async (_n: string, f: (d: Y.Doc) => void) => doc.transact(() => f(doc)) }
  const commits = new AutoCommit({ store: { getSetting: () => null, setSetting: () => {} }, sync } as never)
  const state = { busy: false }
  const project = { id: 'p1', name: 'App', dir, keyId: null }
  const review = new ReviewChanges({ sync, keys: { get: () => null }, projects: { list: () => [project], sshOf: () => ssh }, ranIn: () => 'p1', busy: () => state.busy } as never)
  const task = (id: string) => findAiTasks(doc).find((t) => t.id === id)!
  /** one run that changes a file, committed and held */
  const run = async (id: string, file: string, text: string, mode: 'main' | 'branch' = 'main') => {
    const before = (await commits.snapshot(ssh, dir))!
    fs.writeFileSync(path.join(dir, file), text)
    commits.wrote(`note01:${id}`, `Change ${file}`)
    const c = await commits.afterRun({ ssh, dir, mode, before, done: [`note01:${id}`], review: true })
    if (!c || 'error' in c) throw new Error(JSON.stringify(c))
    await commits.link(`note01:${id}`, c)
    return c
  }
  return { dir, remote, review, task, run, state }
}
const shown = (r: Awaited<ReturnType<ReviewChanges['look']>>) => r.pushes.flatMap((p) => [...p.hashes, ...p.along.map((a) => a.hash)])

describe('reviewing what an AI to-do changed', () => {
  it('commits without pushing, shows the diff, and pushes once approved', async () => {
    const { dir, remote, review, task, run } = setup('hold')
    const start = git(remote, 'rev-parse', 'main')
    const c = await run('task01', 'a.txt', 'one\n2\n')
    expect(c).toMatchObject({ pushed: false, held: true, problem: null })
    expect(git(remote, 'rev-parse', 'main')).toBe(start)
    expect(task('task01').needs).toContain(REVIEW_ASK)
    const r = await review.look('note01:task01')
    expect(r.commits).toMatchObject([{ hash: c.hash, subject: 'Change a.txt', body: '', pushed: false }])
    expect(r.commits[0].diff).toContain('-two\n+2\n')
    expect(r.pushes).toEqual([{ repo: null, branch: 'main', hashes: [c.hash], along: [] }])
    await expect(review.approve('note01:task01', [])).rejects.toThrow(/other commits/)
    await review.approve('note01:task01', shown(r))
    expect(git(remote, 'rev-parse', 'main')).toBe(git(dir, 'rev-parse', 'HEAD'))
    expect(allCommitsOf(task('task01').el)).toMatchObject([{ pushed: true, branch: 'main' }])
    expect(task('task01').needs).toBeNull()
    expect((await review.look('note01:task01')).pushes).toEqual([])
  })

  it('says which earlier commits go along, leaves later ones, and marks both to-dos', async () => {
    const { remote, review, task, run } = setup('along')
    const one = await run('task01', 'a.txt', 'first\n')
    const two = await run('task02', 'b.txt', 'second\n')
    const r1 = await review.look('note01:task01')
    expect(r1.pushes[0].along).toEqual([])
    const r2 = await review.look('note01:task02')
    expect(r2.pushes[0]).toMatchObject({ hashes: [two.hash], along: [{ hash: one.hash, subject: 'Change a.txt' }] })
    await review.approve('note01:task01', shown(r1))
    expect(git(remote, 'rev-parse', 'main')).toBe(one.hash)
    expect(task('task02').needs).toContain(REVIEW_ASK)
    // what was shown no longer holds
    await expect(review.approve('note01:task02', shown(r2))).rejects.toThrow(/other commits/)
    await review.approve('note01:task02', [two.hash])
    expect(git(remote, 'rev-parse', 'main')).toBe(two.hash)
  })

  it('goes on top of newer commits of the remote, not while an AI works there, and links the new hashes', async () => {
    const { dir, remote, review, task, run, state } = setup('newer')
    await run('task01', 'a.txt', 'first\n')
    await run('task02', 'b.txt', 'second\n')
    const other = path.join(tmp, 'newer-other')
    execFileSync('git', ['clone', '-q', remote, other], { stdio: 'ignore' })
    git(other, 'commit', '-q', '--allow-empty', '-m', 'theirs @@pushed yes')
    git(other, 'push', '-q')
    fs.writeFileSync(path.join(dir, 'mine.txt'), 'mine\n')
    const r = await review.look('note01:task01')
    state.busy = true
    await expect(review.approve('note01:task01', shown(r))).rejects.toThrow(/AI is working/)
    state.busy = false
    await review.approve('note01:task01', shown(r))
    expect(git(remote, 'rev-parse', 'main')).toBe(git(dir, 'rev-parse', 'HEAD~1'))
    expect(git(dir, 'rev-parse', 'HEAD~1')).toMatch(new RegExp(`^${allCommitsOf(task('task01').el)[0].hash}`))
    // the one not approved yet has a new hash too, and still waits
    expect(allCommitsOf(task('task02').el)).toMatchObject([{ pushed: false, hash: git(dir, 'rev-parse', 'HEAD').slice(0, 7) }])
    expect(fs.existsSync(path.join(dir, 'mine.txt'))).toBe(true)
  })

  it('a branch of its own isn’t pushed either until approved', async () => {
    const { remote, review, task, run } = setup('branch')
    const c = await run('task01', 'a.txt', 'x\n', 'branch')
    expect(git(remote, 'branch', '--list')).toBe('* main')
    await review.approve('note01:task01', shown(await review.look('note01:task01')))
    expect(git(remote, 'rev-parse', c.branch)).toBe(c.hash)
    expect(task('task01').needs).toContain('open a pull request')
    expect(task('task01').needs).not.toContain(REVIEW_ASK)
  })

  it('comments hand it back to AI as one follow-up, or as a message while it’s worked on', async () => {
    const { review, task, run } = setup('comments')
    const c = await run('task01', 'a.txt', 'one\n2\n')
    const note = { hash: c.hash, path: 'a.txt', line: 2, code: '2', text: 'Write it\nas a word' }
    expect(await review.comment('note01:task01', [note], 'Nice otherwise')).toEqual({ sent: 'ready' })
    const t = task('task01')
    expect(t.status).toBe('ready')
    expect(t.needs).toBeNull()
    expect(followUpOf(t.el)).toBe(`From my review of ${c.hash.slice(0, 7)}, change this:\n• a.txt line 2 “2”: Write it as a word\nNice otherwise`)
    t.el.setAttribute('aiStatus', 'working')
    t.el.setAttribute('aiLease', (Date.now() + 60_000) as never)
    expect(await review.comment('note01:task01', [], 'One more')).toEqual({ sent: 'message' })
    expect(messagesOf(task('task01').el)).toEqual(['One more'])
    await expect(review.comment('note01:task01', [], ' ')).rejects.toThrow(/Write a comment/)
  })

  it('refreshes earlier commits after a manual push without opening review, leaving newer work alone', async () => {
    const { dir, review, task, run } = setup('queue')
    await run('task01', 'a.txt', 'one')
    git(dir, 'push', '-q')
    await run('task02', 'a.txt', 'two')
    await review.refreshPushes(['task01', 'task02'].map((aiId) => ({ noteId: 'note01', aiId, commits: allCommitsOf(task(aiId).el) })))
    expect(allCommitsOf(task('task01').el)).toMatchObject([{ pushed: true }])
    expect(task('task01').needs).toBeNull()
    expect(allCommitsOf(task('task02').el)).toMatchObject([{ pushed: false }])
    expect(task('task02').needs).toBeTruthy()
  })

  it('clears only the matching failed push reminder', async () => {
    const { dir, review, task, run } = setup('reminder')
    const c = await run('task01', 'a.txt', 'one')
    setAiAttrs(task('task01').el, { needs: `Its commit ${c.hash.slice(0, 7)} isn’t pushed (rejected): push it from Workspace › Git, or run git push in the project. · Try the app` })
    git(dir, 'push', '-q')
    await review.refreshPushes([{ noteId: 'note01', aiId: 'task01', commits: allCommitsOf(task('task01').el) }])
    expect(task('task01').needs).toBe('Try the app')
  })

  it('a held-back commit that got pushed after all is no longer over to you, also under a new hash', async () => {
    const { dir, review, task, run } = setup('heldback')
    const c = await run('task01', 'a.txt', 'one')
    setAiAttrs(task('task01').el, { needs: `Reply below to have AI fix it, and don’t push it yourself: commit ${c.hash.slice(0, 7)} is held back, as it would break the project. · Try the app` })
    git(dir, 'commit', '-q', '--amend', '--no-edit', '--date=2020-01-01T00:00:00')
    git(dir, 'push', '-q')
    await review.refreshPushes([{ noteId: 'note01', aiId: 'task01', commits: allCommitsOf(task('task01').el) }])
    expect(task('task01').needs).toBe('Try the app')
  })

  it('follows a rewritten commit and ignores a matching hash on a different origin', async () => {
    const { dir, review, task, run } = setup('rewriteQueue')
    await run('task01', 'a.txt', 'one')
    git(dir, 'commit', '-q', '--amend', '--no-edit', '--date=2020-01-01T00:00:00')
    const hash = git(dir, 'rev-parse', 'HEAD')
    await run('task02', 'a.txt', 'two')
    git(dir, 'push', '-q')
    const other = allCommitsOf(task('task02').el)[0]
    await review.refreshPushes([
      { noteId: 'note01', aiId: 'task01', commits: allCommitsOf(task('task01').el) },
      { noteId: 'note01', aiId: 'task02', commits: [{ ...other, url: 'https://example.com/fork/commit/' + other.hash }] },
    ])
    expect(allCommitsOf(task('task01').el)).toMatchObject([{ hash: hash.slice(0, 7), pushed: true }])
    expect(allCommitsOf(task('task02').el)).toMatchObject([{ pushed: false }])
  })

  it('pushed or rewritten outside the window: the to-do follows by itself', async () => {
    const { dir, remote, review, task, run } = setup('outside')
    await run('task01', 'a.txt', 'first\n')
    // put on another base by hand: same message, other hash
    git(dir, 'commit', '-q', '--amend', '--no-edit', '--date=2020-01-01T00:00:00')
    const head = git(dir, 'rev-parse', 'HEAD')
    const r = await review.look('note01:task01')
    expect(r.pushes).toMatchObject([{ hashes: [head] }])
    expect(allCommitsOf(task('task01').el)).toMatchObject([{ hash: head.slice(0, 7), pushed: false }])
    git(dir, 'push', '-q')
    expect((await review.look('note01:task01')).pushes).toEqual([])
    expect(allCommitsOf(task('task01').el)).toMatchObject([{ pushed: true }])
    expect(task('task01').needs).toBeNull()
    expect(git(remote, 'rev-parse', 'main')).toBe(head)
  })

  it('shows the changes of what goes along, also of a merge', async () => {
    const { dir, review, run } = setup('diffs')
    git(dir, 'switch', '-q', '-c', 'side')
    fs.writeFileSync(path.join(dir, 'side.txt'), 'side\n')
    git(dir, 'add', '-A')
    git(dir, 'commit', '-q', '-m', 'side')
    git(dir, 'switch', '-q', 'main')
    git(dir, 'merge', '-q', '--no-ff', '-m', 'merged', 'side')
    await run('task01', 'a.txt', 'first\n')
    const others = (await review.look('note01:task01')).commits.filter((c) => c.other)
    expect(others.map((c) => c.subject).sort()).toEqual(['merged', 'side'])
    for (const c of others) expect(c.diff).toContain('+side')
  })

  it('a follow-up with the same subject gets a branch of its own, which replaces the first', async () => {
    const { remote, review, task, run } = setup('again')
    const one = await run('task01', 'a.txt', 'x\n', 'branch')
    await review.comment('note01:task01', [], 'Make it y')
    expect(followUpOf(task('task01').el)).toContain(`git merge --squash ${one.branch}`)
    task('task01').el.push([para('✅ Claude: Made it y.')])
    task('task01').el.setAttribute('aiStatus', 'done')
    const two = await run('task01', 'a.txt', 'y\n', 'branch')
    expect(two.branch).toBe(`${one.branch}-2`)
    const r = await review.look('note01:task01')
    expect(r.commits.map((c) => Boolean(c.replaced))).toEqual([true, false])
    await review.approve('note01:task01', shown(r))
    expect(git(remote, 'branch', '--list', 'ai/*')).toBe(two.branch)
    expect(task('task01').needs).not.toContain(REVIEW_ASK)
  })

  it('quoted code with #ai-context in it doesn’t tag the note', async () => {
    const { review, task, run } = setup('tags')
    const c = await run('task01', 'a.txt', 'x\n')
    await review.comment('note01:task01', [{ hash: c.hash, path: 'a.txt', line: 1, code: '// tagged #ai-context', text: 'Not #ai-context' }], '')
    expect(extractNote(task('task01').el.doc!).tags).toEqual([])
    expect(followUpOf(task('task01').el)).toContain('// tagged #ai-context')
  })

  it('a commit git doesn’t have is said to be missing', async () => {
    const { review, task } = setup('missing')
    const line = task('task01').el.get(1) as Y.XmlElement
    ;(line.get(0) as Y.XmlText).insert(plainOf(line).length, ' · committed abcdef1 pushed to main')
    const r = await review.look('note01:task01')
    expect(r.commits).toMatchObject([{ missing: true }])
    await expect(review.look('note01:task02')).rejects.toThrow(/no commits/)
  })

  it('names the commit of each comment when there are more', () => {
    const of = (hash: string, old = false) => ({ hash, path: 'a.ts', line: 3, old, text: 'x' })
    expect(reviewLines([of('abcdef1234'), of('1234567abc', true)], '', new Map([['1234567', 'api']]))).toEqual(['From my review of abcdef1, 1234567 in api, change this:', '• abcdef1 a.ts line 3: x', '• 1234567 a.ts line 3 (removed): x'])
  })
})
