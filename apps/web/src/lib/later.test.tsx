import { describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { renderToString } from 'react-dom/server'
import { later, loadLater } from './later'

describe('later', () => {
  it('waits for the start, then shows at once', async () => {
    let loads = 0
    const Hello = later<{ name: string }>(async () => (loads++, ({ name }) => <b>hello {name}</b>))
    expect(loads).toBe(0)
    loadLater()
    expect(loads).toBe(1)
    await Promise.resolve()
    await Promise.resolve()
    expect(renderToString(<Hello name="you" />)).toContain('hello')
  })

  it('a failed fetch after the start is not an unhandled error', async () => {
    later(() => Promise.reject(new Error('offline')))
    await new Promise((r) => setTimeout(r, 0))
  })

  it('one that couldn’t be fetched can be tried again', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    let online = false
    const Hello = later<object>(() => (online ? Promise.resolve(() => <b>hello</b>) : Promise.reject(new Error('offline'))))
    const el = document.createElement('div')
    const root = createRoot(el)
    await act(async () => root.render(<Hello />))
    expect(el.textContent).toContain('offline')
    online = true
    await act(async () => el.querySelector('button')!.click())
    expect(el.textContent).toBe('hello')
    await act(async () => root.unmount())
  })
})
