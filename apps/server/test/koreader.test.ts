import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import { DOMParser } from 'linkedom'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { WORKSPACE_DOC, bookKeyOf, createNote, updateNote, type ShelfBook } from '@nodaro/core'
import { loadConfig } from '../src/config'
import { createApp, type App } from '../src/app'
import { EpubPlaces, comicCfi, comicPage } from '../src/bookPlace'
import { deviceName } from '../src/koreader'
import { readZip, writeZip } from '../src/zip'
import * as reader from '../../web/src/reader/foliate/epubcfi.js'

/** the reader's own code for places (its types only have what the app uses) */
const CFI = reader as unknown as { parse(cfi: string): unknown[]; toElement(doc: Document, parts: unknown[]): Node; fromRange(range: unknown): string; joinIndir(...cfis: string[]): string }
const TOKEN = 'test-token-0123456789abcdef'
const md5 = (s: string | Buffer) => crypto.createHash('md5').update(s).digest('hex')

const para = 'The harbour lights came on one by one. '.repeat(40)
const chapter = (n: number) =>
  `<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>${n}</title></head>\n<body>\n<h1>Chapter ${n}</h1>\n<div>\n<p>First ${n}. ${para}</p>\n<p>Second <i>word</i> and more ${n}. ${para}</p>\n<table><tr><td>Cell</td></tr></table>\n</div>\n</body></html>`
const epub = (extra = '') =>
  writeZip([
    { name: 'META-INF/container.xml', data: Buffer.from('<?xml version="1.0"?><container xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="o/b.opf" media-type="application/oebps-package+xml"/></rootfiles></container>') },
    {
      name: 'o/b.opf',
      data: Buffer.from(
        `<?xml version="1.0"?><opf:package xmlns:opf="http://www.idpf.org/2007/opf"><opf:metadata>${extra}</opf:metadata><opf:manifest>${[1, 2, 3, 4].map((n) => `<opf:item id="c${n}" href="c%20${n}.xhtml" media-type="application/xhtml+xml"/>`).join('')}</opf:manifest><opf:spine><opf:itemref idref="gone"/>${[1, 2, 3, 4].map((n) => `<opf:itemref id="r${n}" idref="c${n}"/>`).join('')}</opf:spine></opf:package>`,
      ),
    },
    ...[1, 2, 3, 4].map((n) => ({ name: `o/c ${n}.xhtml`, data: Buffer.from(chapter(n)) })),
  ])

