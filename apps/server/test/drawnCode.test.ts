import { describe, expect, it } from 'vitest'
import * as Y from 'yjs'
import { getContent } from '@nodaro/core'
import { drawnCode } from '../src/drawnCode'
import { sharePage } from '../src/shares'

const noteWith = (blocks: [string | null, string][]) => {
  const doc = new Y.Doc()
  getContent(doc).push(
    blocks.map(([language, t]) => {
      const el = new Y.XmlElement('codeBlock')
      if (language) el.setAttribute('language', language)
      el.push([new Y.XmlText(t)])
      return el
    }),
  )
  return doc
}
const page = async (doc: Y.Doc) => sharePage('/s/x', 'T', doc, 0, { drawn: await drawnCode(doc) }).split('<div class="note">')[1]

describe('formulas and diagrams on a shared page', () => {
  it('are drawn, without scripts', async () => {
    const html = await page(noteWith([['math', '\\frac{a}{b}'], ['mermaid', 'flowchart LR\n  A["<script>x</script>"] --> B']]))
    expect(html).toContain('<mfrac>')
    expect(html).toMatch(/<figure class="diagram"><img src="data:image\/svg\+xml[^"]+" width="\d+"/)
    expect(html).not.toMatch(/<pre>|<script/)
  })

  it('what can’t be drawn shows its text, whole', async () => {
    const html = await page(noteWith([['math', '\\frac{a'], ['mermaid', 'nothing <--> here'], ['js', 'if (a<b && c>d) x()'], [null, '<b>plain</b>']]))
    expect(html).toContain('<pre><code>\\frac{a</code></pre>')
    expect(html).toContain('nothing &lt;--&gt; here')
    expect(html).toContain('if (a&lt;b &amp;&amp; c&gt;d) x()')
    expect(html).toContain('&lt;b&gt;plain&lt;/b&gt;')
  })
})
