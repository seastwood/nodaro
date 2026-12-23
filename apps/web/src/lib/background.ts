/** Settings › General › Background colour: one colour, made into the app's surfaces for light and for dark. */
import { fromHsl, hex, parseColor, readableOn, toHsl } from './contrast'

export const BACKGROUND_VARS = ['--bg', '--panel', '--paper', '--line', '--muted']

/**
 * The surfaces for a background colour of your own. It keeps its hue, but is never darker than a
 * pale tint in light mode nor lighter than a deep shade in dark, so the themes' text stays readable.
 * Plain hex values: ink's contrast check (contrast.ts) reads them back from the page.
 */
export function backgroundVars(color: string, dark: boolean, muted: string): Record<string, string> {
  const c = /^#[0-9a-f]{6}$/i.test(color) ? parseColor(color) : null
  if (!c) return {}
  const [h, s0, l0] = toHsl(c.rgb)
  const s = Math.min(s0, dark ? 0.5 : 0.8)
  const l = dark ? Math.min(l0, 0.16) : Math.max(l0, 0.92)
  const at = (v: number) => fromHsl(h, s, Math.max(0, Math.min(1, v)))
  const panel = at(dark ? l + 0.03 : l - 0.03)
  return {
    '--bg': hex(at(l)),
    '--panel': hex(panel),
    '--paper': hex(at(dark ? l - 0.03 : l + (1 - l) * 0.7)),
    '--line': hex(at(dark ? l + 0.1 : l - 0.09)),
    '--muted': readableOn(muted, panel, 4.5),
  }
}
