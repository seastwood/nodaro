import { describe, expect, it } from 'vitest'
import * as Y from 'yjs'
import { findAiTasks, followUpOf, getContent, noteDocName } from '@nodaro/core'
import { ADOPTED, Automations } from '../src/automations'
import { AutoCommit, pushProblem, stuck, loadSnapshot, saveSnapshot, type CommitResult, type Snapshot } from '../src/autoCommit'

const snap = (files: [string, string][]): Snapshot => ({ head: 'abc', branch: 'main', ci: true, origin: '', files: new Map(files) })

/** An automation whose runs Claude "does" through `out`, and a fake AutoCommit that records what it was asked. */
function make() {
  const settings = new Map<string, unknown>()
  const out = { stdout: 'Done.', snapshot: snap([['old.ts', 'h0']]) as Snapshot | null }
  const asked: { before: Snapshot; done: string[] }[] = []
  const notCommitted: [string, string][] = []
  const commits = {
    snapshot: async () => out.snapshot,
    afterRun: async (o: { before: Snapshot; done: string[] }) => (asked.push(o), null),
    link: async () => {},
    notCommitted: async (ref: string, why: string) => void notCommitted.push([ref, why]),
  }
  const a = new Automations({
    store: { getSetting: (k: string) => settings.get(k) ?? null, setSetting: (k: string, v: unknown) => settings.set(k, v) } as never,
    sync: { getDoc: () => null } as never,
    keys: {} as never,
    ssh: { exec: async () => ({ code: 0, stdout: out.stdout, stderr: '' }) } as never,
    projects: { get: (id: string) => ({ id, name: 'Site', dir: '/home/sam/site', commitMode: 'main' }) } as never,
    notifier: { alert: () => {} } as never,
    ready: () => true,
    commits: commits as never,
  })
  a.readyItems = () => []
  // every to-do the run had is finished
  ;(a as unknown as { taskState: () => unknown }).taskState = () => ({ status: 'done', by: 'Claude' })
  const auto = a.create({ projectId: 'p1', name: 'Work', prompt: 'x', onReady: true, permission: 'edit', engine: 'claude' } as never)
  return { a, auto, out, asked, notCommitted, settings }
}

