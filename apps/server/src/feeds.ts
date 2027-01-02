import { DOMParser, parseHTML } from 'linkedom'
import { ICON, bestSrc, decodeHtml, fetchWithLimit, findMain, removeNoise, titleOf } from './webImport'
import { isPrivateHost } from './netGuard'

/**
 * News feeds: finding them, reading them, and the articles behind them
 * ====================================================================
 *
 * RSS (also the old RDF kind), Atom and JSON feeds. An article's HTML comes from the feed or from its page, and
 * leaves here as plain, well-formed XHTML: only the tags named below, no scripts, styles or addresses but
 * http(s) links. Everything a feed or page says is untrusted.
 */

export interface FeedItem {
  /** the feed's own id for it, else its address or title */
  id: string
  title: string
  url: string | null
  author: string
  /** ms; null when the feed doesn't say */
  at: number | null
  /** what the feed has of it, as HTML */
  html: string
}
export interface ParsedFeed {
  title: string
  /** "en-GB"; '' when it doesn't say */
  lang: string
  items: FeedItem[]
}
export class FeedError extends Error {}

const MAX_FEED = 12 * 1024 * 1024
const MAX_PAGE = 5 * 1024 * 1024
/** how deep an article's HTML may be nested: deeper parts are left out */
const MAX_DEPTH = 60

const nameOf = (el: Element) => el.nodeName.toLowerCase()
const kids = (el: Element | null | undefined, ...names: string[]) => (el ? ([...el.children] as Element[]).filter((c) => names.includes(nameOf(c))) : [])
const kid = (el: Element | null | undefined, ...names: string[]) => {
  // (in the order asked for: content:encoded before description)
  for (const n of names) {
    const [k] = kids(el, n)
    if (k) return k
  }
  return null
}
const text = (el: Element | null | undefined) => (el?.textContent ?? '').trim()

/** Words without tags or entities, on one line ("Tom &amp;amp; Jerry" in some feeds' titles too). */
export function plain(html: string): string {
  if (!/[<&]/.test(html)) return html.replace(/\s+/g, ' ').trim()
  const { document } = parseHTML(`<!doctype html><html><body><div>${html}</div></body></html>`)
  for (const el of [...document.querySelectorAll('script,style')]) el.remove()
  return (document.body?.textContent ?? '').replace(/\s+/g, ' ').trim()
}

function web(href: string | null | undefined, base: string): string | null {
  if (!href) return null
  try {
    const u = new URL(href.trim(), base)
    return /^https?:$/.test(u.protocol) ? u.href : null
  } catch {
    return null
  }
}

const when = (s: unknown): number | null => {
  const t = typeof s === 'string' && s ? Date.parse(s) : NaN
  return Number.isFinite(t) ? t : null
}

