import { execFile } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Worker } from 'node:worker_threads'
import Database from 'better-sqlite3'
import { log } from './log'
import { officeText } from './office'
import { tesseractAvailable } from './printReader'
import { toFtsQuery } from './store'

/**
 * The file library
 * ================
 *
 * A big folder of files that stays where it is – a city's as-builts, a company's drawings – made
 * searchable without bringing it into the notes. The folders are named in the server's own settings
 * (NODARO_FILE_LIBRARY), never in the app: whoever has the app's key could otherwise read any file here.
 *
 * - **Only read.** Nothing in the folders is written, moved or copied, and nothing goes to the devices
 *   but the file you open.
 * - **Found at once, read bit by bit.** A scan lists every file, so names and folders are searchable
 *   within minutes. What the sheets say is read after that, file by file, at the lowest priority: the
 *   text a PDF has (poppler's pdftotext), and scans with Tesseract. Both run as programs of their own, as
 *   a sheet can be enormous and the server has to go on answering. Not in the jobs list: tens of
 *   thousands of files would bury everything else there.
 * - **The index is its own database** (<data>/library/index.db), and isn't backed up: it's made again
 *   from the files.
 * - **Searches run in a thread of their own**: with 100,000 files, a word that's on most sheets takes
 *   seconds, and syncing the notes can't wait for that.
 * - **Year and kind of work** come from the names of the file and its folders, which is where archives
 *   like this keep them.
 */

export class LibraryError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message)
  }
}

/** The kinds of work, by the words in a path ("Storm Sewer/1998/Elm St.pdf"). */
export const WORK: { id: string; label: string; words: RegExp }[] = [
  { id: 'water', label: 'Water', words: /\b(water ?(mains?|lines?)?|wtr|hydrants?)\b/ },
  { id: 'storm', label: 'Storm sewer', words: /\b(storm ?(water|sewers?|drains?)?|drainage|culverts?)\b/ },
  { id: 'sanitary', label: 'Sanitary sewer', words: /\b(sanitary|waste ?water|lift stations?|force ?mains?|sewers?)\b/ },
  { id: 'electrical', label: 'Electrical', words: /\b(electric(al)?|street ?lights?|lighting|traffic signals?)\b/ },
  { id: 'streets', label: 'Streets', words: /\b(streets|roads|paving|pavement|sidewalks?|curbs?|(street|road) (projects?|improvements?|reconstruction|widening))\b/ },
  { id: 'grading', label: 'Grading', words: /\b(grad(es|ing)|earthworks?)\b/ },
  { id: 'buildings', label: 'Buildings', words: /\b(buildings?|bldgs?|architectural|commercial|facilit(y|ies)|city hall|(fire|police) stations?)\b/ },
]

/** "ElmSt_1998-WTR.pdf" as words: split at signs, and where small letters meet capitals or digits. */
export const pathWords = (p: string) =>
  p
    .replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2')
    .replace(/(\p{L})(\d)/gu, '$1 $2')
    .replace(/(\d)(\p{L})/gu, '$1 $2')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()

export function workIn(p: string): string[] {
  // (storm and waste water aren't the water mains, and a storm sewer isn't the sanitary one)
  let words = pathWords(p).toLowerCase()
  const found = new Set<string>()
  for (const id of ['storm', 'sanitary', 'water', 'electrical', 'streets', 'grading', 'buildings']) {
    const re = new RegExp(WORK.find((w) => w.id === id)!.words, 'g')
    if (!re.test(words)) continue
    found.add(id)
    words = words.replace(re, ' ')
  }
  return WORK.map((w) => w.id).filter((id) => found.has(id))
}

/** The year a path says: in the name of the nearest folder that has one, else in the file's own. */
export function yearIn(p: string, now = new Date().getFullYear()): number | null {
  const parts = p.split('/')
  const name = parts.pop() ?? ''
  for (const part of [...parts.reverse(), name]) {
    const years = [...part.matchAll(/(?<!\d)(?:18|19|20)\d\d(?!\d)/g)].map((m) => Number(m[0])).filter((y) => y >= 1850 && y <= now + 1)
    if (years.length) return years[years.length - 1]
  }
  return null
}

const PICTURE = /^(png|jpe?g|tiff?|bmp|webp)$/
const OFFICE = /^(docx|xlsx|pptx)$/
const TEXT = /^(txt|csv|tsv|md)$/
/** files that only the system or a program has a use for */
const NOISE = /^(\.|~\$|thumbs\.db$|desktop\.ini$)|\.(tmp|bak|lnk|dwl2?)$/i
const readable = (ext: string) => ext === 'pdf' || PICTURE.test(ext) || OFFICE.test(ext) || TEXT.test(ext)