describe('committing a run that Nodaro restarted in the middle of', () => {
  it('a snapshot survives being kept as JSON', () => {
    const s = snap([['a b.ts', 'h1'], ['gone', '-']])
    expect(loadSnapshot(JSON.parse(JSON.stringify(saveSnapshot(s))))).toEqual(s)
    expect(loadSnapshot(null)).toBeNull()
  })

  it('the run picked up after the restart still commits its to-do, by the snapshot from before it started', async () => {
    const { a, auto, out, asked, settings } = make()
    // kept by the run that started before the restart: its to-do and what was dirty then
    settings.set('automationPending', { [auto.id]: { at: 1, tasks: [{ ref: 'n1:t1', text: 'Calendar' }], before: saveSnapshot(snap([['old.ts', 'h0']])) } })
    out.stdout = ADOPTED + '\nDid it.'
    out.snapshot = snap([['other.ts', 'h9']]) // what's dirty now: must not be used as "before"
    const run = await a.run(auto.id, 'still going from before Nodaro restarted', [], { adoptOnly: true })
    expect(run.tasks?.map((t) => t.ref)).toEqual(['n1:t1'])
    expect(asked).toHaveLength(1)
    expect(asked[0].done).toEqual(['n1:t1'])
    expect([...asked[0].before.files]).toEqual([['old.ts', 'h0']])
    // done: nothing kept any more
    expect((settings.get('automationPending') as Record<string, unknown>)[auto.id]).toBeUndefined()
  })

  it('it ended while Nodaro was down: committed when Nodaro is back', async () => {
    const { a, auto, out, asked, settings } = make()
    settings.set('automationPending', { [auto.id]: { at: 1, tasks: [{ ref: 'n1:t2', text: 'Jobs' }], before: saveSnapshot(snap([])) } })
    out.stdout = '@@nothing-to-pick-up'
    await a.run(auto.id, 'still going from before Nodaro restarted', [], { adoptOnly: true })
    expect(asked.map((x) => x.done)).toEqual([['n1:t2']])
    expect((settings.get('automationPending') as Record<string, unknown>)[auto.id]).toBeUndefined()
  })

  describe('a to-do that takes more than one run', () => {
    const state = (a: Automations, status: string) => ((a as unknown as { taskState: () => unknown }).taskState = () => ({ status, by: 'Claude' }))
    const t = [{ ref: 'n1:t5', text: 'Fix' }]
    /** the second run: starts with what the first left, finishes the to-do */
    const second = async (m: ReturnType<typeof make>, a = m.a) => {
      state(a, 'done')
      m.out.stdout = 'Done.'
      m.out.snapshot = snap([['old.ts', 'h0'], ['fix.ts', 'h1']])
      await a.run(m.auto.id, 'ready', t)
      expect(m.asked).toHaveLength(1)
      expect([...m.asked[0].before.files]).toEqual([['old.ts', 'h0']])
    }
    /** the run changes fix.ts: what's dirty when it has ended */
    const ends = (m: ReturnType<typeof make>, by: () => { code: number; stdout: string; stderr: string }) => {
      ;(m.a as unknown as { ctx: { ssh: unknown } }).ctx.ssh = {
        exec: async () => {
          m.out.snapshot = snap([['old.ts', 'h0'], ['fix.ts', 'h1']])
          return by()
        },
      }
    }

    it('gone after a restart: the next run still commits what it left', async () => {
      const m = make()
      state(m.a, 'ready')
      m.settings.set('automationPending', { [m.auto.id]: { at: 1, tasks: t, before: saveSnapshot(snap([['old.ts', 'h0']])) } })
      m.out.stdout = '@@nothing-to-pick-up'
      m.out.snapshot = snap([['old.ts', 'h0'], ['fix.ts', 'h1']])
      await m.a.run(m.auto.id, 'still going from before Nodaro restarted', [], { adoptOnly: true })
      expect(m.asked).toHaveLength(0)
      expect(m.settings.get('automationMemory')).toMatchObject({ carried: { 'n1:t5': { before: { files: [['old.ts', 'h0']] } } } })
      await second(m)
    })

    for (const [what, status, code, stdout] of [
      ['failed', 'working', 1, '→ Edit fix.ts\n✗ It broke'],
      ['ended with a question', 'question', 0, 'Asked.'],
      ['hit the usage limit', 'working', 1, 'You\'ve hit your limit · resets 3am (UTC)'],
    ] as const)
      it(`${what}: the same, and it's done with once the to-do is`, async () => {
        const m = make()
        state(m.a, status)
        ends(m, () => ({ code, stdout, stderr: '' }))
        await m.a.run(m.auto.id, 'ready', t)
        expect(m.asked).toHaveLength(0)
        await second(m)
        expect(m.settings.get('automationMemory')).toMatchObject({ carried: {} })
      })

    it('a try in between that never reached the computer loses nothing', async () => {
      const m = make()
      state(m.a, 'question')
      ends(m, () => ({ code: 0, stdout: 'Asked.', stderr: '' }))
      await m.a.run(m.auto.id, 'ready', t)
      state(m.a, 'ready')
      ends(m, () => {
        m.out.snapshot = null
        throw new Error('offline')
      })
      m.out.snapshot = null
      await m.a.run(m.auto.id, 'ready', t)
      ends(m, () => ({ code: 0, stdout: 'Done.', stderr: '' }))
      await second(m)
    })
  })

  it('each repository of a project is gone on with from its own start', async () => {
    const m = make()
    const now: Record<string, Snapshot> = { '/main': snap([]), '/api': snap([['mine.ts', 'h0']]) }
    const seen: Record<string, [string, string][]> = {}
    const ctx = (m.a as unknown as { ctx: Record<string, unknown> }).ctx
    ctx.projects = { get: (id: string) => ({ id, name: 'Site', dir: '/main', commitMode: 'main', repos: [{ id: 'r1', name: 'api', dir: '/api' }] }) }
    ctx.commits = {
      snapshot: async (_: unknown, dir: string) => now[dir],
      afterRun: async (o: { dir: string; before: Snapshot }) => ((seen[o.dir] = [...o.before.files]), null),
      forget: () => {},
    }
    let status = 'question'
    ;(m.a as unknown as { taskState: () => unknown }).taskState = () => ({ status, by: 'Claude' })
    ctx.ssh = { exec: async () => ((now['/api'] = snap([['mine.ts', 'h0'], ['fix.ts', 'h1']])), { code: 0, stdout: 'Ok.', stderr: '' }) }
    await m.a.run(m.auto.id, 'ready', [{ ref: 'n1:t6', text: 'Fix' }])
    status = 'done'
    await m.a.run(m.auto.id, 'ready', [{ ref: 'n1:t6', text: 'Fix' }])
    expect(seen).toEqual({ '/main': [], '/api': [['mine.ts', 'h0']] })
  })

  it('with no snapshot from before it, it says so under the to-do instead of skipping it silently', async () => {
    const { a, auto, out, asked, notCommitted } = make()
    out.snapshot = null // git couldn't be read before the run
    const run = await a.run(auto.id, 'ready', [{ ref: 'n1:t3', text: 'Calendar' }])
    expect(asked).toHaveLength(0)
    expect(notCommitted.map(([r]) => r)).toEqual(['n1:t3'])
    expect(run.output).toContain('⚠ Not committed')
  })

  it('a failed commit is said under the to-do too, not only in the run’s output', async () => {
    const { a, auto, notCommitted } = make()
    ;(a as unknown as { ctx: { commits: { afterRun: unknown } } }).ctx.commits.afterRun = async () => ({ error: 'Not committed: git doesn’t know who you are yet.' })
    const run = await a.run(auto.id, 'ready', [{ ref: 'n1:t4', text: 'X' }])
    expect(run.output).toContain('git doesn’t know who you are')
    expect(notCommitted).toEqual([['n1:t4', 'Not committed: git doesn’t know who you are yet.']])
  })
})

