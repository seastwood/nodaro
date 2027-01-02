import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
const wapi = vi.hoisted(() => vi.fn())
vi.mock('../../lib/workspace', async () => ({ workspaceDoc: new (await import('yjs')).Doc(), knowsNote: () => false }))
vi.mock('../../lib/search', () => ({ knowsItem: () => false }))
vi.mock('../../lib/workspaceApi', async (original) => ({ ...(await original<object>()), wapi }))
import type { Project, RunView } from '../../lib/workspaceApi'
import { PreviewTab, ownOrigin } from './PreviewTab'

let root: Root
let host: HTMLElement
const project: Project = { id: 'p1', name: 'Shop', dir: '/home/sam/projects/web', folderId: null, memoryNoteId: null, keyId: null, createdAt: 1 }
const view = (o: Partial<RunView> = {}): RunView => ({
  run: { kind: 'command', command: 'npm run dev', port: 5173, where: null, dir: '', pull: false },
  status: { state: 'running', code: null, log: 'ready', port: 5173, ports: [5173], answering: true, error: null },
  preview: { address: 'https://preview.example.com', port: 8791, addressSet: true, listening: true },
  ...o,
})
let ticketUrl = ''
const openTodo = vi.fn()
let now: RunView
const draw = async () => {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  await act(async () => root.render(<PreviewTab project={project} machines={[]} visible onTerminal={() => {}} onOpenTodo={openTodo} />))
  for (let i = 0; i < 5; i++) await act(async () => await Promise.resolve())
}
beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  vi.stubGlobal('fetch', vi.fn(async () => ({ json: async () => ({ nodaroPreview: true }) })))
  ticketUrl = 'https://preview.example.com/__nodaro/open?ticket=t'
  wapi.mockImplementation(async (method: string, path: string) => (path.endsWith('/preview') ? { url: ticketUrl } : path.includes('/suggest') ? { dir: '/x', suggestions: [] } : now))
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
  wapi.mockReset()
  vi.unstubAllGlobals()
})

describe('the Preview tab', () => {
  it('shows a running project in a frame that can’t navigate the app', async () => {
    now = view()
    await draw()
    const f = host.querySelector('iframe')!
    expect(f.src).toBe(ticketUrl)
    expect(f.getAttribute('sandbox')).toContain('allow-scripts')
    expect(f.getAttribute('sandbox')).not.toMatch(/top-navigation|escape-sandbox/)
    expect(f.title).toBe('Preview of Shop')
    expect(host.textContent).toContain('Running on the server, port 5173')
  })

  it('plays plain files through Nodaro’s address, sandboxed, where the preview’s can’t be reached', async () => {
    now = view({ run: { kind: 'files', command: '', port: null, where: null, dir: '', pull: false } })
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new Error('timed out'))))
    wapi.mockImplementation(async (method: string, path: string, body?: { here?: boolean }) => (path.endsWith('/preview') ? (body?.here ? { path: '/__play/k3y/' } : { url: ticketUrl }) : now))
    await draw()
    const f = host.querySelector('iframe')!
    expect(f.src).toBe(`${location.origin}/__play/k3y/`)
    expect(f.getAttribute('sandbox')).toContain('allow-scripts')
    expect(f.getAttribute('sandbox')).not.toContain('allow-same-origin')
    expect(host.textContent).toContain('sealed off from your notes')
    expect(host.textContent).not.toContain('can’t reach')
    // the preview's address works after all: it's shown from there
    vi.stubGlobal('fetch', vi.fn(async () => ({ json: async () => ({ nodaroPreview: true }) })))
    await act(async () => [...host.querySelectorAll('button')].find((b) => b.textContent === 'Set up previews')!.click())
    await act(async () => [...host.querySelectorAll('button')].find((b) => b.textContent === 'Try again')!.click())
    for (let i = 0; i < 8; i++) await act(async () => await Promise.resolve())
    expect(host.querySelector('iframe')!.src).toBe(ticketUrl)
  })

  it('never frames Nodaro’s own address', async () => {
    now = view()
    ticketUrl = `${location.origin}/__nodaro/open?ticket=t`
    await draw()
    expect(host.querySelector('iframe')).toBeNull()
    expect(host.textContent).toContain('Nodaro’s own')
    expect([ownOrigin(location.href), ownOrigin('nonsense'), ownOrigin('https://preview.example.com')]).toEqual([true, true, false])
  })

  it('says what it said last when it ended, and offers the port it’s really on', async () => {
    now = view({ status: { state: 'ended', code: 1, log: 'missing module', port: 5173, ports: [], answering: false, error: null } })
    await draw()
    expect(host.textContent).toContain('Ended by itself with an error (exit 1)')
    expect(host.querySelector('pre')!.textContent).toBe('missing module')
    act(() => root.unmount())
    host.remove()
    now = view({ status: { state: 'running', code: null, log: '', port: 5173, ports: [5174], answering: true, error: null } })
    await draw()
    expect(host.textContent).toContain('Use 5174')
  })

  it('sends the page’s errors to AI, only from the page shown, and only what was shown first', async () => {
    now = view()
    await draw()
    const f = host.querySelector('iframe')!
    const say = (text: string, o: { source?: Window | null; origin?: string } = {}) =>
      act(() => void window.dispatchEvent(new MessageEvent('message', { data: { type: 'nodaro-preview:error', path: '/a', text }, source: f.contentWindow, origin: 'https://preview.example.com', ...o })))
    say('from elsewhere', { source: window })
    say('from a site it went on to', { origin: 'https://evil.example' })
    const button = () => host.querySelector<HTMLButtonElement>('button[aria-label^="Send to AI"]')!
    expect(button().textContent).toContain('Send to AI')
    say('TypeError: x is null')
    expect(button().textContent).toContain('1 error')
    act(() => button().click())
    const text = host.querySelector('textarea')!.value
    expect(text).toContain('- TypeError: x is null')
    expect(text).toContain('ready')
    expect(text).not.toMatch(/elsewhere|went on/)
    // what comes in now isn't slipped into what you're reading
    say('later')
    expect(host.querySelector('textarea')!.value).toBe(text)
    expect(wapi.mock.calls.some((c) => c[1].endsWith('/run/report'))).toBe(false)
    wapi.mockImplementation(async (_m: string, path: string) => (path.endsWith('/run/report') ? { task: 'n1:t1' } : now))
    await act(async () => host.querySelector<HTMLButtonElement>('.ws-preview-send button[type=submit]')!.click())
    expect(wapi.mock.calls.find((c) => c[1].endsWith('/run/report'))!.slice(0, 3)).toEqual(['POST', '/api/projects/p1/run/report', { text, words: '' }])
    act(() => [...host.querySelectorAll('button')].find((b) => b.textContent === 'Open it')!.click())
    expect(openTodo).toHaveBeenCalledWith('n1:t1')
  })

  it('asks how it’s run first', async () => {
    now = view({ run: null })
    await draw()
    expect(host.querySelector('h3')!.textContent).toBe('Run Shop')
  })
})