describe('places in a book', () => {
  const places = new EpubPlaces(epub())
  const page = new DOMParser().parseFromString(chapter(2), 'text/xml') as unknown as Document
  const at = (cfi: string) => CFI.toElement(page, CFI.parse(cfi)[1] as unknown[])

  it('follows KOReader’s path to the words the reader finds there', () => {
    const cfi = places.toCfi('/body/DocFragment[2]/body/div/p[2]/text()[2].5')!.cfi
    // (the entry that isn't in the book's list of files has a step, but KOReader doesn't count it)
    expect(cfi).toBe('epubcfi(/6/6!/4/4/4/3:5)')
    expect(at(cfi).textContent).toMatch(/^ and more 2/)
    expect((at(places.toCfi('/body/DocFragment[2]/body/div/p[1]/text().0')!.cfi) as Node).textContent).toMatch(/^First 2/)
  })
  it('goes as far as a path can be followed', () => {
    expect(places.toCfi('/body/DocFragment[2]/body/div/section[3]/p.0')).toEqual({ cfi: 'epubcfi(/6/6!/4/4)', whole: false, missing: true })
    expect(places.toCfi('/body/DocFragment[2]/body/div/table/tbody/tr[1].0')).toEqual({ cfi: 'epubcfi(/6/6!/4/4/6)', whole: false })
    expect(places.toCfi('/body/DocFragment[2].0')).toEqual({ cfi: 'epubcfi(/6/6!/4)', whole: false })
    expect(places.toCfi('/body/DocFragment[9]/body/p.0')).toBeNull()
    expect(places.toCfi('12')).toBeNull()
  })
  it('names the paragraph of a place for KOReader', () => {
    const text = (at('epubcfi(/6/6!/4/4/4)') as Element).childNodes[0]
    const range = { startContainer: text, startOffset: 3, endContainer: text, endOffset: 3, collapsed: true }
    const cfi = CFI.joinIndir('epubcfi(/6/6[r2])', CFI.fromRange(range))
    expect(places.toPath(cfi)).toBe('/body/DocFragment[2]/body/div/p[2].0')
    // a page, from one place to another
    expect(places.toPath('epubcfi(/6/6[r2]!/4/4,/2/1:7,/4/3:20)')).toBe('/body/DocFragment[2]/body/div/p[1].0')
    // not into a table, which KOReader lays out with elements of its own
    expect(places.toPath('epubcfi(/6/6!/4/4/6/2/2/1:1)')).toBe('/body/DocFragment[2]/body/div/table.0')
    expect(places.toPath('epubcfi(/6/2!/4/2)')).toBeNull()
  })
  it('knows only the chapter when that is damaged or too large', () => {
    const bad = epub()
    const at = bad.indexOf('o/c 2.xhtml') + 'o/c 2.xhtml'.length
    bad.fill(0xff, at, at + 40)
    const damaged = new EpubPlaces(bad)
    expect(damaged.toCfi('/body/DocFragment[2]/body/div/p[2].0')).toEqual({ cfi: 'epubcfi(/6/6!/4)', whole: false })
    expect(damaged.toPath('epubcfi(/6/6!/4/4/4/1:3)')).toBe('/body/DocFragment[2].0')
    const [big] = readZip(writeZip([{ name: 'a.txt', data: Buffer.alloc(5000, 'a') }]))
    expect(() => big.data(1000)).toThrow()
    expect(big.data(5000).length).toBe(5000)
  })
  it('knows a comic’s pages, and devices', () => {
    expect(comicPage(comicCfi(7))).toBe(7)
    expect(deviceName('KindlePaperWhite5')).toBe('Kindle')
    expect(deviceName('Emulator')).toBe('KOReader device')
  })
})

