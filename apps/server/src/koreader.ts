import crypto from 'node:crypto'
import fs from 'node:fs'
import type http from 'node:http'
import { BOOK_KEY_PART, WORKSPACE_DOC, bookKeyOf, encryptedFolderOf, isBookFile, listFolders, type ShelfBook } from '@nodaro/core'
import { EpubPlaces, comicCfi, comicPage } from './bookPlace'
import { RateLimit, clientIp } from './demo'
import { log } from './log'
import { serveCatalog } from './opds'
import type { Store } from './store'
import type { SyncEngine } from './sync'

/**
 * Reading progress with KOReader
 * ==============================
 *
 * KOReader (on a Kindle, Kobo…) has a "Progress sync" that talks to a small server. This is that
 * server, at `/koreader` (its protocol: plugins/kosync.koplugin in KOReader, and koreader-sync-server):
 *
 *   GET /users/auth, GET /syncs/progress/<document>, PUT /syncs/progress
 *
 * - A name and password of its own, which open nothing but this (and the catalogue below). KOReader sends
 *   the password's MD5; only a hash of that is kept.
 * - KOReader names a book by a hash of the file (or of its name). It's found among the books in your
 *   notes by that, or by title and author when KOReader sends them; otherwise you say which it is.
 *   Books it only asked about are remembered too (`asked`), with why they got nothing, so you can.
 * - Its place goes where the app's own places are (`reading` in the workspace, one entry per note and
 *   device), so every device follows it; and it gets the latest place of any of them.
 * - Books in encrypted folders are left out: the server can't read them.
 *
 * With "download books" switched on (`catalog`), the same name and password also open a catalogue of the books
 * and newspapers in your notes at `/koreader/opds` (OPDS 1.2, which other reading apps know too; opds.ts).
 */

const KEY = 'koreader'
const NAME = 'nodaro'
const MAX_DOCS = 300
const MAX_ASKED = 100
/** how soon after getting a place KOReader's own says what came of it */
const TRY_MS = 10 * 60_000

/** What KOReader got when it asked for a book's place, or why it got none. */
type Outcome =
  | 'sent'
  /** its own place is the latest */
  | 'own'
  /** not one of your books, as far as can be told */
  | 'unmatched'
  /** not opened in Nodaro yet */
  | 'unread'
  /** only EPUB and CBZ have places that KOReader knows */
  | 'format'
  /** its copy is laid out differently */
  | 'edition'
  /** only a percentage is known */
  | 'percent'
interface Asked {
  at: number
  outcome: Outcome
  /** the book you said it is, for one that KOReader hasn't sent a place of */
  book?: string
  /** the place it got for a copy that may be laid out differently, until KOReader says where it is */
  tried?: { at: number; place: number; fraction: number }
  /** it went to the start of the book (`progress`) for that place */
  failed?: { place: number; progress: string }
}

interface Doc {
  /** as KOReader sent it */
  progress: string
  percentage: number
  device: string
  deviceId: string
  at: number
  title?: string
  author?: string
  filename?: string
  /** the book you said it is ('': none of yours) */
  book?: string
  /** its place was found in the book itself, so the book's places likely mean the same to KOReader (false: it isn't there) */
  exact?: boolean
}
interface Saved {
  /** SHA-256 of the MD5 that KOReader sends */
  secret: string
  docs: Record<string, Doc>
  /** what it asked for last, per book */
  asked?: Record<string, Asked>
  /** the books can be downloaded too: only once you say so */
  catalog?: boolean
}
interface Place {
  cfi: string
  fraction: number
  at: number
  on: string
}
/** a device's places in a note's books */
type Entry = { places?: Record<string, Place> }
interface Copy {
  noteId: string
  book: ShelfBook
  key: string
}

export interface KoreaderView {
  on: boolean
  username: string
  /** the books can be downloaded with the same name and password */
  catalog: boolean
  /** books KOReader told or asked about, the latest first (percentage null: only asked) */
  books: { id: string; title: string; author: string; device: string; percentage: number | null; at: number; book: string | null; asked?: { at: number; outcome: Outcome } }[]
}

