import { Store, safeLocalGet, safeLocalSet } from '../lib/store'

/** How books look, on this device (a phone wants other sizes than a computer). */
export interface Look {
  page: 'auto' | 'light' | 'sepia' | 'dark'
  font: 'book' | 'serif' | 'sans' | 'round'
  /** text size, % */
  size: number
  spacing: number
  margin: 'narrow' | 'normal' | 'wide'
  justify: boolean
  flow: 'pages' | 'scroll'
  turn: 'slide' | 'flip' | 'none'
  /** text: two columns when there's room, or always one */
  columns: 'auto' | 'one'
  /** comics and laid-out books: pages side by side when there's room, or always one or two */
  pages: 'auto' | 'one' | 'two'
  /** …and what of a page fits the screen: all of it, or its width (then it scrolls) */
  fit: 'page' | 'width'
}
const KEY = 'nodaro.readerLook'
const FIRST: Look = { page: 'auto', font: 'book', size: 100, spacing: 1.5, margin: 'normal', justify: true, flow: 'pages', turn: 'slide', columns: 'auto', pages: 'auto', fit: 'page' }

export const look = new Store<Look>(safeLocalGet<Look>(KEY, FIRST))
export function setLook(patch: Partial<Look>) {
  look.set(patch)
  safeLocalSet(KEY, look.get())
}

export const SIZES = { min: 60, max: 260, step: 10 }
/** the nearest size there is */
export const sizeNear = (size: number) => Math.min(SIZES.max, Math.max(SIZES.min, Math.round(size / SIZES.step) * SIZES.step))
export const resize = (by: 1 | -1) => setLook({ size: sizeNear(look.get().size + by * SIZES.step) })

const FONTS: Record<Exclude<Look['font'], 'book'>, string> = {
  serif: "'Iowan Old Style', Charter, Georgia, 'Times New Roman', serif",
  sans: "-apple-system, 'SF Pro Text', 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif",
  round: "ui-rounded, 'SF Pro Rounded', 'Hiragino Maru Gothic ProN', Quicksand, Nunito, sans-serif",
}
/** the space beside the text (and on a phone), and how wide a column may get (and on an upright screen, which has just one) */
export const MARGINS: Record<Look['margin'], { gap: string; small: string; width: string; upright: string }> = {
  narrow: { gap: '3%', small: '2.5%', width: '820px', upright: '1200px' },
  normal: { gap: '6%', small: '4.5%', width: '680px', upright: '820px' },
  wide: { gap: '13%', small: '9%', width: '560px', upright: '620px' },
}

/** The styles put into each chapter: [before the book's own, after them]. */
export function chapterCss(l: Look, c: { page: string; text: string; link: string; dark: boolean; own: boolean }): [string, string] {
  // (<font size="4">: the old way of naming a size)
  const old = [0.625, 0.8125, 1, 1.125, 1.5, 2, 3].map((rem, i) => `font[size="${i + 1}"] { font-size: ${rem}rem; }`).join(' ')
  const before = `html { font-size: ${(16 * l.size) / 100}px; line-height: ${l.spacing}; } ${old}`
  // (punctuation hangs only when scrolling: a page would cut it off at its edge, in Safari)
  // (and when scrolling, a chapter ends clear of the “Continue” button and the bottom bar)
  const after = `
html { -webkit-text-size-adjust: 100% !important; text-size-adjust: 100% !important; color-scheme: ${c.dark ? 'dark' : 'light'}; font-size: ${(16 * l.size) / 100}px !important; background: ${c.page} !important; color: ${c.text} !important; }
body { background: none !important; color: inherit !important;${l.flow === 'scroll' ? ' padding-block-end: 104px !important;' : ''} }
${c.own ? '' : `body *:not(a):not(a *):not(svg):not(svg *) { color: inherit !important; background-color: transparent !important; border-color: currentColor; }`}
a:any-link { color: ${c.link}; }
p, li, blockquote, dd { line-height: ${l.spacing} !important;${l.flow === 'scroll' ? ' hanging-punctuation: allow-end last;' : ''} widows: 2; orphans: 2; }
${l.justify ? `p, li, blockquote, dd { text-align: justify; -webkit-hyphens: auto; hyphens: auto; }` : `p, li, blockquote, dd { text-align: start !important; -webkit-hyphens: manual; hyphens: manual; }`}
[align="left"] { text-align: left; } [align="right"] { text-align: right; } [align="center"] { text-align: center; }
${l.font === 'book' ? '' : `body, body *:not(pre):not(code):not(pre *):not(code *):not(svg *):not(math *) { font-family: ${FONTS[l.font]} !important; }`}
pre { white-space: pre-wrap !important; }
::selection { background: color-mix(in srgb, ${c.link} 30%, transparent); }`
  return [before, after]
}
