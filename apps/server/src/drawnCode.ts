import * as Y from 'yjs'
import { drawnAs, getContent } from '@nodaro/core'

/**
 * A note's formulas and diagrams for its shared page
 * ==================================================
 *
 * The page allows no scripts, so they're drawn here: a formula as MathML, which the browser draws
 * itself, a diagram as a picture in the page (nothing in it can run). What can't be drawn isn't in
 * the result, and the page shows its text.
 */

/** what was drawn for the last pages, by kind and text; null: it can't be */
const made = new Map<string, string | null>()
const KEEP = 300
const KEEP_LETTERS = 8_000_000
let kept = 0
/** on one page: a stranger's tap shouldn't keep the server busy for long */
const MOST = 60
const MOST_MS = 2000

/** A code block's text, as it's written. */
export const codeText = (el: Y.XmlElement): string =>
  el
    .toArray()
    .flatMap((c) => (c instanceof Y.XmlText ? (c.toDelta() as { insert: unknown }[]).map((op) => (typeof op.insert === 'string' ? op.insert : '')) : []))
    .join('')

export const drawnKey = (el: Y.XmlElement) => `${drawnAs(el.getAttribute('language'))} ${codeText(el)}`

async function drawOne(key: string, kind: 'math' | 'mermaid', text: string): Promise<string | null> {
  const { diagramUrl, drawDiagram, formulaHtml } = await import('@nodaro/core/draw')
  let html: string | null = null
  try {
    if (kind === 'math') html = `<div class="formula">${formulaHtml(text, 'plain')}</div>`
    else {
      const d = await drawDiagram(text)
      html = `<figure class="diagram"><img src="${diagramUrl(d).replace(/&/g, '&amp;').replace(/"/g, '&quot;')}" width="${d.width}" height="${d.height}" alt="Diagram"></figure>`
    }
  } catch {
    /* its text is shown */
  }
  // (two people opening the page at once may both draw it)
  if (made.has(key)) return html
  made.set(key, html)
  kept += key.length + (html?.length ?? 0)
  while (made.size > KEEP || kept > KEEP_LETTERS) {
    const [oldest, was] = made.entries().next().value!
    made.delete(oldest)
    kept -= oldest.length + (was?.length ?? 0)
  }
  return html
}

/** Every formula and diagram in the note that can be drawn, as HTML by `drawnKey`. */
export async function drawnCode(doc: Y.Doc): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  const blocks: Y.XmlElement[] = []
  const walk = (el: Y.XmlElement | Y.XmlFragment) => {
    for (const c of el.toArray()) {
      if (!(c instanceof Y.XmlElement)) continue
      if (c.nodeName !== 'codeBlock') walk(c)
      else if (drawnAs(c.getAttribute('language'))) blocks.push(c)
    }
  }
  walk(getContent(doc))
  let spent = 0
  for (const el of blocks.slice(0, MOST)) {
    const text = codeText(el)
    if (!text.trim()) continue
    const key = drawnKey(el)
    let html = made.get(key) ?? null
    // (out of time: the rest shows its text, and is drawn the next time the page is opened)
    if (!made.has(key) && spent < MOST_MS) {
      const from = performance.now()
      html = await drawOne(key, drawnAs(el.getAttribute('language'))!, text)
      spent += performance.now() - from
      // the server's other work goes first
      await new Promise((r) => setImmediate(r))
    }
    if (html) out.set(key, html)
  }
  return out
}
