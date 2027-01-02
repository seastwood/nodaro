import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
const { api, wapi } = vi.hoisted(() => ({ api: vi.fn(), wapi: vi.fn() }))
vi.mock('../../lib/api', () => ({ api }))
vi.mock('../../lib/workspaceApi', () => ({ wapi }))
vi.mock('../../lib/workspace', () => ({ useWorkspace: () => ({ openNotes: [], folders: [] }) }))
vi.mock('../../lib/jobs', () => ({ useRunningAutomations: () => [] }))
const openItem = vi.hoisted(() => vi.fn())
vi.mock('../../lib/itemJump', () => ({ openItem }))
vi.mock('./ClaudeSignIn', () => ({ ClaudeSetup: () => null }))
vi.mock('../../lib/agents', () => ({ agentsApi: { models: vi.fn(async () => ({ error: null, models: [{ id: 'q/coder', detail: '', vision: null, tools: true, context: 128000 }, { id: 'q/chat', detail: '', vision: null, tools: false }] })) } }))
import { AutomationsPanel } from './AutomationsPanel'

it('chooses which models Claude may pick from, always leaving one', async () => {
  const auto = { id: 'a1', projectId: 'p1', name: 'Work', prompt: 'x', onReady: true, everyMinutes: null, permission: 'edit', enabled: true, lastRun: null, running: false, session: 's', pull: true, planFirst: true, autoModel: true, model: 'fable' }
  api.mockResolvedValue({ automations: [auto], runs: [], projects: [], defaultPrompt: 'x' })
  wapi.mockResolvedValue({})
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  await act(async () => root.render(<AutomationsPanel project="p1" onWatch={() => {}} onOpenNote={() => {}} />))
  const button = (t: string) => [...host.querySelectorAll('button')].find((b) => b.textContent?.trim() === t)!
  await act(async () => host.querySelector<HTMLElement>('.ws-auto-fold')!.click())
  await act(async () => button('Edit').click())
  const box = (name: string) => [...host.querySelectorAll('.ws-may-choose label')].find((l) => l.textContent === name)!.querySelector('input')!
  expect(['Fable', 'Opus', 'Sonnet', 'Haiku'].every((m) => box(m).checked)).toBe(true)
  await act(async () => box('Fable').click())
  // it's also the automation's own model: that one isn't changed for you
  expect(host.querySelector('.ws-may-choose small')!.textContent).toContain('Fable is still the model chosen below')
  await act(async () => box('Opus').click())
  await act(async () => box('Sonnet').click())
  expect(box('Haiku').disabled).toBe(true)
  await act(async () => box('Sonnet').click())
  await act(async () => box('Opus').click())
  if (process.env.FORM_HTML) (await import('node:fs')).writeFileSync(process.env.FORM_HTML, host.innerHTML)
  await act(async () => button('Save').click())
  expect(wapi).toHaveBeenCalledWith('PATCH', '/api/automations/a1', expect.objectContaining({ skipModels: ['fable'] }))
  act(() => root.unmount())
  host.remove()
})

it('makes a short list of another provider’s models, trying each first', async () => {
  const auto = { id: 'a1', projectId: 'p1', name: 'Work', prompt: 'x', onReady: true, everyMinutes: null, permission: 'edit', enabled: true, lastRun: null, running: false, session: 's', pull: true, planFirst: true, engine: 'claude' }
  api.mockResolvedValue({ automations: [auto], runs: [], projects: [], engines: [{ id: 'or', name: 'OpenRouter', model: 'q/main', kind: 'openai', paid: true }], defaultPrompt: 'x' })
  let answer = { ok: false, message: 'It answered in words.' }
  wapi.mockReset()
  wapi.mockImplementation(async (_m: string, path: string) => (path.endsWith('/check-model') ? answer : {}))
  localStorage.clear()
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  await act(async () => root.render(<AutomationsPanel project="p1" onWatch={() => {}} onOpenNote={() => {}} />))
  const button = (t: string) => [...host.querySelectorAll('button')].find((b) => b.textContent?.trim().startsWith(t))!
  const pick = async (el: HTMLSelectElement, v: string) =>
    act(async () => {
      el.value = v
      el.dispatchEvent(new Event('change', { bubbles: true }))
    })
  if (!host.querySelector('.ws-auto-actions')) await act(async () => host.querySelector<HTMLElement>('.ws-auto-fold')!.click())
  await act(async () => button('Edit').click())
  const which = [...host.querySelectorAll('select')].find((s) => [...s.options].some((o) => o.value === 'or'))!
  expect(which.textContent).toContain('costs money per run')
  await pick(which, 'or')
  expect(host.querySelector('.ws-models')!.textContent).toContain('are sent to OpenRouter')
  await act(async () => button('Add a model').click())
  // one that can't call tools isn't offered
  expect(host.querySelector('.model-list')!.textContent).toContain('128k context')
  expect(host.querySelector('.model-list')!.textContent).not.toContain('q/chat')
  await act(async () => button('q/coder').click())
  expect(host.querySelector('[role=alert]')!.textContent).toContain('in words')
  answer = { ok: true, message: '' }
  await act(async () => button('Add a model').click())
  await act(async () => button('q/coder').click())
  await pick(host.querySelector<HTMLSelectElement>('[aria-label="How strong q/coder is"]')!, 'strong')
  if (process.env.MODELS_HTML) (await import('node:fs')).writeFileSync(process.env.MODELS_HTML, host.innerHTML)
  await act(async () => button('Save').click())
  expect(wapi).toHaveBeenLastCalledWith('PATCH', '/api/automations/a1', expect.objectContaining({ engine: 'or', models: [{ id: 'q/coder', size: 'strong' }] }))
  act(() => root.unmount())
  host.remove()
})

