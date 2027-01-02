import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import { DOMParser } from 'linkedom'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { WORKSPACE_DOC, createFolder, createNote, getContent, isBookNote, noteDocName, updateFolder, updateNote } from '@nodaro/core'
import * as Y from 'yjs'
import { loadConfig } from '../src/config'
import { createApp, type App } from '../src/app'
import { lastPaperTime, makePaper, paperNotes, startPaperSchedule } from '../src/newspaper'
import { readZip } from '../src/zip'

const TOKEN = 'test-token-0123456789abcdef'
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(3000, 7)])
const LONG = 'The ferry was late again, and nobody on the quay minded. '.repeat(20)

let app: App
let dir: string
let site: http.Server
let base: string
let url: string
let items = [1, 2, 3]
let down = false
const asked: string[] = []

const api = async (method: string, where: string, body?: unknown) => {
  const r = await fetch(base + where, { method, headers: { Authorization: `Bearer ${TOKEN}` }, body: body === undefined ? undefined : JSON.stringify(body) })
  return { status: r.status, body: await r.json() }
}
const paperFile = (noteId: string) => {
  const b = app.sync.noteMeta().get(noteId)!.books[0]
  const zip = readZip(fs.readFileSync(app.store.blobPath(b.file)))
  return { book: b, names: zip.map((z) => z.name), text: (name: string) => zip.find((z) => z.name === `EPUB/${name}`)!.data().toString('utf8') }
}

