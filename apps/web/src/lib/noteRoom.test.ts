// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { giveUpRoom, holdRoom, keepPlace, placeWithoutRoom, roomNeeded, roomOf, setRoom, trimSoon } from './noteRoom'

afterEach(() => vi.useRealTimers())

/** a box `client` tall with `content` in it */
function make(client: number, content: number, top: number) {
  const box = document.body.appendChild(document.createElement('div'))
  const size = { client }
  Object.defineProperty(box, 'clientHeight', { get: () => size.client })
  Object.defineProperty(box, 'scrollHeight', { get: () => Math.max(size.client, content + (parseFloat(box.style.paddingBottom) || 0)) })
  box.scrollTop = top
  return { box, size }
}

it('needs only the room that is on the screen', () => {
  expect(roomNeeded(600, 800, 2000, 800)).toBe(200)
  expect(roomNeeded(100, 800, 2000, 800)).toBe(0)
  // a short note at its top: none, however empty the screen is
  expect(roomNeeded(0, 800, 900, 700)).toBe(0)
})

it('keeps the end of a note where it is when the keyboard goes, and gives the room back as you scroll up', () => {
  vi.useFakeTimers()
  const { box, size } = make(400, 1000, 600)
  keepPlace([box], () => (size.client = 780))
  vi.advanceTimersByTime(600)
  expect([box.scrollTop, roomOf(box)]).toEqual([600, 380])
  // (remembered: a place there is without it)
  expect(placeWithoutRoom(box)).toBe(220)
  // the keyboard is back: none needed, and none left to hold the box open
  giveUpRoom([box], 380, () => (size.client = 400))
  expect([box.scrollTop, roomOf(box)]).toEqual([600, 0])
  keepPlace([box], () => (size.client = 780))
  vi.advanceTimersByTime(600)
  box.scrollTop = 400
  box.dispatchEvent(new Event('scroll'))
  vi.advanceTimersByTime(300)
  expect(roomOf(box)).toBe(180)
  box.scrollTop = 100
  box.dispatchEvent(new Event('scroll'))
  vi.advanceTimersByTime(300)
  expect(box.style.paddingBottom).toBe('')
})

it('leaves the room be while a note is on its way into it', () => {
  vi.useFakeTimers()
  const { box } = make(400, 1000, 300)
  setRoom(box, 200)
  holdRoom(1000)
  trimSoon(box)
  vi.advanceTimersByTime(900)
  expect(roomOf(box)).toBe(200)
  vi.advanceTimersByTime(200)
  expect(roomOf(box)).toBe(0)
})
