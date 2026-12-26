import { DOMParser } from 'linkedom'
import type { Store } from './store'

/**
 * Your Calibre library
 * ====================
 *
 * Browsing a Calibre server (Calibre's own content server, or Calibre-Web) and taking books from
 * it, through its OPDS catalogue: Atom feeds of folders and books.
 *
 * - The address and login are kept in the server's settings. The app only learns the address, and
 *   that a login is saved.
 * - The login goes to that address and nowhere else: links in the catalogue and redirects that lead
 *   to another one are refused. The app asks for a link by its path (`/opds/new?offset=60`).
 * - Nothing about a book is kept or logged here: the app makes the note, which may be in an
 *   encrypted folder.
 */

export class CalibreError extends Error {}

export interface CalibreSettings {
  /** the catalogue's address, like https://books.example.com/opds */
  url: string
  username: string
  password: string
}
/** what the app is told */
export interface CalibreView {
  url: string
  hasLogin: boolean
}

export interface CalibreBook {
  id: string
  title: string
  author: string
  summary: string
  genres: string[]
  series: string
  seriesNo: number | null
  /** 1 to 5 stars */
  rating: number | null
  cover: string | null
  /** the files it comes as, the best to read first */
  formats: { format: string; path: string; size: number }[]
  /** formats it has that the app can't open */
  others: string[]
}
export interface CalibrePage {
  title: string
  folders: { title: string; about: string; path: string }[]
  books: CalibreBook[]
  /** the next page */
  next: string | null
}

const KEY = 'calibre'
const MAX_FEED = 8 * 1024 * 1024
const MAX_COVER = 10 * 1024 * 1024
/** what the reader opens, the best first; a PDF is kept as a file */
const FORMATS = ['epub', 'kepub', 'azw3', 'kf8', 'mobi', 'azw', 'prc', 'fb2', 'fbz', 'cbz', 'pdf']
const BY_TYPE: Record<string, string> = {
  'application/epub+zip': 'epub',
  'application/x-kobo-epub+zip': 'kepub',
  'application/vnd.amazon.mobi8-ebook': 'azw3',
  'application/x-mobi8-ebook': 'azw3',
  'application/x-mobipocket-ebook': 'mobi',
  'application/vnd.amazon.ebook': 'azw',
  'application/x-fictionbook+xml': 'fb2',
  'application/fb2+xml': 'fb2',
  'text/fb2+xml': 'fb2',
  'application/vnd.comicbook+zip': 'cbz',
  'application/x-cbz': 'cbz',
  'application/pdf': 'pdf',
}
const COVERS = new Set(['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/avif'])

export const calibreSettings = (store: Store): CalibreSettings | null => store.getSetting<CalibreSettings>(KEY)
export function calibreView(store: Store): CalibreView {
  const s = calibreSettings(store)
  return { url: s?.url ?? '', hasLogin: Boolean(s?.username || s?.password) }
}
export const forgetCalibre = (store: Store) => store.setSetting(KEY, null)

/** The catalogue's address from what was typed: https unless it says otherwise, and /opds when it's only a host. */
export function catalogueUrl(typed: string): string {
  const t = typed.trim()
  let u: URL
  try {
    u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(t) ? t : `https://${t}`)
  } catch {
    throw new CalibreError('That doesn’t look like a web address.')
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new CalibreError('The address has to start with https:// or http://.')
  if (u.username || u.password) throw new CalibreError('Leave the login out of the address, and put it in the fields for it.')
  if (u.pathname === '/') u.pathname = '/opds'
  u.hash = ''
  return u.href
}

/** Check a new address and login, and keep them. An empty login keeps the saved one, for the same server only. */
export async function saveCalibre(store: Store, b: { url?: unknown; username?: unknown; password?: unknown; noLogin?: unknown }): Promise<CalibreView> {
  const str = (v: unknown) => (typeof v === 'string' ? v : '')
  const url = catalogueUrl(str(b.url))
  let username = str(b.username).trim()
  let password = str(b.password)
  const was = calibreSettings(store)
  if (b.noLogin === true) username = password = ''
  else if (was && (was.username || was.password) && !(username && password)) {
    // (never sent to another address: whoever may change this would learn it)
    if (new URL(was.url).origin !== new URL(url).origin) throw new CalibreError('For another address, enter the name and password again.')
    if (username && username !== was.username) throw new CalibreError('Enter the password for that name too.')
    username = was.username
    password ||= was.password
  }
  const s = { url, username, password }
  await calibrePage(s, null)
  store.setSetting(KEY, s)
  return calibreView(store)
}

// --- asking it ----------------------------------------------------------------

