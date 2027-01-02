import { describe, expect, it } from 'vitest'
import { pageText } from '../src/pageText'

describe('the words of a web page’s file', () => {
  it('leaves out its code and keeps its lines', () => {
    const page = '<!doctype html><html lang="en"><head><title>The heart</title><style>p{color:red}</style></head><body class="a"><h1>Four &amp; more</h1><!-- hidden --><p>It has <b>four</b> chambers.</p><svg><text>x</text></svg><script>const a = "<p>no</p>"</script></body></html>'
    expect(pageText(Buffer.from(page))).toBe('The heart\nFour & more\nIt has four chambers.')
  })
  it('takes a page cut off in its code', () => {
    expect(pageText(Buffer.from('<p>Hi</p><script>let x = 1'))).toBe('Hi')
  })
  it('isn’t held up by a page made to be slow', () => {
    const from = Date.now()
    for (const bit of ['<!doctype ', '<body ', '<!--', '<script ', '</script ', '<p ', '<', '<b>', '<div>', '&amp;', '</script  ']) {
      pageText(Buffer.from(bit.repeat(Math.floor(1_600_000 / bit.length))))
    }
    expect(Date.now() - from).toBeLessThan(15_000)
  }, 60_000)
  it('reads letters written as codes, and leaves what it doesn’t know', () => {
    expect(pageText(Buffer.from('<p>H&#8322;O &#x2192; 5 &lt; 6 &amp;lt; &zwnj; &#0;a < b'))).toBe('H₂O → 5 < 6 &lt; &zwnj; a < b')
  })
  it('reads an old character set', () => {
    expect(pageText(Buffer.from('<meta charset="windows-1252"><p>Caf\xe9</p>', 'latin1'))).toBe('Café')
  })
})
