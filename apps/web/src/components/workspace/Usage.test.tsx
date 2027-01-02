import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
const { api, wapi } = vi.hoisted(() => ({ api: vi.fn(), wapi: vi.fn() }))
vi.mock('../../lib/api', () => ({ api }))
vi.mock('../../lib/workspaceApi', () => ({ wapi }))
vi.mock('../../lib/workspace', () => ({ useWorkspace: () => ({ notes: [], folders: [] }) }))
vi.mock('../../lib/jobs', () => ({ useRunningAutomations: () => [] }))
vi.mock('./ClaudeSignIn', () => ({ ClaudeSetup: () => null }))
vi.mock('../../lib/agents', () => ({ agentsApi: { models: vi.fn() } }))
import { TaskStats } from './TaskStats'
import { AutomationsPanel } from './AutomationsPanel'

const row = (o: object = {}) => ({ automationId: 'a1', projectId: 'p1', name: 'Work', project: 'Site', model: 'claude-opus-5-6', payer: 'claude', runs: 2, input: 40_000, output: 9000, cacheRead: 0, cacheWrite: 10_000, spentUsd: 0, unpriced: 0, ...o })
const period = (rows: object[]) => ({ runs: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, spentUsd: 0, unpriced: 0, rows })
const usage = {
  since: Date.now(),
  today: period([]),
  week: period([row(), row({ automationId: 'a2', projectId: 'p2', name: 'Other', project: 'Shop', payer: 'api', spentUsd: 1.5 })]),
  month: period([row({ runs: 7 })]),
  api: [{ id: 'cl', name: 'My key', spentUsd: 9, limitUsd: 10 }],
}
const auto = { id: 'a1', projectId: 'p1', name: 'Work', prompt: 'x', onReady: true, everyMinutes: null, permission: 'edit', enabled: true, lastRun: null, running: false, session: 's', pull: true, planFirst: true, autoModel: true, engine: 'claude' }

async function show() {
  localStorage.clear()
  api.mockResolvedValue({ automations: [auto], runs: [], projects: [], engines: [{ id: 'cl', name: 'My key', model: 'claude-sonnet-5-6', kind: 'anthropic', paid: true, limitUsd: 10 }], usage, defaultPrompt: 'x' })
  wapi.mockResolvedValue({})
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  await act(async () => root.render(<AutomationsPanel project="p1" onWatch={() => {}} onOpenNote={() => {}} />))
  const button = (t: string) => [...document.body.querySelectorAll('button')].find((b) => b.textContent?.trim() === t)!
  const click = (t: string) => act(async () => button(t).click())
  return { host, click, done: () => (act(() => root.unmount()), host.remove()) }
}

it('shows what this project’s automations used, by period, or every project’s', async () => {
  const { host, click, done } = await show()
  const card = () => host.querySelector('.ws-usage')!.textContent!
  expect(card()).toContain('50k tokens in · 9k out · 2 runs')
  expect(card()).not.toContain('Other')
  expect(card()).toContain('about $9.00 of $10.00')
  await click('This project')
  expect(card()).toContain('Other (Shop)')
  expect(card()).toContain('about $1.50')
  await click('Today')
  expect(card()).toContain('Nothing today')
  await click('This month')
  expect(card()).toContain('7 runs')
  done()
})

it('sets up an automation on a Claude API key, with what a run may cost', async () => {
  const { host, click, done } = await show()
  await act(async () => host.querySelector<HTMLElement>('.ws-auto-fold')!.click())
  await click('Edit')
  const which = [...document.body.querySelectorAll('select')].find((s) => [...s.options].some((o) => o.value === 'cl'))!
  await act(async () => {
    which.value = 'cl'
    which.dispatchEvent(new Event('change', { bubbles: true }))
  })
  expect(document.body.querySelector('[aria-label="Which Claude model"]')!.textContent).toContain('My key’s own model')
  expect(document.body.querySelector('.ws-may-choose')).not.toBeNull()
  expect(document.body.textContent).toContain('monthly limit of $10.00')
  const budget = document.body.querySelector<HTMLInputElement>('input[type=number]')!
  expect(budget.value).toBe('5')
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(budget, '2.5')
    budget.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await click('Save')
  expect(wapi).toHaveBeenLastCalledWith('PATCH', '/api/automations/a1', expect.objectContaining({ engine: 'cl', runBudget: 2.5 }))
  done()
})

it('counts individual attempts once and keeps shared planning separate', async () => {
  const el = document.createElement('div')
  const root = createRoot(el)
  const usage = { model: null, turns: null, costUsd: null, input: 10, output: 4, cacheRead: 5, cacheWrite: 1 }
  const run = { automationId: 'a1', at: 1, ended: 2, why: '', output: '', ok: true, usage, tasks: [{ ref: 'n:t', text: 'Task' }] }
  await act(async () => root.render(<TaskStats task="n:t" runs={[
    { ...run, id: '1', ok: false, activity: { 'Project memory': 81 } },
    { ...run, id: '2', allTokens: { ...usage, output: 14 } },
    { ...run, id: '3', tasks: [], planRefs: ['n:t', 'n:u'] },
    { ...run, id: '4', tasks: [], agent: 'Unrelated' },
  ]} />))
  expect(el.textContent).toContain('50 tokens')
  expect(el.textContent).toContain('Includes 10 tokens beyond the main session')
  expect(el.textContent).toContain('Planning · shared by 2')
  expect(el.textContent).toContain('Project memory ~21')
  expect(el.textContent).not.toContain('Unrelated')
  await act(async () => root.unmount())
})

it('names the skills a run used in its to-do’s stats', async () => {
  const host = document.createElement('div')
  const root = createRoot(host)
  const run = { id: 'r1', automationId: 'a1', at: 1, ended: 2, why: 'x', ok: true, output: '', tasks: [{ ref: 'n:item', text: 'Do it' }], skills: ['Ship it', 'pdf'] }
  await act(async () => root.render(<TaskStats runs={[run]} task="n:item" />))
  expect(host.textContent).toContain('Skills used: Ship it, pdf')
  act(() => root.unmount())
})