/** A link in the catalogue as a path on the saved address; null when it leads elsewhere. */
function pathOf(s: CalibreSettings, href: string | null, from: string): string | null {
  if (!href) return null
  try {
    const base = new URL(s.url)
    const u = new URL(href, from)
    // (behind a proxy, a server may write its own https links as http)
    if (u.origin !== base.origin && !(u.host === base.host && u.protocol === 'http:')) return null
    return u.pathname + u.search
  } catch {
    return null
  }
}

/** Ask the saved address for a path, with the login. The body is read by the caller, within `signal`. */
async function ask(s: CalibreSettings, path: string, accept: string, signal: AbortSignal): Promise<{ res: Response; url: string }> {
  const base = new URL(s.url)
  let url = new URL(path, base)
  const headers: Record<string, string> = { Accept: accept, 'User-Agent': 'Nodaro', 'Accept-Encoding': 'identity' }
  if (s.username || s.password) headers.Authorization = `Basic ${Buffer.from(`${s.username}:${s.password}`).toString('base64')}`
  for (let hops = 0; ; hops++) {
    if (url.hostname === base.hostname && url.protocol === 'https:' && base.protocol === 'http:') throw new CalibreError(`Your Calibre server uses https: change its address to ${url.origin}${base.pathname}`)
    if (url.origin !== base.origin) throw new CalibreError(`Your Calibre server sent this on to ${url.host}, and the login is only for ${base.host}. If it has moved, change its address in Settings.`)
    let res: Response
    try {
      res = await fetch(url, { headers, redirect: 'manual', signal })
    } catch (e) {
      throw new CalibreError(unreachable(e, base.host))
    }
    const to = res.status >= 300 && res.status < 400 ? res.headers.get('location') : null
    if (to) {
      void res.body?.cancel().catch(() => {})
      if (hops >= 5) throw new CalibreError('Your Calibre server keeps sending this on to another page.')
      const next = pathOf(s, to, url.href)
      url = next ? new URL(next, base) : new URL(to, url)
      continue
    }
    if (res.ok) return { res, url: url.href }
    void res.body?.cancel().catch(() => {})
    if (res.status === 401 && /^\s*digest/i.test(res.headers.get('www-authenticate') ?? '')) throw new CalibreError('Your Calibre server asks for a “digest” login. In Calibre’s sharing settings, under Advanced, set the authentication mode to “basic”.')
    if (res.status === 401 || res.status === 403) throw new CalibreError(headers.Authorization ? 'Your Calibre server didn’t accept the name and password.' : 'Your Calibre server asks for a name and password.')
    if (res.status === 404) throw new CalibreError('Your Calibre server has nothing at that address.')
    throw new CalibreError(`Your Calibre server answered with an error (${res.status}).`)
  }
}

function unreachable(e: unknown, host: string): string {
  if (['AbortError', 'TimeoutError'].includes((e as Error).name)) return `${host} took too long to answer.`
  const code = (e as { cause?: { code?: string } }).cause?.code ?? ''
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return `Your Nodaro server can’t find ${host}. Check the address.`
  if (/CERT|SIGNATURE|SELF_SIGNED/.test(code)) return `${host}’s certificate isn’t trusted by your Nodaro server.`
  return `Your Nodaro server can’t reach ${host}${code ? ` (${code})` : ''}.`
}

async function readAll(res: Response, max: number, host: string): Promise<Buffer> {
  const chunks: Buffer[] = []
  let size = 0
  try {
    for await (const c of (res.body ?? []) as unknown as AsyncIterable<Uint8Array>) {
      size += c.length
      if (size > max) throw new CalibreError(`What ${host} sent is too large.`)
      chunks.push(Buffer.from(c))
    }
  } catch (e) {
    throw e instanceof CalibreError ? e : new CalibreError(unreachable(e, host))
  }
  return Buffer.concat(chunks)
}

async function xml(s: CalibreSettings, path: string): Promise<{ root: Element; url: string }> {
  const { res, url } = await ask(s, path, 'application/atom+xml, application/xml;q=0.9, */*;q=0.5', AbortSignal.timeout(30_000))
  const text = (await readAll(res, MAX_FEED, new URL(s.url).host)).toString('utf8')
  const root = /<(\w+:)?(feed|OpenSearchDescription)[\s>]/.test(text.slice(0, 20_000)) ? (new DOMParser().parseFromString(text, 'text/xml').documentElement as unknown as Element | null) : null
  if (!root) throw new CalibreError('There’s no book catalogue at that address. It usually ends in /opds.')
  return { root, url }
}

// --- reading a feed -----------------------------------------------------------

