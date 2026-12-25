import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// (following links needs the notes; the buttons don't)
vi.mock('./itemJump', () => ({ openNoteAddress: vi.fn() }))
vi.mock('./search', () => ({ knowsItem: (id: string) => id === 'mytodo01' }))
vi.mock('./workspace', async () => ({ workspaceDoc: new (await import('yjs')).Doc(), knowsNote: () => false }))

import { buttonName, captureButton, doAction, padButtons, padFocus, padKind, readPads, registerPad, withButton } from './controller'
import { nextBox, type Box } from './padMove'

const box = (left: number, top: number, w = 100, h = 30): Box => ({ left, top, right: left + w, bottom: top + h })

describe('the control that way', () => {
  it('goes down a list, row by row, not to a button inside a row', () => {
    const rows = [box(0, 0, 300), box(0, 40, 300), box(0, 80, 300)]
    const inside = box(260, 5, 30, 20)
    expect(nextBox(rows[0], [rows[1], rows[2], inside], 'down')).toBe(0)
    expect(nextBox(rows[1], [rows[0], rows[2], box(260, 45, 30, 20)], 'up')).toBe(0)
  })
  it('goes right to the row’s own button, and back', () => {
    expect(nextBox(box(0, 0, 300), [box(260, 5, 30, 20), box(0, 40, 300)], 'right')).toBe(0)
    expect(nextBox(box(260, 5, 30, 20), [box(0, 0, 300), box(0, 40, 300)], 'left')).toBe(0)
  })
  it('prefers what is straight ahead, and finds nothing past the edge', () => {
    expect(nextBox(box(0, 0), [box(400, 40), box(0, 120)], 'down')).toBe(1)
    expect(nextBox(box(0, 0), [box(0, 40)], 'up')).toBe(-1)
  })
})

describe('choosing buttons', () => {
  it('swaps two actions, and keeps only what differs', () => {
    const own = withButton(undefined, 'next', 0)
    expect(own).toEqual({ press: 5, next: 0 })
    expect(padButtons(own).press).toBe(5)
    expect(withButton(own, 'next', 5)).toEqual({})
  })
  it('names buttons as they’re printed', () => {
    expect(buttonName(padKind('Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e)'), 0)).toBe('A')
    expect(buttonName(padKind('DualSense Wireless Controller'), 0)).toBe('✕')
    expect(buttonName(padKind('Pro Controller (Vendor: 057e)'), 0)).toBe('B')
  })
})

describe('reading a controller', () => {
  let pressed: number[] = []
  let axes = [0, 0, 0, 0]
  let t = 1000
  const tick = (ms = 16) => readPads((t += ms))
  const did = vi.fn()
  let stop: () => void
  beforeEach(() => {
    pressed = []
    axes = [0, 0, 0, 0]
    did.mockReset()
    Object.defineProperty(navigator, 'getGamepads', {
      configurable: true,
      value: () => [null, { connected: true, id: 'test', axes, buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: pressed.includes(i), value: 0 })) }],
    })
    vi.spyOn(document, 'hasFocus').mockReturnValue(true)
    const el = document.createElement('div')
    el.getBoundingClientRect = () => ({ ...box(0, 0), width: 100, height: 30 }) as DOMRect
    document.body.append(el)
    stop = registerPad({ el: () => el, on: (a, held) => (did(a, held), true) })
    tick()
  })
  afterEach(() => {
    stop()
    padFocus(null)
    document.body.replaceChildren()
    vi.restoreAllMocks()
  })

  it('acts once for a press, and repeats only what should', () => {
    pressed = [0]
    tick()
    tick(2000)
    expect(did.mock.calls).toEqual([['press', false]])
    pressed = [13]
    tick()
    tick(100)
    expect(did).toHaveBeenCalledTimes(2)
    tick(400)
    expect(did).toHaveBeenLastCalledWith('down', true)
  })
  it('takes the left stick as the D-pad', () => {
    axes = [0.9, 0.1, 0, 0]
    tick()
    tick()
    expect(did.mock.calls).toEqual([['right', false]])
  })
  it('does nothing while the app isn’t in front, nor for a button still held when it is again', () => {
    vi.mocked(document.hasFocus).mockReturnValue(false)
    pressed = [0]
    tick()
    vi.mocked(document.hasFocus).mockReturnValue(true)
    tick()
    expect(did).not.toHaveBeenCalled()
    pressed = []
    tick()
    pressed = [0]
    tick()
    expect(did).toHaveBeenCalledTimes(1)
  })
  it('gives a button being chosen to Settings, not to the app', () => {
    const chosen = vi.fn()
    captureButton(chosen)
    pressed = [3]
    tick()
    tick()
    expect(chosen).toHaveBeenCalledWith(3)
    expect(did).not.toHaveBeenCalled()
  })
  it('leaves what is in use alone under an open menu', () => {
    const menu = document.createElement('div')
    menu.className = 'menu floating'
    document.body.append(menu)
    doAction('next')
    expect(did).not.toHaveBeenCalled()
  })
  it('never puts the focus in a text box by going to it', () => {
    const input = document.createElement('input')
    document.body.append(input)
    padFocus(input)
    expect(document.activeElement).not.toBe(input)
    doAction('press')
    expect(document.activeElement).toBe(input)
  })
})
