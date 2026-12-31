import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { type Pane, usePaneSwipe } from './appSwipe'

let root: Root
let app: HTMLElement
let pane: Pane
const begin = vi.fn()
const finish = vi.fn()

function Screens() {
  usePaneSwipe(true, { current: () => pane, prev: () => null, next: () => 'note', linkBack: () => false, begin, finish })
  return (
    <div className="app narrow">
      <div className="panel panel-list">
        <div className="list-col">
          <p>A book</p>
        </div>
      </div>
      <div className="panel panel-editor" />
    </div>
  )
}

const row = () => app.querySelector('p')!
const note = () => app.querySelector<HTMLElement>('.panel-editor')!
/** `on`: the fingers on the screen, `changed`: the ones this is about */
const touch = (type: string, on: [number, number][], changed = on, target: Element = row()) => {
  const list = (l: [number, number][]) => l.map(([identifier, clientX]) => ({ identifier, clientX, clientY: 300 }))
  target.dispatchEvent(Object.assign(new Event(type, { bubbles: true, cancelable: true }), { touches: list(on), changedTouches: list(changed) }))
}
const pull = () => {
  touch('touchstart', [[1, 300]])
  touch('touchmove', [[1, 250]])
  touch('touchmove', [[1, 200]])
  expect(begin).toHaveBeenCalledWith('note')
  expect(note().style.transform).not.toBe('')
}
const settled = () => vi.advanceTimersByTime(400)

beforeEach(() => {
  vi.useFakeTimers()
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  pane = 'list'
  begin.mockClear()
  finish.mockClear()
  app = document.body.appendChild(document.createElement('div'))
  root = createRoot(app)
  act(() => root.render(<Screens />))
})
afterEach(() => {
  act(() => root.unmount())
  app.remove()
  vi.useRealTimers()
})

const isBack = () => {
  settled()
  expect(finish.mock.calls).toEqual([[null]])
  expect(note().style.transform).toBe('')
}

it('goes to the next screen when pulled far enough', () => {
  pull()
  touch('touchmove', [[1, -200]])
  touch('touchend', [], [[1, -200]])
  settled()
  expect(finish.mock.calls).toEqual([['note']])
  expect(note().style.transform).toBe('')
})

it('keeps following the first finger when a second one comes and goes', () => {
  pull()
  touch('touchstart', [[1, 200], [2, 50]], [[2, 50]])
  touch('touchend', [[1, 200]], [[2, 50]])
  settled()
  expect(finish).not.toHaveBeenCalled()
  touch('touchmove', [[1, 290]])
  touch('touchend', [], [[1, 290]])
  isBack()
})

it('puts the screens back when the touch never ended', () => {
  pull()
  touch('touchstart', [[2, 180]])
  isBack()
})

it('puts the screens back when iOS takes the touch, or the app is put away', () => {
  pull()
  touch('touchcancel', [], [[1, 200]])
  isBack()
  finish.mockClear()
  pull()
  window.dispatchEvent(new Event('pagehide'))
  isBack()
})

it('hears the finger let go when what it touched is gone', () => {
  pull()
  const was = row()
  was.remove()
  touch('touchend', [], [[1, 290]], was)
  settled()
  expect(finish).toHaveBeenCalledTimes(1)
})

it('stays on a screen opened during the swipe', () => {
  pull()
  pane = 'note'
  touch('touchmove', [[1, 20]])
  touch('touchend', [], [[1, 20]])
  isBack()
})