const nameOf = (el: Element) => el.tagName.replace(/^.*:/, '').toLowerCase()
const kids = (el: Element, name: string) => [...el.children].filter((c) => nameOf(c) === name)
const textOf = (el: Element | undefined) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim()
/** An attribute, or null. (linkedom leaves `&amp;` and the like in them when it reads XML.) */
const attr = (el: Element | undefined, name: string): string | null => {
  const named: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
  return (
    el?.getAttribute(name)?.replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|(amp|lt|gt|quot|apos));/gi, (all, hex?: string, dec?: string, word?: string) => {
      if (word) return named[word.toLowerCase()]
      const code = hex ? parseInt(hex, 16) : Number(dec)
      return code <= 0x10ffff ? String.fromCodePoint(code) : all
    }) ?? null
  )
}
const relOf = (l: Element) => (attr(l, 'rel') ?? '').toLowerCase()
const typeOf = (l: Element) => (attr(l, 'type') ?? '').toLowerCase()
const isAtom = (l: Element) => typeOf(l).startsWith('application/atom+xml')

/** The text of a description, with a space between its lines and paragraphs. */
const wordsOf = (el: Element | undefined): string => {
  const read = (n: Node): string => {
    if (n.nodeType !== 1) return n.textContent ?? ''
    const gap = /^(br|p|div|li|h\d)$/.test(nameOf(n as Element)) ? ' ' : ''
    return gap + [...n.childNodes].map(read).join('') + gap
  }
  return el ? read(el).replace(/\s+/g, ' ').trim() : ''
}

/** A summary's words: some servers send it as HTML, written as text. */
const plainText = (s: string) =>
  s
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;|&#160;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, '’')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim()

/**
 * Genres, series and stars: Calibre-Web lists the genres as categories; Calibre's own server writes
 * all of it as the first lines of the description ("RATING: ★★★★", "TAGS: Sea, Boats", "SERIES: Coast [2]").
 */
function aboutBook(entry: Element): Pick<CalibreBook, 'genres' | 'series' | 'seriesNo' | 'rating'> {
  const lines: string[] = ['']
  const read = (n: Node) => {
    if (n.nodeType !== 1) return void (lines[lines.length - 1] += n.textContent ?? '')
    const own = /^(br|p|div|li|h\d)$/.test(nameOf(n as Element))
    if (own) lines.push('')
    n.childNodes.forEach(read)
    if (own) lines.push('')
  }
  const content = kids(entry, 'content')[0]
  if (content) read(content)
  const line = (name: string) => lines.map((l) => new RegExp(`^\\s*${name}:\\s*(.+)$`, 's').exec(l)?.[1].replace(/\s+/g, ' ').trim()).find(Boolean) ?? ''
  const tags = kids(entry, 'category')
    .map((c) => (attr(c, 'label') || attr(c, 'term') || '').trim())
    .filter(Boolean)
  const [, series = '', no] = /^(.*?)(?:\s*\[([\d.]+)\])?$/.exec(line('SERIES')) ?? []
  const stars = line('RATING')
  const rating = (stars.match(/[★⭐]/gu) ?? []).length + (/[½⯨]/u.test(stars) ? 0.5 : 0)
  return {
    genres: (tags.length ? tags : line('TAGS').split(',').map((t) => t.trim()).filter(Boolean)).slice(0, 30),
    series,
    seriesNo: no ? Number(no) : null,
    rating: rating ? Math.min(5, Math.max(1, Math.round(rating))) : null,
  }
}

function bookFrom(s: CalibreSettings, entry: Element, from: string): CalibreBook | null {
  const links = kids(entry, 'link')
  // (not the ones to buy, borrow or sample)
  const files = links.filter((l) => /^http:\/\/opds-spec\.org\/acquisition(\/open-access)?$/.test(relOf(l)))
  if (!files.length) return null
  const formats: CalibreBook['formats'] = []
  const others: string[] = []
  for (const l of files) {
    const path = pathOf(s, attr(l, 'href'), from)
    if (!path) continue
    // what it says it is: its title (“KEPUB”), its address (/get/EPUB/12/<library>, /download/12/epub/), then its type
    const where = /\/get\/([^/?]+)\/\d+/i.exec(path)?.[1] ?? /\/download\/\d+\/([^/?]+)/i.exec(path)?.[1]
    const format = [attr(l, 'title') ?? '', where ?? ''].map((x) => x.toLowerCase()).find((x) => FORMATS.includes(x)) ?? BY_TYPE[typeOf(l).split(';')[0].trim()]
    if (!format) others.push((attr(l, 'title') || typeOf(l).replace(/^.*[/.]/, '') || 'file').toUpperCase())
    else if (!formats.some((f) => f.format === format)) formats.push({ format, path, size: Number(attr(l, 'length')) || 0 })
  }
  formats.sort((a, b) => FORMATS.indexOf(a.format) - FORMATS.indexOf(b.format))
  const picture = (rels: string[]) => links.find((l) => rels.includes(relOf(l)))
  const cover =
    picture(['http://opds-spec.org/image/thumbnail', 'http://opds-spec.org/thumbnail', 'x-stanza-cover-image-thumbnail']) ??
    picture(['http://opds-spec.org/image', 'http://opds-spec.org/cover', 'x-stanza-cover-image'])
  const about = plainText(wordsOf(kids(entry, 'summary')[0] ?? kids(entry, 'content')[0]))
  return {
    id: textOf(kids(entry, 'id')[0]) || formats[0]?.path || '',
    title: textOf(kids(entry, 'title')[0]) || 'Untitled',
    author: kids(entry, 'author')
      .map((a) => textOf(kids(a, 'name')[0]))
      .filter(Boolean)
      .join(', '),
    summary: about.length > 600 ? `${about.slice(0, 600).trimEnd()}…` : about,
    ...aboutBook(entry),
    cover: cover ? pathOf(s, attr(cover, 'href'), from) : null,
    formats,
    others,
  }
}

