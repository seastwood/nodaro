// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'

vi.mock('./connectLink', () => ({ applyConnectData: () => false }))

import { startAppLinks } from './appLinks'

describe('web addresses into a note', () => {
  it.each([
    ['#note=note0001&item=todo0001', { kind: 'open', noteId: 'note0001', find: undefined, item: 'todo0001' }],
    ['#note=note0001&find=Pay%20rent', { kind: 'open', noteId: 'note0001', find: 'Pay rent' }],
    ['#note=note0001', { kind: 'open', noteId: 'note0001', find: undefined }],
  ])('%s', (hash, action) => {
    history.replaceState(null, '', `/${hash}`)
    const handle = vi.fn()
    startAppLinks(handle)
    expect(handle).toHaveBeenCalledExactlyOnceWith(action)
    expect(location.hash).toBe('')
  })
})
