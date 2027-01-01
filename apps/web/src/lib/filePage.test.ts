import { describe, expect, it } from 'vitest'
import { decodeText, pageToShow } from './filePage'

const bytes = (...b: number[]) => new Uint8Array(b).buffer

describe('a file’s text', () => {
  it('is read in the encoding it was saved in', () => {
    expect(decodeText(new TextEncoder().encode('café').buffer as ArrayBuffer)).toBe('café')
    expect(decodeText(bytes(0x63, 0x61, 0x66, 0xe9))).toBe('café')
    expect(decodeText(bytes(0xff, 0xfe, 0x61, 0, 0xe9, 0))).toBe('aé')
  })
})

describe('a web page from a file', () => {
  it('has links only to places in it, and no scripts', () => {
    const d = new DOMParser().parseFromString(
      pageToShow(
        '<a id="in" href="#two">2</a><a id="out" href="https://example.com" target="_top">x</a><a id="rel" href="page2.html">y</a><svg><a id="svg" xlink:href="https://example.com"><animate attributeName="href" to="https://example.com"/></a></svg><script>1</script>',
      ),
      'text/html',
    )
    expect(d.getElementById('in')?.getAttribute('href')).toBe('about:srcdoc#two')
    for (const id of ['out', 'rel', 'svg']) expect(d.getElementById(id)?.outerHTML).not.toMatch(/href|target/)
    expect(d.querySelector('animate')).toBeNull()
    // (cleaned chapters keep an empty one that's plain text)
    for (const s of d.querySelectorAll('script')) expect([s.type, s.textContent]).toEqual(['text/plain', ''])
  })
})
