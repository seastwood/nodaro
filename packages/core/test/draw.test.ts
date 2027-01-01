import { describe, expect, it } from 'vitest'
import { drawnAs } from '../src'
import { diagramUrl, drawDiagram, formulaHtml } from '../src/draw'

describe('code blocks that are drawn', () => {
  it('are told by their language', () => {
    expect(drawnAs('math')).toBe('math')
    expect(drawnAs('Mermaid')).toBe('mermaid')
    expect(drawnAs('mermaid theme=dark')).toBe('mermaid')
    for (const l of ['', null, undefined, 'js', 'latex', 'mathematica', 3]) expect(drawnAs(l)).toBeNull()
  })

  it('formulas: with KaTeX’s letters, or as MathML without the LaTeX', () => {
    expect(formulaHtml('\\frac{a}{b}', 'app')).toContain('class="katex')
    const plain = formulaHtml('\\frac{a}{b}', 'plain')
    expect(plain).toContain('<mfrac>')
    expect(plain).not.toMatch(/annotation|katex-html|\\frac/)
  })

  it('a formula that can’t be read says why, in words', () => {
    expect(() => formulaHtml('\\frac{a', 'app')).toThrow(/^(?!KaTeX).+/)
    expect(() => formulaHtml('x'.repeat(20_000), 'app')).toThrow('too long')
  })

  it('formulas from elsewhere can’t link, fetch or add HTML', () => {
    for (const t of ['\\href{javascript:alert(1)}{x}', '\\includegraphics{https://evil.example/a.png}', '\\htmlStyle{background:url(https://evil.example)}{x}'])
      for (const as of ['app', 'plain'] as const) {
        let html = ''
        try {
          html = formulaHtml(t, as)
        } catch {
          /* refused: fine */
        }
        expect(html).not.toMatch(/<a\b|<img|href=|style="[^"]*url\(/)
      }
    expect(formulaHtml('\\text{<script>alert(1)</script>}', 'plain')).not.toContain('<script')
  })

  it('a short formula can’t grow into a huge one', () => {
    for (const d of ['\\def\\a', '\\gdef\\a', '\\edef\\a', '\\xdef\\a', '\\global\\def\\a', '\\newcommand{\\a}', '\\renewcommand{\\a}', '\\providecommand{\\a}', '\\let\\b=x\\def\\a'])
      expect(() => formulaHtml(`${d}{${'x'.repeat(300)}}${'\\a'.repeat(100)}`, 'plain'), d).toThrow('Commands of your own')
    expect(formulaHtml('\\left( x \\right) \\leq 1', 'plain')).toContain('≤')
  })

  it('diagrams: a picture with its own size, light or dark', async () => {
    const d = await drawDiagram('flowchart LR\n  A[Start] -->|yes| B{Sure?}')
    expect(d.svg).toMatch(new RegExp(`^<svg width="${d.width}" height="${d.height}"`))
    expect(d.svg).toContain('Start')
    expect(d.svg).not.toContain('var(--')
    expect((await drawDiagram('flowchart LR\n  A[Start] -->|yes| B{Sure?}', true)).svg).not.toBe(d.svg)
    expect(diagramUrl(d)).toMatch(/^data:image\/svg\+xml[^"<>]+$/)
  })

  it.each(['sequenceDiagram\n  A->>B: Hi', 'pie\n  "a" : 2\n  "b" : 1', 'mindmap\n  root((Ideas))\n    One', 'stateDiagram-v2\n  [*] --> Still', 'erDiagram\n  A ||--o{ B : has', 'gantt\n  dateFormat YYYY-MM-DD\n  section S\n  One :a1, 2027-01-01, 3d', 'classDiagram\n  A <|-- B'])('%s', async (text) => {
    expect((await drawDiagram(text)).svg).toContain('</svg>')
  })

  it('a diagram can’t bring scripts or HTML', async () => {
    const d = await drawDiagram('%%{init: {"securityLevel": "loose"}}%%\nflowchart LR\n  A["<img src=x onerror=alert(1)><script>alert(1)</script>"] --> B\n  click B href "javascript:alert(1)"')
    expect(d.svg).not.toMatch(/<script|<img|<foreignObject|javascript:/)
  })

  it('says what’s wrong with a diagram', async () => {
    await expect(drawDiagram('hello there')).rejects.toThrow('The first line says what kind')
    await expect(drawDiagram('flowchart LR\n  A --')).rejects.toThrow(/^line 2/)
  })
})
