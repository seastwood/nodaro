import katex from 'katex'
import type { Mermaid } from 'mermaid'

/**
 * Drawing formulas (KaTeX) and diagrams (Mermaid) from text, in the app and on the server
 * =======================================================================================
 *
 * Import this file with `import()` only ('@nodaro/core/draw'; it's not in the package's index): the
 * libraries are big, and most notes need neither. Diagrams load theirs when the first one is drawn.
 *
 * The text can come from an imported page or a package, so neither is trusted: KaTeX gets no links,
 * pictures or own HTML, Mermaid is in its strict mode, and a diagram must be shown as a picture
 * (`diagramUrl` in an <img>), where nothing in it can run or be fetched.
 *
 * Both throw an Error with a message for the person who wrote the text.
 */

/** longer than any formula someone writes: the time it takes grows faster than its length */
const MAX_FORMULA = 3000
/** commands of your own: a few of them make a short text into a huge formula, which would hold up the app or the server */
const DEFINES = /\\(?:[gex]?def|let|futurelet|global|long|(?:re|provide)?(?:new)?command)(?![a-zA-Z])/

/** `app`: with KaTeX's own letters, which needs its stylesheet. `plain`: MathML, which browsers and readers draw themselves. */
export function formulaHtml(text: string, as: 'app' | 'plain'): string {
  if (text.length > MAX_FORMULA) throw new Error('This formula is too long to draw.')
  if (DEFINES.test(text)) throw new Error('Commands of your own (\\def, \\newcommand) don’t work here.')
  let html: string
  try {
    html = katex.renderToString(text, { displayMode: true, throwOnError: true, trust: false, strict: 'ignore', maxSize: 50, maxExpand: 1000, output: as === 'app' ? 'htmlAndMathml' : 'mathml' })
  } catch (e) {
    throw new Error(String((e as Error).message).replace(/^KaTeX parse error:\s*/, '').slice(0, 300))
  }
  // (some e-readers would show the LaTeX kept beside the formula as text)
  return as === 'app' ? html : html.replace(/<annotation\b[\s\S]*?<\/annotation>/g, '')
}

export interface Diagram {
  svg: string
  width: number
  height: number
}

let loading: Promise<Mermaid> | null = null
const load = () =>
  (loading ??= import('mermaid').then(
    (m) => {
      const own = m.createMermaid()
      own.initialize({
        startOnLoad: false,
        securityLevel: 'strict',
        // the same picture on every device; plain colours, which also show in older browsers and when it's made into a PNG
        deterministic: true,
        output: { cssVariables: false, dataAst: false },
      })
      return own
    },
    (e) => {
      loading = null
      throw e
    },
  ))

/** The libraries couldn't be loaded (offline, before they were kept on this device): worth trying again. */
export class NotLoaded extends Error {}

export async function drawDiagram(text: string, dark = false): Promise<Diagram> {
  const mermaid = await load().catch(() => {
    throw new NotLoaded('Diagrams couldn’t be loaded. Check your connection.')
  })
  try {
    const { svg, width, height } = await mermaid.render('diagram', text, { config: { theme: dark ? 'dark' : 'default' } })
    const [w, h] = [Math.max(1, Math.ceil(width)), Math.max(1, Math.ceil(height))]
    // (in an <img> "100%" says nothing: its real size, and nothing that keeps it from being drawn bigger)
    return { svg: svg.replace(/^<svg\b[^>]*>/, (tag) => tag.replace(/\swidth="[^"]*"/, '').replace(/\sheight="[^"]*"/, '').replace(/max-width:[^;"]*;?/, '').replace('<svg', `<svg width="${w}" height="${h}"`)), width: w, height: h }
  } catch (e) {
    const { code, message } = e as { code?: string; message?: string }
    if (code === 'UNSUPPORTED_DIAGRAM') throw new Error('The first line says what kind of diagram it is, like “flowchart TD”, “sequenceDiagram” or “mindmap”.')
    if (code === 'LIMIT') throw new Error('This diagram is too big to draw.')
    throw new Error(String(message ?? e).split('\n')[0].replace(/^Error at /, '').slice(0, 300))
  }
}

/** A diagram as an address for an <img>. */
export const diagramUrl = (d: Diagram) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(d.svg)}`
