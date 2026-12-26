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

describe('up and down in a column', () => {
  const put = (parent: HTMLElement, name: string, b: Box) => {
    const el = document.createElement('button')
    el.textContent = name
    el.getBoundingClientRect = () => ({ ...b, width: b.right - b.left, height: b.bottom - b.top }) as DOMRect
    parent.append(el)
    return el
  }
  const column = (className: string, b: Box) => {
    const el = document.createElement('div')
    el.className = className
    el.getBoundingClientRect = () => ({ ...b, width: b.right - b.left, height: b.bottom - b.top }) as DOMRect
    document.body.append(el)
    return el
  }
  const on = () => document.activeElement?.textContent
  beforeEach(() => {
    vi.spyOn(document, 'elementFromPoint').mockImplementation(
      (x, y) =>
        [...document.querySelectorAll('button')].find((el) => {
          const r = el.getBoundingClientRect()
          return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom
        }) ?? null,
    )
  })
  afterEach(() => {
    vi.restoreAllMocks()
    padFocus(null)
    document.body.replaceChildren()
  })

  it('goes to the next item there, though one in the next column is nearer', () => {
    const side = column('sidebar', box(0, 0, 200, 600))
    const list = column('panel-list', box(200, 0, 300, 600))
    const one = put(side, 'one', box(0, 0, 200))
    put(side, 'two', box(0, 300, 200))
    put(list, 'note', box(202, 40, 290))
    padFocus(one)
    doAction('down')
    expect(on()).toBe('two')
    doAction('down')
    expect(on()).toBe('two')
    doAction('up')
    expect(on()).toBe('one')
    doAction('right')
    expect(on()).toBe('note')
  })
  it('goes on to what is straight below the column', () => {
    const list = column('panel-list', box(0, 0, 300, 600))
    const last = put(list, 'last', box(0, 500, 300))
    put(document.body, 'elsewhere', box(320, 540))
    put(document.body, 'bar', box(100, 640))
    padFocus(last)
    doAction('down')
    expect(on()).toBe('bar')
  })
  it('goes from the workspace’s bar into its side panel, and on to the bar below', () => {
    const all = column('ws-overlay', box(0, 0, 390, 800))
    const top = put(all, 'top', box(10, 10))
    const side = column('ws-side', box(0, 60, 390, 600))
    all.append(side)
    put(side, 'file', box(0, 100, 390))
    put(all, 'tab', box(10, 700))
    padFocus(top)
    doAction('down')
    expect(on()).toBe('file')
    doAction('down')
    expect(on()).toBe('tab')
    doAction('up')
    expect(on()).toBe('file')
  })
  it('stays at the end of a list beside what is being studied', () => {
    const list = column('panel-list', box(0, 0, 300, 600))
    const last = put(list, 'last', box(0, 500, 300))
    const cards = column('note-main', box(300, 0, 500, 600))
    const stop = registerPad({ el: () => cards, on: () => true })
    padFocus(last)
    doAction('down')
    expect(on()).toBe('last')
    stop()
  })
})