/** A page of the catalogue: by its path, or its first page (null). */
export async function calibrePage(s: CalibreSettings, path: string | null): Promise<CalibrePage> {
  const { root, url } = await xml(s, path ?? s.url)
  if (nameOf(root) !== 'feed') throw new CalibreError('There’s no book catalogue at that address. It usually ends in /opds.')
  const page: CalibrePage = { title: textOf(kids(root, 'title')[0]), folders: [], books: [], next: null }
  for (const entry of kids(root, 'entry')) {
    const book = bookFrom(s, entry, url)
    if (book) {
      page.books.push(book)
      continue
    }
    const to = pathOf(s, attr(kids(entry, 'link').find(isAtom), 'href'), url)
    if (to) page.folders.push({ title: textOf(kids(entry, 'title')[0]) || 'Untitled', about: plainText(textOf(kids(entry, 'content')[0])).slice(0, 200), path: to })
  }
  const next = pathOf(s, attr(kids(root, 'link').find((l) => relOf(l) === 'next'), 'href'), url)
  // (a last page that names itself as the next would go on for ever)
  page.next = next && next !== new URL(url).pathname + new URL(url).search ? next : null
  return page
}

/** Books matching some words: the catalogue's first page says how it's searched. */
export async function calibreSearch(s: CalibreSettings, words: string): Promise<CalibrePage> {
  const { root, url } = await xml(s, s.url)
  const links = kids(root, 'link').filter((l) => relOf(l) === 'search')
  let from = url
  let template = attr(links.find((l) => isAtom(l) && attr(l, 'href')?.includes('{searchTerms')), 'href')
  const described = template ? null : pathOf(s, attr(links.find((l) => typeOf(l).includes('opensearchdescription')), 'href'), url)
  if (described) {
    const d = await xml(s, described)
    from = d.url
    template = attr(kids(d.root, 'url').find((u) => isAtom(u)), 'template')
  }
  // (a slash would split the address, even written as %2F)
  const q = encodeURIComponent(words.replace(/[/\\]+/g, ' ').trim())
  const path = template ? pathOf(s, template.replace(/\{searchTerms\??\}/g, () => q).replace(/\{[^}]*\}/g, ''), from) : null
  if (!path) throw new CalibreError('This catalogue can’t be searched.')
  return calibrePage(s, path)
}

/** A cover: only as a picture that can't hold a script. */
export async function calibreCover(s: CalibreSettings, path: string): Promise<{ data: Buffer; type: string }> {
  const { res } = await ask(s, path, 'image/*', AbortSignal.timeout(30_000))
  const type = (res.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase()
  if (!COVERS.has(type)) {
    void res.body?.cancel().catch(() => {})
    throw new CalibreError('That isn’t a picture.')
  }
  return { data: await readAll(res, MAX_COVER, new URL(s.url).host), type }
}

/** A book's file, to pass on as it arrives. `size`: 0 when the server doesn't say. */
export async function calibreBook(s: CalibreSettings, path: string, max: number, signal: AbortSignal): Promise<{ body: AsyncIterable<Buffer>; size: number }> {
  const { res } = await ask(s, path, '*/*', signal)
  const tooLarge = () => new CalibreError(`This book is larger than your Nodaro server takes (${Math.round(max / 1048576)} MB).`)
  const size = res.headers.get('content-encoding') ? 0 : Number(res.headers.get('content-length')) || 0
  const type = (res.headers.get('content-type') ?? '').toLowerCase()
  if (size > max || type.startsWith('text/html')) {
    void res.body?.cancel().catch(() => {})
    throw size > max ? tooLarge() : new CalibreError('Your Calibre server sent a web page instead of the book. Its login may not be allowed to download.')
  }
  async function* body() {
    let got = 0
    for await (const c of (res.body ?? []) as unknown as AsyncIterable<Uint8Array>) {
      got += c.length
      if (got > max) throw tooLarge()
      yield Buffer.from(c)
    }
  }
  return { body: body(), size }
}
