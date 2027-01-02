import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
const wapi = vi.hoisted(() => vi.fn())
const api = vi.hoisted(() => vi.fn())
vi.mock('../../lib/workspaceApi', () => ({ wapi }))
vi.mock('../../lib/api', () => ({ api }))
vi.mock('../ModelPicker', () => ({ ModelPicker: () => null }))
vi.mock('../../lib/agents', () => ({ agentsApi: {} }))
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
const button = (t: string) => [...document.body.querySelectorAll('button')].find((b) => b.textContent!.trim() === t)!

it('choosing Codex in an automation offers its sign-in, which doesn’t save the form', async () => {
  await act(async () => root.render(<AutomationsPanel project="p" onWatch={() => {}} onOpenNote={() => {}} />))
  await act(async () => button('Work on Ready for AI to-dos by itself').click())
  const which = [...document.body.querySelectorAll('select')].find((s) => [...s.options].some((o) => o.value === 'codex'))!
  expect(document.body.textContent).toContain('Plan first')
  await act(async () => {
    which.value = 'codex'
    which.dispatchEvent(new Event('change', { bubbles: true }))
  })
  // (it plans too, but doesn't choose Claude's models)
  expect(document.body.textContent).toContain('Plan first')
  expect(document.body.textContent).not.toContain('choose the model for each to-do')
  expect(document.body.textContent).not.toContain('Backup model')
  expect(document.body.textContent).toContain('they can’t change anything outside it or use the network')
  expect(document.body.querySelector('form form')).toBeNull()
  await act(async () => button('Sign in to Codex').click())
  expect(document.body.textContent).toContain('J2NB-WDJVG')
  expect(document.body.textContent).toContain('share this sign-in')
  const link = document.body.querySelector<HTMLAnchorElement>('.ws-login-url')
  expect(link?.textContent).toBe('https://auth.openai.com/codex/device')
  expect(link?.href).toBe(link?.textContent)
  expect(wapi.mock.calls.map((c) => c.slice(0, 2).join(' '))).toEqual(['POST /api/codex/server/check', 'POST /api/codex/server/login'])
  await act(async () => button('Save').click())
  expect(wapi.mock.lastCall!.slice(0, 2)).toEqual(['POST', '/api/automations'])
  expect(wapi.mock.lastCall![2]).toMatchObject({ engine: 'codex' })
})

it('gives Codex a list of models its to-dos may use, with the ones OpenAI names one tap away', async () => {
  const codexListed = [{ id: 'gpt-6.3-astra', size: 'strong' }, { id: 'gpt-6.2-sol', size: 'medium' }]
  api.mockResolvedValue({ automations: [], runs: [], projects: [{ id: 'p', name: 'Site', ai: 'codex', where: 'server', computer: null, codex: null }], engines: [], codexModels: codexListed.map((m) => m.id), codexListed, defaultPrompt: 'Work' })
  await act(async () => root.render(<AutomationsPanel project="p" onWatch={() => {}} onOpenNote={() => {}} />))
  await act(async () => button('Work on Ready for AI to-dos by itself').click())
  const check = (t: string) => [...document.body.querySelectorAll('label')].find((l) => l.textContent!.includes(t))?.querySelector('input')
  await act(async () => check('Plan first')!.click())
  await act(async () => button('gpt-6.3-astra (strong)').click())
  // (one model: nothing to choose from)
  expect(check('Let Codex choose the model')).toBeUndefined()
  await act(async () => button('gpt-6.2-sol (medium)').click())
  await act(async () => check('Let Codex choose the model')!.click())
  await act(async () => button('Save').click())
  expect(wapi.mock.lastCall![2]).toMatchObject({ engine: 'codex', autoModel: true, models: codexListed })
})

it('starts a new automation on the AI the project works with', async () => {
  api.mockResolvedValue({ automations: [], runs: [], projects: [{ id: 'p', name: 'Site', ai: 'codex', where: 'server', computer: null, codex: null }], engines: [], codexModels: [], defaultPrompt: 'Work' })
  await act(async () => root.render(<AutomationsPanel project="p" onWatch={() => {}} onOpenNote={() => {}} />))
  expect(document.body.textContent).not.toContain('Your Claude plan')
  await act(async () => button('Work on Ready for AI to-dos by itself').click())
  await act(async () => button('Save').click())
  expect(wapi.mock.lastCall![2]).toMatchObject({ projectId: 'p', engine: 'codex' })
})

it('shows whose ChatGPT plan it is, what’s left of it, and changes its cap', async () => {
  const limits = { at: Date.now(), status: null, account: 'sam@example.com', plan: 'plus', credits: { has: true, unlimited: false, balance: '12' }, windows: [{ name: 'five_hour', utilization: 0.55, resetsAt: Date.now() / 1000 + 3600, status: null }] }
  api.mockResolvedValue({
    automations: [{ id: 'a', projectId: 'p', name: 'Codex', prompt: 'x', onReady: true, everyMinutes: null, permission: 'edit', engine: 'codex', enabled: true, lastRun: null, running: false, session: 's', capped: true, limitUntil: Date.now() + 3600_000 }],
    runs: [],
    projects: [{ id: 'p', name: 'Site', where: 'server', computer: null, codex: { ...out, loggedIn: true, method: 'chatgpt' }, codexLimits: limits }],
    engines: [],
    caps: { claude: { fiveHour: null, week: null }, codex: { fiveHour: 50, week: 50 } },
    defaultPrompt: 'Work',
  })
  await act(async () => root.render(<AutomationsPanel project="p" onWatch={() => {}} onOpenNote={() => {}} />))
  expect(document.body.textContent).toContain('Signed in as sam@example.com (plus)')
  expect(document.body.textContent).toContain('55%')
  expect(document.body.textContent).toContain('12 left')
  expect(document.body.textContent).toContain('Your usage cap is reached')
  // (seen a moment ago: not asked for again)
  expect(wapi.mock.calls.filter((c) => c[1].includes('limits'))).toEqual([])
  // the caps are changed on the settings page; the panel only marks them
  expect(document.body.querySelector('.ws-limits-cap')).toBeNull()
  await act(async () => button('Set up').click())
  await act(async () => button('Usage limits').click())
  const five = [...document.body.querySelectorAll<HTMLSelectElement>('.ws-limits-cap select')][0]
  await act(async () => {
    five.value = '75'
    five.dispatchEvent(new Event('change', { bubbles: true }))
  })
  expect(wapi).toHaveBeenCalledWith('POST', '/api/automations/caps', { agent: 'codex', cap: { fiveHour: 75, week: 50 } })
})

it('asks before sharing an automation with the other plan and saves the choice', async () => {
  await act(async () => root.render(<AutomationsPanel project="p" onWatch={() => {}} onOpenNote={() => {}} />))
  await act(async () => button('Work on Ready for AI to-dos by itself').click())
  const toggle = [...document.body.querySelectorAll('label')].find((label) => label.textContent?.includes('Use Codex when'))!.querySelector('input')!
  expect(toggle.checked).toBe(false)
  expect(document.body.textContent).toContain('shares notes and code with OpenAI')
  await act(async () => toggle.click())
  await act(async () => button('Save').click())
  expect(wapi.mock.lastCall![2]).toMatchObject({ switchAtLimit: true })
})