const PAGE_SIZE = 50
/** a page's text, a file's pages and an Office file: more than this isn't read */
const MAX_TEXT = 200_000
const MAX_PAGES = 2000
const MAX_OFFICE = 20 * 1024 * 1024
const MAX_UNPACKED = 8 * 1024 * 1024
/** letters a PDF's page has to have, or it's taken for a scan */
const FEW_LETTERS = 40
/** the long side a sheet is drawn at to read it, in pixels: small print on a 24 × 36 inch sheet needs it */
const SHEET_PX = 6000
const RESCAN_MS = 6 * 60 * 60_000

type Need = 'poppler' | 'tesseract'
type Lost = Pick<FileRow, 'id' | 'path' | 'size' | 'mtime'>
interface FileRow {
  id: number
  root: string
  path: string
  ext: string
  size: number
  mtime: number
}

export interface LibraryHit {
  id: number
  name: string
  /** the folders it's in, below the library's own */
  folder: string
  size: number
  year: number | null
  work: string[]
  pages: number | null
  /** the page your words are on (none: they're in its name, or nothing was searched for) */
  page: number | null
  /** the words around them, marked [[like this]] */
  snippet: string
  /** not read yet: only its name is searched */
  unread: boolean
}
export interface LibraryQuery {
  q?: string
  folder?: string
  work?: string
  year?: number | null
  offset?: number
}
export interface LibraryView {
  on: boolean
  files: number
  /** files whose text is searchable, and how many are still to be read */
  read: number
  waiting: number
  failed: number
  /** scans and PDFs that can't be read until this is installed on the server */
  needs: { tool: Need; files: number }[]
  paused: boolean
  scanning: boolean
  scannedAt: number | null
  /** library folders that can't be reached now */
  away: string[]
  /** folders in them that the server isn't allowed to open, or couldn't */
  closed: number
  folders: { name: string; files: number }[]
  work: { id: string; label: string; files: number }[]
  years: { year: number; files: number }[]
}

interface Settings {
  getSetting<T>(key: string): T | null
  setSetting(key: string, value: unknown): void
}

export class FileLibrary {
  private db: Database.Database | null = null
  private asker: Asker | null = null
  private roots: string[]
  private stopped = new AbortController()
  private scanning: Promise<void> | null = null
  private reading: Promise<unknown> | null = null
  private taken = new Set<number>()
  private away = new Set<string>()
  private timer: NodeJS.Timeout | null = null
  private facets: { at: number; value: Pick<LibraryView, 'folders' | 'work' | 'years'> } | null = null

