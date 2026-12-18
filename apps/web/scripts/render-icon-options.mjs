// Renders the SVGs in apps/web/icon-options (or the folder given as the first argument) into sheet.png there, in rows (previews only).
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
const web = join(dirname(fileURLToPath(import.meta.url)), '..'), dir = process.argv[2] ? join(process.cwd(), process.argv[2]) : join(web, 'icon-options')
const { Resvg } = createRequire(join(web, '../server/package.json'))('@resvg/resvg-js')
const files = readdirSync(dir).filter(f => f.endsWith('.svg')).sort()
const S = Number(process.env.S || 260), G = Math.round(S / 6.5), COLS = Number(process.env.COLS || 6), RH = S + G + Math.round(S * 0.46), FS = Math.round(S / 11), SM = Math.round(S / 4.6)
const W = Math.min(files.length, COLS) * (S + G) + G, H = Math.ceil(files.length / COLS) * RH + G
let body = `<rect width="${W}" height="${H}" fill="#f4efe4"/>`
files.forEach((f, i) => {
  const inner = readFileSync(join(dir, f), 'utf8').replace(/^[\s\S]*?<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '').replace(/id="(\w+)"/g, `id="$1${i}"`).replace(/url\(#(\w+)\)/g, `url(#$1${i})`)
  const x = G + (i % COLS) * (S + G), y = G + Math.floor(i / COLS) * RH
  body += `<clipPath id="r${i}"><rect width="1024" height="1024" rx="230"/></clipPath><g transform="translate(${x} ${y}) scale(${S / 1024})"><g clip-path="url(#r${i})">${inner}</g></g>`
  body += `<g transform="translate(${x + S - SM} ${y + S + SM * 0.4}) scale(${SM / 1024})"><g clip-path="url(#r${i})">${inner}</g></g>`
  body += `<text x="${x}" y="${y + S + FS * 2.2}" font-family="sans-serif" font-size="${FS}" fill="#3a2f20">${f.replace('.svg', '')}</text>`
})
const sheet = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">${body}</svg>`
const png = new Resvg(sheet, { font: { loadSystemFonts: true } }).render().asPng()
writeFileSync(join(dir, 'sheet.png'), png)
