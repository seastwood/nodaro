import crypto from 'node:crypto'
import * as Y from 'yjs'
import { folderArchived, folderRules, BOOK_KEY_PART, WORKSPACE_DOC, besidesBook, bookKeyOf, createFolder, createNote, deleteNoteForever, encryptedFolderOf, getContent, getFolders, getNotes, isoDate, listBooks, listFolders, newId, noteDocName, readFolder, setBookDetails, updateNote } from '@nodaro/core'
import { noteFilter } from './access'
import { FeedError, article, feedsInOpml, findFeed, plain, readFeed, readPage, type FeedItem } from './feeds'
import { jobSignal, reportProgress, type Jobs } from './jobs'
import { log } from './log'
import { isPrivateHost } from './netGuard'
import { paperEpub, type PaperArticle, type PaperPicture } from './paperEpub'
import type { Store } from './store'
import type { SyncEngine } from './sync'
import { Tasks } from './tasks'
import { fetchWithLimit, samePicture, unwrapLink } from './webImport'

/**
 * Your own newspaper
 * ==================
 *
 * News feeds you choose, gathered into one EPUB at the hour you choose: a front page with what's in it (and your
 * to-dos for the day, if you like), then the articles. Each paper is a book note in the "Newspapers" folder, so it's
 * read, marked and read aloud like any book, also offline, and an e-reader can fetch it (koreader.ts).
 *
 * - Only what's new since the last paper, at most `max` a feed. A feed that can't be reached is tried again next time.
 * - Old papers go to Recently Deleted by themselves, unless you wrote or marked something in them; a month later
 *   they're deleted for good, with their files.
 * - Web pages you saved to read later ("Add to my newspaper") go in the next paper, in a section of their own, and then
 *   off the list. One that can't be reached stays on it for the next time.
 * - The hour is in your time zone (timeZone.ts sets the server's clock to it).
 */

const kinds = ['Reporting', 'Analysis', 'Opinion'] as const
type Kind = typeof kinds[number]
function guess(url: string): Kind {
  if (/opinion|editorial|commentary|commentisfree|op-ed/i.test(url)) return 'Opinion'
  if (/analysis|explainer|the-long-read|in-depth/i.test(url)) return 'Analysis'
  return 'Reporting'
}

export interface PaperFeed {
  kind: Kind
  id: string
  url: string
  title: string
  /** articles a paper, at most */
  max: number
  /** also fetch an article's page when the feed only has a summary */
  whole: boolean
  /** it's on your own network (as it was when you added it: whoever runs a feed on the internet can't say so later) */
  local?: boolean
}
export interface PaperSettings {
  enabled: boolean
  name: string
  hour: number
  /** 0 = Sunday … 6 = Saturday */
  days: number[]
  /** your to-dos for the day on the front page */
  todos: boolean
  pictures: boolean
  /** days a paper is kept (0: always) */
  keep: number
  feeds: PaperFeed[]
}
/** what the papers made so far leave behind (apart, so making one never writes over your settings) */
interface State {
  folderId?: string
  lastRun?: number
  /** per feed: a hash of each article already seen */
  seen: Record<string, string[]>
  /** per feed: why it couldn't be read last time */
  errors: Record<string, string>
  papers: { noteId: string; at: number }[]
  /** Issues kept or restored by the reader stay on the shelf, outside automatic cleanup. */
  saved?: string[]
  /** put in Recently Deleted by itself: when, and the file to free later */
  cleared?: { noteId: string; at: number; file: string }[]
}
/** a web page to read in the next newspaper */
export interface SavedPage {
  id: string
  url: string
  title: string
  at: number
  /** why it couldn't be read last time */
  error?: string
}
export type PaperView = PaperSettings & { pages: SavedPage[]; pagesTo: string; errors: Record<string, string>; latest: { noteId: string; at: number } | null }

export const PAPER_GENRE = 'Newspaper'
const KEY = 'newspaper'
const STATE = 'newspaperState'
const DEFAULTS: PaperSettings = { enabled: false, name: 'My Newspaper', hour: 6, days: [0, 1, 2, 3, 4, 5, 6], todos: false, pictures: true, keep: 7, feeds: [] }
const DAY = 86_400_000
const MAX_FEEDS = 60
const MAX_EACH = 25
/** a picture, the pictures of one article, and all of a paper's */
const MAX_PICTURE = 4 * 1024 * 1024
const MAX_PER_ARTICLE = 10
const MAX_PICTURES = 60 * 1024 * 1024

