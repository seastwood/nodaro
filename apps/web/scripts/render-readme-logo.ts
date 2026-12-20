// Writes the README's logo (docs/brand/logo-dark.svg and logo-light.svg) from the app's wordmark:
// "Nodar" with the gold node ring as the last "o", as the app shows it before it gathers.
// Run: npx tsx apps/web/scripts/render-readme-logo.ts
import { writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { WORDMARK_LETTERS as LETTERS, WORDMARK_RING as RING, WORDMARK_SIZE as SIZE, WORDMARK_WIDTH } from '../src/components/wordmarkData'

const r2 = (n: number) => Math.round(n * 100) / 100
const OUTER = RING.R + RING.stem / 2
const top = -SIZE * 0.76
const bottom = RING.cy + RING.R + RING.stem * 0.85
const pad = 4

function svg(text: string, bg: string) {
  const nodes = [[0, -RING.R], [RING.R, 0], [0, RING.R], [-RING.R, 0]]
    .map(([x, y]) => `<circle cx="${r2(RING.cx + x)}" cy="${r2(RING.cy + y)}" r="${r2(RING.stem * 0.68)}"/>`)
    .join('')
  const letters = LETTERS.map((l) => `<path transform="translate(${l.x} 0)" d="${l.d}"/>`).join('')
  const w = Math.max(WORDMARK_WIDTH, RING.cx + OUTER) + pad * 2
  const h = bottom - top + pad * 2
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${-pad} ${r2(top - pad)} ${r2(w)} ${r2(h)}" width="${r2(w * 0.9)}" height="${r2(h * 0.9)}" role="img" aria-label="Nodaro"><title>Nodaro</title>
<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#efd595"/><stop offset="1" stop-color="#c3954a"/></linearGradient></defs>
<g fill="${text}">${letters}</g>
<circle cx="${RING.cx}" cy="${RING.cy}" r="${RING.R}" fill="none" stroke="url(#g)" stroke-width="${RING.stem}"/>
<g fill="url(#g)" stroke="${bg}" stroke-width="${r2(RING.stem * 0.34)}">${nodes}</g>
</svg>
`
}

const out = (name: string) => fileURLToPath(new URL(`../../../docs/brand/${name}`, import.meta.url))
// GitHub's page colours: dark #0d1117, light #ffffff
writeFileSync(out('logo-dark.svg'), svg('#f0f0f2', '#0d1117'))
writeFileSync(out('logo-light.svg'), svg('#1f2328', '#ffffff'))
