import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { AutoUpdater, ciState, type UpdateMode } from '../src/autoUpdate'
import { UpdateCheck } from '../src/updates'

const build = { commit: 'aaaaaaa1111111111111111111111111111111111', date: '2026-12-10T12:00:00Z', branch: 'main', repo: 'sam/nodaro' }
const NEW = 'ccccccc2222222222222222222222222222222222'
const dirs: string[] = []
afterEach(() => dirs.splice(0).forEach((d) => fs.rmSync(d, { recursive: true, force: true })))

function setup(o: { behind?: number; runs?: { status: string; conclusion: string | null }[]; mode?: UpdateMode; helper?: boolean; busy?: () => string[]; running?: () => string[]; freeMb?: () => number | null } = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-upd-'))
  dirs.push(dataDir)
  const asked: string[] = []
  let runs = o.runs ?? [{ status: 'completed', conclusion: 'success' }]
  const fetchFn = (async (url: string) => {
    asked.push(url)
    if (url.includes('/compare/')) return Response.json({ ahead_by: o.behind ?? 1, commits: o.behind === 0 ? [] : [{ sha: NEW }] })
    return Response.json({ check_runs: runs })
  }) as unknown as typeof fetch
  let mode: UpdateMode | null = o.mode ?? null
  const u = new AutoUpdater({ dataDir, check: new UpdateCheck(true, build, fetchFn), build, fetchFn, busy: o.busy, running: o.running, freeMb: o.freeMb, codeDir: dataDir, settings: { get: () => mode, set: (m) => (mode = m) } })
  const put = (name: string, v: unknown) => (fs.mkdirSync(u.dir, { recursive: true }), fs.writeFileSync(path.join(u.dir, name), JSON.stringify(v)))
  if (o.helper !== false) put('agent.json', { at: Math.floor(Date.now() / 1000), previous: 'bbbbbbb' })
  const request = () => (fs.existsSync(path.join(u.dir, 'request.json')) ? JSON.parse(fs.readFileSync(path.join(u.dir, 'request.json'), 'utf8')) : null)
  return { dataDir, u, asked, put, request, setRuns: (r: typeof runs) => (runs = r) }
}

describe('CI state from check runs', () => {
  it('is green only when every run finished well', () => {
    expect(ciState([])).toBe('none')
    expect(ciState([{ status: 'completed', conclusion: 'success' }, { status: 'completed', conclusion: 'skipped' }])).toBe('green')
    expect(ciState([{ status: 'completed', conclusion: 'success' }, { status: 'in_progress', conclusion: null }])).toBe('pending')
    expect(ciState([{ status: 'in_progress', conclusion: null }, { status: 'completed', conclusion: 'failure' }])).toBe('failed')
    expect(ciState([{ status: 'completed', conclusion: 'success' }, { status: 'completed', conclusion: 'cancelled' }])).toBe('cancelled')
  })

  it('ignores the iOS build (it can wait or fail for want of a Mac runner) and the Docker image', () => {
    const tests = { name: 'Tests, web build, end-to-end', status: 'completed', conclusion: 'success' }
    expect(ciState([tests, { name: 'iOS app builds', status: 'queued', conclusion: null }])).toBe('green')
    expect(ciState([tests, { name: 'iOS app builds', status: 'completed', conclusion: 'failure' }])).toBe('green')
    expect(ciState([{ name: 'iOS app builds', status: 'completed', conclusion: 'success' }])).toBe('none')
    expect(ciState([tests, { name: 'Docker image', status: 'in_progress', conclusion: null }])).toBe('green')
  })
})