// Keep the original keys for the first paper, including its seen history and shared folder.
const FIRST = 'first'
const INDEX = 'newspaperIds'
const ids = (store: Store) => store.getSetting<string[]>(INDEX) ?? [FIRST]
const key = (base: string, paper: string) => paper === FIRST ? base : base + ':' + paper

function settings(store: Store, paper: string): PaperSettings {
  if (!ids(store).includes(paper)) throw new FeedError('This newspaper has been removed.')
  const s = { ...DEFAULTS, ...store.getSetting<Partial<PaperSettings>>(key(KEY, paper)) }
  return { ...s, feeds: s.feeds.map(f => ({ ...f, kind: f.kind ?? guess(f.url) })) }
}
const state = (store: Store, paper = FIRST): State => ({ seen: {}, errors: {}, papers: [], ...store.getSetting<Partial<State>>(key(STATE, paper)) })

export function paperList(store: Store) {
  return ids(store).map(id => ({ id, name: settings(store, id).name }))
}

export function paperNotes(store: Store, paper: string) {
  const st = state(store, paper)
  return new Set([...(st.saved ?? []), ...st.papers.map(p => p.noteId), ...(st.cleared ?? []).map(p => p.noteId)])
}

export function createPaper(store: Store, name: unknown) {
  const paper = newId()
  const all = ids(store)
  store.setSetting(INDEX, [...all, paper])
  savePaper(store, { name: typeof name === 'string' && name.trim() ? name : 'Newspaper ' + (all.length + 1) }, paper)
  return paper
}

export function removePaper(store: Store, paper: string) {
  if (paper === FIRST) throw new FeedError('Keep the first newspaper for your default feeds.')
  store.setSetting(INDEX, ids(store).filter(id => id !== paper))
  store.setSetting(key(KEY, paper), null)
  store.setSetting(key(STATE, paper), null)
}

// Pages to read later: one list for all papers, and which paper they go in.
const PAGES = 'newspaperPages'
const PAGES_TO = 'newspaperPagesTo'
const MAX_PAGES = 100
const savedPages = (store: Store) => store.getSetting<SavedPage[]>(PAGES) ?? []
function pagesTo(store: Store): string {
  const to = store.getSetting<string>(PAGES_TO)
  return to && ids(store).includes(to) ? to : FIRST
}
const pagesFor = (store: Store, paper: string) => (pagesTo(store) === paper ? savedPages(store) : [])

/** Whether there's anything a paper could be made of. */
export const hasSources = (store: Store, paper = FIRST) => settings(store, paper).feeds.length > 0 || pagesFor(store, paper).length > 0

