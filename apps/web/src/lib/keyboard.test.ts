// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { caretScrollHeld, closeKeyboard, holdCaretScroll, keyboard } from './keyboard'

afterEach(() => {
  vi.useRealTimers()
  keyboard.set({ open: false })
  document.body.replaceChildren()
})

describe('closing the keyboard before a jump', () => {
  it('takes the cursor away and waits until the keyboard is gone', async () => {
    const box = document.body.appendChild(document.createElement('textarea'))
    box.focus()
    keyboard.set({ open: true })
    let gone = false
    const p = closeKeyboard().then(() => (gone = true))
    expect(document.activeElement).not.toBe(box)
    await Promise.resolve()
    expect(gone).toBe(false)
    keyboard.set({ open: false })
    await p
    expect(gone).toBe(true)
  })
  it('doesn’t wait for ever', async () => {
    vi.useFakeTimers()
    keyboard.set({ open: true })
    const p = closeKeyboard()
    vi.advanceTimersByTime(600)
    await p
  })
  it('holds the scroll to the cursor for a moment only', () => {
    vi.useFakeTimers()
    holdCaretScroll(1000)
    expect(caretScrollHeld()).toBe(1000)
    vi.advanceTimersByTime(1000)
    expect(caretScrollHeld()).toBe(0)
  })
})