describe('KOReader’s progress sync', () => {
  let app: App
  let base: string
  let dir: string
  let password = ''
  const book = epub()
  const other = epub('<opf:meta name="x" content="y"/>')
  const key = bookKeyOf(book.length, book.subarray(0, 65536), book.subarray(Math.max(0, book.length - 65536)))
  /** KOReader's util.partialMD5 */
  const partial = (b: Buffer) => md5(Buffer.concat([0, ...Array.from({ length: 11 }, (_, i) => 1024 * 4 ** i)].map((o) => b.subarray(o, o + 1024))))
  let note = ''

  const api = async (method: string, url: string, body?: unknown) => {
    const r = await fetch(base + url, { method, headers: { Authorization: `Bearer ${TOKEN}` }, body: body === undefined ? undefined : JSON.stringify(body) })
    return { status: r.status, body: await r.json() }
  }
  const ko = async (method: string, url: string, body?: unknown, pass = password, headers: Record<string, string> = {}) => {
    const r = await fetch(`${base}/koreader${url}`, { method, headers: { 'x-auth-user': 'nodaro', 'x-auth-key': md5(pass), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) })
    return { status: r.status, body: await r.json() }
  }
  const push = (document: string, progress: string, percentage: number, more = {}) => ko('PUT', '/syncs/progress', { document, progress, percentage, device: 'KindlePaperWhite5', device_id: 'K1', ...more })
  const places = () => app.sync.getDoc(WORKSPACE_DOC)!.getMap<{ places: Record<string, { cfi: string; fraction: number; at: number; on: string }> }>('reading')
  const fromKindle = () => [...places().entries()].find(([n]) => n.startsWith(`${note}:koreader`))?.[1].places[key]

  beforeAll(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-koreader-'))
    app = await createApp(loadConfig({ NODARO_TOKEN: TOKEN, NODARO_DATA_DIR: dir, NODARO_HOST: '127.0.0.1', NODARO_PORT: '0', NODARO_BACKUP_INTERVAL_HOURS: '0' } as NodeJS.ProcessEnv))
    await new Promise<void>((r) => app.server.listen(0, '127.0.0.1', r))
    base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`
    fs.mkdirSync(path.dirname(app.store.blobPath('bookfile0001')), { recursive: true })
    fs.writeFileSync(app.store.blobPath('bookfile0001'), book)
    const shelf: ShelfBook = { file: 'bookfile0001', name: 'harbour.epub', mime: 'application/epub+zip', title: 'The Quiet Harbour', author: 'Ada Writer' }
    await app.sync.change(WORKSPACE_DOC, (ws) => {
      note = createNote(ws, { title: 'The Quiet Harbour' })
      updateNote(ws, note, { book: true, books: [shelf] })
    })
  })
  afterAll(async () => {
    await app.close()
    fs.rmSync(dir, { recursive: true, force: true })
  })

  it('is off until it’s turned on, then has a password that opens nothing else', async () => {
    expect((await ko('GET', '/users/auth')).status).toBe(404)
    expect((await fetch(`${base}/api/koreader`)).status).toBe(401)
    password = (await api('POST', '/api/koreader')).body.password
    expect(password).toMatch(/^[a-z2-9]{12}$/)
    expect((await api('GET', '/api/koreader')).body).toEqual({ on: true, username: 'nodaro', catalog: false, books: [] })
    expect(await ko('GET', '/users/auth')).toEqual({ status: 200, body: { authorized: 'OK' } })
    expect((await ko('GET', '/users/auth', undefined, 'wrong')).status).toBe(401)
    expect((await ko('PUT', '/syncs/progress', { document: 'x' }, 'wrong')).status).toBe(401)
    expect((await ko('POST', '/users/create', {})).status).toBe(402)
    expect((await fetch(`${base}/api/calibre`, { headers: { Authorization: `Bearer ${password}` } })).status).toBe(401)
    expect(JSON.stringify(app.store.getSetting('koreader'))).not.toContain(md5(password))
  })

  it('keeps KOReader’s place as one more device’s, and gives it back as it was', async () => {
    const id = partial(book)
    expect((await ko('GET', `/syncs/progress/${id}`)).body).toEqual({})
    const kept = await push(id, '/body/DocFragment[2]/body/div/p[2]/text()[1].3', 0.4)
    expect(kept).toEqual({ status: 200, body: { document: id, timestamp: expect.any(Number) } })
    expect(fromKindle()).toEqual({ cfi: 'epubcfi(/6/6!/4/4/4/1:3)', fraction: 0.4, at: expect.any(Number), on: 'Kindle' })
    expect((await ko('GET', `/syncs/progress/${id}`)).body).toMatchObject({ progress: '/body/DocFragment[2]/body/div/p[2]/text()[1].3', percentage: 0.4, device: 'KindlePaperWhite5', device_id: 'K1' })
  })

  it('tells KOReader where you read on, and isn’t taken back by a book closed where it was', async () => {
    const id = partial(book)
    await app.sync.change(WORKSPACE_DOC, (ws) => void ws.getMap('reading').set(`${note}:ipad`, { places: { [key]: { cfi: 'epubcfi(/6/8!/4/4/2,/1:0,/1:9)', fraction: 0.61234, at: Date.now() + 5, on: 'iPad' } } }))
    const theirs = { progress: '/body/DocFragment[3]/body/div/p[1].0', percentage: 0.6123, device: 'iPad', device_id: 'nodaro' }
    expect((await ko('GET', `/syncs/progress/${id}`)).body).toMatchObject(theirs)
    await push(id, '/body/DocFragment[2]/body/div/p[2]/text()[1].3', 0.4)
    expect((await ko('GET', `/syncs/progress/${id}`)).body).toMatchObject(theirs)
  })

  it('matches another copy by title and author, or by your choice', async () => {
    const id = partial(other)
    expect(id).not.toBe(partial(book))
    await push(id, '/body/DocFragment[4]/body/div/p[1]/text().0', 0.8)
    const listed = async () => (await api('GET', '/api/koreader')).body.books.find((b: { id: string }) => b.id === id)
    expect(await listed()).toMatchObject({ title: '', device: 'Kindle', percentage: 0.8, book: null })
    expect(fromKindle()?.fraction).toBe(0.4)
    expect((await api('PUT', '/api/koreader/book', { id, book: 'nothing' })).status).toBe(400)
    await api('PUT', '/api/koreader/book', { id, book: key })
    expect(await listed()).toMatchObject({ book: key })
    expect(fromKindle()).toMatchObject({ cfi: 'epubcfi(/6/10!/4/4/2/1:0)', fraction: 0.8 })
    // none of yours: its place goes, and it isn't matched by title either
    await api('PUT', '/api/koreader/book', { id, book: null })
    expect(fromKindle()).toBeUndefined()
    await push(id, '/body/DocFragment[4]/body/div/p[1]/text().9', 0.81, { metadata: { title: 'The Quiet Harbour' } })
    expect(await listed()).toMatchObject({ book: null })
    await api('PUT', '/api/koreader/book', { id, book: key })
    // its chapter is nowhere near where KOReader says it is: another edition, so only how far it is
    await push(id, '/body/DocFragment[1]/body/div/p[2]/text()[1].0', 0.95)
    expect(fromKindle()).toMatchObject({ cfi: '', fraction: 0.95 })
  })

  it('finds a book by its title once KOReader sends it, also when nothing was read since', async () => {
    const id = 'c0ffee'
    await push(id, '/body/DocFragment[4]/body/div/p[2]/text()[1].0', 0.97)
    expect(fromKindle()?.fraction).toBe(0.95)
    await push(id, '/body/DocFragment[4]/body/div/p[2]/text()[1].0', 0.97, { metadata: { title: 'The quiet harbour', authors: 'Writer, Ada' } })
    expect(fromKindle()).toMatchObject({ cfi: 'epubcfi(/6/10!/4/4/4/1:0)', fraction: 0.97 })
  })

  it('gives another edition no place it may not have, and is later than a device whose clock is ahead', async () => {
    const id = 'c0ffee'
    await app.sync.change(WORKSPACE_DOC, (ws) => void ws.getMap('reading').set(`${note}:ipad`, { places: { [key]: { cfi: 'epubcfi(/6/8!/4/4/2)', fraction: 0.6, at: Date.now() + 300_000, on: 'iPad' } } }))
    expect((await ko('GET', `/syncs/progress/${id}`)).body).toMatchObject({ device: 'iPad', progress: '/body/DocFragment[3]/body/div/p[1].0' })
    const progress = '/body/DocFragment[4]/body/section/p[7].0'
    await push(id, progress, 0.98)
    expect((await ko('GET', `/syncs/progress/${id}`)).body).toMatchObject({ device_id: 'K1', progress })
    await app.sync.change(WORKSPACE_DOC, (ws) => void ws.getMap('reading').set(`${note}:ipad`, { places: { [key]: { cfi: 'epubcfi(/6/8!/4/4/2)', fraction: 0.6, at: Date.now() + 900_000, on: 'iPad' } } }))
    expect((await ko('GET', `/syncs/progress/${id}`)).body).toMatchObject({ device_id: 'K1', progress })
  })

  describe('a copy KOReader only asked about', () => {
    const listed = async (id: string) => (await api('GET', '/api/koreader')).body.books.find((b: { id: string }) => b.id === id)
    const pull = async (id: string) => (await ko('GET', `/syncs/progress/${id}`)).body
    const onIpad = (cfi = 'epubcfi(/6/8!/4/4/2)') => app.sync.change(WORKSPACE_DOC, (ws) => void ws.getMap('reading').set(`${note}:ipad`, { places: { [key]: { cfi, fraction: 0.6, at: Date.now() + 2_000_000, on: 'iPad' } } }))
    const there = { device: 'iPad', progress: '/body/DocFragment[3]/body/div/p[1].0' }

    it('is listed, and gets your place once you say which book it is', async () => {
      await onIpad()
      expect(await pull('calibrecopy')).toEqual({})
      expect(await listed('calibrecopy')).toMatchObject({ percentage: null, book: null, asked: { outcome: 'unmatched' } })
      await api('PUT', '/api/koreader/book', { id: 'calibrecopy', book: key })
      expect(await pull('calibrecopy')).toMatchObject(there)
      expect(await listed('calibrecopy')).toMatchObject({ book: key, asked: { outcome: 'sent' } })
      // read on there: its place is found in the book, and is the latest
      await push('calibrecopy', '/body/DocFragment[4]/body/div/p[2]/text()[1].0', 0.9)
      expect(fromKindle()).toMatchObject({ fraction: 0.9 })
      expect(await pull('calibrecopy')).toMatchObject({ device_id: 'K1' })
      expect(await listed('calibrecopy')).toMatchObject({ asked: { outcome: 'own' } })
    })
    it('is found by its file name, also as Calibre names it', async () => {
      await onIpad()
      expect(await pull(md5('harbour.epub'))).toMatchObject(there)
      expect(await pull(md5('The Quiet Harbour - Ada Writer.epub'))).toMatchObject(there)
    })
    it('doesn’t lose your place when it was opened at the start before you matched it', async () => {
      await onIpad()
      await push('opened', '/body/DocFragment[1]/body/div/p[1]/text().0', 0.03)
      await api('PUT', '/api/koreader/book', { id: 'opened', book: key })
      expect(await pull('opened')).toMatchObject(there)
      await push('titled', '/body/DocFragment[1]/body/div/p[1]/text().0', 0.03, { metadata: { title: 'The Quiet Harbour' } })
      expect(await pull('titled')).toMatchObject(there)
    })
    it('stops when KOReader went to the start for a place it doesn’t have', async () => {
      await onIpad()
      await pull('converted')
      await api('PUT', '/api/koreader/book', { id: 'converted', book: key })
      expect(await pull('converted')).toMatchObject(there)
      const before = fromKindle()
      expect((await push('converted', '/body/p[1].0', 0.001)).status).toBe(200)
      expect(fromKindle()).toEqual(before)
      expect(await pull('converted')).toEqual({})
      expect(await listed('converted')).toMatchObject({ asked: { outcome: 'edition' } })
      // closed there again; then tried once more for another place
      await push('converted', '/body/p[1].0', 0.001)
      expect(fromKindle()).toEqual(before)
      await onIpad('epubcfi(/6/8!/4/4/4)')
      expect(await pull('converted')).toMatchObject({ progress: '/body/DocFragment[3]/body/div/p[2].0' })
    })
    it('keeps your place when the e-reader sends an early one between matching and pulling', async () => {
      await onIpad()
      await pull('between')
      await api('PUT', '/api/koreader/book', { id: 'between', book: key })
      await push('between', '/body/DocFragment[1]/body.0', 0.03)
      // (the top of a chapter doesn't tell whether it's laid out the same)
      expect(await pull('between')).toMatchObject(there)
      // started again on purpose, later: that counts
      await push('between', '/body/DocFragment[1]/body/div/p[1]/text().0', 0.04)
      expect(await pull('between')).toMatchObject({ device_id: 'K1' })
      await push('between', '/body/DocFragment[1]/body/h1/text().0', 0.001)
      expect(await pull('between')).toMatchObject({ device_id: 'K1', percentage: 0.001 })
    })
    it('doesn’t take the start for your place when an early page was the same in both', async () => {
      await onIpad()
      await push('early', '/body/DocFragment[1]/body/div/p[1]/text().0', 0.03)
      await api('PUT', '/api/koreader/book', { id: 'early', book: key })
      expect(await pull('early')).toMatchObject(there)
      const before = fromKindle()
      await push('early', '/body/DocFragment[1]/body/h1/text().0', 0)
      expect(fromKindle()).toEqual(before)
    })
  })

  it('refuses what isn’t progress', async () => {
    expect((await push('a/b', 'x', 0.1)).status).toBe(403)
    expect((await push('abc', 'x', 7)).status).toBe(403)
    expect((await ko('GET', '/syncs/other')).status).toBe(404)
    expect((await push('__proto__', 'x', 0.1)).status).toBe(200)
  })

  it('turns off', async () => {
    expect((await api('DELETE', '/api/koreader')).body).toEqual({ on: false, username: 'nodaro', catalog: false, books: [] })
    expect((await ko('GET', '/users/auth')).status).toBe(404)
  })
})
