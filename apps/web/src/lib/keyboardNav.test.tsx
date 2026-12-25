import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { announce, startAnnouncer } from './announce'
import { row, startKeyboardNav } from './keyboardNav'

const key = (k: string) => document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }))
let stop = () => {}
afterEach(() => (stop(), (document.body.innerHTML = '')))

describe('rows', () => {
  it('say what they are', () => {
    expect(row()).toMatchObject({ role: 'button', tabIndex: 0 })
    expect(row('folder', { role: 'treeitem', label: 'Work, 3 notes', level: 2, open: false })).toMatchObject({ role: 'treeitem', 'aria-label': 'Work, 3 notes', 'aria-level': 2, 'aria-expanded': false })
  })
  it('in the folders: left goes out, right goes in', () => {
    const item = (id: string, level: number) => `<div id="${id}" role="treeitem" aria-level="${level}" data-row="folder" tabindex="0"></div>`
    document.body.innerHTML = `<nav><div role="tree">${item('a', 1)}${item('b', 2)}${item('c', 2)}${item('d', 1)}</div></nav>`
    stop = startKeyboardNav()
    document.getElementById('c')!.focus()
    key('ArrowLeft')
    expect(document.activeElement!.id).toBe('a')
    key('ArrowRight')
    expect(document.activeElement!.id).toBe('b')
    key('ArrowRight')
    expect(document.activeElement!.id).toBe('b')
  })
})

describe('said aloud', () => {
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => void vi.useRealTimers())
  it('in one place that’s always there, things of the same moment together, the same thing again', () => {
    stop = startAnnouncer()
    const spot = document.querySelector('[role=status]')!
    announce('Copied')
    announce('34%')
    vi.runAllTimers()
    expect(spot.textContent).toBe('Copied. 34%.')
    announce('34%')
    expect(spot.textContent).toBe('')
    vi.runAllTimers()
    expect(spot.textContent).toBe('34%.')
    // (a held key: only where it got to, without waiting for it to be let go)
    for (const w of ['one', 'two', 'three']) (announce(w, true), vi.advanceTimersByTime(25))
    expect(spot.textContent).toBe('three.')
  })
})
