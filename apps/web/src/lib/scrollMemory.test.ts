// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from 'vitest'

beforeEach(() => {
  localStorage.clear()
  vi.resetModules()
  vi.useFakeTimers()
})

it('keeps places across restarts, without anything of the text; also those an older version kept', async () => {
  localStorage.setItem('nodaro.scroll', JSON.stringify([['old', 120]]))
  let m = await import('./scrollMemory')
  expect(m.scrollPlace('old')).toEqual({ y: 120 })
  m.rememberScroll('a', { y: 500.4, line: 7, off: -12, mark: 99 })
  expect(m.scrollPlace('a')).toEqual({ y: 500, line: 7, off: -12, mark: 99 })
  vi.runAllTimers()
  expect(JSON.parse(localStorage.getItem('nodaro.scroll')!)).toEqual([['old', 120], ['a', 500, 7, -12]])
  vi.resetModules()
  m = await import('./scrollMemory')
  expect(m.scrollPlace('a')).toEqual({ y: 500, line: 7, off: -12 })
  m.rememberScroll('a', null)
  expect(m.scrollPlace('a')).toBeNull()
})