it('goes from a run to its to-do in the note', async () => {
  const auto = { id: 'a1', projectId: 'p1', name: 'Work', prompt: 'x', onReady: true, everyMinutes: null, permission: 'edit', enabled: true, lastRun: null, running: true, session: 's', pull: true }
  const run = (id: string, ok: boolean | null, ref: string, text: string) => ({ id, automationId: 'a1', at: Date.now(), ok, why: '1 to-do', output: '', tasks: [{ ref, text, status: ok ? 'done' : 'working' }] })
  api.mockResolvedValue({ automations: [auto], runs: [run('r2', null, 'n1:t2', 'Paint it'), run('r1', true, 'n1:t1', 'Wire it')], projects: [], defaultPrompt: 'x' })
  localStorage.clear()
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  const open = vi.fn()
  await act(async () => root.render(<AutomationsPanel project="p1" onWatch={() => {}} onOpenNote={open} />))
  const link = (within: string, t: string) => [...host.querySelectorAll<HTMLElement>(`${within} .ws-auto-note`)].find((b) => b.textContent === t)!
  act(() => link('.ws-auto-now', 'Paint it').click())
  expect(openItem).toHaveBeenLastCalledWith('n1', 't2', { open })
  if (!host.querySelector('.ws-auto-runs')) await act(async () => host.querySelector<HTMLElement>('.ws-auto-fold')!.click())
  act(() => link('.ws-auto-runs', 'Wire it').click())
  expect(openItem).toHaveBeenLastCalledWith('n1', 't1', { open })
  act(() => root.unmount())
  host.remove()
})

it('shows the remaining to-do in a batch and keeps the finished one in the run', async () => {
  const auto = { id: 'a1', projectId: 'p1', name: 'Work', prompt: 'x', onReady: true, permission: 'edit', enabled: true, running: true }
  const tasks = [{ ref: 'n1:t1', text: 'Wire it', status: 'done' }, { ref: 'n1:t2', text: 'Paint it', status: 'working' }]
  const run = { id: 'r1', automationId: 'a1', at: Date.now(), ok: null, why: '2 to-dos', output: '', tasks }
  api.mockResolvedValue({ automations: [auto], runs: [run], projects: [], defaultPrompt: 'x' })
  localStorage.clear()
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  await act(async () => root.render(<AutomationsPanel project="p1" onWatch={() => {}} onOpenNote={() => {}} />))
  expect(host.querySelector('.ws-auto-now')?.textContent).toContain('Paint it')
  expect(host.querySelector('.ws-auto-now')?.textContent).not.toContain('Wire it')
  if (!host.querySelector('.ws-auto-runs')) await act(async () => host.querySelector<HTMLElement>('.ws-auto-fold')!.click())
  expect(host.querySelector('.ws-auto-runs')?.textContent).toContain('“Wire it” – ✓ done')
  act(() => root.unmount())
  host.remove()
})

it('turns switching at a plan limit on from the card, without opening the editor', async () => {
  const base = { projectId: 'p1', prompt: 'x', onReady: true, everyMinutes: null, permission: 'edit', enabled: true, lastRun: null, running: false, session: 's' }
  api.mockResolvedValue({ automations: [{ ...base, id: 'a1', name: 'Claude', todosGoTo: null }, { ...base, id: 'a2', name: 'Codex', engine: 'codex', todosGoTo: 'Claude' }], runs: [], projects: [], defaultPrompt: 'x' })
  wapi.mockReset()
  wapi.mockResolvedValue({})
  localStorage.clear()
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  await act(async () => root.render(<AutomationsPanel project="p1" onWatch={() => {}} onOpenNote={() => {}} />))
  const switches = [...host.querySelectorAll('label.ws-check')]
  // only on the one that takes the to-dos: its setting is the one that counts
  expect(switches.map((l) => l.textContent?.trim())).toEqual(['Switch to Codex by itself at my plan limit or cap'])
  await act(async () => switches[0].querySelector('input')!.click())
  expect(wapi).toHaveBeenCalledWith('PATCH', '/api/automations/a1', { switchAtLimit: true })
  act(() => root.unmount())
  host.remove()
})
