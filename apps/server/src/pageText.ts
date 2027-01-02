import { decodeHtml } from './webImport'

const LINE = /^<\/?(?:p|div|h[1-6]|li|tr|br|title|section|article|header|footer|nav|main|button|option|blockquote|pre|ul|ol|table|dt|dd)\b/i

/** the ones pages use most; any other stays as it's written */
const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', shy: '', hellip: '…', ndash: '–', mdash: '—', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', laquo: '«', raquo: '»', middot: '·', bull: '•', copy: '©', reg: '®', trade: '™', deg: '°', times: '×', divide: '÷', plusmn: '±', micro: 'µ', euro: '€', pound: '£', larr: '←', rarr: '→' }
const char = (n: number) => (n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : '')

/**
 * The words a web page's file shows, without its code: for search, AI and the note's preview. By its tags only, never
 * built as a page: a stranger's file (a package) could be made to take minutes of that, and the whole server would wait.
 */
export function pageText(data: Buffer): string {
  // (code and drawings first: a game can be megabytes of them)
  return decodeHtml(data, '')
    .replace(/<(script|style|svg|template|noscript)\b[\s\S]*?(?:<\/\1\s*>|$)/gi, ' ')
    .replace(/<!--[\s\S]*?(?:-->|$)/g, ' ')
    .slice(0, 2_000_000)
    .replace(/<[a-z!/?][^<>]*>/gi, (tag) => (LINE.test(tag) ? '\n' : ''))
    .replace(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|([a-z]{2,8}));/gi, (all, dec, hex, name) => (name ? (NAMED[name] ?? all) : char(dec ? Number(dec) : parseInt(hex, 16))))
    .split('\n')
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join('\n')
}
