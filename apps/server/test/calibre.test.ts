import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { loadConfig } from '../src/config'
import { createApp, type App } from '../src/app'
import { catalogueUrl } from '../src/calibre'

const TOKEN = 'test-token-0123456789abcdef'
const LOGIN = `Basic ${Buffer.from('ada:s3cret').toString('base64')}`
let app: App
let base: string
let dir: string
let library: http.Server
let other: http.Server
let home: string
let away: string
/** what each server was asked, and with which login */
let asked: { url: string; auth?: string }[] = []
let stolen: { url: string; auth?: string }[] = []

const feed = (inner: string) => `<?xml version="1.0" encoding="UTF-8"?><feed xmlns="http://www.w3.org/2005/Atom" xmlns:dcterms="http://purl.org/dc/terms/"><title>My library</title>${inner}</feed>`
const PAGES: Record<string, () => string> = {
  // as Calibre-Web writes it
  '/opds': () =>
    feed(`<link rel="search" href="/opds/osd" type="application/opensearchdescription+xml"/><link type="application/atom+xml" rel="search" title="Search" href="/opds/search/{searchTerms}"/>
      <entry><title>Recently added &amp; new</title><link href="/opds/new" type="application/atom+xml;profile=opds-catalog"/><id>/opds/new</id><content type="text">The latest Books</content></entry>
      <entry><title>Elsewhere</title><link href="${away}/opds" type="application/atom+xml;profile=opds-catalog"/></entry>`),
  '/opds/new': () =>
    feed(`<link rel="next" href="/opds/new?offset=2" type="application/atom+xml"/>
      <entry><title>The Quiet Harbour</title><id>urn:uuid:1</id><author><name>Ada Writer</name></author><author><name>Bo Second</name></author><summary>&lt;p&gt;Boats &amp;amp; tides.&lt;/p&gt;</summary><category scheme="x" term="Sea &amp; coast" label="Sea &amp; coast"/><category term="Storms"/>
        <link type="image/jpeg" href="/opds/cover/1" rel="http://opds-spec.org/image"/><link type="image/jpeg" href="/opds/thumb/1" rel="http://opds-spec.org/image/thumbnail"/>
        <link rel="http://opds-spec.org/acquisition" href="/opds/download/1/pdf/" length="900" title="PDF" type="application/pdf"/>
        <link rel="http://opds-spec.org/acquisition" href="/opds/download/1/mobi/" length="800" title="MOBI" type="application/x-mobipocket-ebook"/>
        <link rel="http://opds-spec.org/acquisition" href="/opds/download/1/epub/" length="700" title="EPUB" type="application/epub+zip"/></entry>
      <entry><title>Only a scan</title><id>2</id><link rel="http://opds-spec.org/acquisition" href="/opds/download/2/djvu/" title="DJVU" type="image/vnd.djvu"/></entry>
      <entry><title>Somewhere else</title><id>3</id><link rel="http://opds-spec.org/acquisition" href="${away}/x.epub" type="application/epub+zip"/><link rel="http://opds-spec.org/image" href="${away}/x.jpg" type="image/jpeg"/></entry>
      <entry><title>To buy</title><id>4</id><link rel="http://opds-spec.org/acquisition/buy" href="/buy/4" type="application/epub+zip"/></entry>`),
  // as Calibre's own server does
  '/opds/new?offset=2': () =>
    feed(`<link rel="next" href="/opds/new?offset=2"/><entry><title>Native</title><id>5</id><author><name>C</name></author><content type="xhtml"><div xmlns="http://www.w3.org/1999/xhtml">RATING: ★★★★<br/>TAGS: Sea, Boats<br/>SERIES: Coast [2]<br/><p>One.</p><p>Two.</p></div></content>
      <link type="application/x-mobi8-ebook" href="/get/azw3/5/Library" rel="http://opds-spec.org/acquisition"/><link type="image/jpeg" href="/get/thumb/5/Library" rel="http://opds-spec.org/thumbnail"/></entry>`),
  '/opds/search/quiet%20harbour%3F': () => feed('<entry><title>Found</title><id>1</id><link rel="http://opds-spec.org/acquisition" href="/opds/download/1/epub/" type="application/epub+zip"/></entry>'),
  '/opds/pdf': () =>
    feed(`<link rel="next" href="/opds/pdf?library_id=PDF&amp;offset=2"/><entry><title>In “PDF”</title><id>6</id>
      <link type="application/x-mobipocket-ebook" href="/get/MOBI/6/PDF" rel="http://opds-spec.org/acquisition"/><link type="application/epub+zip" href="/get/EPUB/6/PDF" rel="http://opds-spec.org/acquisition"/></entry>`),
  '/opds/pdf?library_id=PDF&offset=2': () => feed(''),
  '/described': () => feed('<link rel="search" href="/osd" type="application/opensearchdescription+xml"/>'),
  '/osd': () => '<?xml version="1.0"?><OpenSearchDescription xmlns="http://a9.com/-/spec/opensearch/1.1/"><Url type="text/html" template="/no"/><Url type="application/atom+xml" template="/opds/search/{searchTerms}?p={startPage?}"/></OpenSearchDescription>',
  '/opds/search/tide?p=': () => feed(''),
  '/page': () => '<html><body>Hello</body></html>',
}