beforeAll(async () => {
  site = http.createServer((req, res) => {
    const p = req.url!
    asked.push(p)
    if (down) return void res.writeHead(500).end()
    if (p === '/') return void res.writeHead(200, { 'Content-Type': 'text/html' }).end('<html><head><link rel="alternate" type="application/rss+xml" title="Comments" href="/comments.xml"><link rel="alternate" type="application/rss+xml" title="News" href="/news.xml"></head><body>Hi</body></html>')
    if (p === '/news.xml')
      return void res.writeHead(200, { 'Content-Type': 'application/rss+xml' }).end(
        `<rss version="2.0"><channel><title>Harbour News</title><language>en-gb</language>${items
          .map((n) => `<item><title>Story ${n} &amp;amp; more</title><link>${url}/story/${n}</link><guid>s${n}</guid><pubDate>${new Date(Date.UTC(2026, 11, 20 + n)).toUTCString()}</pubDate><description>Short ${n}</description></item>`)
          .join('')}</channel></rss>`,
      )
    if (p.startsWith('/story/'))
      return void res.writeHead(200, { 'Content-Type': 'text/html' }).end(`<html><body><nav>Menu</nav><article><h1>Story ${p.slice(7)} &amp; more</h1><p>${LONG}</p><figure><img src="/pic.jpg" alt="Quay"><figcaption>The quay</figcaption></figure><figure><img src="/gone.jpg"><figcaption>Lost</figcaption></figure><script>bad()</script></article></body></html>`)
    if (p === '/pic.jpg') return void res.writeHead(200, { 'Content-Type': 'image/jpeg' }).end(JPEG)
    res.writeHead(404).end()
  })
  await new Promise<void>((r) => site.listen(0, '127.0.0.1', r))
  url = `http://127.0.0.1:${(site.address() as AddressInfo).port}`
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-paper-'))
  app = await createApp(loadConfig({ NODARO_TOKEN: TOKEN, NODARO_DATA_DIR: dir, NODARO_HOST: '127.0.0.1', NODARO_PORT: '0', NODARO_BACKUP_INTERVAL_HOURS: '0' } as NodeJS.ProcessEnv))
  await new Promise<void>((r) => app.server.listen(0, '127.0.0.1', r))
  base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`
})
afterAll(async () => {
  await app.close()
  site.close()
  fs.rmSync(dir, { recursive: true, force: true })
})

describe('your own newspaper', () => {
  let first = ''
  it('finds a website’s feed, once', async () => {
    expect((await fetch(`${base}/api/newspaper`)).status).toBe(401)
    expect((await api('POST', '/api/newspaper/run')).status).toBe(400)
    const r = await api('POST', '/api/newspaper/feeds', { url })
    expect(r.status).toBe(201)
    expect(r.body.feeds).toMatchObject([{ url: `${url}/news.xml`, title: 'Harbour News', max: 5, whole: true }])
    expect((await api('POST', '/api/newspaper/feeds', { url: `${url}/news.xml` })).status).toBe(400)
    expect((await api('POST', '/api/newspaper/feeds', { url: `${url}/nothing` })).body.error).toMatch(/Couldn’t open/)
  })

  it('makes a paper of what’s new: a book note with whole articles and their pictures', async () => {
    await api('PUT', '/api/newspaper', { name: 'The Daily Seth', todos: true })
    const id = (await api('GET', '/api/newspaper')).body.feeds[0].id
    await api('PUT', `/api/newspaper/feeds/${id}`, { max: 2 })
    await app.sync.change(noteDocName('todonote0001'), (doc) => {
      const list = new Y.XmlElement('taskList')
      const item = new Y.XmlElement('taskItem')
      item.setAttribute('due', '2026-12-30')
      const p = new Y.XmlElement('paragraph')
      p.insert(0, [new Y.XmlText('Paint the <boat> @2026-12-30')])
      item.insert(0, [p])
      list.insert(0, [item])
      getContent(doc).insert(0, [list])
    })
    await app.sync.change(WORKSPACE_DOC, (ws) => void createNote(ws, { id: 'todonote0001', title: 'To do' }))
    const r = await makePaper(app.store, app.sync, new Date(2026, 11, 31, 6))
    first = r.noteId!
    expect(r).toMatchObject({ articles: 2, text: '2 articles from 1 feed.' })
    const n = app.sync.noteMeta().get(first)!
    expect(n).toMatchObject({ title: 'The Daily Seth · Thu 31 Dec 2026', book: true })
    expect(isBookNote(app.sync.getDoc(noteDocName(first))!)).toBe(true)
    const f = paperFile(first)
    expect(f.book).toMatchObject({ title: n.title, genres: ['Newspaper'] })
    expect(f.names[0]).toBe('mimetype')
    // the newest two, newest first, their titles unwrapped
    expect(f.text('front.xhtml')).toMatch(/Story 3 &amp; more.*Story 2 &amp; more/s)
    expect(f.text('front.xhtml')).not.toContain('Story 1')
    const a = f.text('article-1.xhtml')
    expect(a).toContain('nobody on the quay minded')
    expect(a).toMatch(/<figure><img src="picture-\d+\.jpg" alt="Quay"\/><figcaption>The quay<\/figcaption><\/figure>/)
    expect(a).not.toMatch(/Lost|bad\(\)|Menu/)
    expect(a.match(/Story 3/g)).toHaveLength(2) // the page's title and its heading
    expect(f.text('book.opf')).toContain('<dc:language>en-gb</dc:language>')
    // every file named in the book is in it, and is well formed
    for (const [, href] of f.text('book.opf').matchAll(/href="([^"]+)"/g)) expect(f.names).toContain(`EPUB/${href}`)
    for (const name of f.names.filter((x) => /\.(xhtml|opf|ncx)$/.test(x))) expect(new DOMParser().parseFromString(f.text(name.slice(5)), 'text/xml').documentElement).toBeTruthy()
  })

  it('has only what’s new the next time, and no paper when nothing is', async () => {
    expect(await makePaper(app.store, app.sync)).toMatchObject({ noteId: null, text: 'Nothing new since the last newspaper.' })
    items = [2, 3, 4]
    const r = await makePaper(app.store, app.sync, new Date(2027, 0, 1, 6))
    expect(r.articles).toBe(1)
    expect(paperFile(r.noteId!).text('front.xhtml')).toContain('Story 4')
  })

  it('says when no feed can be read, and tries again', async () => {
    down = true
    items = [5]
    await expect(makePaper(app.store, app.sync)).rejects.toThrow(/None of your feeds/)
    expect(Object.values((await api('GET', '/api/newspaper')).body.errors)[0]).toMatch(/500/)
    down = false
    expect((await makePaper(app.store, app.sync, new Date(2027, 0, 2, 6))).articles).toBe(1)
    expect((await api('GET', '/api/newspaper')).body.errors).toEqual({})
  })

  it('puts old papers away, but not one you wrote in', async () => {
    await app.sync.change(noteDocName(first), (doc) => {
      const p = new Y.XmlElement('paragraph')
      p.insert(0, [new Y.XmlText('Good one')])
      getContent(doc).push([p])
    })
    items = [6]
    await makePaper(app.store, app.sync, new Date(2027, 0, 20, 6))
    const papers = [...app.sync.noteMeta().values()].filter((n) => n.book)
    expect(papers.filter((n) => !n.trashedAt).map((n) => n.title.slice(17))).toEqual(expect.arrayContaining(['Thu 31 Dec 2026', 'Wed 20 Jan 2027']))
    expect(papers.filter((n) => n.trashedAt)).toHaveLength(2)
  })

  it('deletes for good what it put away a month ago, but not one you took back', async () => {
    const put = [...app.sync.noteMeta().values()].filter((n) => n.book && n.trashedAt)
    const [back, gone] = put
    await app.sync.change(WORKSPACE_DOC, (ws) => updateNote(ws, back.id, { trashedAt: null }))
    items = [7]
    await makePaper(app.store, app.sync, new Date(2027, 1, 25, 6))
    expect(app.sync.noteMeta().has(gone.id)).toBe(false)
    expect(app.store.hasBlob(gone.books[0].file)).toBe(false)
    expect(app.store.hasBlob(back.books[0].file)).toBe(true)
    expect(paperNotes(app.store, 'first').has(back.id)).toBe(true)
    // (as it was, for the next test)
    await app.sync.change(WORKSPACE_DOC, (ws) => [...app.sync.noteMeta().values()].forEach((n) => n.book && !/31 Dec|25 Feb/.test(n.title) && updateNote(ws, n.id, { trashedAt: 1 })))
  })

  it('isn’t told the same news again by a very long feed', async () => {
    const was = items
    items = Array.from({ length: 1200 }, (_, i) => 100 + i)
    const id = (await api('GET', '/api/newspaper')).body.feeds[0].id
    await api('PUT', `/api/newspaper/feeds/${id}`, { whole: false })
    await api('PUT', '/api/newspaper', { keep: 0 })
    const long = await makePaper(app.store, app.sync, new Date(2027, 1, 26, 6))
    expect(long.articles).toBe(2)
    expect((await makePaper(app.store, app.sync)).noteId).toBeNull()
    await app.sync.change(WORKSPACE_DOC, (ws) => updateNote(ws, long.noteId!, { trashedAt: 1 }))
    items = was
  })

  it('knows when one is due', () => {
    const at = (d: number, h: number) => new Date(2026, 11, d, h).getTime() // the 31st is a Thursday
    expect(lastPaperTime({ hour: 6, days: [0, 1, 2, 3, 4, 5, 6] }, at(31, 7))).toBe(at(31, 6))
    expect(lastPaperTime({ hour: 6, days: [0, 1, 2, 3, 4, 5, 6] }, at(31, 5))).toBe(at(30, 6))
    expect(lastPaperTime({ hour: 6, days: [0] }, at(31, 5))).toBe(at(27, 6))
    expect(lastPaperTime({ hour: 6, days: [] }, at(31, 5))).toBeNull()
  })

  it('hands papers and books to KOReader, once you say so', async () => {
    const { password } = (await api('POST', '/api/koreader')).body
    const get = (p: string, pass: string | null = password, method = 'GET') => fetch(`${base}/koreader/opds${p}`, { method, headers: pass === null ? {} : { Authorization: `Basic ${Buffer.from(`nodaro:${pass}`).toString('base64')}` } })
    expect((await get('')).status).toBe(404)
    expect((await api('PUT', '/api/koreader/catalog', { on: true })).body.catalog).toBe(true)
    const no = await get('', null)
    expect([no.status, no.headers.get('www-authenticate')]).toEqual([401, expect.stringContaining('Basic')])
    expect((await get('', 'wrong')).status).toBe(401)
    expect(await (await get('')).text()).toContain('/koreader/opds/papers')
    // a book in a locked folder, and another file, aren't given
    await app.sync.change(WORKSPACE_DOC, (ws) => {
      const f = createFolder(ws, { name: 'Private' })
      updateFolder(ws, f, { lock: { salt: 'x', hash: 'y' } } as never)
      const n = createNote(ws, { title: 'Secret', folderId: f })
      updateNote(ws, n, { book: true, books: [{ file: 'secretbook01', name: 's.epub', mime: 'application/epub+zip' }] })
    })
    app.store.putAttachment({ id: 'secretbook01', mime: 'application/epub+zip', name: 's.epub', size: 3, created_at: 1 }, Buffer.from('abc'), 'skipped')
    expect(await (await get('/all')).text()).not.toContain('secretbook01')
    expect((await get('/book/secretbook01/s.epub')).status).toBe(404)
    const papers = new DOMParser().parseFromString(await (await get('/papers')).text(), 'text/xml')
    const entries = [...papers.querySelectorAll('entry')] as unknown as Element[]
    expect(entries.map((e) => e.querySelector('title')!.textContent)).toEqual(['The Daily Seth · Thu 25 Feb 2027', 'The Daily Seth · Thu 31 Dec 2026'])
    expect(await (await get('/papers/first')).text()).toContain('Thu 31 Dec 2026')
    const href = entries[0].querySelector('link')!.getAttribute('href')!
    expect(href).toMatch(/\.epub$/)
    const file = await get(href.replace('/koreader/opds', ''))
    expect(file.headers.get('content-type')).toBe('application/epub+zip')
    expect(readZip(Buffer.from(await file.arrayBuffer()))[0].name).toBe('mimetype')
    const head = await get(href.replace('/koreader/opds', ''), password, 'HEAD')
    expect([head.status, Number(head.headers.get('content-length')) > 1000]).toEqual([200, true])
    expect(await (await get('/search?q=feb%20daily')).text()).toContain('Thu 25 Feb')
    expect((await fetch(`${base}/api/newspaper`, { headers: { Authorization: `Basic ${Buffer.from(`nodaro:${password}`).toString('base64')}` } })).status).toBe(401)
  })

  it('keeps schedules, feed history, labels and KOReader shelves separate', async () => {
    const basePath = '/api/newspaper'
    const original = (await api('GET', basePath)).body
    const { id } = (await api('POST', basePath + '/papers', { name: 'Weekend & Sport' })).body
    const path = basePath + '/papers/' + id
    const feed = (await api('POST', path + '/feeds', { url })).body.feeds[0]
    expect(feed.kind).toBe('Reporting')
    await api('PUT', path + '/feeds/' + feed.id, { kind: 'Opinion', whole: false })
    await api('PUT', path, { days: [6], hour: 9, enabled: true })
    expect((await api('GET', path)).body).toMatchObject({ days: [6], hour: 9, enabled: true })
    expect((await api('GET', basePath)).body).toMatchObject({ enabled: original.enabled, feeds: original.feeds })
    const made = await makePaper(app.store, app.sync, new Date(), id)
    expect(paperFile(made.noteId!).text('front.xhtml')).toContain('Opinion')
    expect((await makePaper(app.store, app.sync, new Date(), id)).articles).toBe(0)
    expect((await api('GET', basePath)).body.latest).toEqual(original.latest)
    const { password } = (await api('POST', '/api/koreader')).body
    await api('PUT', '/api/koreader/catalog', { on: true })
    const get = async (key: string) => (await fetch(base + '/koreader/opds/papers/' + key, { headers: { Authorization: 'Basic ' + Buffer.from('nodaro:' + password).toString('base64') } })).text()
    expect(await get(id)).toContain('Weekend &amp; Sport ·')
    expect(await get(id)).not.toContain('Daily Seth')
    expect(await get('first')).not.toContain('Weekend')
    expect((await api('DELETE', path)).body.papers).toHaveLength(1)
    expect((await api('GET', path)).status).toBe(400)
  })

  it('puts pages you saved in the next paper, also when nothing else is new', async () => {
    // (an address on the internet, answered by the site here)
    const web = 'http://93.184.216.34'
    const real = globalThis.fetch
    const spy = vi.spyOn(globalThis, 'fetch').mockImplementation((to, init) => real(String(to).replace(web, url), init))
    const basePath = '/api/newspaper'
    try {
      for (const bad of ['', 'ftp://example.com/x', 'http://127.0.0.1:1/x', 'http://192.168.1.1/']) expect((await api('POST', basePath + '/pages', { url: bad })).status).toBe(400)
      const { id } = (await api('POST', basePath + '/papers', { name: 'Later' })).body
      const path = basePath + '/papers/' + id
      expect((await api('POST', path + '/run')).status).toBe(400)
      expect((await api('GET', path)).body).toMatchObject({ pages: [], pagesTo: 'first' })
      await api('PUT', path, { pagesTo: id })
      expect((await api('POST', basePath + '/pages', { url: web + '/story/8', title: 'A tab’s title' })).body).toEqual({ name: 'Later', enabled: false })
      // (once)
      await api('POST', basePath + '/pages', { url: web + '/story/8' })
      await api('POST', basePath + '/pages', { url: web + '/story/9' })
      await api('POST', basePath + '/pages', { url: web + '/missing', title: 'Missing page' })
      const { pages } = (await api('GET', path)).body
      expect(pages.map((p: { title: string }) => p.title)).toEqual(['A tab’s title', '93.184.216.34/story/9', 'Missing page'])
      expect((await api('DELETE', `${path}/pages/${pages[1].id}`)).body.pages).toHaveLength(2)

      // another paper leaves them alone
      const other = (await api('POST', basePath + '/papers', { name: 'Other' })).body.id
      await expect(makePaper(app.store, app.sync, new Date(), other)).rejects.toThrow(/no feeds or saved pages/)

      const r = await makePaper(app.store, app.sync, new Date(), id)
      expect(r).toMatchObject({ articles: 1, text: '1 page you saved. 1 saved page couldn’t be read, and will be tried again next time.' })
      const f = paperFile(r.noteId!)
      expect(f.text('front.xhtml')).toMatch(/Saved by you.*Story 8 &amp; more.*Missing page couldn’t be read/s)
      expect(f.text('article-1.xhtml')).toContain('nobody on the quay minded')
      expect(f.text('article-1.xhtml')).toMatch(/<img src="picture-\d+\.jpg" alt="Quay"\/>/)
      expect(f.text('article-1.xhtml')).not.toMatch(/bad\(\)|Menu/)
      // the one that was in it is off the list; the other says why not, and makes no paper by itself
      const left = (await api('GET', path)).body.pages
      expect(left).toMatchObject([{ title: 'Missing page', error: expect.stringContaining('404') }])
      expect(await makePaper(app.store, app.sync, new Date(), id)).toMatchObject({ noteId: null, articles: 0 })

      // beside a feed with the same story: first, and once
      await api('DELETE', `${path}/pages/${left[0].id}`)
      await api('POST', path + '/feeds', { url })
      await api('POST', basePath + '/pages', { url: web + '/story/8' })
      const both = await makePaper(app.store, app.sync, new Date(), id)
      expect(both.text).toMatch(/^1 page you saved and \d+ articles? from 1 feed\.$/)
      expect(paperFile(both.noteId!).text('front.xhtml')).toMatch(/Saved by you.*Harbour News/s)

      // a page with nothing to read keeps its saved title, and doesn't push out the feed's own story
      items.push(77)
      await api('POST', basePath + '/pages', { url: web + '/empty', title: 'Behind a wall' })
      spy.mockImplementation((to, init) => (String(to) === web + '/empty' ? Promise.resolve(new Response('<title>Sign in</title>', { headers: { 'Content-Type': 'text/html' } })) : real(String(to).replace(web, url), init)))
      const wall = paperFile((await makePaper(app.store, app.sync, new Date(), id)).noteId!).text('front.xhtml')
      expect(wall).toMatch(/Behind a wall.*nothing to read.*Story 77/s)

      // only saved pages, and the network is down: an error the job tries again after
      await api('DELETE', `${path}/feeds/${(await api('GET', path)).body.feeds[0].id}`)
      await api('POST', basePath + '/pages', { url: web + '/story/5' })
      spy.mockImplementation((to, init) => (String(to).startsWith(web) ? Promise.reject(new TypeError('fetch failed', { cause: { code: 'ECONNREFUSED' } })) : real(to, init)))
      await expect(makePaper(app.store, app.sync, new Date(), id)).rejects.toThrow(/can't reach/)
      const [waiting] = (await api('GET', path)).body.pages
      expect(waiting.error).toContain('refused')
      await api('DELETE', `${path}/pages/${waiting.id}`)

      // that paper removed: back to the first
      await api('DELETE', path)
      await api('DELETE', basePath + '/papers/' + other)
      expect((await api('GET', basePath)).body).toMatchObject({ pages: [], pagesTo: 'first' })
    } finally {
      spy.mockRestore()
    }
  })

  it('queues papers due together once each and waits for the other day', async () => {
    const ids: string[] = []
    for (const day of [1, 1, 2]) {
      const path = '/api/newspaper/papers'
      const { id } = (await api('POST', path, { name: 'Paper ' + ids.length })).body
      ids.push(id)
      await api('POST', path + '/' + id + '/feeds', { url })
      await api('PUT', path + '/' + id, { days: [day], hour: 9, enabled: true })
    }
    const submit = vi.spyOn(app.jobs, 'submit').mockReturnValue({} as ReturnType<typeof app.jobs.submit>)
    vi.useFakeTimers()
    const monday = new Date(new Date().getFullYear() + 1, 0, 1, 9)
    monday.setDate(monday.getDate() + (8 - monday.getDay()) % 7)
    vi.setSystemTime(monday)
    const stop = startPaperSchedule(app.store, app.jobs)
    try {
      vi.advanceTimersByTime(6 * 60_000)
      expect(submit.mock.calls.map(([job]) => job.input)).toEqual(ids.slice(0, 2).map(paper => ({ paper })))
      expect(new Set(submit.mock.calls.map(([job]) => job.dedupeKey)).size).toBe(2)
      vi.advanceTimersByTime(24 * 60 * 60_000)
      expect(submit.mock.calls.map(([job]) => job.input)).toEqual(ids.map(paper => ({ paper })))
    } finally {
      stop()
      vi.useRealTimers()
      submit.mockRestore()
    }
  })
})
