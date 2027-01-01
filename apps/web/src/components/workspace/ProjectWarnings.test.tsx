import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
const wapi = vi.hoisted(() => vi.fn())
vi.mock('../../lib/workspaceApi', () => ({ wapi }))
import type { Project } from '../../lib/workspaceApi'
import type { ClaudeHere } from './ClaudeSignIn'
import { ProjectWarnings, type MachineBrief } from './NewProject'

let root: Root
let host: HTMLElement
let n = 0
/** what a check answers, per computer ("server" is a name of its own in each test: closed warnings are remembered) */
let claude: Record<string, ClaudeHere>
let tmux: boolean
let login: { state: string; url?: string }
let mac: string

const here = (more: Partial<ClaudeHere> = {}): ClaudeHere => ({ installed: true, loggedIn: true, method: 'claude.ai', error: null, at: Date.now() + ++n, ...more })
const out = (more: Partial<ClaudeHere> = {}) => here({ loggedIn: false, method: null, ...more })
const machine = (id: string, c: ClaudeHere | null): MachineBrief => ({ id, name: id, host: 'h', user: 'u', ready: true, online: true, error: null, claude: c })

beforeEach(() => {
  mac = `mac${++n}`
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  tmux = true
  login = { state: 'idle' }
  claude = {}
  wapi.mockReset()
  wapi.mockImplementation(async (_m: string, url: string) => {
    const [, , what, where, act1] = url.split('/')
    if (what === 'tmux') return { tmux: { installed: tmux, os: 'mac', canInstall: true, command: 'brew install tmux', error: null } }
    if (act1 === 'login') login = { state: 'waiting', url: 'https://claude.ai/oauth/authorize?x' }
    return { claude: claude[where], login }
  })
})
afterEach(() => act(() => root.unmount()))

const draw = async (machineId: string, machines: MachineBrief[], signIn = false, onSignIn: (o: boolean) => void = () => {}) =>
  act(async () =>
    root.render(<ProjectWarnings project={{ id: 'p', machineId } as Project} info={{ machines, claude: null }} live signIn={signIn} onSignIn={onSignIn} onChanged={() => {}} onTerminal={() => {}} />),
  )
const lines = () => [...host.querySelectorAll('.ws-warn')].map((x) => x.querySelector('.ws-warn-text')!.textContent)
const button = (label: string) => [...host.querySelectorAll('button')].find((b) => b.textContent!.trim() === label || b.getAttribute('aria-label') === label)!

describe('the Workspace’s warnings about where a project runs', () => {
  it('stay one line however often it’s redrawn and projects are switched', async () => {
    tmux = false
    const b = `${mac}b`
    claude = { [mac]: out(), [b]: out() }
    for (let i = 0; i < 12; i++) await draw(i % 3 ? mac : b, [machine(mac, out()), machine(b, out())])
    expect(lines()).toEqual([`Claude isn’t signed in on ${mac}`])
    expect(host.children.length).toBe(1)
  })

  it('checks before it warns: old news of a sign-out shows nothing', async () => {
    claude = { [mac]: here({ at: Date.now() + 1e6 }) }
    await draw(mac, [machine(mac, out())])
    expect(wapi).toHaveBeenCalledWith('POST', `/api/claude/${mac}/check`)
    expect(lines()).toEqual([])
  })

  it('a check that failed isn’t a sign-out', async () => {
    claude = { [mac]: out({ error: 'Timed out' }) }
    await draw(mac, [machine(mac, claude[mac])])
    expect(lines()).toEqual([])
  })

  it('closes, and stays closed when it’s redrawn or opened again, until Claude works there again', async () => {
    claude = { [mac]: out() }
    await draw(mac, [machine(mac, out())])
    await act(async () => button('Close the warning').click())
    expect(lines()).toEqual([])
    act(() => root.unmount())
    root = createRoot(host)
    await draw(mac, [machine(mac, out())])
    expect(lines()).toEqual([])
    await draw(mac, [machine(mac, here())])
    claude = { [mac]: out() }
    await draw(mac, [machine(mac, out())])
    expect(lines()).toEqual([`Claude isn’t signed in on ${mac}`])
  })

  it('Sign in: one tap starts it, with its steps in a sheet', async () => {
    claude = { [mac]: out() }
    const machines = [machine(mac, out())]
    const opened: boolean[] = []
    await draw(mac, machines, false, (o) => opened.push(o))
    await act(async () => button('Sign in').click())
    expect(opened).toEqual([true])
    expect(wapi).toHaveBeenCalledWith('POST', `/api/claude/${mac}/login`)
    await draw(mac, machines, true)
    expect(host.querySelector('.ws-sheet a')!.getAttribute('href')).toContain('claude.ai/oauth')
    expect(lines()).toEqual([`Signing in to Claude on ${mac}…`])
  })

  it('tmux has its turn when Claude is fine', async () => {
    tmux = false
    claude = { [mac]: here() }
    await draw(mac, [machine(mac, here())])
    expect(lines()).toEqual([`tmux isn’t installed on ${mac}: runs can’t be watched live`])
  })

  it('a sign-in still starting is asked about until its link is there', async () => {
    vi.useFakeTimers()
    try {
      claude = { [mac]: out() }
      const machines = [machine(mac, out())]
      await draw(mac, machines)
      const usual = wapi.getMockImplementation()!
      wapi.mockImplementation(async (m: string, url: string) => {
        if (m === 'POST' && url.endsWith('/login')) return { claude: claude[mac], login: { state: 'starting' } }
        if (m === 'GET') return { claude: claude[mac], login: { state: 'waiting', url: 'https://claude.ai/oauth/authorize?later' } }
        return usual(m, url)
      })
      await act(async () => button('Sign in').click())
      await draw(mac, machines, true)
      expect(host.querySelector('.ws-sheet a')).toBeNull()
      await act(async () => void (await vi.advanceTimersByTimeAsync(2100)))
      expect(host.querySelector('.ws-sheet a')!.getAttribute('href')).toContain('authorize?later')
    } finally {
      vi.useRealTimers()
    }
  })

  it('a Windows PC is offered tmux too (psmux)', async () => {
    claude = { [mac]: here() }
    const usual = wapi.getMockImplementation()!
    wapi.mockImplementation(async (m: string, url: string) =>
      url.includes('/tmux/') ? { tmux: { installed: false, os: 'windows', canInstall: true, command: 'install psmux', error: null } } : usual(m, url),
    )
    await draw(mac, [machine(mac, here())])
    expect(lines()).toEqual([`tmux isn’t installed on ${mac}: runs can’t be watched live`])
    await act(async () => button('Install…').click())
    expect(host.textContent).toContain('psmux')
    expect(button('Install tmux')).toBeTruthy()
  })
  it('are about Codex in a project that works with it, and not about Claude', async () => {
    claude[mac] = out()
    const m = { ...machine(mac, out()), codex: out() }
    await act(async () =>
      root.render(<ProjectWarnings project={{ id: 'p', machineId: mac, ai: 'codex' } as Project} info={{ machines: [m], claude: null }} live signIn={false} onSignIn={() => {}} onChanged={() => {}} onTerminal={() => {}} />),
    )
    expect(lines()).toEqual([`Codex isn’t signed in on ${mac}`])
    expect(wapi.mock.calls.every((c) => !String(c[1]).startsWith('/api/claude'))).toBe(true)
  })
})
