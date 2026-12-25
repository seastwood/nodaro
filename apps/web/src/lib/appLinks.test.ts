// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'

vi.mock('./connectLink', () => ({ applyConnectData: () => false }))

import { ownNoteLink, startAppLinks } from './appLinks'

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

describe('an address of your own Nodaro', () => {
  it('is read as the note and to-do it goes to', () => {
    expect(ownNoteLink(`${location.origin}/#note=note0001&item=todo0001`)).toMatchObject({ noteId: 'note0001', item: 'todo0001' })
    expect(ownNoteLink(`${location.origin}/#note=note0001`)).toMatchObject({ noteId: 'note0001' })
  })
  it.each(['https://elsewhere.example/#note=note0001', `${location.origin}/other/#note=note0001`, `${location.origin}/`, `${location.origin}/#today`, 'mailto:a@b.c', 'nonsense'])('not %s', (href) => {
    expect(ownNoteLink(href)).toBeNull()
  })
})
