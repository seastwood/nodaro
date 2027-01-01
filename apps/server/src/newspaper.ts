import crypto from 'node:crypto'
import * as Y from 'yjs'
import { folderArchived, folderRules, BOOK_KEY_PART, WORKSPACE_DOC, besidesBook, bookKeyOf, createFolder, createNote, deleteNoteForever, encryptedFolderOf, getContent, getFolders, getNotes, isoDate, listBooks, listFolders, newId, noteDocName, readFolder, setBookDetails, updateNote } from '@nodaro/core'
import { noteFilter } from './access'
import { FeedError, article, feedsInOpml, findFeed, plain, readFeed, type FeedItem } from './feeds'
import { jobSignal, reportProgress, type Jobs } from './jobs'
import { log } from './log'
import { isPrivateHost } from './netGuard'
import { paperEpub, type PaperArticle, type PaperPicture } from './paperEpub'
import type { Store } from './store'
import type { SyncEngine } from './sync'
import { Tasks } from './tasks'
import { fetchWithLimit, samePicture } from './webImport'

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
 * - The hour is in your time zone (timeZone.ts sets the server's clock to it).
 */

export interface PaperFeed {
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
  /** put in Recently Deleted by itself: when, and the file to free later */
  cleared?: { noteId: string; at: number; file: string }[]
}
export type PaperView = PaperSettings & { errors: Record<string, string>; latest: { noteId: string; at: number } | null }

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

const settings = (store: Store): PaperSettings => ({ ...DEFAULTS, ...(store.getSetting<Partial<PaperSettings>>(KEY) ?? {}) })
const state = (store: Store): State => ({ seen: {}, errors: {}, papers: [], ...(store.getSetting<Partial<State>>(STATE) ?? {}) })
const mark = (i: FeedItem) => crypto.createHash('sha1').update(i.id).digest('base64url').slice(0, 14)

export function paperView(store: Store, sync: SyncEngine): PaperView {
  const st = state(store)
  const meta = sync.noteMeta()
  const latest = st.papers.filter((p) => meta.get(p.noteId) && !meta.get(p.noteId)!.trashedAt).sort((a, b) => b.at - a.at)[0] ?? null
  return { ...settings(store), errors: st.errors, latest }
}

/** Change the settings (not the feeds). */
export function savePaper(store: Store, b: Partial<Record<keyof PaperSettings, unknown>>) {
  const cur = settings(store)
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
  if (next.enabled && (!cur.enabled || next.hour !== cur.hour || next.days.join() !== cur.days.join())) store.setSetting(STATE, { ...state(store), lastRun: Date.now() })
  store.setSetting(KEY, next)
}

const newFeed = (f: { url: string; title: string; local: boolean }): PaperFeed => ({ id: newId(), url: f.url, title: f.title.slice(0, 100), max: 5, whole: true, local: f.local })

/** Add a feed by its address or its website's. */
export async function addFeed(store: Store, typed: string) {
  const f = await findFeed(typed.slice(0, 2000))
  const s = settings(store)
  if (s.feeds.some((x) => x.url === f.url)) throw new FeedError(`“${f.title}” is in your newspaper already.`)
  if (s.feeds.length >= MAX_FEEDS) throw new FeedError(`A newspaper has room for ${MAX_FEEDS} feeds.`)
  store.setSetting(KEY, { ...s, feeds: [...s.feeds, newFeed(f)] })
}

/** Add the feeds in another reader's OPML file: how many were new, and how many there was no room for. */
export async function addOpml(store: Store, source: string): Promise<{ added: number; left: number }> {
  const listed = feedsInOpml(source).slice(0, 500)
  const local = new Map(await Promise.all([...new Set(listed.map((f) => new URL(f.url).hostname))].map(async (h) => [h, await isPrivateHost(h)] as const)))
  const s = settings(store)
  const had = new Set(s.feeds.map((f) => f.url))
  const fresh = listed.filter((f) => !had.has(f.url)).map((f) => ({ ...f, local: local.get(new URL(f.url).hostname) ?? false }))
  const room = fresh.slice(0, Math.max(0, MAX_FEEDS - s.feeds.length))
  if (fresh.length && !room.length) throw new FeedError(`A newspaper has room for ${MAX_FEEDS} feeds.`)
  store.setSetting(KEY, { ...s, feeds: [...s.feeds, ...room.map(newFeed)] })
  return { added: room.length, left: fresh.length - room.length }
}

export function changeFeed(store: Store, id: string, b: { title?: unknown; max?: unknown; whole?: unknown }) {
  const s = settings(store)
  store.setSetting(KEY, {
    ...s,
    feeds: s.feeds.map((f) =>
      f.id !== id
        ? f
        : {
            ...f,
            title: (typeof b.title === 'string' && b.title.replace(/\s+/g, ' ').trim().slice(0, 100)) || f.title,
            max: Number.isInteger(b.max) && (b.max as number) >= 1 && (b.max as number) <= MAX_EACH ? (b.max as number) : f.max,
            whole: typeof b.whole === 'boolean' ? b.whole : f.whole,
          },
    ),
  })
}

export function removeFeed(store: Store, id: string) {
  const s = settings(store)
  store.setSetting(KEY, { ...s, feeds: s.feeds.filter((f) => f.id !== id) })
  const { [id]: _seen, ...seen } = state(store).seen
  const { [id]: _error, ...errors } = state(store).errors
  store.setSetting(STATE, { ...state(store), seen, errors })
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
  const check = () => {
    const s = settings(store)
    if (!s.enabled || !s.feeds.length) return
    const due = lastPaperTime(s, Date.now())
    // (the server was off for a while: this morning's still comes, yesterday's doesn't)
    if (!due || (state(store).lastRun ?? 0) >= due || Date.now() - due > DAY / 2) return
    store.setSetting(STATE, { ...state(store), lastRun: Date.now() })
    jobs.submit({ kind: 'newspaper', title: s.name, input: {}, origin: 'user', dedupeKey: 'newspaper' })
  }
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

/** Make a paper of what's new, as a note. */
export async function makePaper(store: Store, sync: SyncEngine, now = new Date()): Promise<PaperResult> {
  const s = settings(store)
  if (!s.feeds.length) throw new Error('Your newspaper has no feeds yet: add some in Settings › Sharing & backups › Newspaper.')
  await paperFolder(store, sync)
  const seen = state(store).seen

  // 1. what's new in each feed
  const errors: Record<string, string> = {}
  const fresh: { feed: PaperFeed; local: (url: string) => boolean; lang: string; items: FeedItem[]; marks: string[] }[] = []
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

  // 2. the articles, and their pictures. (The same story in two feeds is in the paper once.)
  const told = new Set<string>()
  const todo = fresh.filter(Boolean).flatMap((f) =>
    f.items
      .filter((i) => !i.url || (!told.has(i.url) && told.add(i.url)))
      .map((item) => ({ f, item, made: null as PaperArticle | null, wanted: [] as { src: string; name: string }[] })),
  )
  let names = 0
  let done = 0
  await each(todo, 4, async (t) => {
    const mine = new Map<string, string>()
    const a = await article(t.item, {
      feedUrl: t.f.feed.url,
      whole: t.f.feed.whole,
      local: t.f.local,
      picture: (src) => {
        if (!s.pictures) return null
        const key = samePicture(src)
        // (the same one twice in an article: once)
        if (mine.has(key) || mine.size >= MAX_PER_ARTICLE) return null
        const name = `picture-${++names}`
        mine.set(key, name)
        t.wanted.push({ src, name })
        return name
      },
    })
    const lead = plain(a.xhtml.replace(/<(figcaption|pre|h\d)>.*?<\/\1>/gs, ' ').replace(/<\/?(p|li|td|tr|blockquote|br)\b[^>]*>/g, ' '))
    t.made = {
      title: t.item.title,
      by: [t.item.author, t.item.at && new Date(t.item.at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })].filter(Boolean).join(' · '),
      url: t.item.url,
      lead: lead.length > 220 ? `${lead.slice(0, 219).replace(/\s+\S*$/, '')}…` : lead,
      xhtml: a.xhtml,
    }
    reportProgress(`Getting article ${++done} of ${todo.length}…`)
  })
  if (!todo.length) {
    keepState(store, fresh, errors)
    const failed = Object.keys(errors).length
    // ("can't reach": the job tries again by itself, UNREACHABLE in jobs.ts – the network may be down for a moment)
    if (failed === s.feeds.length) throw new Error(`None of your feeds could be read: your server can't reach them. ${Object.values(errors)[0]}`)
    return { noteId: null, articles: 0, text: `Nothing new since the last newspaper.${failed ? ` ${failed} feed${failed === 1 ? '' : 's'} couldn’t be read.` : ''}` }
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
  const sections = fresh.filter(Boolean).flatMap((f) => {
    const articles = todo.filter((t) => t.f === f && t.made).map((t) => ({ ...t.made!, xhtml: placed(t.made!.xhtml) }))
    return articles.length ? [{ title: f.feed.title, articles }] : []
  })
  const data = paperEpub({
    id: `urn:uuid:${crypto.randomUUID()}`,
    name: s.name,
    date: dayOf(now),
    // (for hyphens and voices: the language most of it is in)
    language: mostCommon(todo.map((t) => t.f.lang).filter(Boolean)) ?? 'en',
    todos: s.todos ? todosFor(store, sync, now) : [],
    sections,
    missing: s.feeds.filter((f) => errors[f.id]).map((f) => `${f.title} couldn’t be read this time.`),
    pictures,
    at: now,
  })
  stopped()
  // (looked at again: it may have been deleted or encrypted meanwhile)
  const folderId = await paperFolder(store, sync)
  const noteId = await keepPaper(store, sync, { data, title: name, folderId, at: now.getTime() })
  keepState(store, fresh, errors)
  await clearOld(store, sync, s.keep, now.getTime()).catch((e) => log.warn(`old newspapers not cleared: ${(e as Error).message}`))
  const failed = Object.keys(errors).length
  return { noteId, articles: todo.length, text: `${todo.length} article${todo.length === 1 ? '' : 's'} from ${sections.length} feed${sections.length === 1 ? '' : 's'}.${failed ? ` ${failed} feed${failed === 1 ? '' : 's'} couldn’t be read.` : ''}` }
}

/** Remember what was in it, for the feeds that are still there. */
function keepState(store: Store, fresh: { feed: PaperFeed; marks: string[] }[], errors: Record<string, string>) {
  const now = new Set(settings(store).feeds.map((f) => f.id))
  const st = state(store)
  const seen = { ...st.seen }
  for (const f of fresh) if (f && now.has(f.feed.id)) seen[f.feed.id] = f.marks
  store.setSetting(STATE, { ...st, seen, errors: Object.fromEntries(Object.entries(errors).filter(([id]) => now.has(id))) })
}

/** The folder for papers: the one made before, wherever you moved it, or a new one. */
async function paperFolder(store: Store, sync: SyncEngine): Promise<string> {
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

async function keepPaper(store: Store, sync: SyncEngine, p: { data: Buffer; title: string; folderId: string; at: number }): Promise<string> {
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
  store.setSetting(STATE, { ...state(store), papers: [...state(store).papers, { noteId, at: p.at }] })
  return noteId
}

/** Papers older than you keep them go to Recently Deleted; not one you wrote or marked something in, pinned or moved. */
async function clearOld(store: Store, sync: SyncEngine, keep: number, now: number) {
  await deleteCleared(store, sync, now)
  if (!keep) return
  const st = state(store)
  const meta = sync.noteMeta()
  const old = st.papers.filter((p) => p.at < now - keep * DAY + DAY / 2)
  const gone: { noteId: string; at: number; file: string }[] = []
  for (const { noteId } of old) {
    const n = meta.get(noteId)
    if (!n || n.trashedAt || n.sealedMeta || n.pinned || n.archivedAt || n.folderId !== st.folderId) continue
    const doc = sync.getDoc(noteDocName(noteId))
    if (!doc) continue
    const more = besidesBook(doc)
    if (!more.written && !more.marks && n.books[0]) gone.push({ noteId, at: now, file: n.books[0].file })
  }
  if (gone.length)
    await sync.change(WORKSPACE_DOC, (ws) => {
      for (const { noteId } of gone) if (getNotes(ws).has(noteId)) updateNote(ws, noteId, { trashedAt: now })
    })
  const looked = new Set(old.map((p) => p.noteId))
  store.setSetting(STATE, { ...state(store), papers: state(store).papers.filter((p) => !looked.has(p.noteId)), cleared: [...(state(store).cleared ?? []), ...gone] })
}

/** Papers cleared a month ago, and still in Recently Deleted as they were put there: gone for good, and their files with them. */
async function deleteCleared(store: Store, sync: SyncEngine, now: number) {
  const all = state(store).cleared ?? []
  const meta = sync.noteMeta()
  const keep: typeof all = []
  const gone: typeof all = []
  for (const c of all) {
    const n = meta.get(c.noteId)
    // (you took it back: yours from now on)
    if (n && n.trashedAt !== c.at) continue
    ;(n && now - c.at < 30 * DAY ? keep : gone).push(c)
  }
  if (keep.length === all.length) return
  const ids = new Set(gone.map((c) => c.noteId))
  if (gone.some((c) => meta.has(c.noteId))) await sync.change(WORKSPACE_DOC, (ws) => gone.forEach((c) => deleteNoteForever(ws, c.noteId)))
  // (a copy of it in another note keeps the file)
  const used = new Set([...sync.noteMeta().values()].filter((n) => !ids.has(n.id)).flatMap((n) => n.books.map((b) => b.file)))
  for (const c of gone) if (!used.has(c.file) && !store.notesReferencing(c.file).some((id) => !ids.has(id))) store.deleteAttachment(c.file)
  store.setSetting(STATE, { ...state(store), cleared: keep })
}
