import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('./features', () => ({ setFeature: vi.fn() }))

import { setFeature } from './features'
import { hideWorkspace, openComputers, takeComputers, takeWatch, watchAiWork, watchAutomation } from './terminal'

/** The events fired on window while `fn` runs. */
function eventsDuring(fn: () => void): string[] {
  const seen: string[] = []
  const names = ['nodaro:workspace', 'nodaro:watch-ai', 'nodaro:computers', 'nodaro:terminal']
  const on = (e: Event) => seen.push(e.type)
  names.forEach((n) => window.addEventListener(n, on))
  try {
    fn()
  } finally {
    names.forEach((n) => window.removeEventListener(n, on))
  }
  return seen
}

describe('watch it work', () => {
  afterEach(() => {
    takeWatch()
    takeComputers()
  })

  it('opens the workspace and leaves the request for it to take', () => {
    const fired = eventsDuring(() => watchAiWork({ key: 'k1', by: 'Claude Code', task: 'ai1' }))
    expect(fired).toEqual(['nodaro:workspace', 'nodaro:watch-ai'])
    expect(takeWatch()).toEqual({ key: 'k1', by: 'Claude Code', task: 'ai1' })
  })

  it('hands the request over only once (StrictMode runs effects twice)', () => {
    watchAiWork({ key: 'k1', by: 'Claude Code' })
    expect(takeWatch()).not.toBeNull()
    expect(takeWatch()).toBeNull()
  })

  it('keeps only the latest request', () => {
    watchAiWork({ key: 'a', by: 'First' })
    watchAiWork({ key: 'b', by: 'Second' })
    expect(takeWatch()?.by).toBe('Second')
  })

  it('watches a running automation by its project, with no agent key', () => {
    watchAutomation({ name: 'Nightly', projectId: 'p1' })
    expect(takeWatch()).toEqual({ key: null, by: 'Nightly', project: 'p1' })
  })

  it('nothing waiting: nothing to take', () => {
    expect(takeWatch()).toBeNull()
  })
})

describe('computers page', () => {
  it('opens the workspace and is taken once', () => {
    const fired = eventsDuring(openComputers)
    expect(fired).toEqual(['nodaro:workspace', 'nodaro:computers'])
    expect(takeComputers()).toBe(true)
    expect(takeComputers()).toBe(false)
  })
})

describe('hideWorkspace', () => {
  it('turns the workspace feature off and on', () => {
    hideWorkspace(true)
    hideWorkspace(false)
    expect(vi.mocked(setFeature).mock.calls).toEqual([
      ['workspace', false],
      ['workspace', true],
    ])
  })
})