describe('the server updates itself', () => {
  it('is Ask me unless set, and says an update is ready when main is newer and green', async () => {
    const { u, asked } = setup()
    const s = await u.status()
    expect(s).toMatchObject({ mode: 'ask', behind: 1, latest: NEW, ci: 'green', ready: true, helper: { installed: true, previous: 'bbbbbbb' } })
    expect(asked[1]).toBe(`https://api.github.com/repos/sam/nodaro/commits/${NEW}/check-runs?per_page=100`)
  })

  it('Ask me: never installs by itself; Install asks the helper for that commit', async () => {
    const { u, request } = setup()
    await u.tick()
    expect(request()).toBeNull()
    await u.install()
    expect(request()).toMatchObject({ action: 'install', sha: NEW })
  })

  it('Automatically: installs once CI is green, not while it runs or after it failed', async () => {
    const { u, request, setRuns } = setup({ mode: 'auto', runs: [{ status: 'in_progress', conclusion: null }] })
    await u.tick()
    expect(request()).toBeNull()
    setRuns([{ status: 'completed', conclusion: 'failure' }])
    ;(u as unknown as { ci: Map<string, unknown> }).ci.clear()
    await u.tick()
    expect(request()).toBeNull()
    setRuns([{ status: 'completed', conclusion: 'success' }])
    ;(u as unknown as { ci: Map<string, unknown> }).ci.clear()
    await u.tick()
    expect(request()).toMatchObject({ action: 'install', sha: NEW })
  })

  it('installs the newest commit that passed CI when newer ones are still running or were stopped', async () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-upd-'))
    dirs.push(dataDir)
    const shas = ['1111111', '2222222', '3333333', '4444444'].map((p) => p.repeat(5) + '00000')
    const runs: Record<string, { status: string; conclusion: string | null }[]> = {
      [shas[0]]: [{ status: 'completed', conclusion: 'success' }],
      [shas[1]]: [{ status: 'completed', conclusion: 'success' }],
      [shas[2]]: [{ status: 'completed', conclusion: 'cancelled' }],
      [shas[3]]: [{ status: 'in_progress', conclusion: null }],
    }
    const fetchFn = (async (url: string) => {
      if (url.includes('/compare/')) return Response.json({ ahead_by: 4, commits: shas.map((sha) => ({ sha })) })
      return Response.json({ check_runs: runs[shas.find((x) => url.includes(x))!] })
    }) as unknown as typeof fetch
    const u = new AutoUpdater({ dataDir, check: new UpdateCheck(true, build, fetchFn), build, fetchFn, settings: { get: () => 'auto', set: () => {} } })
    fs.mkdirSync(u.dir, { recursive: true })
    fs.writeFileSync(path.join(u.dir, 'agent.json'), JSON.stringify({ at: Math.floor(Date.now() / 1000) }))
    const s = await u.status()
    expect(s).toMatchObject({ latest: shas[3], ci: 'pending', target: shas[1], targetBehind: 2, ready: true })
    await u.tick()
    expect(JSON.parse(fs.readFileSync(path.join(u.dir, 'request.json'), 'utf8'))).toMatchObject({ action: 'install', sha: shas[1] })
  })

  it('Automatically: doesn’t try again a commit that was rolled back', async () => {
    const { u, put, request } = setup({ mode: 'auto' })
    put('result.json', { state: 'rolled-back', action: 'install', to: NEW, at: Math.floor(Date.now() / 1000) })
    await u.tick()
    expect(request()).toBeNull()
    expect((await u.status()).last).toMatchObject({ state: 'rolled-back' })
  })

  it('waits while an Automation run is starting or wrapping up, holds new runs meanwhile, then installs', async () => {
    let busy = ['Calendar']
    const { u, request } = setup({ mode: 'auto', busy: () => busy })
    await u.tick()
    expect(request()).toBeNull()
    expect(u.holding()).toBe(true)
    expect((await u.status()).waitingFor).toEqual(['Calendar'])
    await u.afterRuns()
    expect(request()).toBeNull()
    busy = []
    await u.afterRuns()
    expect(request()).toMatchObject({ action: 'install', sha: NEW })
    expect((await u.status()).waitingFor).toBeNull()
    // asked: still no new runs until the restart
    expect(u.holding()).toBe(true)
    u.close()
  })

  it('tells the helper while a run is starting or wrapping up during an install, not after Install now', async () => {
    let busy: string[] = []
    const { u } = setup({ busy: () => busy })
    const told = () => (u.tellHelper(), fs.existsSync(path.join(u.dir, 'busy')))
    busy = ['Work']
    expect(told()).toBe(false)
    busy = []
    await u.install()
    expect(told()).toBe(false)
    busy = ['Work']
    expect(told()).toBe(true)
    busy = []
    expect(told()).toBe(false)
    busy = ['Work']
    await u.install(true)
    expect(told()).toBe(false)
  })

  it('Automatically: at most every 30 minutes while runs are going; Install does it right away', async () => {
    let running = ['Work']
    const { u, put, request } = setup({ mode: 'auto', running: () => running })
    const done = (minutesAgo: number) => put('result.json', { state: 'done', action: 'install', to: 'bbbbbbb', at: Math.floor(Date.now() / 1000) - minutesAgo * 60 })
    done(5)
    await u.tick()
    expect(request()).toBeNull()
    running = []
    await u.tick()
    expect(request()).toMatchObject({ sha: NEW })
    fs.rmSync(path.join(u.dir, 'request.json'))
    running = ['Work']
    done(31)
    await u.tick()
    expect(request()).toMatchObject({ sha: NEW })
    fs.rmSync(path.join(u.dir, 'request.json'))
    done(5)
    await u.install()
    expect(request()).toMatchObject({ sha: NEW })
  })

  it('Install now doesn’t wait; Off stops a waiting install', async () => {
    const a = setup({ busy: () => ['Calendar'] })
    expect((await a.u.install()).waitingFor).toEqual(['Calendar'])
    expect(a.request()).toBeNull()
    await a.u.install(true)
    expect(a.request()).toMatchObject({ action: 'install', sha: NEW })
    const b = setup({ busy: () => ['Calendar'] })
    await b.u.install()
    b.u.setMode('off')
    expect(b.u.holding()).toBe(false)
    a.u.close()
    b.u.close()
  })

  it('Off: doesn’t even look', async () => {
    const { u, asked, request } = setup({ mode: 'off' })
    await u.tick()
    expect(asked).toHaveLength(0)
    expect(request()).toBeNull()
  })

  it('needs the root helper, and nothing newer, to install', async () => {
    const none = setup({ helper: false, mode: 'auto' })
    expect((await none.u.status()).ready).toBe(false)
    await expect(none.u.install()).rejects.toThrow('install-autoupdate.sh')
    await none.u.tick()
    expect(none.request()).toBeNull()
    const current = setup({ behind: 0 })
    await expect(current.u.install()).rejects.toThrow('newest version')
  })

  it('rolls back to the kept build on request', async () => {
    const { u, request } = setup()
    await u.rollBack()
    expect(request()).toMatchObject({ action: 'rollback' })
    const bare = setup({ helper: false })
    bare.put('agent.json', { at: Math.floor(Date.now() / 1000), previous: '' })
    await expect(bare.u.rollBack()).rejects.toThrow('no earlier build')
  })

  it('keeps the mode it’s given, and refuses others', () => {
    const { u } = setup()
    u.setMode('off')
    expect(u.mode()).toBe('off')
    expect(() => u.setMode('sometimes' as UpdateMode)).toThrow()
  })
})

describe('a full disk and the update history', () => {
  it('warns when the disk is low and hands over the end of the history', async () => {
    const { u, put, dataDir } = setup({ freeMb: () => 300 })
    put('agent.json', { at: Math.floor(Date.now() / 1000) })
    expect(await u.status()).toMatchObject({ diskFreeMb: 300, lowDisk: true, history: '' })
    fs.mkdirSync(path.join(dataDir, '.git'))
    fs.writeFileSync(path.join(dataDir, '.git/nodaro-history.log'), `${'old line\n'.repeat(3000)}newest line\n`)
    const { history } = await u.status()
    expect(history.length).toBeLessThanOrEqual(8000)
    expect(history.startsWith('old line\n')).toBe(true)
    expect(history.endsWith('newest line\n')).toBe(true)
  })

  it('Automatically: after an install found no room, asks again only once there is some', async () => {
    let free = 300
    const { u, put, request } = setup({ mode: 'auto', freeMb: () => free })
    put('result.json', { state: 'failed', action: 'install', to: '', at: Math.floor(Date.now() / 1000) })
    await u.tick()
    expect(request()).toBeNull()
    free = 9000
    await u.tick()
    expect(request()).toMatchObject({ action: 'install', sha: NEW })
  })
})