describe('a commit message the AI wrote', () => {
  it('is still known after a restart, until its commit is made', () => {
    const settings = new Map<string, unknown>()
    const store = { getSetting: (k: string) => settings.get(k) ?? null, setSetting: (k: string, v: unknown) => settings.set(k, v) }
    const make = () => new AutoCommit({ store: store as never, sync: {} as never })
    const known = (c: AutoCommit) => [...(c as unknown as { written: Map<string, string> }).written]
    make().wrote('n1:t1', 'Add a calendar')
    const later = make()
    expect(known(later)).toEqual([['n1:t1', 'Add a calendar']])
    later.forget(['n1:t1'])
    expect(known(make())).toEqual([])
  })
})

describe('the “not committed” line under the to-do', () => {
  it('says why, and what to do', async () => {
    const doc = new Y.Doc()
    const para = (t: string) => {
      const p = new Y.XmlElement('paragraph')
      p.insert(0, [new Y.XmlText(t)])
      return p
    }
    const item = new Y.XmlElement('taskItem')
    item.setAttribute('aiId', 'task01')
    item.setAttribute('aiStatus', 'done')
    item.insert(0, [para('Calendar'), para('✅ Claude – site: Did it.')])
    const list = new Y.XmlElement('taskList')
    list.insert(0, [item])
    getContent(doc).insert(0, [list])
    const sync = { getDoc: (n: string) => (n === noteDocName('note1') ? doc : null), change: async (_n: string, f: (d: Y.Doc) => void) => doc.transact(() => f(doc)) }
    const ac = new AutoCommit({ store: {} as never, sync: sync as never })
    await ac.notCommitted('note1:task01', 'Not committed: git doesn’t know who you are yet.')
    const text = item
      .toArray()
      .map((x) => (x instanceof Y.XmlElement ? x.toString() : ''))
      .join('\n')
    expect(text).toContain('👉 For you:')
    expect(text).toContain('not committed – git doesn’t know who you are yet. Commit its changes from Workspace › Git')
    expect(item.getAttribute('aiNeeds')).toContain('not committed')
  })
})

