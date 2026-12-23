// Renders the app icon PNGs (web + iOS AppIcon and Splash) from apps/web/icon-source.svg.
// Run from the repo root: node apps/web/scripts/render-icons.mjs
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import { deflateSync } from 'node:zlib'

const web = join(dirname(fileURLToPath(import.meta.url)), '..')
const { Resvg } = createRequire(join(web, '../server/package.json'))('@resvg/resvg-js')
const src = readFileSync(join(web, 'icon-source.svg'), 'utf8')
const inner = src.replace(/^[\s\S]*?<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '')
const at = inner.indexOf('<g id="art">')
const back = inner.slice(0, at), art = inner.slice(at) // the background (with <defs>), then the art on it

// opts: rounded – clip to the rounded square; scale – size of the whole icon on the canvas (splash);
// artScale – shrink only the art, keeping the background full bleed (maskable); bg – canvas colour
function svg({ rounded = false, scale = 1, artScale = 1, canvas = 1024, bg = null } = {}) {
  const s = (canvas / 1024) * scale, off = (canvas - 1024 * s) / 2
  const clip = rounded ? `<clipPath id="r"><rect width="1024" height="1024" rx="230"/></clipPath>` : ''
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${canvas} ${canvas}">${clip}` +
    (bg ? `<rect width="${canvas}" height="${canvas}" fill="${bg}"/>` : '') +
    `<g transform="translate(${off} ${off}) scale(${s})"><g${rounded ? ' clip-path="url(#r)"' : ''}>${back}` +
    `<g transform="translate(512 512) scale(${artScale}) translate(-512 -512)">${art}</g></g></g></svg>`
}
// An RGB PNG with no alpha channel: Apple rejects app icons that have one.
function opaquePng(rgba, w, h) {
  const raw = Buffer.alloc((w * 3 + 1) * h)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4, o = y * (w * 3 + 1) + 1 + x * 3
    raw[o] = rgba[i]; raw[o + 1] = rgba[i + 1]; raw[o + 2] = rgba[i + 2]
  }
  const crcTable = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0 })
  const crc = (b) => { let c = ~0; for (const x of b) c = crcTable[(c ^ x) & 255] ^ (c >>> 8); return (~c) >>> 0 }
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length)
    const td = Buffer.concat([Buffer.from(type), data]), c = Buffer.alloc(4); c.writeUInt32BE(crc(td))
    return Buffer.concat([len, td, c])
  }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))])
}
function png(file, size, opts) {
  const canvas = opts?.canvas ?? 1024
  const img = new Resvg(svg(opts), { fitTo: { mode: 'width', value: size } }).render()
  const out = opts?.rounded && !opts?.bg ? img.asPng() : opaquePng(img.pixels, img.width, img.height)
  writeFileSync(join(web, file), out)
  console.log(file, size, canvas === 1024 ? '' : '(splash)')
}

const ios = 'ios/App/App/Assets.xcassets'
png('public/icon-1024.png', 1024)
png(`${ios}/AppIcon.appiconset/AppIcon-512@2x.png`, 1024) // iOS rounds the corners itself and wants no alpha
png('public/icon-512.png', 512, { artScale: 0.8 }) // maskable: full bleed, the art kept inside the 80% safe circle
png('public/icon-180.png', 180) // apple-touch-icon: iOS rounds it
// macOS (Safari's Add to Dock) puts the icon inside its own rounded tile with a margin, so the art
// would look small there: index.html points Macs at this one, with the art scaled up to fill the tile.
png('public/icon-mac-1024.png', 1024, { artScale: 1.3 })
png('public/icon-rounded-512.png', 512, { rounded: true })
png('public/icon-rounded-192.png', 192, { rounded: true })
png('public/favicon-64.png', 64, { rounded: true })
for (const f of ['splash-2732x2732.png', 'splash-2732x2732-1.png', 'splash-2732x2732-2.png'])
  png(`${ios}/Splash.imageset/${f}`, 2732, { rounded: true, canvas: 2732, scale: 560 / 2732, bg: '#f7f5ef' })
