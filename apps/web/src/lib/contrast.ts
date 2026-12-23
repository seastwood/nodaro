/**
 * Colour contrast: keeps ink and text readable whatever the background is.
 *
 * Only for showing things: the colours saved in a note are never changed, so
 * handwriting done in dark mode (white ink) shows dark in light mode and
 * comes back white in dark mode.
 */

export type RGB = [number, number, number]

let probe: CanvasRenderingContext2D | null = null

/** Any CSS colour (hex, rgb(), a name) as 0–255 RGB and its alpha; null if it can't be read. */
export function parseColor(css: string): { rgb: RGB; a: number } | null {
  const s = css.trim().toLowerCase()
  let m = /^#([0-9a-f]{3,8})$/.exec(s)
  if (m) {
    let h = m[1]
    if (h.length === 3 || h.length === 4) h = [...h].map((c) => c + c).join('')
    if (h.length !== 6 && h.length !== 8) return null
    const n = (i: number) => parseInt(h.slice(i, i + 2), 16)
    return { rgb: [n(0), n(2), n(4)], a: h.length === 8 ? n(6) / 255 : 1 }
  }
  m = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+%?))?\s*\)$/.exec(s)
  if (m) {
    const a = m[4] === undefined ? 1 : m[4].endsWith('%') ? parseFloat(m[4]) / 100 : parseFloat(m[4])
    return { rgb: [+m[1], +m[2], +m[3]], a }
  }
  // names and other forms: let the browser read it
  if (typeof document === 'undefined') return null
  probe ??= document.createElement('canvas').getContext('2d')
  if (!probe) return null
  probe.fillStyle = '#010203'
  probe.fillStyle = s
  const out = String(probe.fillStyle)
  if (out === '#010203' && s !== '#010203') return null
  return out === s ? null : parseColor(out)
}

const channel = (v: number) => {
  const c = v / 255
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
}

/** WCAG relative luminance, 0 (black) to 1 (white). */
export const luminance = ([r, g, b]: RGB) => 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b)

/** WCAG contrast ratio between two colours, 1 to 21. */
export function contrast(a: RGB, b: RGB) {
  const la = luminance(a)
  const lb = luminance(b)
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05)
}

export function toHsl([r, g, b]: RGB): [number, number, number] {
  r /= 255
  g /= 255
  b /= 255
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const l = (max + min) / 2
  if (max === min) return [0, 0, l]
  const d = max - min
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4
  return [h / 6, s, l]
}

export function fromHsl(h: number, s: number, l: number): RGB {
  if (s === 0) return [l * 255, l * 255, l * 255].map(Math.round) as RGB
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s
  const p = 2 * l - q
  const f = (t: number) => {
    if (t < 0) t += 1
    if (t > 1) t -= 1
    if (t < 1 / 6) return p + (q - p) * 6 * t
    if (t < 1 / 2) return q
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6
    return p
  }
  return [f(h + 1 / 3), f(h), f(h - 1 / 3)].map((v) => Math.round(v * 255)) as RGB
}

export const hex = (c: RGB) => '#' + c.map((v) => Math.max(0, Math.min(255, v)).toString(16).padStart(2, '0')).join('')

const cache = new Map<string, string>()

/**
 * The colour to show `color` in on `bg` so it stands out by at least `min`
 * (WCAG ratio; 3 suits ink and large text, 4.5 body text). Colours that
 * already do are returned as they are. Greys and black/white swap lightness,
 * like Apple Notes (black ink shows white in dark mode, white ink dark in
 * light mode); other colours keep their hue and get lighter or darker.
 */
export function readableOn(color: string, bg: RGB, min = 3): string {
  const key = `${color}|${bg.join(',')}|${min}`
  const hit = cache.get(key)
  if (hit) return hit
  const out = adjust(color, bg, min)
  if (cache.size > 2000) cache.clear()
  cache.set(key, out)
  return out
}

function adjust(color: string, bg: RGB, min: number): string {
  const parsed = parseColor(color)
  if (!parsed) return color
  const { rgb } = parsed
  if (contrast(rgb, bg) >= min) return color
  const darkBg = luminance(bg) < 0.18
  const [h, s, l] = toHsl(rgb)
  // grey ink: mirror its lightness, so a dark grey stays a little softer than black
  if (s < 0.12) {
    const mirrored = fromHsl(h, s, 1 - l)
    if (contrast(mirrored, bg) >= min) return withAlpha(mirrored, parsed.a)
  }
  // move the lightness away from the background until it's readable
  let best = rgb
  for (let i = 1; i <= 20; i++) {
    const nl = darkBg ? l + ((1 - l) * i) / 20 : l - (l * i) / 20
    best = fromHsl(h, s, nl)
    if (contrast(best, bg) >= min) break
  }
  return withAlpha(best, parsed.a)
}

const withAlpha = (c: RGB, a: number) =>
  a >= 1 ? hex(c) : `rgba(${c[0]}, ${c[1]}, ${c[2]}, ${Math.round(a * 1000) / 1000})`

/**
 * The colour actually behind an element: the first ancestor with a
 * background that isn't see-through, or the page's paper colour.
 */
export function backgroundBehind(el: Element | null): RGB {
  for (let e = el; e; e = e.parentElement) {
    const p = parseColor(getComputedStyle(e).backgroundColor)
    if (p && p.a > 0.5) return p.rgb
  }
  const root = getComputedStyle(document.documentElement)
  return (parseColor(root.getPropertyValue('--paper')) ?? parseColor(root.getPropertyValue('--bg')))?.rgb ?? [255, 255, 255]
}
