import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
const { api, wapi, token } = vi.hoisted(() => ({ api: vi.fn(), wapi: vi.fn(), token: { token: null as string | null } }))
vi.mock('../lib/api', () => ({ api }))
vi.mock('../lib/workspaceApi', () => ({ wapi, unlockState: { get: () => token } }))
import { AddonsSection } from './AddonsSection'

it('updates Codex beside Claude Code, once the workspace is open', async () => {
  const sculta = { custom: true, installed: null, previous: null, latest: null, checkedAt: null, auto: false, busy: false, lastError: null }
  api.mockResolvedValue({ sculta, claude: { installed: '2.1.0 (Claude Code)' }, codex: { installed: 'codex-cli 0.180.0' } })
  wapi.mockResolvedValue({})
  const host = document.createElement('div')
  const root = createRoot(host)
  await act(async () => root.render(<AddonsSection />))
  expect(host.textContent).toContain('codex-cli 0.180.0')
  const update = () => act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Update Codex"]')!.click())
  await update()
  expect(wapi).not.toHaveBeenCalled()
  expect(host.textContent).toContain('open the workspace once')
  token.token = 't'
  await update()
  expect(wapi).toHaveBeenCalledWith('POST', '/api/addons/codex')
  expect(host.textContent).toContain('Codex is up to date.')
  act(() => root.unmount())
})
