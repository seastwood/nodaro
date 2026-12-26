import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
const { wapi } = vi.hoisted(() => ({ wapi: vi.fn() }))
vi.mock('../../lib/workspaceApi', () => ({ wapi }))
vi.mock('../../lib/jobs', () => ({ navigateToNote: vi.fn() }))
import { GithubWatch } from './GithubWatch'

it('switches a watcher on, and shows why it couldn’t', async () => {
  const off = { issues: false, runs: false, autoIssues: false, autoRuns: false, checkedAt: null, error: null, noteId: null }
  const host = document.createElement('div')
  const root = createRoot(host)
  const changed = vi.fn()
  const show = (w: object, works = true) => act(async () => root.render(<GithubWatch project="p1" watch={{ ...off, ...w }} works={works} onChanged={changed} />))
  await show({})
  const boxes = () => [...host.querySelectorAll('input')]
  expect(boxes()).toHaveLength(2)
  wapi.mockRejectedValueOnce(new Error('GitHub isn’t connected'))
  await act(async () => boxes()[0].click())
  expect(wapi).toHaveBeenCalledWith('PATCH', '/api/projects/p1/github-watch', { issues: true })
  expect(host.querySelector('[role=alert]')!.textContent).toContain('isn’t connected')
  wapi.mockResolvedValue({})
  await act(async () => boxes()[1].click())
  expect(changed).toHaveBeenCalledTimes(1)
  expect(host.querySelector('[role=alert]')).toBeNull()
  await show({ issues: true, runs: true, error: 'no answer' }, false)
  expect(boxes()).toHaveLength(4)
  expect(host.textContent).toContain('No automation here')
  expect(host.textContent).toContain('no answer')
  act(() => root.unmount())
})