/** A feed's bytes as text, in the character set it says it's in, or its server does. */
function decodeXml(data: Buffer, charset: string): string {
  if (data[0] === 0xff && data[1] === 0xfe) return new TextDecoder('utf-16le').decode(data)
  if (data[0] === 0xfe && data[1] === 0xff) return new TextDecoder('utf-16be').decode(data)
  const said = /^\s*(?:\xef\xbb\xbf)?\s*<\?xml[^>]*encoding=["']([\w-]+)/i.exec(data.subarray(0, 300).toString('latin1'))?.[1]
  try {
    return new TextDecoder(said ?? (charset || 'utf-8')).decode(data)
  } catch {
    return data.toString('utf8')
  }
}

const language = (s: string | null | undefined) => (/^[a-z]{2,3}(-[a-z0-9]{2,8})*$/i.test(s?.trim() ?? '') ? s!.trim() : '')

/** Read a feed; null when it isn't one. */
export function parseFeed(source: string, url: string): ParsedFeed | null {
  const s = source.replace(/^\ufeff/, '').trimStart()
  if (s.startsWith('{')) return jsonFeed(s, url)
  if (!/<(\w+:)?(rss|feed|RDF)[\s>]/.test(s.slice(0, 5000))) return null
  let root: Element | null
  try {
    root = new DOMParser().parseFromString(s, 'text/xml').documentElement as unknown as Element | null
  } catch {
    return null
  }
  if (!root) return null
  const kind = nameOf(root).replace(/^\w+:/, '')
  const items: FeedItem[] = []
  const add = (i: Omit<FeedItem, 'id'> & { id: string }) => {
    const title = plain(i.title) || plain(i.html).slice(0, 80)
    const id = i.id || i.url || title
    if (id && title) items.push({ ...i, id: id.slice(0, 1000), title: title.slice(0, 300), author: plain(i.author).slice(0, 200) })
  }
  if (kind === 'feed') {
    for (const e of kids(root, 'entry', 'atom:entry')) {
      const links = kids(e, 'link')
      const link = links.find((l) => (l.getAttribute('rel') ?? 'alternate') === 'alternate') ?? links[0]
      const body = kid(e, 'content', 'summary') ?? kid(kid(e, 'media:group'), 'media:description')
      const html = body?.getAttribute('type') === 'xhtml' ? body.innerHTML : /^(html|text\/html)$/.test(body?.getAttribute('type') ?? '') ? text(body) : escape(text(body)).replace(/\n+/g, '<br/>')
      const title = kid(e, 'title')
      add({ id: text(kid(e, 'id')), title: text(title), url: web(link?.getAttribute('href'), url), author: kids(e, 'author').map((a) => text(kid(a, 'name'))).filter(Boolean).join(', '), at: when(text(kid(e, 'published', 'updated'))), html })
    }
    return { title: plain(text(kid(root, 'title'))), lang: language(root.getAttribute('xml:lang')), items }
  }
  const channel = kid(root, 'channel')
  if (!channel) return null
  // (RSS 1.0 has its items beside the channel)
  for (const e of [...kids(channel, 'item'), ...kids(root, 'item')]) {
    const guid = kid(e, 'guid')
    const link = web(text(kid(e, 'link')), url) ?? (guid && guid.getAttribute('isPermaLink') !== 'false' && /^https?:/i.test(text(guid)) ? web(text(guid), url) : null)
    add({ id: text(guid), title: text(kid(e, 'title')), url: link, author: text(kid(e, 'dc:creator', 'author')), at: when(text(kid(e, 'pubdate', 'pubDate', 'dc:date'))), html: text(kid(e, 'content:encoded', 'description')) })
  }
  return { title: plain(text(kid(channel, 'title'))), lang: language(text(kid(channel, 'language', 'dc:language'))), items }
}

function jsonFeed(s: string, url: string): ParsedFeed | null {
  let f: { version?: unknown; title?: unknown; language?: unknown; items?: unknown }
  try {
    f = JSON.parse(s)
  } catch {
    return null
  }
  if (typeof f.version !== 'string' || !f.version.includes('jsonfeed.org') || !Array.isArray(f.items)) return null
  const str = (v: unknown) => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '')
  const items = (f.items as Record<string, unknown>[])
    .filter((i) => i && typeof i === 'object')
    .map((i) => {
      const html = str(i.content_html) || escape(str(i.content_text) || str(i.summary)).replace(/\n+/g, '<br/>')
      const link = web(str(i.url), url)
      const by = (Array.isArray(i.authors) ? i.authors[0] : i.author) as { name?: unknown } | undefined
      const title = plain(escape(str(i.title))) || plain(html).slice(0, 80)
      return { id: (str(i.id) || link || title).slice(0, 1000), title: title.slice(0, 300), url: link, author: str(by?.name).slice(0, 200), at: when(i.date_published), html }
    })
    .filter((i) => i.id && i.title)
  return { title: str(f.title).slice(0, 200), lang: language(str(f.language)), items }
}

/** Fetch a feed. `local`: it was on your own network when you added it, so it may be. */
export async function readFeed(url: string, local: boolean): Promise<ParsedFeed> {
  const got = await fetchWithLimit(url, 'application/rss+xml, application/atom+xml, application/feed+json, application/xml;q=0.9, */*;q=0.5', MAX_FEED, 30_000, local)
  const feed = parseFeed(decodeXml(got.data, got.charset), got.url)
  if (!feed) throw new FeedError('There’s no news feed at that address any more.')
  return feed
}