const listen = (s: http.Server) => new Promise<string>((r) => s.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${(s.address() as AddressInfo).port}`)))

beforeAll(async () => {
  other = http.createServer((req, res) => {
    stolen.push({ url: req.url!, auth: req.headers.authorization })
    res.end('x')
  })
  away = await listen(other)
  library = http.createServer((req, res) => {
    asked.push({ url: req.url!, auth: req.headers.authorization })
    if (req.url === '/digest') return res.writeHead(401, { 'WWW-Authenticate': 'Digest realm="calibre"' }).end()
    if (req.headers.authorization !== LOGIN) return res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="x"' }).end('no')
    if (req.url === '/moved') return res.writeHead(302, { Location: `${away}/opds` }).end()
    if (req.url === '/secure') return res.writeHead(301, { Location: `${home.replace('http:', 'https:')}/opds` }).end()
    if (req.url === '/near') return res.writeHead(301, { Location: '/opds' }).end()
    if (req.url === '/opds/thumb/1') return res.writeHead(200, { 'Content-Type': 'image/jpeg' }).end('jpeg')
    if (req.url === '/svg') return res.writeHead(200, { 'Content-Type': 'image/svg+xml' }).end('<svg/>')
    if (req.url === '/opds/download/1/epub/') return res.writeHead(200, { 'Content-Type': 'application/epub+zip', 'Content-Length': 4 }).end('book')
    if (req.url === '/big') return res.writeHead(200, { 'Content-Type': 'application/epub+zip', 'Content-Length': 3 * 1024 * 1024 }).end(Buffer.alloc(3 * 1024 * 1024))
    if (req.url === '/bigchunked') {
      res.writeHead(200, { 'Content-Type': 'application/epub+zip' })
      res.write(Buffer.alloc(512 * 1024))
      return void setTimeout(() => res.end(Buffer.alloc(2 * 1024 * 1024)), 50)
    }
    const page = PAGES[req.url!]
    if (!page) return res.writeHead(404).end()
    res.writeHead(200, { 'Content-Type': 'application/atom+xml; charset=utf-8' }).end(page())
  })
  home = await listen(library)
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-calibre-'))
  app = createApp(loadConfig({ NODARO_TOKEN: TOKEN, NODARO_DATA_DIR: dir, NODARO_MAX_UPLOAD_MB: '1' }), { backups: false })
  base = await listen(app.server)
})
afterAll(async () => {
  await app.close()
  library.close()
  other.close()
  fs.rmSync(dir, { recursive: true, force: true })
})

const get = (url: string) => fetch(base + url, { headers: { Authorization: `Bearer ${TOKEN}` } })
const call = async (method: string, url: string, body?: unknown) => {
  const r = await fetch(base + url, { method, headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })
  return { status: r.status, body: (await r.json()) as Record<string, any> }
}
const connect = (at = '/opds') => call('PUT', '/api/calibre', { url: home + at, username: 'ada', password: 's3cret' })
const at = (p: string) => `path=${encodeURIComponent(p)}`

beforeEach(async () => {
  await call('DELETE', '/api/calibre')
  asked = []
  stolen = []
})

describe('connecting a Calibre library', () => {
  it('makes an address of what was typed', () => {
    expect(catalogueUrl(' books.example.com ')).toBe('https://books.example.com/opds')
    expect(catalogueUrl('http://nas:8083/calibre/opds')).toBe('http://nas:8083/calibre/opds')
    expect(() => catalogueUrl('ftp://x')).toThrow(/https/)
    expect(() => catalogueUrl('https://a:b@x.com')).toThrow(/login/)
  })

  it('checks the login before keeping it, and never gives it back', async () => {
    expect((await call('GET', '/api/calibre')).body).toEqual({ url: '', hasLogin: false })
    const bad = await call('PUT', '/api/calibre', { url: `${home}/opds`, username: 'ada', password: 'wrong' })
    expect(bad).toMatchObject({ status: 400, body: { error: expect.stringMatching(/didn’t accept/) } })
    expect((await call('GET', '/api/calibre')).body.url).toBe('')
    const ok = await connect()
    expect(ok).toEqual({ status: 200, body: { url: `${home}/opds`, hasLogin: true } })
    // the login left empty: the saved one
    expect((await call('PUT', '/api/calibre', { url: `${home}/opds/new` })).status).toBe(200)
  })

  it('doesn’t send a saved login to a new address', async () => {
    await connect()
    expect(await call('PUT', '/api/calibre', { url: `${away}/opds` })).toMatchObject({ status: 400, body: { error: expect.stringMatching(/again/) } })
    expect(stolen).toEqual([])
  })

  it('says what’s wrong', async () => {
    expect((await connect('/page')).body.error).toMatch(/no book catalogue/)
    expect((await connect('/nothing')).body.error).toMatch(/nothing at that address/)
    expect((await connect('/digest')).body.error).toMatch(/digest/)
    expect((await call('GET', '/api/calibre/page')).status).toBe(404)
  })

  it('follows a redirect on the same address, never to another', async () => {
    expect((await connect('/near')).status).toBe(200)
    expect((await connect('/moved')).body.error).toMatch(/sent this on/)
    expect((await connect('/secure')).body.error).toMatch(/uses https/)
    expect(stolen).toEqual([])
  })

  it('needs a signed-in device', async () => {
    for (const p of ['', '/page', `/book?${at('/opds')}`, `/cover?${at('/opds')}`]) expect((await fetch(`${base}/api/calibre${p}`)).status).toBe(401)
  })
})

describe('browsing it', () => {
  it('lists folders, without those elsewhere', async () => {
    await connect()
    expect((await call('GET', '/api/calibre/page')).body).toEqual({ title: 'My library', folders: [{ title: 'Recently added & new', about: 'The latest Books', path: '/opds/new' }], books: [], next: null })
  })

  it('lists books, the best format first', async () => {
    await connect()
    const { body } = await call('GET', `/api/calibre/page?${at('/opds/new')}`)
    expect(body.next).toBe('/opds/new?offset=2')
    expect(body.books[0]).toEqual({
      id: 'urn:uuid:1',
      title: 'The Quiet Harbour',
      author: 'Ada Writer, Bo Second',
      summary: 'Boats & tides.',
      genres: ['Sea & coast', 'Storms'],
      series: '',
      seriesNo: null,
      rating: null,
      cover: '/opds/thumb/1',
      formats: [
        { format: 'epub', path: '/opds/download/1/epub/', size: 700 },
        { format: 'mobi', path: '/opds/download/1/mobi/', size: 800 },
        { format: 'pdf', path: '/opds/download/1/pdf/', size: 900 },
      ],
      others: [],
    })
    expect(body.books[1]).toMatchObject({ title: 'Only a scan', formats: [], others: ['DJVU'] })
    expect(body.books[2]).toMatchObject({ title: 'Somewhere else', formats: [], cover: null })
    expect(body.books).toHaveLength(3)
    const native = (await call('GET', `/api/calibre/page?${at(body.next)}`)).body
    expect(native.books[0]).toMatchObject({ title: 'Native', summary: 'RATING: ★★★★ TAGS: Sea, Boats SERIES: Coast [2] One. Two.', genres: ['Sea', 'Boats'], series: 'Coast', seriesNo: 2, rating: 4, cover: '/get/thumb/5/Library', formats: [{ format: 'azw3', path: '/get/azw3/5/Library', size: 0 }] })
    expect(native.next).toBeNull()
  })

  it('reads links with several parameters, and isn’t misled by the library’s name', async () => {
    await connect()
    const one = (await call('GET', `/api/calibre/page?${at('/opds/pdf')}`)).body
    expect(one.next).toBe('/opds/pdf?library_id=PDF&offset=2')
    expect(one.books[0].formats).toEqual([
      { format: 'epub', path: '/get/EPUB/6/PDF', size: 0 },
      { format: 'mobi', path: '/get/MOBI/6/PDF', size: 0 },
    ])
    expect((await call('GET', `/api/calibre/page?${at(one.next)}`)).body.title).toBe('My library')
    expect(asked.at(-1)!.url).toBe('/opds/pdf?library_id=PDF&offset=2')
  })

  it('searches, also as an OpenSearch description says', async () => {
    await connect()
    expect((await call('GET', `/api/calibre/page?q=${encodeURIComponent('quiet/harbour?')}`)).body.books[0].title).toBe('Found')
    await connect('/described')
    expect((await call('GET', '/api/calibre/page?q=tide')).body).toMatchObject({ books: [], folders: [] })
    await connect('/opds/new')
    expect((await call('GET', '/api/calibre/page?q=tide')).body.error).toMatch(/can’t be searched/)
  })

  it('only asks the saved address', async () => {
    await connect()
    for (const p of [`${away}/x`, `//${away.slice(7)}/x`, `/\\${away.slice(7)}/x`, `/\t/${away.slice(7)}/x`, 'opds'])
      for (const what of ['page', 'cover', 'book']) expect((await get(`/api/calibre/${what}?${at(p)}`)).status, p).toBe(400)
    expect(stolen).toEqual([])
  })
})

describe('covers and books', () => {
  it('passes a cover on, but only a plain picture', async () => {
    await connect()
    const ok = await get(`/api/calibre/cover?${at('/opds/thumb/1')}`)
    expect(ok.headers.get('content-type')).toBe('image/jpeg')
    expect(await ok.text()).toBe('jpeg')
    expect((await get(`/api/calibre/cover?${at('/svg')}`)).status).toBe(400)
  })

  it('passes a book on, with its size', async () => {
    await connect()
    const r = await get(`/api/calibre/book?${at('/opds/download/1/epub/')}`)
    expect(r.headers.get('content-length')).toBe('4')
    expect(await r.text()).toBe('book')
    expect(asked.at(-1)).toEqual({ url: '/opds/download/1/epub/', auth: LOGIN })
  })

  it('stops at the size limit, and doesn’t pass half a book off as a whole one', async () => {
    await connect()
    expect((await (await get(`/api/calibre/book?${at('/big')}`)).json()).error).toMatch(/larger than/)
    await expect(get(`/api/calibre/book?${at('/bigchunked')}`).then((r) => r.arrayBuffer())).rejects.toThrow()
  })
})
