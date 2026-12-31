import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
const wapi = vi.hoisted(() => vi.fn())
const api = vi.hoisted(() => vi.fn())
vi.mock('../../lib/workspaceApi', () => ({ wapi }))
vi.mock('../../lib/api', () => ({ api }))
vi.mock('./EngineModels', () => ({ EngineModels: () => null }))
vi.mock('../../lib/store', () => ({ safeLocalGet: (_k: string, d: unknown) => d, safeLocalSet: () => {} }))
// (the notes and jobs behind the panel need a browser's database)
vi.mock('../../lib/workspace', () => ({ useWorkspace: () => ({ notes: [] }) }))
vi.mock('../../lib/itemJump', () => ({ openItem: vi.fn() }))
vi.mock('../../lib/jobs', () => ({ useRunningAutomations: () => [] }))
import { AutomationsPanel } from './AutomationsPanel'

let root: Root
let host: HTMLElement
const out = { installed: true, loggedIn: false, method: null, error: null, at: 1 }
beforeEach(() => {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  api.mockResolvedValue({ automations: [], runs: [], projects: [{ id: 'p', name: 'Site', where: 'server', computer: null, codex: null }], engines: [], codexModels: ['gpt-6.2-sol'], defaultPrompt: 'Work' })
  wapi.mockReset()
  wapi.mockImplementation(async (_m: string, url: string) => (url.endsWith('/login') ? { claude: out, login: { state: 'waiting', url: 'https://auth.openai.com/codex/device', userCode: 'J2NB-WDJVG' } } : { claude: out, login: { state: 'idle' } }))
})
afterEach(() => act(() => root.unmount()))
const button = (t: string) => [...host.querySelectorAll('button')].find((b) => b.textContent!.trim() === t)!

it('choosing Codex in an automation offers its sign-in, which doesn’t save the form', async () => {
  await act(async () => root.render(<AutomationsPanel project="p" onWatch={() => {}} onOpenNote={() => {}} />))
  await act(async () => button('Work on Ready for AI to-dos by itself').click())
  const which = [...host.querySelectorAll('select')].find((s) => [...s.options].some((o) => o.value === 'codex'))!
  expect(host.textContent).toContain('Plan first')
  await act(async () => {
    which.value = 'codex'
    which.dispatchEvent(new Event('change', { bubbles: true }))
  })
  expect(host.textContent).not.toContain('Plan first')
  expect(host.textContent).not.toContain('Backup model')
  expect(host.textContent).toContain('they can’t change anything outside it or use the network')
  expect(host.querySelector('form form')).toBeNull()
  await act(async () => button('Sign in to Codex').click())
  expect(host.textContent).toContain('J2NB-WDJVG')
  expect(wapi.mock.calls.map((c) => c.slice(0, 2).join(' '))).toEqual(['POST /api/codex/server/check', 'POST /api/codex/server/login'])
  await act(async () => button('Save').click())
  expect(wapi.mock.lastCall!.slice(0, 2)).toEqual(['POST', '/api/automations'])
  expect(wapi.mock.lastCall![2]).toMatchObject({ engine: 'codex' })
})
