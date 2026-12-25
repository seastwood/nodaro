// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'

vi.mock('./connectLink', () => ({ applyConnectData: () => false }))
vi.mock('./search', () => ({ knowsItem: (id: string) => id === 'mytodo01' }))
vi.mock('./workspace', async () => ({ workspaceDoc: new (await import('yjs')).Doc(), knowsNote: (id: string) => id === 'mynote01' }))

import { setLinkAddress } from '@nodaro/core'
import { ownNoteLink, startAppLinks } from './appLinks'
import { workspaceDoc } from './workspace'

describe('web addresses into a note', () => {
  it.each([
    ['#note=note0001&item=todo0001', { kind: 'open', noteId: 'note0001', find: undefined, item: 'todo0001' }],
    ['#note=note0001&find=Pay%20rent', { kind: 'open', noteId: 'note0001', find: 'Pay rent' }],
    ['#note=note0001', { kind: 'open', noteId: 'note0001', find: undefined }],
  ])('%s', (hash, action) => {
    history.replaceState(null, '', `/${hash}`)
    const handle = vi.fn()
    startAppLinks(handle)()
    expect(handle).toHaveBeenCalledExactlyOnceWith(action)
    expect(location.hash).toBe('')
  })
})

describe('an address of your own Nodaro', () => {
  it('is read as the note and to-do it goes to', () => {
    expect(ownNoteLink(`${location.origin}/#note=note0001&item=todo0001`)).toMatchObject({ noteId: 'note0001', item: 'todo0001' })
    expect(ownNoteLink(`${location.origin}/#note=note0001`)).toMatchObject({ noteId: 'note0001' })
  })
  it('is known by the note, at a domain or IP the server no longer has', () => {
    for (const was of ['https://old.example', 'http://192.168.1.20:8787', `${location.origin}/other`])
      expect(ownNoteLink(`${was}/#note=mynote01&item=todo0001`)).toMatchObject({ noteId: 'mynote01', item: 'todo0001' })
  })
  it('is known by the to-do too, and by the address chosen for links', () => {
    expect(ownNoteLink('https://old.example/#note=gonenote1&item=mytodo01')).toMatchObject({ item: 'mytodo01' })
    setLinkAddress(workspaceDoc, 'https://notes.example.com')
    expect(ownNoteLink('https://notes.example.com/#note=gonenote1')).toMatchObject({ noteId: 'gonenote1' })
    setLinkAddress(workspaceDoc, null)
  })
  it('opens here from a page of text too', () => {
    const handle = vi.fn()
    const stop = startAppLinks(handle)
    document.body.innerHTML = '<a href="http://10.0.0.2/#note=mynote01"><b>plan</b></a>'
    const click = new MouseEvent('click', { bubbles: true, cancelable: true })
    document.querySelector('b')!.dispatchEvent(click)
    expect(click.defaultPrevented).toBe(true)
    expect(handle).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ noteId: 'mynote01' }))
    stop()
  })
  it.each(['https://elsewhere.example/#note=note0001', `${location.origin}/other/#note=note0001`, `${location.origin}/`, `${location.origin}/#today`, 'mailto:a@b.c', 'nonsense'])('not %s', (href) => {
    expect(ownNoteLink(href)).toBeNull()
  })
})