/** Save a web page for the next newspaper: which paper that is, and whether it's made by itself. */
export async function savePage(store: Store, b: { url?: unknown; title?: unknown }): Promise<{ name: string; enabled: boolean }> {
  const typed = typeof b.url === 'string' ? b.url.trim() : ''
  let u: URL
  try {
    if (!typed || typed.length > 4000) throw new Error()
    u = new URL(unwrapLink(/^[a-z][a-z0-9+.-]*:\/\//i.test(typed) ? typed : `https://${typed}`))
  } catch {
    throw new FeedError('That doesn’t look like a web address.')
  }
  if (!/^https?:$/.test(u.protocol)) throw new FeedError('Only web pages (http:// or https://) can go in your newspaper.')
  // (a name and password in an address aren't kept)
  u.username = u.password = ''
  if (await isPrivateHost(u.hostname)) throw new FeedError('That page is on your own network. Only pages on the internet can go in your newspaper.')
  const s = settings(store, pagesTo(store))
  const pages = savedPages(store)
  if (!pages.some((p) => p.url === u.href)) {
    if (pages.length >= MAX_PAGES) throw new FeedError(`${MAX_PAGES} saved pages are waiting already. Make a newspaper of them first.`)
    const title = typeof b.title === 'string' ? b.title.replace(/\s+/g, ' ').trim().slice(0, 200) : ''
    store.setSetting(PAGES, [...pages, { id: newId(), url: u.href, title: title || (u.host + u.pathname).replace(/^www\./, '').replace(/\/$/, '').slice(0, 200), at: Date.now() }])
  }
  return { name: s.name, enabled: s.enabled }
}

export function removePage(store: Store, id: string) {
  store.setSetting(PAGES, savedPages(store).filter((p) => p.id !== id))
}

/** After a paper: the pages in it are off the list, and the others say why they aren't. */
function keepPages(store: Store, used: Set<string>, errors: Map<string, string>) {
  if (used.size || errors.size) store.setSetting(PAGES, savedPages(store).filter((p) => !used.has(p.id)).map((p) => (errors.has(p.id) ? { ...p, error: errors.get(p.id) } : p)))
}

export const paperJob = (paper = FIRST) => ({ kind: 'newspaper' as const, input: { paper }, dedupeKey: key(KEY, paper) })
const mark = (i: FeedItem) => crypto.createHash('sha1').update(i.id).digest('base64url').slice(0, 14)

export function paperView(store: Store, sync: SyncEngine, paper = FIRST): PaperView & { id: string; papers: ReturnType<typeof paperList> } {
  const st = state(store, paper)
  const meta = sync.noteMeta()
  const latest = st.papers.filter((p) => meta.get(p.noteId) && !meta.get(p.noteId)!.trashedAt).sort((a, b) => b.at - a.at)[0] ?? null
  return { id: paper, papers: paperList(store), ...settings(store, paper), pages: savedPages(store), pagesTo: pagesTo(store), errors: st.errors, latest }
}

/** Change the settings (not the feeds). */
export function savePaper(store: Store, b: Partial<Record<keyof PaperSettings | 'pagesTo', unknown>>, paper = FIRST) {
  const cur = settings(store, paper)
  if (typeof b.pagesTo === 'string' && ids(store).includes(b.pagesTo)) store.setSetting(PAGES_TO, b.pagesTo)
  const yes = (v: unknown, was: boolean) => (typeof v === 'boolean' ? v : was)
  const within = (v: unknown, from: number, to: number, was: number) => (Number.isInteger(v) && (v as number) >= from && (v as number) <= to ? (v as number) : was)
  const name = typeof b.name === 'string' ? b.name.replace(/[\s[\]|#/\\]+/g, ' ').trim().slice(0, 60) : ''
  const next: PaperSettings = {
    enabled: yes(b.enabled, cur.enabled),
    name: name || cur.name,
    hour: within(b.hour, 0, 23, cur.hour),
    days: Array.isArray(b.days) ? DEFAULTS.days.filter((d) => (b.days as unknown[]).includes(d)) : cur.days,
    todos: yes(b.todos, cur.todos),
    pictures: yes(b.pictures, cur.pictures),
    keep: within(b.keep, 0, 365, cur.keep),
    feeds: cur.feeds,
  }
  // turned on, or moved: not at once for an hour that's already past
  if (next.enabled && (!cur.enabled || next.hour !== cur.hour || next.days.join() !== cur.days.join())) store.setSetting(key(STATE, paper), { ...state(store, paper), lastRun: Date.now() })
  store.setSetting(key(KEY, paper), next)
}

const newFeed = (f: { url: string; title: string; local: boolean }): PaperFeed => ({ id: newId(), kind: guess(f.url), url: f.url, title: f.title.slice(0, 100), max: 5, whole: true, local: f.local })

/** Add a feed by its address or its website's. */
export async function addFeed(store: Store, typed: string, paper = FIRST) {
  const f = await findFeed(typed.slice(0, 2000))
  const s = settings(store, paper)
  if (s.feeds.some((x) => x.url === f.url)) throw new FeedError(`“${f.title}” is in your newspaper already.`)
  if (s.feeds.length >= MAX_FEEDS) throw new FeedError(`A newspaper has room for ${MAX_FEEDS} feeds.`)
  store.setSetting(key(KEY, paper), { ...s, feeds: [...s.feeds, newFeed(f)] })
}

/** Add the feeds in another reader's OPML file: how many were new, and how many there was no room for. */
export async function addOpml(store: Store, source: string, paper = FIRST): Promise<{ added: number; left: number }> {
  const listed = feedsInOpml(source).slice(0, 500)
  const local = new Map(await Promise.all([...new Set(listed.map((f) => new URL(f.url).hostname))].map(async (h) => [h, await isPrivateHost(h)] as const)))
  const s = settings(store, paper)
  const had = new Set(s.feeds.map((f) => f.url))
  const fresh = listed.filter((f) => !had.has(f.url)).map((f) => ({ ...f, local: local.get(new URL(f.url).hostname) ?? false }))
  const room = fresh.slice(0, Math.max(0, MAX_FEEDS - s.feeds.length))
  if (fresh.length && !room.length) throw new FeedError(`A newspaper has room for ${MAX_FEEDS} feeds.`)
  store.setSetting(key(KEY, paper), { ...s, feeds: [...s.feeds, ...room.map(newFeed)] })
  return { added: room.length, left: fresh.length - room.length }
}

export function changeFeed(store: Store, id: string, b: { title?: unknown; max?: unknown; whole?: unknown; kind?: unknown }, paper = FIRST) {
  const s = settings(store, paper)
  store.setSetting(key(KEY, paper), {
    ...s,
    feeds: s.feeds.map((f) =>
      f.id !== id
        ? f
        : {
            ...f,
            title: (typeof b.title === 'string' && b.title.replace(/\s+/g, ' ').trim().slice(0, 100)) || f.title,
            max: Number.isInteger(b.max) && (b.max as number) >= 1 && (b.max as number) <= MAX_EACH ? (b.max as number) : f.max,
            kind: kinds.find(k => k === b.kind) ?? f.kind,
            whole: typeof b.whole === 'boolean' ? b.whole : f.whole,
          },
    ),
  })
}

export function removeFeed(store: Store, id: string, paper = FIRST) {
  const s = settings(store, paper)
  store.setSetting(key(KEY, paper), { ...s, feeds: s.feeds.filter((f) => f.id !== id) })
  const { [id]: _seen, ...seen } = state(store, paper).seen
  const { [id]: _error, ...errors } = state(store, paper).errors
  store.setSetting(key(STATE, paper), { ...state(store, paper), seen, errors })
}

/** The last time a paper was due, at or before `now`; null when no day is chosen. */
export function lastPaperTime(s: Pick<PaperSettings, 'hour' | 'days'>, now: number): number | null {
  for (let back = 0; back <= 7; back++) {
    const d = new Date(now)
    const at = new Date(d.getFullYear(), d.getMonth(), d.getDate() - back, s.hour)
    if (at.getTime() <= now && s.days.includes(at.getDay())) return at.getTime()
  }
  return null
}

export function startPaperSchedule(store: Store, jobs: Jobs): () => void {
  const checkPaper = (paper: string) => {
    const s = settings(store, paper)
    if (!s.enabled || !hasSources(store, paper)) return
    const due = lastPaperTime(s, Date.now())
    // (the server was off for a while: this morning's still comes, yesterday's doesn't)
    if (!due || (state(store, paper).lastRun ?? 0) >= due || Date.now() - due > DAY / 2) return
    store.setSetting(key(STATE, paper), { ...state(store, paper), lastRun: Date.now() })
    jobs.submit({ ...paperJob(paper), title: s.name, origin: 'user' })
  }
  const check = () => ids(store).forEach(checkPaper)
  const timer = setInterval(check, 5 * 60_000)
  timer.unref?.()
  setTimeout(check, 45_000).unref?.()
  return () => clearInterval(timer)
}

// --- making one ------------------------------------------------------------------

/** What kind of picture it is, by its bytes; null: none an e-reader shows. */
function pictureType(d: Buffer): { mime: string; ext: string } | null {
  if (d[0] === 0xff && d[1] === 0xd8) return { mime: 'image/jpeg', ext: 'jpg' }
  if (d.subarray(0, 4).toString('latin1') === '\x89PNG') return { mime: 'image/png', ext: 'png' }
  if (d.subarray(0, 3).toString('latin1') === 'GIF') return { mime: 'image/gif', ext: 'gif' }
  if (d.subarray(0, 4).toString('latin1') === 'RIFF' && d.subarray(8, 12).toString('latin1') === 'WEBP') return { mime: 'image/webp', ext: 'webp' }
  return null
}

/** Cancelled or paused meanwhile: no paper. */
function stopped() {
  if (jobSignal()?.aborted) throw new Error('Stopped.')
}

/** A few at a time. */
async function each<T>(all: T[], atOnce: number, fn: (x: T, i: number) => Promise<void>) {
  let next = 0
  await Promise.all(Array.from({ length: Math.min(atOnce, all.length) }, async () => {
    while (next < all.length) {
      stopped()
      const i = next++
      await fn(all[i], i)
    }
  }))
}

const dayOf = (d: Date) => d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }).replace(',', '')

function mostCommon(all: string[]): string | undefined {
  const n = new Map<string, number>()
  for (const x of all) n.set(x, (n.get(x) ?? 0) + 1)
  return [...n].sort((a, b) => b[1] - a[1])[0]?.[0]
}

/** Today's to-dos, and those overdue. */
function todosFor(store: Store, sync: SyncEngine, now: Date): string[] {
  const today = isoDate(now)
  const due = new Tasks(store, sync)
    .list(noteFilter(sync), { done: false })
    .filter((t) => t.due && t.due <= today)
    .sort((a, b) => a.due!.localeCompare(b.due!))
  const line = (t: (typeof due)[number]) => `${plain(t.text).slice(0, 160)}${t.due! < today ? ` (was due ${dayOf(new Date(`${t.due}T12:00`))})` : ''}`
  return [...due.slice(0, 20).map(line), ...(due.length > 20 ? [`…and ${due.length - 20} more`] : [])]
}

export interface PaperResult {
  /** null: nothing new, so no paper */
  noteId: string | null
  articles: number
  text: string
}

/** Where an article comes from: a feed, or (without one) the pages you saved. */
interface Source {
  feed?: PaperFeed
  /** whether this address may be on your own network */
  local: (url: string) => boolean
  lang: string
}
interface Story {
  f: Source
  item: FeedItem
  made: PaperArticle | null
  wanted: { src: string; name: string }[]
}

/** An article as the paper has it, with its first lines for the front page. */
function printed(item: FeedItem, xhtml: string): PaperArticle {
  const lead = plain(xhtml.replace(/<(figcaption|pre|h\d)>.*?<\/\1>/gs, ' ').replace(/<\/?(p|li|td|tr|blockquote|br)\b[^>]*>/g, ' '))
  return {
    title: item.title,
    by: [item.author, item.at && new Date(item.at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })].filter(Boolean).join(' · '),
    url: item.url,
    lead: lead.length > 220 ? `${lead.slice(0, 219).replace(/\s+\S*$/, '')}…` : lead,
    xhtml,
  }
}

/** Make a paper of what's new, as a note. */
export async function makePaper(store: Store, sync: SyncEngine, now = new Date(), paper = FIRST): Promise<PaperResult> {
  const s = settings(store, paper)
  const saved = pagesFor(store, paper)
  if (!s.feeds.length && !saved.length) throw new Error('Your newspaper has no feeds or saved pages yet: add some in Settings › Sharing & backups › Newspaper.')
  await paperFolder(store, sync)
  const seen = state(store, paper).seen

  // 1. what's new in each feed
  const errors: Record<string, string> = {}
  const fresh: (Source & { feed: PaperFeed; items: FeedItem[]; marks: string[] })[] = []
  let read = 0
  await each(s.feeds, 4, async (feed, i) => {
    try {
      const f = await readFeed(feed.url, Boolean(feed.local))
      const known = new Set(seen[feed.id] ?? [])
      const items = f.items.filter((x) => !known.has(mark(x)))
      // (newest first; where a feed gives no dates, its own order)
      if (items.every((x) => x.at !== null)) items.sort((a, b) => b.at! - a.at!)
      // all it has now counts as seen: what there's no room for isn't old news in the next paper
      // (never fewer than it has: those left out would be news again every time)
      const marks = [...new Set([...f.items.map(mark), ...known])].slice(0, Math.max(1000, f.items.length))
      // what's on your own network is only for a feed that is too, and only on its own address: it may pass on others' pages
      const host = new URL(feed.url).host
      fresh[i] = { feed, local: (url) => Boolean(feed.local) && new URL(url).host === host, lang: f.lang, items: items.slice(0, feed.max), marks }
    } catch (e) {
      errors[feed.id] = (e as Error).message
    }
    reportProgress(`Reading feed ${++read} of ${s.feeds.length}…`)
  })

  // 2. the pages you saved, then the articles, and their pictures. (The same story twice is in the paper once.)
  const told = new Set<string>()
  let names = 0
  /** which pictures of an article to get: noted in `wanted`, under the names they'll have */
  const pick = (wanted: Story['wanted']) => {
    const mine = new Set<string>()
    return (src: string) => {
      if (!s.pictures) return null
      const key = samePicture(src)
      // (the same one twice in an article: once)
      if (mine.has(key) || mine.size >= MAX_PER_ARTICLE) return null
      const name = `picture-${++names}`
      mine.add(key)
      wanted.push({ src, name })
      return name
    }
  }
  const pageErrors = new Map<string, string>()
  const readPages: Story[] = []
  let opened = 0
  await each(saved, 4, async (p, i) => {
    try {
      const wanted: Story['wanted'] = []
      const r = await readPage(p.url, pick(wanted))
      const item: FeedItem = { id: p.id, title: (r.xhtml && r.title) || p.title, url: p.url, author: '', at: null, html: '' }
      const by = new URL(r.url).host.replace(/^www\./, '')
      const made = { ...printed(item, r.xhtml || '<p>There was nothing to read on this page. It may need you to sign in, or be a file or a video.</p>'), by }
      readPages[i] = { f: { lang: r.lang, local: () => false }, item, made, wanted }
      // (hardly anything on it, like a sign-in page: a feed may have the whole story)
      if (r.length >= 200) told.add(p.url).add(r.url)
    } catch (e) {
      pageErrors.set(p.id, (e as Error).message)
    }
    reportProgress(`Getting saved page ${++opened} of ${saved.length}…`)
  })
  const pages = readPages.filter(Boolean)
  const stories: Story[] = fresh.filter(Boolean).flatMap((f) =>
    f.items
      .filter((i) => !i.url || (!told.has(i.url) && told.add(i.url)))
      .map((item) => ({ f, item, made: null, wanted: [] })),
  )
  let done = 0
  await each(stories, 4, async (t) => {
    const { url: feedUrl, whole } = t.f.feed!
    const a = await article(t.item, { feedUrl, whole, local: t.f.local, picture: pick(t.wanted) })
    t.made = printed(t.item, a.xhtml)
    reportProgress(`Getting article ${++done} of ${stories.length}…`)
  })
  const todo = [...pages, ...stories]
  const failed = Object.keys(errors).length
  const unread = `${failed ? ` ${failed} feed${failed === 1 ? '' : 's'} couldn’t be read.` : ''}${pageErrors.size ? ` ${pageErrors.size} saved page${pageErrors.size === 1 ? '' : 's'} couldn’t be read, and will be tried again next time.` : ''}`
  if (!todo.length) {
    keepState(store, fresh, errors, paper)
    keepPages(store, new Set(), pageErrors)
    // ("can't reach": the job tries again by itself, UNREACHABLE in jobs.ts – the network may be down for a moment)
    if (failed && failed === s.feeds.length) throw new Error(`None of your feeds could be read: your server can't reach them. ${Object.values(errors)[0]}`)
    // (only saved pages, and not one answered: the same. A page that's gone did answer.)
    if (!s.feeds.length && pageErrors.size && [...pageErrors.values()].every((e) => !/^\d{3} |^too |own network/.test(e))) throw new Error(`None of your saved pages could be read: your server can't reach them. ${[...pageErrors.values()][0]}`)
    return { noteId: null, articles: 0, text: `Nothing new since the last newspaper.${unread}` }
  }

  const pictures: PaperPicture[] = []
  let size = 0
  const wanted = todo.flatMap((t) => t.wanted.map((w) => ({ ...w, local: t.f.local(w.src) })))
  if (wanted.length) reportProgress('Getting the pictures…')
  await each(wanted, 6, async (w) => {
    if (size >= MAX_PICTURES) return
    const got = await fetchWithLimit(w.src, 'image/jpeg,image/png,image/webp,image/gif', MAX_PICTURE, 15_000, w.local).catch(() => null)
    const type = got && pictureType(got.data)
    // (a tiny file is a spacer or a counter)
    if (!type || got.data.length < 600 || size + got.data.length > MAX_PICTURES) return
    size += got.data.length
    pictures.push({ name: `${w.name}.${type.ext}`, mime: type.mime, data: got.data })
  })
  const files = new Map(pictures.map((p) => [p.name.replace(/\.\w+$/, ''), p.name]))
  // the pictures that came, under their full names; the others leave nothing behind
  const placed = (xhtml: string) =>
    xhtml
      .replace(/<img src="([^"]*)" alt="([^"]*)"\/>/g, (_, name: string, alt: string) => (files.has(name) ? `<img src="${files.get(name)}" alt="${alt}"/>` : ''))
      .replace(/<figure>(<figcaption>(?:(?!<\/figure>).)*<\/figcaption>)?<\/figure>|<p>\s*<\/p>/gs, '')

  // 3. the paper, as a book note
  const name = `${s.name} · ${dayOf(now)}`
  const inPaper = (all: Story[]) => all.filter((t) => t.made).map((t) => ({ ...t.made!, xhtml: placed(t.made!.xhtml) }))
  const fromFeeds = fresh.filter(Boolean).flatMap((f) => {
    const articles = inPaper(stories.filter((t) => t.f === f))
    return articles.length ? [{ title: f.feed.title + ' · ' + f.feed.kind, articles }] : []
  })
  const sections = [...(pages.length ? [{ title: 'Saved by you', articles: inPaper(pages) }] : []), ...fromFeeds]
  const data = paperEpub({
    id: `urn:uuid:${crypto.randomUUID()}`,
    name: s.name,
    date: dayOf(now),
    // (for hyphens and voices: the language most of it is in)
    language: mostCommon(todo.map((t) => t.f.lang).filter(Boolean)) ?? 'en',
    todos: s.todos ? todosFor(store, sync, now) : [],
    sections,
    missing: [...s.feeds.filter((f) => errors[f.id]), ...saved.filter((p) => pageErrors.has(p.id))].map((f) => `${f.title} couldn’t be read this time.`),
    pictures,
    at: now,
  })
  stopped()
  // (looked at again: it may have been deleted or encrypted meanwhile)
  const folderId = await paperFolder(store, sync)
  if (!ids(store).includes(paper)) throw new FeedError('This newspaper has been removed.')
  const noteId = await keepPaper(store, sync, { data, title: name, folderId, at: now.getTime() }, paper)
  keepState(store, fresh, errors, paper)
  keepPages(store, new Set(pages.map((t) => t.item.id)), pageErrors)
  await clearOld(store, sync, s.keep, now.getTime(), paper).catch((e) => log.warn(`old newspapers not cleared: ${(e as Error).message}`))
  const what = [
    pages.length && `${pages.length} page${pages.length === 1 ? '' : 's'} you saved`,
    stories.length && `${stories.length} article${stories.length === 1 ? '' : 's'} from ${fromFeeds.length} feed${fromFeeds.length === 1 ? '' : 's'}`,
  ]
  return { noteId, articles: todo.length, text: `${what.filter(Boolean).join(' and ')}.${unread}` }
}

/** Remember what was in it, for the feeds that are still there. */
function keepState(store: Store, fresh: { feed: PaperFeed; marks: string[] }[], errors: Record<string, string>, paper = FIRST) {
  const now = new Set(settings(store, paper).feeds.map((f) => f.id))
  const st = state(store, paper)
  const seen = { ...st.seen }
  for (const f of fresh) if (f && now.has(f.feed.id)) seen[f.feed.id] = f.marks
  store.setSetting(key(STATE, paper), { ...st, seen, errors: Object.fromEntries(Object.entries(errors).filter(([id]) => now.has(id))) })
}

/** The folder for papers: the one made before, wherever you moved it, or a new one. */
const findingFolder = new WeakMap<Store, Promise<string>>()
function paperFolder(store: Store, sync: SyncEngine): Promise<string> {
  // Two newspapers can be due at once, including the very first time.
  const pending = findingFolder.get(store)
  if (pending) return pending
  const folder = findPaperFolder(store, sync).finally(() => findingFolder.delete(store))
  findingFolder.set(store, folder)
  return folder
}

async function findPaperFolder(store: Store, sync: SyncEngine): Promise<string> {
  const ws = sync.getDoc(WORKSPACE_DOC)
  const id = state(store).folderId
  const m = id && ws ? getFolders(ws).get(id) : undefined
  // (not in the archive: a new one would never be seen)
  if (id && m && !readFolder(m).trashedAt && !folderArchived(id, folderRules(listFolders(ws!)))) {
    if (encryptedFolderOf({ folderId: id }, listFolders(ws!))) throw new Error('Your Newspapers folder is encrypted, so your server can’t put a newspaper in it. Move it out of the encrypted folder, or delete it to get a new one.')
    return id
  }
  let made = ''
  await sync.change(WORKSPACE_DOC, (d) => void (made = createFolder(d, { name: 'Newspapers' })))
  store.setSetting(STATE, { ...state(store), folderId: made })
  return made
}

async function keepPaper(store: Store, sync: SyncEngine, p: { data: Buffer; title: string; folderId: string; at: number }, paper = FIRST): Promise<string> {
  const file = newId()
  const name = `${p.title.replace(/[<>:"/\\|?*·]+/g, ' ').replace(/\s+/g, ' ').trim()}.epub`
  const mime = 'application/epub+zip'
  store.putAttachment({ id: file, mime, name, size: p.data.length, created_at: p.at }, p.data, 'skipped')
  const details = { key: bookKeyOf(p.data.length, p.data.subarray(0, BOOK_KEY_PART), p.data.subarray(Math.max(0, p.data.length - BOOK_KEY_PART))), title: p.title, author: '', genres: [PAPER_GENRE], series: '', seriesNo: null, cover: null, rating: null, added: p.at }
  const noteId = newId()
  // (the text first: a note that shows up is never an empty one)
  let books: ReturnType<typeof listBooks> = []
  await sync.change(noteDocName(noteId), (doc) => {
    const heading = new Y.XmlElement('heading')
    heading.setAttribute('level', 1 as unknown as string)
    heading.insert(0, [new Y.XmlText(p.title)])
    const el = new Y.XmlElement('file')
    el.setAttribute('attachmentId', file)
    el.setAttribute('name', name)
    el.setAttribute('mime', mime)
    el.setAttribute('size', p.data.length as unknown as string)
    getContent(doc).insert(0, [heading, el, new Y.XmlElement('paragraph')])
    setBookDetails(doc, file, details)
    books = listBooks(doc)
  })
  await sync.change(WORKSPACE_DOC, (ws) => {
    createNote(ws, { id: noteId, title: p.title, folderId: p.folderId })
    updateNote(ws, noteId, { book: true, books })
  })
  store.setSetting(key(STATE, paper), { ...state(store, paper), papers: [...state(store, paper).papers, { noteId, at: p.at }] })
  return noteId
}

/** Papers older than you keep them go to Recently Deleted; not one you wrote or marked something in, pinned or moved. */
async function clearOld(store: Store, sync: SyncEngine, keep: number, now: number, paper = FIRST) {
  await deleteCleared(store, sync, now, paper)
  if (!keep) return
  const st = state(store, paper)
  const meta = sync.noteMeta()
  const folderId = state(store).folderId
  const old = st.papers.filter((p) => p.at < now - keep * DAY + DAY / 2)
  const gone: { noteId: string; at: number; file: string }[] = []
  for (const { noteId } of old) {
    const n = meta.get(noteId)
    if (!n || n.trashedAt || n.sealedMeta || n.pinned || n.archivedAt || n.folderId !== folderId) continue
    const doc = sync.getDoc(noteDocName(noteId))
    if (!doc) continue
    const more = besidesBook(doc)
    if (!more.written && !more.marks && n.books[0]) gone.push({ noteId, at: now, file: n.books[0].file })
  }
  if (gone.length)
    await sync.change(WORKSPACE_DOC, (ws) => {
      for (const { noteId } of gone) if (getNotes(ws).has(noteId)) updateNote(ws, noteId, { trashedAt: now })
    })
  const looked = new Set(old.map(p => p.noteId))
  const cleared = new Set(gone.map(p => p.noteId))
  const current = state(store, paper)
  const saved = [...(current.saved ?? []), ...[...looked].filter(id => !cleared.has(id))].filter(id => meta.has(id))
  store.setSetting(key(STATE, paper), {
    ...current, saved,
    papers: current.papers.filter(p => !looked.has(p.noteId)),
    cleared: [...(current.cleared ?? []), ...gone],
  })
}

/** Papers cleared a month ago, and still in Recently Deleted as they were put there: gone for good, and their files with them. */
async function deleteCleared(store: Store, sync: SyncEngine, now: number, paper = FIRST) {
  const all = state(store, paper).cleared ?? []
  const meta = sync.noteMeta()
  const saved = state(store, paper).saved ?? []
  const keep: typeof all = []
  const gone: typeof all = []
  for (const c of all) {
    const n = meta.get(c.noteId)
    // (you took it back: yours from now on)
    if (n && n.trashedAt !== c.at) {
      saved.push(c.noteId)
      continue
    }
    ;(n && now - c.at < 30 * DAY ? keep : gone).push(c)
  }
  if (keep.length === all.length) return
  const ids = new Set(gone.map((c) => c.noteId))
  if (gone.some((c) => meta.has(c.noteId))) await sync.change(WORKSPACE_DOC, (ws) => gone.forEach((c) => deleteNoteForever(ws, c.noteId)))
  // (a copy of it in another note keeps the file)
  const used = new Set([...sync.noteMeta().values()].filter((n) => !ids.has(n.id)).flatMap((n) => n.books.map((b) => b.file)))
  for (const c of gone) if (!used.has(c.file) && !store.notesReferencing(c.file).some((id) => !ids.has(id))) store.deleteAttachment(c.file)
  store.setSetting(key(STATE, paper), { ...state(store, paper), saved, cleared: keep })
}
