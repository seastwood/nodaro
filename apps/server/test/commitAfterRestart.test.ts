import { describe, expect, it } from 'vitest'
import * as Y from 'yjs'
import { getContent, noteDocName } from '@nodaro/core'
import { ADOPTED, Automations } from '../src/automations'
import { AutoCommit, loadSnapshot, saveSnapshot, type Snapshot } from '../src/autoCommit'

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
