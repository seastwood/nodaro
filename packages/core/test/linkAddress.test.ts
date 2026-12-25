import { describe, expect, it } from 'vitest'
import * as Y from 'yjs'
import { cleanLinkAddress, linkAddress, setLinkAddress } from '../src'

describe('the address for links', () => {
  it.each([
    ['https://notes.example.com/', 'https://notes.example.com'],
    [' notes.example.com ', 'https://notes.example.com'],
    ['http://192.168.1.20:8787', 'http://192.168.1.20:8787'],
    ['https://example.com/notes/#note=x', 'https://example.com/notes'],
    ['javascript:alert(1)', null],
    ['ftp://example.com', null],
    ['two words', null],
    ['', null],
  ])('%s', (raw, clean) => expect(cleanLinkAddress(raw)).toBe(clean))
  it('is kept in the library', () => {
    const doc = new Y.Doc()
    expect(linkAddress(doc)).toBeNull()
    setLinkAddress(doc, 'https://notes.example.com')
    expect(linkAddress(doc)).toBe('https://notes.example.com')
    setLinkAddress(doc, null)
    expect(linkAddress(doc)).toBeNull()
  })
})
