// Generates variants of icon option C (ring of nodes around a note) into icon-options/c-variants/ (previews only).
import { writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'icon-options', 'c-variants')

// palette: bg top/bottom, ring light/dark, paper light/dark, fold, ink, node outline
const P = {
  warm:     { bg: ['#4a3c26', '#2a2217'], ring: ['#f3d58e', '#c9a052'], paper: ['#fbf6e8', '#ece2c8'], fold: '#c9b892', ink: '#4a3c26', edge: '#2f261a' },
  espresso: { bg: ['#3a2a1e', '#1a120c'], ring: ['#f6cf8a', '#d08a3c'], paper: ['#fff7e8', '#f0dfc0'], fold: '#d2b68a', ink: '#3a2a1e', edge: '#1f160f' },
  navy:     { bg: ['#1f3150', '#0f1a2e'], ring: ['#f3d58e', '#c9a052'], paper: ['#fbf6e8', '#ece2c8'], fold: '#c9b892', ink: '#1f3150', edge: '#13203a' },
  forest:   { bg: ['#2c4434', '#16261c'], ring: ['#efd396', '#b8924a'], paper: ['#fbf6e8', '#ece2c8'], fold: '#c9b892', ink: '#2c4434', edge: '#17281d' },
  burgundy: { bg: ['#5a2630', '#2e1218'], ring: ['#f3d58e', '#c9a052'], paper: ['#fbf6e8', '#ece2c8'], fold: '#c9b892', ink: '#5a2630', edge: '#331419' },
  terracotta:{ bg: ['#b8643f', '#7f3b22'], ring: ['#fff1d6', '#f3d2a0'], paper: ['#fffaf0', '#f4e6cc'], fold: '#d9b98e', ink: '#7f3b22', edge: '#8c4428' },
  slate:    { bg: ['#3a4148', '#1d2226'], ring: ['#f2b88a', '#c97a4a'], paper: ['#f8f5ef', '#e6e0d4'], fold: '#bdb4a2', ink: '#3a4148', edge: '#22282d' },
  cream:    { bg: ['#f8efdc', '#e9d9b8'], ring: ['#a87a32', '#7a5520'], paper: ['#ffffff', '#f6efe0'], fold: '#d8c8a4', ink: '#5a4426', edge: '#f1e5ca', paperStroke: '#7a5520' },
  midnight: { bg: ['#1c1c22', '#0a0a0d'], ring: ['#f3d58e', '#c9a052'], paper: ['#fbf6e8', '#ece2c8'], fold: '#c9b892', ink: '#1c1c22', edge: '#101014' },
}

function icon(p, { r = 330, stroke = 26, big = 70, small = 50, note = 1.2, nodeStroke = 16 } = {}) {
  const c = 512, n = (x, y, rr) => `<circle cx="${x}" cy="${y}" r="${rr}"/>`
  const ps = p.paperStroke ? ` stroke="${p.paperStroke}" stroke-width="10"` : ''
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024"><defs>` +
    `<linearGradient id="bg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${p.bg[0]}"/><stop offset="1" stop-color="${p.bg[1]}"/></linearGradient>` +
    `<linearGradient id="gold" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${p.ring[0]}"/><stop offset="1" stop-color="${p.ring[1]}"/></linearGradient>` +
    `<linearGradient id="paper" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${p.paper[0]}"/><stop offset="1" stop-color="${p.paper[1]}"/></linearGradient></defs>` +
    `<rect width="1024" height="1024" fill="url(#bg)"/>\n` +
    `<circle cx="${c}" cy="${c}" r="${r}" fill="none" stroke="url(#gold)" stroke-width="${stroke}"/>\n` +
    `<g fill="url(#gold)" stroke="${p.edge}" stroke-width="${nodeStroke}">${n(c, c - r, big)}${n(c + r, c, small)}${n(c, c + r, small)}${n(c - r, c, small)}</g>\n` +
    `<g transform="translate(512 512) scale(${note}) translate(-512 -512)"><path d="M392 330 h240 v290 l-70 70 h-170 a20 20 0 0 1 -20 -20 v-320 a20 20 0 0 1 20 -20z" fill="url(#paper)"${ps}/><path d="M632 620 h-50 a20 20 0 0 0 -20 20 v50z" fill="${p.fold}"/><g stroke="${p.ink}" stroke-width="26" stroke-linecap="round"><line x1="430" y1="410" x2="594" y2="410"/><line x1="430" y1="476" x2="594" y2="476"/><line x1="430" y1="542" x2="540" y2="542"/></g></g></svg>\n`
}

const ringSizes = {
  'r330 (as C)': { r: 330 },
  'r370': { r: 370, stroke: 28, note: 1.3 },
  'r400': { r: 400, stroke: 30, big: 74, small: 54, note: 1.4 },
  'r420': { r: 420, stroke: 32, big: 66, small: 50, note: 1.5 },
}
for (const [k, o] of Object.entries(ringSizes)) writeFileSync(join(out, `${'abcd'[Object.keys(ringSizes).indexOf(k)]} ${k}.svg`), icon(P.warm, o))
const best = ringSizes.r400
Object.entries(P).forEach(([k, p], i) => writeFileSync(join(out, `${'efghijklmn'[i]} ${k}.svg`), icon(p, best)))
