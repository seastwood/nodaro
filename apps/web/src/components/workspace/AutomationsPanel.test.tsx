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
import { setTime, AutomationsPanel } from './AutomationsPanel'

it('chooses which models Claude may pick from, always leaving one', async () => {
  const auto = { id: 'a1', projectId: 'p1', name: 'Work', prompt: 'x', onReady: true, everyMinutes: null, permission: 'edit', enabled: true, lastRun: null, running: false, session: 's', pull: true, planFirst: true, autoModel: true, model: 'fable' }
  api.mockResolvedValue({ automations: [auto], runs: [], projects: [], defaultPrompt: 'x' })
  wapi.mockResolvedValue({})
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  await act(async () => root.render(<AutomationsPanel project="p1" onWatch={() => {}} onOpenNote={() => {}} />))
  const button = (t: string) => [...document.body.querySelectorAll('button')].find((b) => b.textContent?.trim() === t)!
  await act(async () => document.body.querySelector<HTMLElement>('.ws-auto-fold')!.click())
  await act(async () => button('Edit').click())
  const box = (name: string) => [...document.body.querySelectorAll('.ws-may-choose label')].find((l) => l.textContent === name)!.querySelector('input')!
  expect(['Fable', 'Opus', 'Sonnet', 'Haiku'].every((m) => box(m).checked)).toBe(true)
  await act(async () => box('Fable').click())
  // it's also the automation's own model: that one isn't changed for you
  expect(document.body.querySelector('.ws-may-choose small')!.textContent).toContain('Fable is still the model chosen below')
  await act(async () => box('Opus').click())
  await act(async () => box('Sonnet').click())
  expect(box('Haiku').disabled).toBe(true)
  await act(async () => box('Sonnet').click())
  await act(async () => box('Opus').click())
  if (process.env.FORM_HTML) (await import('node:fs')).writeFileSync(process.env.FORM_HTML, document.body.innerHTML)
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
  const button = (t: string) => [...document.body.querySelectorAll('button')].find((b) => b.textContent?.trim().startsWith(t))!
  const pick = async (el: HTMLSelectElement, v: string) =>
    act(async () => {
      el.value = v
      el.dispatchEvent(new Event('change', { bubbles: true }))
    })
  const fold = document.body.querySelector<HTMLElement>('.ws-auto-fold')!
  if (fold.getAttribute('aria-expanded') !== 'true') await act(async () => fold.click())
  await act(async () => button('Edit').click())
  const which = [...document.body.querySelectorAll('select')].find((s) => [...s.options].some((o) => o.value === 'or'))!
  expect(which.textContent).toContain('costs money per run')
  await pick(which, 'or')
  expect(document.body.querySelector('.ws-models')!.textContent).toContain('are sent to OpenRouter')
  await act(async () => button('Add a model').click())
  // one that can't call tools isn't offered
  expect(document.body.querySelector('.model-list')!.textContent).toContain('128k context')
  expect(document.body.querySelector('.model-list')!.textContent).not.toContain('q/chat')
  await act(async () => button('q/coder').click())
  expect(document.body.querySelector('[role=alert]')!.textContent).toContain('in words')
  answer = { ok: true, message: '' }
  await act(async () => button('Add a model').click())
  await act(async () => button('q/coder').click())
  await pick(document.body.querySelector<HTMLSelectElement>('[aria-label="How strong q/coder is"]')!, 'strong')
  if (process.env.MODELS_HTML) (await import('node:fs')).writeFileSync(process.env.MODELS_HTML, document.body.innerHTML)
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

it('turns switching at a plan limit on from the settings page, and chooses who takes the to-dos', async () => {
  const base = { projectId: 'p1', prompt: 'x', onReady: true, everyMinutes: null, permission: 'edit', enabled: true, lastRun: null, running: false, session: 's' }
  api.mockResolvedValue({ automations: [{ ...base, id: 'a1', name: 'Claude', todosGoTo: null }, { ...base, id: 'a2', name: 'Codex', engine: 'codex', todosGoTo: 'Claude' }], runs: [], projects: [], defaultPrompt: 'x' })
  wapi.mockReset()
  wapi.mockResolvedValue({})
  localStorage.clear()
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  await act(async () => root.render(<AutomationsPanel project="p1" onWatch={() => {}} onOpenNote={() => {}} />))
  // the side panel holds no settings: they're on a page of their own
  expect(host.querySelector('label.ws-check')).toBeNull()
  await act(async () => [...host.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Set up')!.click())
  const page = document.body.querySelector('.auto-page')!
  const switches = [...page.querySelectorAll('label.ws-check')]
  // only for the one that takes the to-dos: its setting is the one that counts
  expect(switches.map((l) => l.textContent?.trim())).toEqual(['Switch to Codex by itself at my plan limit or cap'])
  await act(async () => switches[0].querySelector('input')!.click())
  expect(wapi).toHaveBeenCalledWith('PATCH', '/api/automations/a1', { switchAtLimit: true })
  const who = page.querySelector<HTMLSelectElement>('.auto-taker select')!
  await act(async () => {
    who.value = 'a2'
    who.dispatchEvent(new Event('change', { bubbles: true }))
  })
  expect(wapi).toHaveBeenCalledWith('PATCH', '/api/automations/a2', { first: true })
  await act(async () => void window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })))
  expect(document.body.querySelector('.auto-page')).toBeNull()
  act(() => root.unmount())
  host.remove()
})

it('shows each card once, however often it looks again', async () => {
  const auto = { id: 'a1', projectId: 'p1', name: 'Claude', prompt: 'x', onReady: true, everyMinutes: null, permission: 'edit', enabled: true, lastRun: null, running: false, session: 's' }
  const github = { issues: false, autoIssues: false, runs: false, autoRuns: false, checkedAt: null, noteId: null, error: null }
  api.mockImplementation(async () => ({ automations: [auto], runs: [], projects: [{ id: 'p1', name: 'Site', kinds: [], github }], defaultPrompt: 'x' }))
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  await act(async () => root.render(<AutomationsPanel project="p1" onWatch={() => {}} onOpenNote={() => {}} />))
  const press = (label: string) => act(async () => [...document.body.querySelectorAll('button')].find((b) => (b.title === label || b.textContent?.trim() === label))!.click())
  const count = (text: string) => [...document.body.querySelectorAll('strong')].filter((x) => x.textContent === text).length
  for (let i = 0; i < 4; i++) await press('Look again')
  expect(count('Who does what')).toBe(1)
  await press('Who does what, automations, usage limits and GitHub')
  for (let i = 0; i < 4; i++) await press('Look again')
  expect(count('Kinds of job with their own AI')).toBe(1)
  await press('GitHub')
  for (let i = 0; i < 4; i++) await press('Look again')
  expect(count('GitHub')).toBe(1)
  act(() => root.unmount())
  host.remove()
})

it('sets days and a time, and tries a new one switched off first', async () => {
  api.mockResolvedValue({ automations: [], runs: [], projects: [], defaultPrompt: 'x', timeZone: 'America/Chicago' })
  wapi.mockReset()
  wapi.mockImplementation(async (_m: string, path: string) => {
    if (path.includes('/run')) throw new Error('Its AI agent is gone.')
    return { automation: { id: 'new1' } }
  })
  localStorage.clear()
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  await act(async () => root.render(<AutomationsPanel project="p1" onWatch={() => {}} onOpenNote={() => {}} />))
  const button = (t: string) => [...document.body.querySelectorAll('button')].find((b) => b.textContent?.trim().startsWith(t))!
  await act(async () => button('Work on Ready').click())
  const box = [...document.body.querySelectorAll('.ws-auto-edit .ws-check')].find((l) => l.textContent === 'At a set time')!.querySelector('input')!
  await act(async () => box.click())
  const days = [...document.body.querySelectorAll<HTMLElement>('.ws-days button')]
  expect(days.every((d) => d.getAttribute('aria-pressed') === 'true')).toBe(true)
  await act(async () => days[6].click())
  await act(async () => days[5].click())
  await act(async () => button('Try it once').click())
  expect(wapi.mock.calls.map((c) => c.slice(0, 2))).toEqual([['POST', '/api/automations'], ['POST', '/api/automations/new1/run?try=1']])
  expect(wapi.mock.calls[0][2]).toMatchObject({ enabled: false, schedule: { days: [1, 2, 3, 4, 5], time: '07:00' } })
  // it's saved though the try couldn't start: saving again changes that one
  expect(document.body.querySelector('.ws-auto-edit')!.textContent).toContain('Its AI agent is gone.')
  await act(async () => button('Save').click())
  expect(wapi.mock.calls.at(-1)!.slice(0, 2)).toEqual(['PATCH', '/api/automations/new1'])
  act(() => root.unmount())
  host.remove()
})

it('says a set time in words', () => {
  const at = (days: number[]) => setTime({ days, time: '07:00' }).replace(/ at .*/, '')
  expect([[0, 1, 2, 3, 4, 5, 6], [1, 2, 3, 4, 5], [1], [0, 4]].map(at)).toEqual(['every day', 'on weekdays', 'every Monday', 'on Thu, Sun'])
})