/** The feed of what was typed: a feed's own address, or a website's that names its feed (or has it where most do). */
export async function findFeed(typed: string): Promise<{ url: string; title: string; local: boolean }> {
  const t = typed.trim()
  let start: URL
  try {
    // (feed:// is what some sites' buttons link to)
    const plainAddress = t.replace(/^feed:(\/\/)?(?=https?:)/i, '').replace(/^feed:\/\//i, 'https://')
    start = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(plainAddress) ? plainAddress : `https://${plainAddress}`)
  } catch {
    throw new FeedError('That doesn’t look like a web address.')
  }
  if (!/^https?:$/.test(start.protocol) || !start.hostname) throw new FeedError('The address has to start with https:// or http://.')
  const local = await isPrivateHost(start.hostname)
  const get = (url: string, ms = 20_000) => fetchWithLimit(url, 'text/html, application/rss+xml, application/atom+xml, application/feed+json, */*;q=0.5', MAX_FEED, ms, local)
  let got: Awaited<ReturnType<typeof get>>
  let refused: FeedError | null = null
  try {
    got = await get(start.href)
  } catch (e) {
    refused = new FeedError(`Couldn’t open that address: ${(e as Error).message}`)
    // (some sites turn away anything but a browser, though not from their feed)
    if (!/^(401|403|406|429) /.test((e as Error).message)) throw refused
    got = { data: Buffer.alloc(0), type: 'text/html', url: start.href, charset: '' }
  }
  const named = (f: ParsedFeed, url: string) => ({ url, local, title: f.title || new URL(url).hostname.replace(/^www\./, '') })
  const direct = parseFeed(decodeXml(got.data, got.charset), got.url)
  if (direct) return named(direct, got.url)
  const { document } = parseHTML(decodeHtml(got.data, `charset=${got.charset}`))
  const said = ([...document.querySelectorAll('link[href]')] as unknown as Element[])
    .filter((l) => /\balternate\b/i.test(l.getAttribute('rel') ?? '') && /^application\/(rss\+xml|atom\+xml|feed\+json)/i.test(l.getAttribute('type') ?? ''))
    // (a blog names the feed of its comments too)
    .sort((a, b) => Number(/comments?/i.test(a.getAttribute('title') ?? a.getAttribute('href')!)) - Number(/comments?/i.test(b.getAttribute('title') ?? b.getAttribute('href')!)))
    .map((l) => web(l.getAttribute('href'), got.url))
  const here = got.url.replace(/[?#].*$/, '').replace(/\/$/, '')
  const usual = [`${here}/rss`, `${here}/feed`, '/feed', '/rss', '/feed.xml', '/rss.xml', '/atom.xml', '/index.xml'].map((p) => new URL(p, got.url).href)
  for (const url of [...new Set([...said.slice(0, 4), ...usual])]) {
    if (!url) continue
    const f = await get(url, 10_000).then((r) => ({ feed: parseFeed(decodeXml(r.data, r.charset), r.url), url: r.url }), () => null)
    if (f?.feed) return named(f.feed, f.url)
  }
  throw refused ?? new FeedError('No news feed found there. Look on the site for “RSS” or “Feed”, and enter that address.')
}

/** The feeds in an OPML file, which other news readers export. */
export function feedsInOpml(source: string): { url: string; title: string }[] {
  if (!/<opml[\s>]/i.test(source.slice(0, 5000))) throw new FeedError('That isn’t a list of feeds: choose the OPML file another news reader exported.')
  const doc = new DOMParser().parseFromString(source.replace(/^\ufeff/, '').trimStart(), 'text/xml')
  const out = new Map<string, string>()
  for (const o of [...doc.querySelectorAll('outline')] as unknown as Element[]) {
    const url = web(o.getAttribute('xmlUrl') ?? o.getAttribute('xmlurl'), 'https://none.invalid/')
    if (url && !out.has(url)) out.set(url, plain(o.getAttribute('title') || o.getAttribute('text') || '').slice(0, 200) || new URL(url).hostname)
  }
  return [...out].map(([url, title]) => ({ url, title }))
}

// --- an article as clean XHTML ---------------------------------------------------

/** Characters XML can't have, not even escaped. */
// eslint-disable-next-line no-control-regex
const legal = (s: string) => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, '')
export const escape = (s: string) => legal(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

const INLINE: Record<string, string> = { EM: 'em', I: 'em', CITE: 'em', STRONG: 'strong', B: 'strong', CODE: 'code', KBD: 'code', SAMP: 'code', TT: 'code', SUB: 'sub', SUP: 'sup', DEL: 'del', S: 'del', SMALL: 'small' }
/** (a heading in an article is under the article's own title) */
const HEADING: Record<string, string> = { H1: 'h2', H2: 'h2', H3: 'h3', H4: 'h4', H5: 'h4', H6: 'h4' }
const BOX: Record<string, string> = { BLOCKQUOTE: 'blockquote', FIGURE: 'figure', FIGCAPTION: 'figcaption', DL: 'dl', DT: 'dt', DD: 'dd', UL: 'ul', OL: 'ol', LI: 'li', TABLE: 'table', THEAD: 'thead', TBODY: 'tbody', TFOOT: 'tfoot', TR: 'tr', TD: 'td', TH: 'th', CAPTION: 'caption' }
/** what may only hold parts of its own kind (no loose words in a list or a table) */
const PARTS: Record<string, string[]> = { UL: ['LI'], OL: ['LI'], TABLE: ['THEAD', 'TBODY', 'TFOOT', 'TR', 'CAPTION'], THEAD: ['TR'], TBODY: ['TR'], TFOOT: ['TR'], TR: ['TD', 'TH'], DL: ['DT', 'DD'] }
/** and what these can only be inside of */
const INSIDE: Record<string, string[]> = { LI: ['UL', 'OL'], TR: ['TABLE', 'THEAD', 'TBODY', 'TFOOT'], TD: ['TR'], TH: ['TR'], THEAD: ['TABLE'], TBODY: ['TABLE'], TFOOT: ['TABLE'], CAPTION: ['TABLE'], FIGCAPTION: ['FIGURE'], DT: ['DL'], DD: ['DL'] }
const PLAIN_BLOCK = new Set(['P', 'DIV', 'SECTION', 'ARTICLE', 'MAIN', 'HEADER', 'ADDRESS', 'CENTER', 'DETAILS', 'SUMMARY', 'HR', 'PRE', 'BODY', 'ASIDE', 'FOOTER'])
const DROPPED = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'IFRAME', 'OBJECT', 'EMBED', 'FORM', 'BUTTON', 'INPUT', 'SELECT', 'TEXTAREA', 'CANVAS', 'SVG', 'VIDEO', 'AUDIO', 'LINK', 'META', 'TITLE', 'HEAD', 'NAV', 'DIALOG', 'MATH'])

