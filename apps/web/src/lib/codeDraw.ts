import { drawnAs, type DrawnKind } from '@nodaro/core'
import type * as Draw from '@nodaro/core/draw'
import type { Colored, Painter } from './codeColors'

/**
 * What a code block shows: its formula, its diagram, or its code in colours
 * =========================================================================
 *
 * Small, and in the code every start loads: KaTeX, Mermaid and the languages come when a note first
 * needs them (they're among the app's files, so also offline). What was drawn is remembered while the
 * app is open, so a block shows at once the next time.
 */
export type Drawn = { html: string } | { url: string; width: number; height: number } | { error: string }

/** the newest `max` */
class Recent<T> {
  private map = new Map<string, T>()
  constructor(private max: number) {}
  get(k: string) {
    const v = this.map.get(k)
    if (v !== undefined) (this.map.delete(k), this.map.set(k, v))
    return v
  }
  set(k: string, v: T) {
    this.map.delete(k)
    this.map.set(k, v)
    if (this.map.size > this.max) this.map.delete(this.map.keys().next().value!)
  }
}

const drawn = new Recent<Drawn>(200)
const drawing = new Map<string, Promise<Drawn>>()
const keyOf = (kind: DrawnKind, text: string, dark: boolean) => `${kind === 'math' ? '' : dark ? 'dark' : 'light'} ${kind} ${text}`

let tools: typeof Draw | null = null
const loadTools = async () => {
  if (!tools) [tools] = await Promise.all([import('@nodaro/core/draw'), import('katex/dist/katex.min.css')])
  return tools
}
const formula = (t: typeof Draw, text: string): Drawn => {
  try {
    return { html: t.formulaHtml(text, 'app') }
  } catch (e) {
    return { error: (e as Error).message }
  }
}

/** The app is dark now: so are its diagrams. */
export const isDark = () => document.documentElement.dataset.theme === 'dark'

/** What this text was drawn as, when that's known already (a formula is drawn at once, when KaTeX is there). */
export function drawnNow(kind: DrawnKind, text: string, dark: boolean): Drawn | null {
  const key = keyOf(kind, text, dark)
  const have = drawn.get(key)
  if (have) return have
  if (kind !== 'math' || !tools) return null
  const d = formula(tools, text)
  drawn.set(key, d)
  return d
}

/** Draw it; what's wrong with the text comes back as `error`. */
export function draw(kind: DrawnKind, text: string, dark: boolean): Promise<Drawn> {
  const key = keyOf(kind, text, dark)
  const have = drawnNow(kind, text, dark)
  if (have) return Promise.resolve(have)
  const going = drawing.get(key)
  if (going) return going
  const p = (async (): Promise<Drawn> => {
    let t: typeof Draw
    try {
      t = await loadTools()
    } catch {
      // (not remembered: tried again the next time)
      return { error: 'This couldn’t be loaded. Check your connection.' }
    }
    let d: Drawn
    if (kind === 'math') d = formula(t, text)
    else
      try {
        const made = await t.drawDiagram(text, dark)
        d = { url: t.diagramUrl(made), width: made.width, height: made.height }
      } catch (e) {
        d = { error: (e as Error).message }
        if (e instanceof t.NotLoaded) return d
      }
    drawn.set(key, d)
    return d
  })().finally(() => drawing.delete(key))
  drawing.set(key, p)
  return p
}

// ---------------------------------------------------------------------------
// Colours

/** null: a language that isn't known */
const painters = new Map<string, Painter | null>()
const painted = new Recent<Colored[]>(200)
const nameOf = (language: unknown) => (typeof language === 'string' && !drawnAs(language) ? language.trim().split(/[\s{,]/)[0].toLowerCase() : '')

/** The colours of this code; null: its language has to be loaded first (`loadColors`). */
export function colorsNow(language: unknown, text: string): Colored[] | null {
  const name = nameOf(language)
  if (!name) return []
  const paint = painters.get(name)
  if (paint === undefined) return null
  if (!paint) return []
  const key = `${name} ${text}`
  let c = painted.get(key)
  if (!c) {
    try {
      c = paint(text)
    } catch {
      c = []
    }
    painted.set(key, c)
  }
  return c
}

export async function loadColors(language: unknown): Promise<void> {
  const name = nameOf(language)
  if (!name || painters.has(name)) return
  try {
    painters.set(name, await (await import('./codeColors')).painterFor(name))
  } catch {
    /* offline, before it was kept on this device: plain, and tried again the next time */
  }
}

// ---------------------------------------------------------------------------
// As HTML, outside the editor (lib/printNote.ts)

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/**
 * A code block for a page. `screen`: in the app itself. `paper`: a page on its own, so without the
 * app's styles, and always light. `book`: for an e-reader; the diagram waits in `data-diagram` for
 * lib/epubExport.ts to make a picture of.
 */
export async function codeHtml(language: unknown, text: string, on: 'screen' | 'paper' | 'book'): Promise<string> {
  const kind = text.trim() ? drawnAs(language) : null
  if (kind === 'math') {
    const t = await loadTools().catch(() => null)
    try {
      if (t) return `<div class="formula">${t.formulaHtml(text, on === 'screen' ? 'app' : 'plain')}</div>`
    } catch {
      /* its text, below */
    }
  }
  if (kind === 'mermaid') {
    const d = await draw(kind, text, on === 'screen' && isDark())
    if ('url' in d) return `<figure class="diagram"><img ${on === 'book' ? 'data-diagram' : 'src'}="${esc(d.url)}" width="${d.width}"${on === 'book' ? '' : ` height="${d.height}"`} alt="Diagram"></figure>`
  }
  if (on !== 'book' && !kind) await loadColors(language)
  let html = ''
  let at = 0
  for (const c of (on !== 'book' && !kind && colorsNow(language, text)) || []) {
    html += `${esc(text.slice(at, c.from))}<span class="${esc(c.cls)}">${esc(text.slice(c.from, c.to))}</span>`
    at = c.to
  }
  return `<pre><code>${html}${esc(text.slice(at))}</code></pre>`
}
