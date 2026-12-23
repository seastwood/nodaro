import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { jumpFrom, jumpInUse, jumpKey, setNoteInUse } from './noteJump'

function note(scrollHeight: number, scrollTop = 0) {
  const el = document.createElement('div')
  Object.defineProperties(el, { clientHeight: { value: 500 }, scrollHeight: { value: scrollHeight } })
  el.scrollTop = scrollTop
  el.scrollTo = vi.fn() as never
  document.body.append(el)
  return el
}
const key = (k: string, init: KeyboardEventInit = { metaKey: true }) => jumpKey(new KeyboardEvent('keydown', { key: k, ...init }))

beforeEach(() => setNoteInUse(null))
afterEach(() => document.body.replaceChildren())

describe('the jump in the ⋯ menu', () => {
  it('goes down, and back up once at the bottom', () => {
    expect(jumpFrom(note(3000))).toBe('bottom')
    expect(jumpFrom(note(3000, 1200))).toBe('bottom')
    expect(jumpFrom(note(3000, 2500))).toBe('top')
    expect(jumpFrom(note(3000, 2480))).toBe('top')
  })
  it('is left out of short notes', () => {
    expect(jumpFrom(note(500))).toBeNull()
    expect(jumpFrom(note(900))).toBeNull()
  })
})

describe('⌘↓ and ⌘↑', () => {
  it('go to the bottom and top', () => {
    expect(key('ArrowDown')).toBe('bottom')
    expect(key('ArrowUp', { ctrlKey: true })).toBe('top')
    expect(key('ArrowDown', {})).toBeNull()
    expect(key('ArrowDown', { metaKey: true, shiftKey: true })).toBeNull()
  })
  it('are left alone while typing or with a window open', () => {
    const input = document.createElement('input')
    document.body.append(input)
    input.focus()
    expect(key('ArrowDown')).toBeNull()
    input.blur()
    expect(key('ArrowDown')).toBe('bottom')
    const dialog = document.createElement('div')
    dialog.className = 'dialog-backdrop'
    document.body.append(dialog)
    expect(key('ArrowDown')).toBeNull()
  })
})

describe('two notes side by side', () => {
  it('scrolls the one last used, or the open one', () => {
    const open = note(3000)
    const side = note(4000)
    jumpInUse(open, 'bottom')
    expect(open.scrollTo).toHaveBeenCalledWith(expect.objectContaining({ top: 2500 }))
    setNoteInUse(side)
    jumpInUse(open, 'bottom')
    expect(side.scrollTo).toHaveBeenCalledWith(expect.objectContaining({ top: 3500 }))
    side.remove()
    jumpInUse(open, 'top')
    expect(open.scrollTo).toHaveBeenCalledTimes(2)
  })
})
