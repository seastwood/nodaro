import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { WorkspaceError } from './WorkspaceError'

it('lets the user retry immediately and waits for that request before retrying automatically', async () => {
  vi.useFakeTimers()
  const host = document.createElement('div')
  const root = createRoot(host)
  let finish!: () => void
  const retry = vi.fn(() => new Promise<void>((resolve) => { finish = resolve }))
  const render = (auto: boolean) => root.render(<WorkspaceError message="Server error 503" retry={retry} auto={auto} />)
  try {
    await act(() => render(true))
    const button = host.querySelector('button')!
    await act(() => button.click())
    expect(button.disabled).toBe(true)
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000) })
    expect(retry).toHaveBeenCalledTimes(1)
    await act(async () => { finish() })
    expect(button.disabled).toBe(false)
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000) })
    expect(retry).toHaveBeenCalledTimes(2)
    await act(async () => { finish() })
    await act(() => render(false))
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000) })
    expect(retry).toHaveBeenCalledTimes(2)
  } finally {
    act(() => root.unmount())
    vi.useRealTimers()
  }
})
