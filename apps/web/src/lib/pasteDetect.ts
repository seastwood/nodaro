/**
 * What pasted text is, for Import's "Auto": web links, a table (CSV or tab-separated, as copied from a spreadsheet),
 * Markdown, formatted text (HTML, as copied from a web page or a document) or plain text – and each turned into
 * Markdown for a note (links aren't: they're imported as web pages).
 */
export type PasteKind = 'links' | 'table' | 'markdown' | 'html' | 'text'

export const PASTE_KINDS: Record<PasteKind, { label: string; becomes: string }> = {
  links: { label: 'Web links', becomes: 'Each page is imported as a note: its text, headings, lists, tables and pictures.' },
  table: { label: 'Table', becomes: 'A note with a table, the first row as its headings.' },
  markdown: { label: 'Markdown', becomes: 'A note with its headings, lists, checklists, links and tables.' },
  html: { label: 'Formatted text', becomes: 'A note that keeps its headings, bold, lists, links and tables.' },
  text: { label: 'Plain text', becomes: 'A note with the text exactly as it is, line by line.' },
}

const URL_LINE = /^(https?:\/\/|www\.)[^\s]+$/i

/** The web links in it, when that's all it is (one per line, or separated by spaces). */
export function linksIn(text: string): string[] {
  const parts = text.split(/\s+/).filter(Boolean)
  return parts.length && parts.every((p) => URL_LINE.test(p)) ? parts.map((p) => (/^https?:\/\//i.test(p) ? p : `https://${p}`)) : []
}

/** Rows of a CSV or tab-separated table (quotes understood), or null when it doesn't look like one. */
export function tableIn(text: string): string[][] | null {
  const lines = text.replace(/\r\n?/g, '\n').trim().split('\n')
  if (lines.length < 2) return null
  for (const sep of ['\t', ',', ';']) {
    const rows = parseDelimited(lines.join('\n'), sep)
    const width = rows[0]?.length ?? 0
    // every row as wide as the first, at least two columns, and not prose with commas in it
    if (width < 2 || !rows.every((r) => r.length === width)) continue
    if (sep !== '\t' && rows.some((r) => r.some((c) => c.length > 120))) continue
    return rows
  }
  return null
}

function parseDelimited(text: string, sep: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') (cell += '"'), i++
      else if (ch === '"') quoted = false
      else cell += ch
    } else if (ch === '"' && cell === '') quoted = true
    else if (ch === sep) row.push(cell.trim()), (cell = '')
    else if (ch === '\n') row.push(cell.trim()), rows.push(row), (row = []), (cell = '')
    else cell += ch
  }
  row.push(cell.trim())
  rows.push(row)
  return rows
}

const MD_SIGNS = [/^#{1,6}\s+\S/m, /^\s*[-*+]\s+\[[ xX]\]\s/m, /^\s*([-*+]|\d+[.)])\s+\S/m, /^>\s/m, /^```/m, /^\|.+\|\s*$/m, /\*\*[^*\n]+\*\*/, /\[[^\]\n]+\]\([^)\s]+\)/]

/** How many kinds of Markdown it uses (headings, lists, quotes, code, tables, bold, links). */
const markdownSigns = (text: string) => MD_SIGNS.filter((r) => r.test(text)).length

/** Formatted text worth keeping: HTML with headings, lists, tables, links or emphasis in it. */
const richHtml = (html: string) => /<(h[1-6]|ul|ol|li|table|a\s|strong|b|em|i|blockquote|pre)\b/i.test(html)

export function detectPaste(text: string, html = ''): PasteKind {
  const t = text.trim()
  if (linksIn(t).length) return 'links'
  if (tableIn(t)) return 'table'
  if (markdownSigns(t) >= 1 && !(html && richHtml(html))) return 'markdown'
  if (html && richHtml(html)) return 'html'
  return 'text'
}

/** The kinds it may be imported as, the one detected first. */
export function choicesFor(text: string, html: string, detected: PasteKind): PasteKind[] {
  const all: PasteKind[] = [detected]
  if (tableIn(text.trim())) all.push('table')
  if (html && richHtml(html)) all.push('html')
  all.push('markdown', 'text')
  return [...new Set(all)].filter((k) => k !== 'links' || detected === 'links')
}

/** A title for it: its first line, without Markdown's marks, kept short. */
export function titleFor(text: string, kind: PasteKind): string {
  if (kind === 'table') {
    const head = tableIn(text)?.[0].filter(Boolean).slice(0, 3) ?? []
    return head.length ? `Table: ${head.join(', ')}`.slice(0, 80) : 'Table'
  }
  const first =
    text
      .split('\n')
      .map((l) => l.replace(/^\s*(#{1,6}|[-*+>]|\d+[.)]|\[[ xX]\])\s+/, '').replace(/[*_`]/g, '').trim())
      .find(Boolean) ?? ''
  if (!first) return 'Pasted text'
  if (first.length <= 80) return first
  const cut = first.slice(0, 60)
  return `${cut.slice(0, cut.lastIndexOf(' ') > 30 ? cut.lastIndexOf(' ') : 60)}…`
}

const escapeMd = (s: string) => s.replace(/([\\`*_[\]<>#|~])/g, '\\$1').replace(/^(\s*)(\d+)([.)])/, '$1$2\\$3').replace(/^(\s*)([-+])(\s)/, '$1\\$2$3')

/** Plain text as Markdown that shows it as it is: each line kept, blank lines between paragraphs. */
export function textToMarkdown(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .split(/\n{2,}/)
    .map((para) =>
      para
        .split('\n')
        .map((l) => escapeMd(l.trimEnd()))
        .join('  \n'),
    )
    .filter((p) => p.trim())
    .join('\n\n')
}

/** A table as a Markdown table, its first row as the headings. */
export function tableToMarkdown(rows: string[][]): string {
  const cell = (c: string) => c.replace(/\|/g, '\\|').replace(/\n/g, ' ') || ' '
  const line = (r: string[]) => `| ${r.map(cell).join(' | ')} |`
  return [line(rows[0]), `| ${rows[0].map(() => '---').join(' | ')} |`, ...rows.slice(1).map(line)].join('\n')
}

/**
 * Copied HTML, made safe to read as a note: no scripts, styles, frames, forms or pictures (a picture from a page
 * can't come along without the page), nothing that runs.
 */
export function cleanHtml(html: string): string {
  return html
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style|noscript|iframe|object|embed|template|svg|math|form|select|textarea|button|head)\b[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/<(img|meta|link|base|input|source|video|audio|picture)\b[^>]*>/gi, '')
    .replace(/\s(on\w+|style|class|id)\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/(href)\s*=\s*("|')?\s*javascript:[^"'>\s]*\2?/gi, '')
    .replace(/<\/?(html|body)\b[^>]*>/gi, '')
    // whitespace between tags means nothing in HTML, but Markdown would read an indented line as code
    .replace(/\s*\n\s*/g, ' ')
    .trim()
}

/** The text as Markdown for a note, as `kind` (links have none: they're imported as web pages). */
export function pasteToMarkdown(text: string, html: string, kind: PasteKind): string {
  if (kind === 'table') {
    const rows = tableIn(text)
    return rows ? tableToMarkdown(rows) : textToMarkdown(text)
  }
  if (kind === 'markdown') return text.replace(/\r\n?/g, '\n')
  // (Markdown passes HTML through: the editor's schema keeps only what a note can hold)
  if (kind === 'html') return cleanHtml(html)
  return textToMarkdown(text)
}