export interface Article {
  xhtml: string
  /** how many characters of words */
  length: number
}

/** `picture`: a picture's address → its file name in the paper, or null to leave it out. `page`: a web page's, with what sites put around an article. */
export function toXhtml(root: Element, base: string, title: string, picture: (src: string) => string | null, page = false): Article {
  let length = 0
  const image = (img: Element): string => {
    const size = (n: string) => parseFloat(img.getAttribute(n) ?? '') || 0
    // tracking pixels and icons
    if ((size('width') && size('width') <= 40) || (size('height') && size('height') <= 40) || ICON.test(img.getAttribute('class') ?? '')) return ''
    const src = pictureOf(img, base)
    const file = src ? picture(src) : null
    const alt = (img.getAttribute('alt') ?? '').replace(/\s+/g, ' ').trim()
    return file ? `<img src="${escape(file)}" alt="${escape(alt)}"/>` : ''
  }
  const isBlock = (n: Node) => {
    const t = (n as Element).tagName?.toUpperCase()
    return n.nodeType === 1 && (PLAIN_BLOCK.has(t) || t in BOX || t in HEADING)
  }
  const inline = (n: Node, depth: number, link = false): string => {
    if (n.nodeType === 3) {
      const t = (n.textContent ?? '').replace(/\s+/g, ' ')
      length += t.trim().length
      return escape(t)
    }
    const el = n as Element
    const tag = n.nodeType === 1 ? el.tagName.toUpperCase() : ''
    if (!tag || DROPPED.has(tag) || depth > MAX_DEPTH) return ''
    if (tag === 'BR') return '<br/>'
    if (tag === 'IMG') return image(el)
    const href = tag === 'A' && !link ? web(el.getAttribute('href'), base) : null
    const inner = [...el.childNodes].map((c) => inline(c, depth + 1, link || Boolean(href))).join('')
    if (!inner.trim()) return inner
    if (href) return `<a href="${escape(href)}">${inner}</a>`
    return INLINE[tag] ? `<${INLINE[tag]}>${inner}</${INLINE[tag]}>` : inner
  }
  /** has it blocks somewhere inside (a link or span around paragraphs)? */
  const holdsBlocks = (n: Node, depth = 0): boolean => n.nodeType === 1 && depth < MAX_DEPTH && [...n.childNodes].some((c) => isBlock(c) || holdsBlocks(c, depth + 1))
  const flow = (parent: Element, depth: number, bare = false): string[] => {
    if (depth > MAX_DEPTH) return []
    const out: string[] = []
    let run = ''
    const flush = () => {
      const t = trimmed(run)
      if (t) out.push(bare ? t : `<p>${t}</p>`)
      run = ''
    }
    for (const c of parent.childNodes) {
      if (!isBlock(c) && !holdsBlocks(c)) {
        run += inline(c, depth + 1)
        continue
      }
      flush()
      out.push(...block(c as Element, depth + 1))
    }
    flush()
    return out
  }
  const block = (el: Element, depth: number): string[] => {
    const tag = el.tagName.toUpperCase()
    if (depth > MAX_DEPTH || DROPPED.has(tag)) return []
    if (tag === 'HR') return ['<hr/>']
    if (tag === 'PRE') {
      const t = el.textContent ?? ''
      length += t.trim().length
      return t.trim() ? [`<pre>${escape(t)}</pre>`] : []
    }
    if (HEADING[tag]) {
      const t = [...el.childNodes].map((c) => inline(c, depth + 1)).join('').trim()
      // the article's own title: the paper has put it there already
      if (!t || letters(plain(t)) === letters(title)) return []
      return [`<${HEADING[tag]}>${t}</${HEADING[tag]}>`]
    }
    if (!BOX[tag] || (INSIDE[tag] && !INSIDE[tag].includes(el.parentElement?.tagName.toUpperCase() ?? ''))) return flow(el, depth)
    const inner = PARTS[tag]
      ? ([...el.children] as Element[]).filter((c) => PARTS[tag].includes(c.tagName.toUpperCase())).flatMap((c) => block(c, depth + 1)).join('')
      : flow(el, depth, true).join('')
    // (nothing left in it; an empty cell keeps its column)
    if (!inner && tag !== 'TD' && tag !== 'TH') return []
    return [`<${BOX[tag]}>${inner}</${BOX[tag]}>`]
  }
  const blocks = flow(root, 0)
  return { xhtml: (page ? withoutSurroundings(blocks) : blocks).join(''), length }
}

