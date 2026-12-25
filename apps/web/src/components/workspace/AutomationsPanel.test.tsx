import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
const { api, wapi } = vi.hoisted(() => ({ api: vi.fn(), wapi: vi.fn() }))
vi.mock('../../lib/api', () => ({ api }))
vi.mock('../../lib/workspaceApi', () => ({ wapi }))
vi.mock('../../lib/workspace', () => ({ useWorkspace: () => ({ notes: [], folders: [] }) }))
vi.mock('../../lib/jobs', () => ({ useRunningAutomations: () => [], navigateToNote: vi.fn() }))
vi.mock('./ClaudeSignIn', () => ({ ClaudeSetup: () => null }))
import { AutomationsPanel } from './AutomationsPanel'

it('chooses which models Claude may pick from, always leaving one', async () => {
  const auto = { id: 'a1', projectId: 'p1', name: 'Work', prompt: 'x', onReady: true, everyMinutes: null, permission: 'edit', enabled: true, lastRun: null, running: false, session: 's', pull: true, planFirst: true, autoModel: true, model: 'fable' }
  api.mockResolvedValue({ automations: [auto], runs: [], projects: [], defaultPrompt: 'x' })
  wapi.mockResolvedValue({})
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  await act(async () => root.render(<AutomationsPanel project="p1" onWatch={() => {}} />))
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