describe('a commit that couldn’t be pushed', () => {
  const broken = { hash: 'abc1234567', branch: 'main', pushed: false, url: null, pr: null, files: ['a.ts'], skipped: [], carried: [], named: [], left: [], say: [], waiting: [], broken: true, problem: 'it doesn’t pass typecheck (src/a.ts(1,1): error TS2307: Cannot find module).' } as CommitResult

  /** a finished to-do in a real note, committed by a real AutoCommit whose afterRun gives `c` */
  function real(c: () => CommitResult | null) {
    const m = make()
    const doc = new Y.Doc()
    const item = new Y.XmlElement('taskItem')
    item.setAttribute('aiId', 'task01')
    const list = new Y.XmlElement('taskList')
    list.insert(0, [item])
    getContent(doc).insert(0, [list])
    const finish = () => {
      const p = new Y.XmlElement('paragraph')
      p.insert(0, [new Y.XmlText('✅ Claude – site: Did it.')])
      item.push([p])
      item.setAttribute('aiStatus', 'done')
      item.setAttribute('aiNeeds', 'Try the quiz')
    }
    const sync = { getDoc: (n: string) => (n === noteDocName('note1') ? doc : null), noteMeta: () => new Map(), change: async (_n: string, f: (d: Y.Doc) => void) => doc.transact(() => f(doc)) }
    const ac = new AutoCommit({ store: { getSetting: (k: string) => m.settings.get(k) ?? null, setSetting: (k: string, v: unknown) => m.settings.set(k, v) } as never, sync: sync as never })
    ac.snapshot = async () => m.out.snapshot
    ac.afterRun = async () => c()
    ;(m.a as unknown as { ctx: { commits: unknown } }).ctx.commits = ac
    const run = () => (finish(), m.a.run(m.auto.id, 'ready', [{ ref: 'note1:task01', text: 'Quiz' }]))
    return { ...m, run, task: () => findAiTasks(doc)[0] }
  }

  it('goes back to AI by itself, twice at most, and only then to you', async () => {
    const { run, task } = real(() => ({ ...broken }))
    for (let i = 0; i < 2; i++) {
      const r = await run()
      expect(r.output).toContain('Ready for AI again')
      expect(task().status).toBe('ready')
      expect(task().needs).toBeNull()
      const said = followUpOf(task().el)!
      expect(said).toContain('commit abc1234 on main: it doesn’t pass typecheck (src/a.ts')
      // what was over to you before isn't lost
      expect(said).toContain('if it still holds: Try the quiz')
    }
    await run()
    expect(task().status).toBe('done')
    expect(task().needs).toContain('commit abc1234 is held back')
  })

  it('starts again also when the session itself ended badly after finishing it', async () => {
    const { a, auto, run, task } = real(() => ({ ...broken }))
    a.readyItems = () => (task().status === 'ready' ? [{ ref: 'note1:task01', text: 'Quiz' }] : []) as never
    ;(a as unknown as { ctx: { ssh: unknown } }).ctx.ssh = { exec: async () => ({ code: 1, stdout: '→ Edit a.ts\n✗ It broke', stderr: '' }) }
    await run()
    expect(task().status).toBe('ready')
    expect((a as unknown as { seen: Map<string, Set<string>> }).seen.get(auto.projectId)?.has('note1:task01')).toBe(false)
  })

  it('a to-do reopened meanwhile isn’t handed back; the others with the same commit say what’s left', async () => {
    const { a } = real(() => null)
    const said: string[] = []
    const ac = (a as unknown as { ctx: { commits: AutoCommit } }).ctx.commits
    ac.handBack = async () => false
    ac.sayLeft = async (ref) => void said.push(ref)
    const back = await (a as unknown as { handBack: (...x: unknown[]) => Promise<string | null> }).handBack({ id: 'p1' }, { output: '' }, ['note1:task01', 'note1:task02'], [broken])
    expect(back).toBeNull()
    expect(said).toEqual(['note1:task02'])
  })

  it('counts afresh once a commit went through', async () => {
    let c: CommitResult = { ...broken }
    const { run, task, settings } = real(() => c)
    await run()
    c = { ...broken, broken: undefined, pushed: true, problem: null }
    await run()
    expect(task()).toMatchObject({ status: 'done', needs: 'Try the quiz' })
    expect(settings.get('commitFixes')).toEqual({})
  })

  it('is over to you right away when no automation takes the project’s to-dos', async () => {
    const { a, auto, run, task } = real(() => ({ ...broken }))
    a.update(auto.id, { onReady: false, everyMinutes: 60 } as never)
    await run()
    expect(task().status).toBe('done')
    expect(task().needs).toContain('held back')
  })

  it('goes to AI for a clash, not for a sign-in', () => {
    const c = { pushed: false, pr: null }
    expect(stuck({ ...c, problem: pushProblem('! [rejected] main -> main (fetch first)', true) })).toBe(true)
    expect(stuck({ ...c, problem: pushProblem('fatal: Authentication failed', true) })).toBe(false)
    expect(stuck({ ...c, problem: pushProblem('', false) })).toBe(false)
    expect(stuck({ ...c, pushed: true, problem: null })).toBe(false)
  })
})