  constructor(
    dataDir: string,
    folders: string[],
    private settings: Settings,
    private readers = 1,
  ) {
    this.roots = [...new Set(folders.map((f) => path.resolve(f)))]
    // (one inside another would list its files twice)
    this.roots = this.roots.filter((r) => !this.roots.some((o) => o !== r && r.startsWith(o.endsWith(path.sep) ? o : o + path.sep)))
    if (!this.roots.length) return
    const dir = path.join(dataDir, 'library')
    fs.mkdirSync(dir, { recursive: true })
    this.db = new Database(path.join(dir, 'index.db'))
    this.db.pragma('journal_mode = WAL')
    this.db.pragma('synchronous = NORMAL')
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS files (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        root TEXT NOT NULL,
        path TEXT NOT NULL,
        folder TEXT NOT NULL,
        ext TEXT NOT NULL,
        size INTEGER NOT NULL,
        mtime INTEGER NOT NULL,
        year INTEGER,
        work TEXT NOT NULL,
        status TEXT NOT NULL,
        needs TEXT,
        pages INTEGER,
        scan INTEGER NOT NULL,
        UNIQUE (root, path)
      );
      CREATE INDEX IF NOT EXISTS files_status ON files(status, mtime);
      CREATE TABLE IF NOT EXISTS pages (id INTEGER PRIMARY KEY, file INTEGER NOT NULL, page INTEGER NOT NULL, UNIQUE (file, page));
      CREATE VIRTUAL TABLE IF NOT EXISTS words USING fts5(name, body, tokenize = 'unicode61 remove_diacritics 2', prefix = '2 3');
    `)
    this.asker = new Asker(path.join(dir, 'index.db'))
  }

  get on() {
    return Boolean(this.db)
  }

  private must(): Database.Database {
    if (!this.db) throw new LibraryError(404, 'This server has no file library. Settings › Sharing & backups says how to add one.')
    return this.db
  }

  /** List the files now and every few hours, and read what's new. */
  start() {
    if (!this.db) return
    // (it may have been the server that couldn't, not the file)
    this.db.prepare("UPDATE files SET status = 'pending' WHERE status = 'failed'").run()
    void this.scan()
    this.timer = setInterval(() => void this.scan(), RESCAN_MS)
    this.timer.unref()
  }

  async stop() {
    this.stopped.abort()
    if (this.timer) clearInterval(this.timer)
    await this.asker?.stop()
    await this.scanning
    await this.reading
    this.db?.close()
    this.db = null
  }

  setPaused(paused: boolean) {
    this.must()
    this.settings.setSetting('library.paused', paused)
    if (!paused) this.read()
  }
  private get paused() {
    return this.settings.getSetting<boolean>('library.paused') === true
  }

  // --- listing the files ------------------------------------------------------

  /** Look for new, changed and deleted files. `again`: also try the ones that couldn't be read. */
  scan(again = false): Promise<void> {
    const db = this.must()
    if (again) db.prepare("UPDATE files SET status = 'pending' WHERE status = 'failed'").run()
    return (this.scanning ??= this.list(db)
      .catch((e) => log.warn(`file library: ${(e as Error).message}`))
      .finally(() => {
        this.scanning = null
        this.facets = null
        if (!this.stopped.signal.aborted) this.read()
      }))
  }

  private async list(db: Database.Database) {
    const scan = Date.now()
    const newest = (db.prepare('SELECT MAX(id) AS id FROM files').get() as { id: number | null }).id ?? 0
    const missing: Lost[] = []
    let shut = 0
    for (const root of this.roots) {
      if (!(await reachable(root))) {
        // (a share that isn't mounted: what's known of it stays)
        this.away.add(root)
        log.warn('file library: a folder can’t be reached, or is empty')
        continue
      }
      this.away.delete(root)
      /** folders that couldn't be opened: their files aren't taken for deleted */
      const closed: string[] = []
      let batch: { rel: string; size: number; mtime: number }[] = []
      const save = () => {
        this.save(db, root, scan, batch)
        batch = []
      }
      const folders = ['']
      while (folders.length) {
        const rel = folders.pop()!
        let entries: fs.Dirent[]
        try {
          entries = await fs.promises.readdir(path.join(root, rel), { withFileTypes: true })
        } catch {
          closed.push(rel)
          shut++
          continue
        }
        for (const e of entries) {
          if (this.stopped.signal.aborted) return
          // (links aren't followed: one could lead anywhere on the server)
          if (NOISE.test(e.name) || !(e.isDirectory() || e.isFile())) continue
          const at = rel ? `${rel}/${e.name}` : e.name
          if (e.isDirectory()) {
            folders.push(at)
            continue
          }
          const st = await fs.promises.stat(path.join(root, at)).catch(() => null)
          if (!st) {
            closed.push(at)
            continue
          }
          batch.push({ rel: at, size: st.size, mtime: Math.round(st.mtimeMs) })
          if (batch.length >= 500) save()
        }
      }
      save()
      if (closed.includes('') || !(await reachable(root))) continue
      for (const f of db.prepare('SELECT id, path, size, mtime FROM files WHERE root = ? AND scan != ?').all(root, scan) as Lost[])
        if (!closed.some((c) => f.path === c || f.path.startsWith(`${c}/`))) missing.push(f)
    }
    if (shut) log.warn(`file library: ${shut} folder${shut === 1 ? '' : 's'} couldn’t be opened`)
    this.settings.setSetting('library.closed', shut)
    // a folder that's no longer in the settings (or is, by another path: its files are found again there)
    if (!this.away.size) missing.push(...(db.prepare(`SELECT id, path, size, mtime FROM files WHERE root NOT IN (${this.roots.map(() => '?').join(',')})`).all(...this.roots) as Lost[]))
    await this.forget(await this.moved(missing, newest))
    this.settings.setSetting('library.scannedAt', Date.now())
  }

  /**
   * Files whose folder was moved or renamed: the same name, size and time in another place. What was read
   * of them stays, as reading a big library takes weeks. Returns the ones that are really gone.
   */
  private async moved(missing: Lost[], newest: number): Promise<Lost[]> {
    const db = this.must()
    if (!missing.length) return []
    const key = (f: Lost) => `${f.size}|${f.mtime}|${path.posix.basename(f.path)}`
    const added = new Map<string, Lost[]>()
    for (const f of db.prepare('SELECT id, path, size, mtime FROM files WHERE id > ?').all(newest) as Lost[]) {
      const same = added.get(key(f))
      if (same) same.push(f)
      else added.set(key(f), [f])
    }
    const gone: Lost[] = []
    for (const was of missing) {
      if (this.stopped.signal.aborted) return []
      // (not one that's being read at this moment)
      const now = added.get(key(was))?.find((f) => !this.taken.has(f.id))
      if (!now || this.taken.has(was.id)) {
        gone.push(was)
        continue
      }
      added.set(key(was), added.get(key(was))!.filter((f) => f !== now))
      const rows = db.prepare('SELECT id FROM pages WHERE file = ?').all(was.id) as { id: number }[]
      const name = db.prepare('UPDATE words SET name = ? WHERE rowid = ?')
      db.transaction(() => {
        const to = db.prepare('SELECT root, path, folder, year, work, scan FROM files WHERE id = ?').get(now.id) as Record<string, unknown>
        this.dropPages(now.id)
        db.prepare('DELETE FROM files WHERE id = ?').run(now.id)
        db.prepare('UPDATE files SET root = @root, path = @path, folder = @folder, year = @year, work = @work, scan = @scan WHERE id = @id').run({ ...to, id: was.id })
        for (const r of rows) name.run(nameWords(now.path), r.id)
      })()
      await breath()
    }
    return gone
  }

  private save(db: Database.Database, root: string, scan: number, batch: { rel: string; size: number; mtime: number }[]) {
    const known = db.prepare('SELECT id, size, mtime, status, folder FROM files WHERE root = ? AND path = ?')
    const add = db.prepare('INSERT INTO files (root, path, folder, ext, size, mtime, year, work, status, scan) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    const seen = db.prepare('UPDATE files SET scan = ?, folder = ? WHERE id = ?')
    const changed = db.prepare('UPDATE files SET scan = ?, folder = ?, size = ?, mtime = ?, status = ?, needs = NULL, pages = NULL WHERE id = ?')
    db.transaction(() => {
      for (const f of batch) {
        const ext = path.extname(f.rel).slice(1).toLowerCase()
        const top = f.rel.includes('/') ? f.rel.slice(0, f.rel.indexOf('/')) : ''
        const folder = this.roots.length > 1 ? [path.basename(root), top].filter(Boolean).join(' / ') : top
        const status = readable(ext) ? 'pending' : 'name'
        const was = known.get(root, f.rel) as { id: number; size: number; mtime: number } | undefined
        if (was && was.size === f.size && was.mtime === f.mtime) {
          seen.run(scan, folder, was.id)
          continue
        }
        if (was) {
          this.dropPages(was.id, true)
          changed.run(scan, folder, f.size, f.mtime, status, was.id)
          continue
        }
        const { lastInsertRowid } = add.run(root, f.rel, folder, ext, f.size, f.mtime, yearIn(f.rel), `,${workIn(f.rel).join(',')},`, status, scan)
        this.addPage(Number(lastInsertRowid), 0, f.rel, '')
      }
    })()
  }

  /** Page 0 is the file itself: its name and folders, for what isn't read (yet). */
  private addPage(file: number, page: number, rel: string, body: string) {
    const db = this.must()
    const { lastInsertRowid } = db.prepare('INSERT INTO pages (file, page) VALUES (?, ?)').run(file, page)
    db.prepare('INSERT INTO words (rowid, name, body) VALUES (?, ?, ?)').run(lastInsertRowid, nameWords(rel), body.slice(0, MAX_TEXT))
  }

  private dropPages(file: number, keepName = false) {
    const db = this.must()
    const from = keepName ? 1 : 0
    db.prepare('DELETE FROM words WHERE rowid IN (SELECT id FROM pages WHERE file = ? AND page >= ?)').run(file, from)
    db.prepare('DELETE FROM pages WHERE file = ? AND page >= ?').run(file, from)
  }

  /** (bit by bit: a big folder's would hold up the server for many seconds) */
  private async forget(files: Lost[]) {
    const db = this.must()
    for (const { id } of files) {
      if (this.stopped.signal.aborted) return
      db.transaction(() => {
        this.dropPages(id)
        db.prepare('DELETE FROM files WHERE id = ?').run(id)
      })()
      await breath()
    }
  }

  // --- reading what they say --------------------------------------------------

  /** Read the files that are waiting, until there are none. */
  private read() {
    if (this.reading || !this.db || this.paused || this.stopped.signal.aborted) return
    this.reading = (async () => {
      const db = this.must()
      const has = { poppler: await popplerAvailable(), tesseract: await tesseractAvailable() }
      // what waited for a tool that's there now
      for (const tool of ['poppler', 'tesseract'] as const) if (has[tool]) db.prepare("UPDATE files SET status = 'pending', needs = NULL WHERE status = 'needs' AND needs = ?").run(tool)
      const one = async () => {
        for (let f = this.next(); f && !this.paused && !this.stopped.signal.aborted; f = this.next()) {
          this.taken.add(f.id)
          try {
            await this.readOne(f, has)
          } finally {
            this.taken.delete(f.id)
          }
          await breath()
        }
      }
      await Promise.all(Array.from({ length: this.readers }, one))
    })().then(
      () => {
        this.reading = null
        // (listed, or set going again, just as the last one ended)
        if (!this.stopped.signal.aborted && this.next()) this.read()
      },
      (e) => {
        this.reading = null
        log.warn(`file library: reading stopped: ${(e as Error).message}`)
      },
    )
  }

  /** The newest first: what was filed last is asked for most. */
  private next(): FileRow | undefined {
    const roots = this.roots.filter((r) => !this.away.has(r))
    const busy = [...this.taken]
    const marks = (all: unknown[]) => all.map(() => '?').join(',')
    return this.must()
      .prepare(`SELECT id, root, path, ext, size, mtime FROM files WHERE status = 'pending' AND root IN (${marks(roots)}) AND id NOT IN (${marks(busy)}) ORDER BY mtime DESC LIMIT 1`)
      .get(...roots, ...busy) as FileRow | undefined
  }

  private async readOne(f: FileRow, has: Record<Need, boolean>) {
    const db = this.must()
    // (changed since it was listed: the next look at the folder sees to it)
    const mark = (status: string, needs: Need | null = null) => db.prepare('UPDATE files SET status = ?, needs = ? WHERE id = ? AND size = ? AND mtime = ?').run(status, needs, f.id, f.size, f.mtime)
    try {
      mark(...(await this.textOf(f, await realFile(f), has)))
    } catch {
      if (this.stopped.signal.aborted) return
      // the whole folder went away (a share that dropped): it isn't the file
      if (!(await reachable(f.root))) return void this.away.add(f.root)
      mark('failed')
    }
  }

  private async textOf(f: FileRow, file: string, has: Record<Need, boolean>): Promise<[status: string, needs?: Need]> {
    const db = this.must()
    const signal = this.stopped.signal
    const current = () => Boolean(db.prepare('SELECT 1 FROM files WHERE id = ? AND size = ? AND mtime = ?').get(f.id, f.size, f.mtime))
    const pages = (n: number) => db.prepare('UPDATE files SET pages = ? WHERE id = ?').run(n, f.id)
    // (pages read before a restart are kept: a long scan goes on from there)
    const known = new Set((db.prepare('SELECT page FROM pages WHERE file = ?').all(f.id) as { page: number }[]).map((r) => r.page))
    const add = (page: number, text: string) => {
      const body = text.replace(/\s+/g, ' ').trim()
      if (known.has(page) || !current()) return
      this.addPage(f.id, page, f.path, body)
      known.add(page)
    }
    if (TEXT.test(f.ext) || OFFICE.test(f.ext)) {
      if (OFFICE.test(f.ext) && f.size > MAX_OFFICE) return ['name']
      const text = OFFICE.test(f.ext) ? officeText(await fs.promises.readFile(file), f.path, MAX_UNPACKED) : await firstPart(file)
      add(1, text)
      return ['done']
    }
    if (PICTURE.test(f.ext)) {
      if (!has.tesseract) return ['needs', 'tesseract']
      if (!(await isPicture(file))) throw new Error('not a picture')
      // (a TIFF can have several sheets)
      const sheets = (await readScan(file, signal)).split('\f')
      if (sheets.length > 1 && !sheets.at(-1)!.trim()) sheets.pop()
      sheets.slice(0, MAX_PAGES).forEach((t, i) => add(i + 1, t))
      pages(sheets.length)
      return ['done']
    }
    if (!has.poppler) return ['needs', 'poppler']
    const texts = (await run('pdftotext', ['-q', '-enc', 'UTF-8', file, '-'], 5 * 60_000, signal)).split('\f')
    texts.pop() // (each page ends with one)
    if (!texts.length) throw new Error('no pages')
    pages(texts.length)
    let scans = false
    let bad = false
    for (const [i, text] of texts.slice(0, MAX_PAGES).entries()) {
      if (known.has(i + 1)) continue
      if (text.replace(/[^\p{L}]/gu, '').length >= FEW_LETTERS) add(i + 1, text)
      else if (!has.tesseract) scans = true
      else {
        if (this.paused || signal.aborted || !current()) return ['pending']
        // (what the PDF does say stays: a stamp or a number beside the scan)
        const scan = await readPdfPage(file, i + 1, signal).catch(() => null)
        if (scan !== null) add(i + 1, `${text} ${scan}`)
        // (one bad page doesn't keep the others from being read; it's tried again with the next restart, or when asked)
        else if (signal.aborted || !(await reachable(f.root))) throw new Error('stopped')
        else bad = true
      }
    }
    if (bad) return ['failed']
    return scans ? ['needs', 'tesseract'] : ['done']
  }

  // --- asking it --------------------------------------------------------------

  view(): LibraryView {
    const none = { on: false, files: 0, read: 0, waiting: 0, failed: 0, needs: [], paused: false, scanning: false, scannedAt: null, away: [], closed: 0, folders: [], work: [], years: [] }
    if (!this.db) return none
    const rows = this.db.prepare('SELECT status, needs, COUNT(*) AS n FROM files GROUP BY status, needs').all() as { status: string; needs: Need | null; n: number }[]
    const count = (status: string) => rows.filter((r) => r.status === status).reduce((n, r) => n + r.n, 0)
    return {
      on: true,
      files: rows.reduce((n, r) => n + r.n, 0),
      read: count('done'),
      waiting: count('pending'),
      failed: count('failed'),
      needs: rows.flatMap((r) => (r.status === 'needs' && r.needs ? [{ tool: r.needs, files: r.n }] : [])),
      paused: this.paused,
      scanning: Boolean(this.scanning),
      scannedAt: this.settings.getSetting<number>('library.scannedAt'),
      away: [...this.away].map((r) => path.basename(r)),
      closed: this.settings.getSetting<number>('library.closed') ?? 0,
      ...this.choices(),
    }
  }

  /** What there is to narrow a search down with. */
  private choices() {
    // (while the files are being listed they change all the time)
    if (this.facets && Date.now() - this.facets.at < 15_000) return this.facets.value
    const db = this.must()
    const work = db.prepare('SELECT work, COUNT(*) AS n FROM files GROUP BY work').all() as { work: string; n: number }[]
    const value = {
      folders: db.prepare("SELECT folder AS name, COUNT(*) AS files FROM files WHERE folder != '' GROUP BY folder ORDER BY folder COLLATE NOCASE LIMIT 1000").all() as LibraryView['folders'],
      work: WORK.map(({ id, label }) => ({ id, label, files: work.reduce((n, r) => n + (r.work.includes(`,${id},`) ? r.n : 0), 0) })).filter((w) => w.files),
      years: db.prepare('SELECT year, COUNT(*) AS files FROM files WHERE year IS NOT NULL GROUP BY year ORDER BY year DESC').all() as LibraryView['years'],
    }
    this.facets = { at: Date.now(), value }
    return value
  }

  /** The files with all these words, in their name or together on a page; without words, all of them by name. */
  async search({ q = '', folder, work, year, offset = 0 }: LibraryQuery, signal?: AbortSignal): Promise<{ hits: LibraryHit[]; more: boolean }> {
    this.must()
    const ask = this.asker!
    const where = [`f.root IN (${this.roots.map(() => '?').join(',')})`]
    const args: unknown[] = [...this.roots]
    if (folder) where.push('f.folder = ?'), args.push(folder)
    if (work) where.push('instr(f.work, ?) > 0'), args.push(`,${work},`)
    if (year) where.push('f.year = ?'), args.push(year)
    const fts = toFtsQuery(q)
    // (only signs were typed)
    if (q.trim() && !fts) return { hits: [], more: false }
    const only = `WHERE ${where.join(' AND ')}`
    type Found = Pick<FileRow, 'id' | 'path' | 'size'> & { year: number | null; work: string; pages: number | null; status: string; word: number | null; page: number | null }
    const found = fts
      ? await ask.all<Found>(
          // the best page of each file (SQLite gives the other columns of the row with the lowest rank)
          `WITH hit AS MATERIALIZED (SELECT rowid AS id, bm25(words, 3.0, 1.0) AS rank FROM words WHERE words MATCH ?)
           SELECT f.id, f.path, f.size, f.year, f.work, f.pages, f.status, p.id AS word, p.page, MIN(hit.rank) AS rank
           FROM hit JOIN pages p ON p.id = hit.id JOIN files f ON f.id = p.file ${only}
           GROUP BY f.id ORDER BY rank, f.path LIMIT ? OFFSET ?`,
          [fts, ...args, PAGE_SIZE + 1, offset],
          signal,
        )
      : await ask.all<Found>(
          `SELECT f.id, f.path, f.size, f.year, f.work, f.pages, f.status, NULL AS word, NULL AS page FROM files f ${only} ORDER BY f.path COLLATE NOCASE LIMIT ? OFFSET ?`,
          [...args, PAGE_SIZE + 1, offset],
          signal,
        )
    const onPages = found.slice(0, PAGE_SIZE).filter((r) => r.page)
    const snippets = new Map(
      fts && onPages.length
        ? (
            await ask.all<{ id: number; s: string }>(
              `SELECT rowid AS id, snippet(words, 1, '[[', ']]', '…', 18) AS s FROM words WHERE words MATCH ? AND rowid IN (${onPages.map(() => '?').join(',')})`,
              [fts, ...onPages.map((r) => r.word)],
              signal,
            )
          ).map((r) => [r.id, r.s])
        : [],
    )
    const hits = found.slice(0, PAGE_SIZE).map((r): LibraryHit => {
      const s = snippets.get(r.word ?? 0) ?? ''
      // (words only in its name are on every page: none to go to)
      const onPage = s.includes('[[')
      return {
        id: r.id,
        name: path.posix.basename(r.path),
        folder: path.posix.dirname(r.path).replace(/^\.$/, ''),
        size: r.size,
        year: r.year,
        work: WORK.filter((w) => r.work.includes(`,${w.id},`)).map((w) => w.label),
        pages: r.pages,
        page: onPage ? r.page : null,
        snippet: onPage ? s : '',
        unread: r.status === 'pending' || r.status === 'needs' || r.status === 'failed',
      }
    })
    return { hits, more: found.length > PAGE_SIZE }
  }

  /** A file to send: opened, so what's sent is what was checked. */
  async open(id: number): Promise<{ handle: fs.promises.FileHandle; size: number }> {
    const f = this.must().prepare('SELECT root, path FROM files WHERE id = ?').get(id) as Pick<FileRow, 'root' | 'path'> | undefined
    if (!f || !this.roots.includes(f.root)) throw new LibraryError(404, 'This file isn’t in the library any more.')
    try {
      const handle = await fs.promises.open(await realFile(f), fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0))
      const st = await handle.stat()
      if (st.isFile()) return { handle, size: st.size }
      await handle.close()
    } catch {
      /* said below */
    }
    throw new LibraryError(404, 'This file can’t be opened now. It may have been moved or deleted, or its folder can’t be reached.')
  }
}

/** Asks the index questions in a thread of its own, one after another; one nobody waits for any more isn't asked. */
class Asker {
  private worker: Worker | null = null
  private queue: { sql: string; args: unknown[]; signal?: AbortSignal; done: (rows: unknown[]) => void; fail: (e: Error) => void }[] = []
  private asked: (typeof this.queue)[number] | null = null
  private stopped = false

  constructor(private file: string) {}

  all<T>(sql: string, args: unknown[], signal?: AbortSignal): Promise<T[]> {
    return new Promise((done, fail) => {
      this.queue.push({ sql, args, signal, done: done as (rows: unknown[]) => void, fail })
      this.ask()
    })
  }

  private ask(): void {
    if (this.asked) return
    const next = this.queue.shift()
    if (!next) return
    if (this.stopped || next.signal?.aborted) {
      next.fail(new LibraryError(503, 'The search was stopped.'))
      return this.ask()
    }
    this.asked = next
    this.start().postMessage({ sql: next.sql, args: next.args })
  }

  private answer(error: string | null, rows: unknown[] = []) {
    const a = this.asked
    this.asked = null
    if (error === null) a?.done(rows)
    else a?.fail(new Error(error))
    this.ask()
  }

  private start(): Worker {
    if (this.worker) return this.worker
    // (as text: the server is one file when it's built, with nothing beside it to load)
    const code = `
      const { parentPort, workerData } = require('node:worker_threads')
      const Database = require('node:module').createRequire(workerData.from)('better-sqlite3')
      const db = new Database(workerData.file, { readonly: true })
      parentPort.on('message', ({ sql, args }) => {
        try {
          parentPort.postMessage({ rows: db.prepare(sql).all(...args) })
        } catch (e) {
          parentPort.postMessage({ error: String(e.message) })
        }
      })`
    const w = new Worker(code, { eval: true, workerData: { from: import.meta.url, file: this.file } })
    w.unref()
    w.on('message', (m: { rows?: unknown[]; error?: string }) => this.answer(m.error ?? null, m.rows))
    const ended = (e: Error | number) => {
      if (this.worker !== w) return
      this.worker = null
      if (this.asked) this.answer(typeof e === 'number' ? 'The search stopped.' : e.message)
    }
    w.on('error', ended)
    w.on('exit', ended)
    return (this.worker = w)
  }

  async stop() {
    this.stopped = true
    await this.worker?.terminate()
  }
}

// --- the programs that read ------------------------------------------------------

/** There, and not empty: a share that isn't mounted leaves an empty folder. */
const reachable = (root: string) => fs.promises.readdir(root).then((all) => all.length > 0, () => false)

const breath = () => new Promise<void>((r) => setImmediate(r))
const nameWords = (rel: string) => `${rel} ${pathWords(rel)}`

/** Where a file is; throws when it, or a folder on the way, has become a link to somewhere else. */
async function realFile(f: Pick<FileRow, 'root' | 'path'>): Promise<string> {
  const file = path.join(await fs.promises.realpath(f.root), f.path)
  if ((await fs.promises.realpath(file)) !== file) throw new Error('a link')
  return file
}

/** By its first bytes. Tesseract takes anything else for a list of pictures to read, anywhere on the server. */
async function isPicture(file: string): Promise<boolean> {
  const h = await fs.promises.open(file, 'r')
  try {
    const { buffer, bytesRead } = await h.read(Buffer.alloc(12), 0, 12, 0)
    const s = buffer.toString('latin1')
    return bytesRead === 12 && (/^(\x89PNG\r\n\x1a\n|\xff\xd8\xff|II[*+]\0|MM\0[*+]|RIFF[^]{4}WEBP)/.test(s) || (s.startsWith('BM') && buffer.readUInt32LE(6) === 0))
  } finally {
    await h.close()
  }
}

async function firstPart(file: string): Promise<string> {
  const h = await fs.promises.open(file, 'r')
  try {
    const { buffer, bytesRead } = await h.read(Buffer.alloc(MAX_TEXT), 0, MAX_TEXT, 0)
    return buffer.subarray(0, bytesRead).toString('utf8')
  } finally {
    await h.close()
  }
}

/** Run a program at the lowest priority; resolves with what it prints. */
function run(cmd: string, args: string[], timeout: number, signal?: AbortSignal): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile(cmd, args, { timeout, signal, killSignal: 'SIGKILL', maxBuffer: 256 * 1024 * 1024, env: { ...process.env, OMP_THREAD_LIMIT: '1' } }, (err, stdout) => (err ? reject(err) : resolve(stdout)))
    try {
      if (child.pid) os.setPriority(child.pid, 19)
    } catch {
      /* it has ended already, or the system doesn't allow it */
    }
  })
}

const popplerAvailable = () =>
  run('pdftotext', ['-v'], 10_000).then(
    () => true,
    () => false,
  )

/** A scanned sheet's words. 11: words anywhere on it, as a drawing has them, not paragraphs. */
const readScan = (file: string, signal: AbortSignal) => run('tesseract', [file, 'stdout', '-l', process.env.NODARO_TESSERACT_LANG || 'eng', '--psm', '11'], 10 * 60_000, signal)

async function readPdfPage(file: string, page: number, signal: AbortSignal): Promise<string> {
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'nodaro-library-'))
  try {
    await run('pdftoppm', ['-q', '-f', String(page), '-l', String(page), '-singlefile', '-gray', '-scale-to', String(SHEET_PX), file, path.join(dir, 'sheet')], 5 * 60_000, signal)
    return await readScan(path.join(dir, 'sheet.pgm'), signal)
  } finally {
    await fs.promises.rm(dir, { recursive: true, force: true })
  }
}
