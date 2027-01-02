import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { WordLookup } from './WordLookup'
import { api } from '../lib/api'

vi.mock('../lib/api', () => ({ api: vi.fn(async () => [{ name: 'Test', meanings: ['a drink'] }]) }))

it('waits for a tap on the chosen service before sharing a selection', async () => {
  const open = vi.spyOn(window, 'open').mockReturnValue(null)
  const host = document.createElement('div')
  const root = createRoot(host)
  const tap = async (label: string) => act(async () => {
    Array.from(host.querySelectorAll('button')).find(button => button.textContent === label)!.click()
  })
  try {
    await act(async () => root.render(<WordLookup localOnly={false} word="tea & milk" />))
    await tap('Look up')
    expect(api).not.toHaveBeenCalled()
    expect(open).not.toHaveBeenCalled()
    await tap('Server dictionary')
    expect(host.textContent).toContain('a drink')
    expect(open).not.toHaveBeenCalled()
    await tap('Wikipedia')
    expect(open.mock.calls[0][0]).toContain('wikipedia.org/wiki/Special:Search?search=tea%20%26%20milk')
    await tap('Google Translate')
    expect(open.mock.calls[1][0]).toContain('&text=tea%20%26%20milk')
  } finally {
    await act(async () => root.unmount())
    open.mockRestore()
  }
})

it('keeps encrypted selections local and does not start AI translation offline', async () => {
  const host = document.createElement('div')
  const root = createRoot(host)
  const translate = vi.fn()
  const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
  try {
    await act(async () => root.render(<WordLookup localOnly word="tea" translate={translate} />))
    await act(async () => host.querySelector('button')!.click())
    expect(host.textContent).toContain('encrypted')
    expect(host.textContent).not.toMatch(/Server dictionary|Wikipedia|Translate/)
    await act(async () => root.render(<WordLookup localOnly={false} word="tea" translate={translate} />))
    await act(async () => Array.from(host.querySelectorAll('button')).find(b => b.textContent === 'Translate with AI')!.click())
    expect(host.textContent).toContain('offline')
    expect(translate).not.toHaveBeenCalled()
  } finally {
    online.mockRestore()
    await act(async () => root.unmount())
  }
})
