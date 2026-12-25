// Design tokens (theme.css): every theme defines the same full set, and the styles (styles/*.css) use them.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const read = (f: string) => readFileSync(join(__dirname, f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
const theme = read('theme.css')
// every file styles/index.css imports, in its order; and no file left out of it
const order = [...read('styles/index.css').matchAll(/@import '\.\/([\w-]+\.css)'/g)].map((m) => m[1])
const styles = order.map((f) => read(join('styles', f))).join('\n')

const THEMES = {
  Light: ':root',
  'Recon Dark': ":root[data-theme='dark']",
  'Nodaro Dark': ":root[data-theme='dark'][data-palette='nodaro']",
}

/** the custom properties a block (matched by its exact selector) defines; the last such block wins */
function tokens(selector: string): string[] {
  const blocks = [...theme.matchAll(/([^{}]+)\{([^}]*)\}/g)].filter((m) => m[1].trim() === selector)
  // Light's selector is plain :root, which also holds the shared shape/spacing tokens: use its colour block
  const body = blocks.at(-1)?.[2] ?? ''
  return [...body.matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1]).sort()
}

const defined = new Set([...theme.matchAll(/(--[\w-]+)\s*:/g), ...styles.matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1]))

describe('design tokens', () => {
  it('styles/index.css imports every style file', () => {
    const files = readdirSync(join(__dirname, 'styles')).filter((f) => f.endsWith('.css') && f !== 'index.css')
    expect([...order].sort()).toEqual(files.sort())
  })

  it('every theme defines the same tokens', () => {
    const light = tokens(THEMES.Light)
    expect(light.length).toBeGreaterThan(40)
    for (const [name, sel] of Object.entries(THEMES)) {
      const t = tokens(sel)
      const missing = light.filter((k) => !t.includes(k))
      const extra = t.filter((k) => !light.includes(k))
      expect({ theme: name, missing, extra }).toEqual({ theme: name, missing: [], extra: [] })
    }
  })

  it('the styles only uses tokens that exist (or that the app sets at run time)', () => {
    const setByApp = ['--app-height', '--app-top', '--place-x', '--place-ease', '--state', '--ws-dock-w', '--ws-dock-h', '--ws-side-h', '--cook-row', '--ink', '--note-max-w', '--note-text-scale', '--note-title-color', '--grad-a', '--grad-b']
    const used = new Set([...styles.matchAll(/var\((--[\w-]+)/g)].map((m) => m[1]))
    const unknown = [...used].filter((v) => !defined.has(v) && !setByApp.includes(v))
    expect(unknown).toEqual([])
  })

  it('the styles have no theme blocks of its own', () => {
    expect(styles).not.toMatch(/:root\[data-theme='dark'\]\s*\{/)
    expect(styles).not.toMatch(/:root:not\(\[data-theme\]\)/)
  })

  it("hard-coded colours in the styles don't come back", () => {
    // what's left is the same in every theme (black behind photos, glass highlights, speaker and
    // diff colours). Lower this when you move more into theme.css; don't raise it – add a token.
    const literals = styles.match(/#[0-9a-fA-F]{3,8}\b|rgba?\(/g) ?? []
    expect(literals.length).toBeLessThanOrEqual(125)
  })
})