export class KoreaderError extends Error {}

const md5 = (s: string | Buffer) => crypto.createHash('md5').update(s).digest('hex')
const sha = (s: string) => crypto.createHash('sha256').update(s).digest()
const words = (s: string) => s.normalize('NFKD').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

/** The names a book's file may have on the e-reader: as it is here, or as Calibre and KOReader make them. */
function fileNames({ name, title, author }: ShelfBook): string[] {
  const ext = /\.\w+$/.exec(name)?.[0] ?? ''
  if (!title || !author) return [name]
  const both = [`${title} - ${author}${ext}`, `${author} - ${title}${ext}`]
  return [name, ...both, ...both.map((n) => n.replace(/[\\/:*?"<>|]/g, '_'))]
}

/** the name of its entries among the app's devices */
const deviceEntry = (d: Doc) => `koreader${sha(d.deviceId || d.device).toString('hex').slice(0, 12)}`

/** "Kindle": what the app calls the device ("your Kindle"). */
export function deviceName(model: string): string {
  const known = ['Kindle', 'Kobo', 'PocketBook', 'reMarkable', 'Cervantes'].find((n) => model.toLowerCase().includes(n.toLowerCase()))
  return known ?? 'KOReader device'
}

export class Koreader {
  /** by attachment: files never change */
  private files = new Map<string, { hash: string; key: string }>()
  private wrong = new RateLimit(20, 60_000)

  constructor(
    private store: Store,
    private sync: SyncEngine,
  ) {}

  private saved = () => this.store.getSetting<Saved | null>(KEY)
  private doc = (s: Saved, id: string): Doc | undefined => (Object.hasOwn(s.docs, id) ? s.docs[id] : undefined)
  private askedFor = (s: Saved, id: string): Asked | undefined => (s.asked && Object.hasOwn(s.asked, id) ? s.asked[id] : undefined)

  // --- Settings -----------------------------------------------------------

  view(): KoreaderView {
    const s = this.saved()
    const copies = s ? this.copies() : []
    return {
      on: Boolean(s),
      username: NAME,
      catalog: Boolean(s?.catalog),
      books: [...new Set([...Object.keys(s?.docs ?? {}), ...Object.keys(s?.asked ?? {})])]
        .map((id) => {
          const d = s && this.doc(s, id)
          const a = s && this.askedFor(s, id)
          return {
            id,
            title: d?.title || d?.filename || '',
            author: d?.author ?? '',
            device: deviceName(d?.device ?? ''),
            percentage: d?.percentage ?? null,
            at: d?.at ?? a?.at ?? 0,
            book: this.find(copies, id, d ?? a ?? undefined)[0]?.key ?? null,
            ...(a ? { asked: { at: a.at, outcome: a.outcome } } : {}),
          }
        })
        .sort((a, b) => Math.max(b.at, b.asked?.at ?? 0) - Math.max(a.at, a.asked?.at ?? 0)),
    }
  }

  /** Turn it on, or give it another password. It's only shown now. */
  setUp(): KoreaderView & { password: string } {
    // (typed on an e-reader: no capitals, nothing that looks like something else)
    const letters = 'abcdefghjkmnpqrstuvwxyz23456789'
    const password = Array.from({ length: 12 }, () => letters[crypto.randomInt(letters.length)]).join('')
    this.store.setSetting(KEY, { secret: sha(md5(password)).toString('hex'), docs: this.saved()?.docs ?? {}, asked: this.saved()?.asked, catalog: this.saved()?.catalog } satisfies Saved)
    return { ...this.view(), password }
  }

  /** Let KOReader download the books in your notes, or not. */
  setCatalog(on: boolean): KoreaderView {
    const s = this.saved()
    if (!s) throw new KoreaderError('Turn KOReader on first.')
    this.store.setSetting(KEY, { ...s, catalog: on })
    return this.view()
  }

  turnOff(): KoreaderView {
    this.store.setSetting(KEY, null)
    return this.view()
  }

  /** Say which book one is (null: none of them), and take over its place. */
  async link(id: string, book: string | null): Promise<KoreaderView> {
    const s = this.saved()
    const d = s && this.doc(s, id)
    const a = s && this.askedFor(s, id)
    if (!s || (!d && !a)) throw new KoreaderError('KOReader hasn’t told about that book.')
    const copies = this.copies()
    if (book !== null && !copies.some((c) => c.key === book)) throw new KoreaderError('That book isn’t in your notes any more.')
    if (a) {
      a.book = book ?? ''
      delete a.tried
      delete a.failed
    }
    if (!d) {
      this.store.setSetting(KEY, s)
      return this.view()
    }
    // (the book it was taken for doesn't keep its place)
    const was = this.find(copies, id, d).filter((c) => c.key !== book)
    if (was.length)
      await this.sync.change(WORKSPACE_DOC, (ws) => {
        const map = ws.getMap<Entry>('reading')
        for (const { noteId, key } of was) {
          const name = `${noteId}:${deviceEntry(d)}`
          const { [key]: place, ...rest } = map.get(name)?.places ?? {}
          if (place?.at !== d.at) continue
          if (Object.keys(rest).length) map.set(name, { places: rest })
          else map.delete(name)
        }
      })
    const matched = this.find(copies, id, d).some((c) => c.key === book)
    d.book = book ?? ''
    delete d.exact
    if (!matched) this.yieldTo(d, this.latest(copies.filter((c) => c.key === book)))
    this.store.setSetting(KEY, s)
    if (book !== null) await this.keep(id, d)
    return this.view()
  }

  /** The first place of a copy, or of one that's only now known to be this book: where it was opened isn't reading on, when you're further here. */
  private yieldTo(d: Doc, here: Place | null): boolean {
    if (!here?.cfi || d.percentage >= here.fraction) return false
    d.at = Math.min(d.at, here.at - 1)
    return true
  }

  // --- which book -----------------------------------------------------------

  /** The books in your notes the server can read, with their keys. */
  private copies(): Copy[] {
    const ws = this.sync.getDoc(WORKSPACE_DOC)
    if (!ws) return []
    const folders = listFolders(ws)
    const out: Copy[] = []
    for (const n of this.sync.noteMeta().values()) {
      if (!n.books.length || n.trashedAt || n.sealedMeta || encryptedFolderOf(n, folders)) continue
      for (const book of n.books) {
        const key = isBookFile(book.name, book.mime) ? (book.key ?? this.file(book.file)?.key) : undefined
        if (key) out.push({ noteId: n.id, book, key })
      }
    }
    return out
  }

  /** KOReader's hash of a book's file (its `util.partialMD5`: 1 KB at 0, 1 KB, 4 KB, 16 KB…), and Nodaro's key. */
  private file(id: string): { hash: string; key: string } | null {
    const had = this.files.get(id)
    if (had) return had
    let fd: number | null = null
    try {
      fd = fs.openSync(this.store.blobPath(id), 'r')
      const { size } = fs.fstatSync(fd)
      const part = (at: number, length: number) => {
        const b = Buffer.alloc(length)
        return b.subarray(0, fs.readSync(fd!, b, 0, length, at))
      }
      const h = crypto.createHash('md5')
      for (let i = -1; i <= 10; i++) {
        // (Lua's lshift(1024, -2) is 0: a shift takes the lowest 5 bits)
        const at = i < 0 ? 0 : 1024 * 4 ** i
        if (at >= size) break
        h.update(part(at, 1024))
      }
      const f = { hash: h.digest('hex'), key: bookKeyOf(size, part(0, BOOK_KEY_PART), part(Math.max(0, size - BOOK_KEY_PART), BOOK_KEY_PART)) }
      this.files.set(id, f)
      return f
    } catch {
      return null // its file isn't here (yet)
    } finally {
      if (fd !== null) fs.closeSync(fd)
    }
  }

  /** The notes with the book KOReader means; none when that isn't clear. */
  private find(copies: Copy[], id: string, d: Partial<Doc> | undefined): Copy[] {
    const one = (some: Copy[]) => (new Set(some.map((c) => c.key)).size === 1 ? copies.filter((c) => c.key === some[0].key) : [])
    if (d?.book === '') return []
    if (d?.book) return copies.filter((c) => c.key === d.book)
    const same = one(copies.filter((c) => this.file(c.book.file)?.hash === id))
    if (same.length) return same
    const exactly = one(copies.filter((c) => md5(c.book.name) === id))
    const named = exactly.length ? exactly : one(copies.filter((c) => fileNames(c.book).some((n) => md5(n) === id)))
    if (named.length || !d?.title) return named
    const by = new Set(words(d.author ?? '').split(' ').filter((w) => w.length > 1))
    return one(copies.filter((c) => c.book.title && words(c.book.title) === words(d.title!) && (!by.size || !c.book.author || words(c.book.author).split(' ').some((w) => by.has(w)))))
  }

  // --- places -----------------------------------------------------------------

  private epub(c: Copy): EpubPlaces | null {
    if (!/\.epub$/i.test(c.book.name) && c.book.mime !== 'application/epub+zip') return null
    try {
      return new EpubPlaces(fs.readFileSync(this.store.blobPath(c.book.file)))
    } catch (e) {
      log.warn(`KOReader: couldn’t look up a place in a book (${(e as Error).message})`)
      return null
    }
  }
  private isComic = (c: Copy) => /\.cbz$/i.test(c.book.name)

  /** Keep KOReader's place where the app's own are. */
  private async keep(id: string, d: Doc) {
    const found = this.find(this.copies(), id, d)
    if (!found.length) return
    const device = deviceEntry(d)
    const kept = this.sync.getDoc(WORKSPACE_DOC)?.getMap<Entry>('reading')
    if (found.every(({ noteId, key }) => (kept?.get(`${noteId}:${device}`)?.places?.[key]?.at ?? 0) >= d.at)) return
    const c = found[0]
    const sameFile = this.file(c.book.file)?.hash === id
    let cfi: string | null = null
    // (undefined: its place doesn't tell, like the top of a chapter)
    let exact: boolean | undefined = true
    if (this.isComic(c)) cfi = /^[1-9]\d{0,5}$/.test(d.progress) ? comicCfi(Number(d.progress)) : null
    else {
      const book = this.epub(c)
      const at = book?.toCfi(d.progress)
      cfi = at?.cfi ?? null
      exact = at?.whole ? true : !at || at.missing ? false : undefined
      // another file of the book (another edition?): only when the chapter is about where KOReader is
      const span = cfi && !sameFile ? book!.span(cfi) : null
      if (cfi && !sameFile && (!span || d.percentage < span[0] - 0.1 || d.percentage > span[1] + 0.1)) cfi = null
    }
    // (saved anew: another book's place may have come in meanwhile)
    const s = this.saved()
    if (s && Object.hasOwn(s.docs, id)) {
      s.docs[id].exact = cfi === null ? false : (exact ?? s.docs[id].exact)
      this.store.setSetting(KEY, s)
    }
    const place: Place = { cfi: cfi ?? '', fraction: d.percentage, at: d.at, on: deviceName(d.device) }
    await this.sync.change(WORKSPACE_DOC, (ws) => {
      const map = ws.getMap<Entry>('reading')
      for (const { noteId, key } of found) {
        const name = `${noteId}:${device}`
        map.set(name, { places: { ...map.get(name)?.places, [key]: place } })
      }
    })
  }

  /** The latest place in a book, on any device. */
  private latest(copies: Copy[]): Place | null {
    const map = this.sync.getDoc(WORKSPACE_DOC)?.getMap<Entry>('reading')
    const keys = new Map(copies.map((c) => [c.noteId, c.key]))
    let best: Place | null = null
    map?.forEach((e, name) => {
      const key = keys.get(name.slice(0, name.lastIndexOf(':')))
      const p = key ? e?.places?.[key] : undefined
      if (p && typeof p.at === 'number' && typeof p.cfi === 'string' && typeof p.fraction === 'number' && p.at > (best?.at ?? 0)) best = p
    })
    return best
  }

  /** What KOReader gets for a book: the latest place, when it can be told. What came of it is kept for Settings. */
  private answer(id: string): Record<string, unknown> {
    const s = this.saved()
    if (!s) return {}
    const d = this.doc(s, id)
    const was = this.askedFor(s, id)
    const { outcome, place, tried } = this.look(id, d, was)
    const now: Asked = { at: Date.now(), outcome, book: was?.book, tried: tried ?? was?.tried, failed: was?.failed }
    // (the ones you matched stay longest)
    const asked = Object.entries({ ...s.asked, [id]: now }).sort(([, x], [, y]) => Number(Boolean(y.book)) - Number(Boolean(x.book)) || y.at - x.at)
    // (a new one always gets in)
    const kept = asked.slice(0, MAX_ASKED)
    if (!kept.some(([k]) => k === id)) kept[kept.length - 1] = [id, now]
    this.store.setSetting(KEY, { ...s, asked: Object.fromEntries(kept) })
    if (place) return place
    return d ? { document: id, progress: d.progress, percentage: d.percentage, device: d.device, device_id: d.deviceId, timestamp: Math.floor(d.at / 1000) } : {}
  }

  private look(id: string, d: Doc | undefined, asked: Asked | undefined): { outcome: Outcome; place?: Record<string, unknown>; tried?: Asked['tried'] } {
    const found = this.find(this.copies(), id, d ?? asked)
    if (!found.length) return { outcome: 'unmatched' }
    const p = this.latest(found)
    if (!p) return { outcome: d ? 'own' : 'unread' }
    if (p.at <= (d?.at ?? 0)) return { outcome: 'own' }
    const c = found[0]
    const book = this.isComic(c) ? null : this.epub(c)
    if (!book && !this.isComic(c)) return { outcome: 'format' }
    if (!p.cfi) return { outcome: 'percent' }
    // KOReader goes to the start of the book for a place it can't find. Another copy is mostly the same inside
    // (Calibre only writes its details into it), so it's tried until KOReader's own places show that it isn't.
    const sure = this.file(c.book.file)?.hash === id
    if (!sure && (d?.exact === false || asked?.failed?.place === p.at)) return { outcome: 'edition' }
    const progress = book ? book.toPath(p.cfi) : comicPage(p.cfi)
    if (!progress) return { outcome: 'edition' }
    return {
      outcome: 'sent',
      tried: sure ? undefined : { at: Date.now(), place: p.at, fraction: p.fraction },
      place: { document: id, progress: String(progress), percentage: Math.round(p.fraction * 10_000) / 10_000, device: p.on || 'Nodaro', device_id: 'nodaro', timestamp: Math.floor(p.at / 1000) },
    }
  }

  private async take(b: Record<string, unknown>): Promise<{ document: string; timestamp: number } | null> {
    const text = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '')
    const id = text(b.document, 200)
    const percentage = Number(b.percentage)
    const progress = typeof b.progress === 'number' ? String(b.progress) : text(b.progress, 2000)
    const device = text(b.device, 100)
    if (!/^[A-Za-z0-9_]{1,64}$/.test(id) || !(percentage >= 0 && percentage <= 1) || !progress || !device) return null
    const s = this.saved()
    if (!s) return null
    const was = this.doc(s, id)
    const asked = this.askedFor(s, id)
    // it went to the start for a place its copy doesn't have: that isn't where you are
    const tried = asked?.tried
    if (asked && tried && percentage < 0.02 && tried.fraction > 0.05 && Date.now() - tried.at < TRY_MS && was?.progress !== progress) asked.failed = { place: tried.place, progress }
    if (asked) delete asked.tried
    if (asked?.failed?.progress === progress) {
      this.store.setSetting(KEY, s)
      return { document: id, timestamp: Math.floor(Date.now() / 1000) }
    }
    const deviceId = text(b.device_id, 100)
    // closed again where it was: that isn't reading on, and must not win from a device that did
    const still = was && was.progress === progress && was.deviceId === deviceId && was.device === device
    const meta = (b.metadata && typeof b.metadata === 'object' ? b.metadata : {}) as Record<string, unknown>
    const d: Doc = {
      progress,
      percentage,
      device,
      deviceId,
      at: still ? was.at : Date.now(),
      title: text(meta.title, 300) || was?.title,
      author: text(meta.authors, 300).replace(/\n/g, ', ') || was?.author,
      filename: text(meta.filename, 300) || was?.filename,
      book: was?.book ?? asked?.book,
      exact: was?.exact,
    }
    // (later than any place known, also when another device's clock is ahead)
    const copies = this.copies()
    const found = this.find(copies, id, d)
    const here = found.length ? this.latest(found) : null
    const first = found.length > 0 && (!was || !this.find(copies, id, was).length)
    if (!(first && this.yieldTo(d, here)) && !still) d.at = Math.max(d.at, (here?.at ?? 0) + 1)
    const docs = Object.entries({ ...s.docs, [id]: d }).sort(([, x], [, y]) => y.at - x.at)
    this.store.setSetting(KEY, { ...s, docs: Object.fromEntries(docs.slice(0, MAX_DOCS)) })
    await this.keep(id, d)
    return { document: id, timestamp: Math.floor(d.at / 1000) }
  }

  // --- what KOReader asks ---------------------------------------------------------

  /** Answer KOReader. Everything but these three questions and the catalogue, and everything without the password, is refused. */
  async serve(req: http.IncomingMessage, res: http.ServerResponse, path: string, body: () => Promise<Buffer>, query = new URLSearchParams()): Promise<void> {
    const reply = (status: number, b: unknown) => {
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
      res.end(JSON.stringify(b))
    }
    const s = this.saved()
    if (!s) return reply(404, { message: 'KOReader isn’t turned on in Nodaro: Settings › Sharing & backups › KOReader.' })
    if (path === '/opds' || path.startsWith('/opds/')) {
      if (!s.catalog) return reply(404, { message: 'Downloading books isn’t turned on in Nodaro: Settings › Sharing & backups › KOReader.' })
      const given = /^Basic\s+(\S+)$/i.exec(req.headers.authorization ?? '')?.[1]
      const [, name, pass] = /^([^:]*):(.*)$/s.exec(Buffer.from(given ?? '', 'base64').toString('utf8')) ?? []
      const ok = crypto.timingSafeEqual(sha(md5(pass ?? '')), Buffer.from(s.secret, 'hex'))
      if (name?.trim().toLowerCase() !== NAME || !ok) {
        // (apps ask without a password first: that isn't a try)
        const slow = given !== undefined && !this.wrong.allow(clientIp(req))
        if (!slow) res.setHeader('WWW-Authenticate', 'Basic realm="Nodaro", charset="UTF-8"')
        return reply(slow ? 429 : 401, { message: slow ? 'Too many tries: wait a minute.' : 'Enter the name and password from Nodaro’s settings.' })
      }
      return serveCatalog(this.store, this.sync, req, res, path.slice('/opds'.length), query)
    }
    if (path === '/users/create') return reply(402, { message: 'Choose Login instead, with the name and password from Nodaro’s settings.' })
    const user = String(req.headers['x-auth-user'] ?? '').trim().toLowerCase()
    const right = crypto.timingSafeEqual(sha(String(req.headers['x-auth-key'] ?? '')), Buffer.from(s.secret, 'hex'))
    if (user !== NAME || !right) {
      const slow = !this.wrong.allow(clientIp(req))
      return reply(slow ? 429 : 401, { message: slow ? 'Too many tries: wait a minute.' : 'Nodaro didn’t accept the name or password.' })
    }
    if (path === '/users/auth' && req.method === 'GET') return reply(200, { authorized: 'OK' })
    const doc = /^\/syncs\/progress\/([A-Za-z0-9_]{1,64})$/.exec(path)
    if (doc && req.method === 'GET') return reply(200, this.answer(doc[1]))
    if (path === '/syncs/progress' && req.method === 'PUT') {
      let b: unknown = null
      try {
        b = JSON.parse((await body()).toString('utf8'))
      } catch {
        /* refused below */
      }
      const kept = b && typeof b === 'object' ? await this.take(b as Record<string, unknown>) : null
      return kept ? reply(200, kept) : reply(403, { message: 'Invalid request' })
    }
    reply(404, { message: 'Not found' })
  }
}