/** Without spaces and line breaks around it. (By hand: a pattern for this takes hours on a page with a million line breaks.) */
function trimmed(s: string): string {
  let [from, to] = [0, s.length]
  for (;;) {
    if (s.startsWith('<br/>', from)) from += 5
    else if (from < to && !s[from].trim()) from++
    else break
  }
  while (to > from) {
    if (to - from >= 5 && s.startsWith('<br/>', to - 5)) to -= 5
    else if (!s[to - 1].trim()) to--
    else break
  }
  return s.slice(from, to)
}

const letters = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')

/**
 * Without what a site puts before and after an article: menus, lists of topics and other stories, "by" lines (the paper
 * has its own). Only up to the first and from the last real part of it; nothing in between goes.
 */
function withoutSurroundings(blocks: string[]): string[] {
  const about = blocks.map((b) => {
    const all = plain(b).length
    const links = [...b.matchAll(/<a [^>]*>(.*?)<\/a>/gs)].reduce((n, m) => n + plain(m[1]).length, 0)
    const shown = /<(img|pre|table|blockquote)\b/.test(b)
    return { shown, linky: !shown && links > 0.6 * all, real: shown || (all >= 100 && links < 0.5 * all), short: !shown && all < 60, label: !shown && all < 40 && !/[.!?…”"')\]]$/.test(plain(b)) && !/^<h\d/.test(b) }
  })
  const first = about.findIndex((a) => a.real)
  if (first < 0) return blocks
  const last = about.map((a) => a.real).lastIndexOf(true)
  const kept = blocks.filter((_, i) => (i < first ? !about[i].linky && !about[i].short : i > last ? !about[i].linky && !about[i].label : true))
  while (/^<h\d/.test(kept.at(-1) ?? '')) kept.pop()
  // (said twice in a row: a picture or line for phones and one for computers)
  return kept.filter((b, i) => b !== kept[i - 1])
}

/** A picture's address: big enough for an e-reader, not the largest there is. */
function pictureOf(img: Element, base: string): string | null {
  const set = img.getAttribute('srcset') ?? img.getAttribute('data-srcset')
  const sizes = (set ?? '')
    .split(/,\s+(?=\S)/)
    .map((p) => p.trim().split(/\s+/))
    .filter(([u, w]) => u && /^\d+w$/.test(w ?? ''))
    .map(([u, w]) => ({ u, w: parseInt(w) }))
    .sort((a, b) => a.w - b.w)
  const pick = sizes.find((s) => s.w >= 1000) ?? sizes.at(-1)
  return web(pick?.u ?? bestSrc(img, new URL(base)), base)
}

const asDocument = (html: string) => parseHTML(/<html[\s>]/i.test(html.slice(0, 5000)) ? html : `<!doctype html><html><body>${html}</body></html>`).document as unknown as Document

/** From here on, what a feed has of an article is taken for all of it. */
const WHOLE = 2500

/**
 * An article to read: what the feed has when that's all of it, else its page. `picture` is asked only for the version
 * used.
 */
export async function article(item: FeedItem, opts: { feedUrl: string; whole: boolean; local: (url: string) => boolean; picture: (src: string) => string | null }): Promise<Article> {
  const base = item.url ?? opts.feedUrl
  const words = (root: Element) => toXhtml(root, base, item.title, () => null).length
  const own = asDocument(item.html).body as Element
  const ownLength = words(own)
  // (a comic or photo of the day, or a video: its page has nothing more to read)
  const complete = ownLength >= WHOLE || (ownLength < 200 && Boolean(own.querySelector('img'))) || /^https?:\/\/([\w-]+\.)*(youtube\.com|youtu\.be|vimeo\.com)\//i.test(item.url ?? '')
  if (opts.whole && item.url && !complete) {
    try {
      const got = await fetchWithLimit(item.url, 'text/html,application/xhtml+xml,*/*;q=0.5', MAX_PAGE, 20_000, opts.local(item.url))
      if (/html|^$/.test(got.type)) {
        const main = findMain(asDocument(decodeHtml(got.data, `charset=${got.charset}`)))
        removeNoise(main)
        // (a page behind a wall, or built by scripts, has less than the feed)
        if (words(main) > Math.max(200, ownLength)) return toXhtml(main, got.url, item.title, opts.picture, true)
      }
    } catch {
      /* what the feed has */
    }
  }
  return toXhtml(own, base, item.title, opts.picture)
}

/**
 * A web page you saved, to read: its article, and what the page calls it. Never from your own network, as another site
 * may have chosen the link. Throws when it can't be fetched; `length` is 0 when there's nothing to read on it.
 */
export async function readPage(url: string, picture: (src: string) => string | null): Promise<Article & { title: string; lang: string; url: string }> {
  const got = await fetchWithLimit(url, 'text/html,application/xhtml+xml,*/*;q=0.5', MAX_PAGE, 20_000)
  if (!/html|^$/.test(got.type)) return { title: '', lang: '', url: got.url, xhtml: '', length: 0 }
  const doc = asDocument(decodeHtml(got.data, `charset=${got.charset}`))
  const main = findMain(doc)
  const at = new URL(got.url)
  const title = plain(escape(titleOf(doc, main, at))).slice(0, 300)
  removeNoise(main)
  return { ...toXhtml(main, got.url, title, picture, true), title: title === at.hostname + at.pathname ? '' : title, lang: language(doc.documentElement?.getAttribute('lang') ?? ''), url: got.url }
}
