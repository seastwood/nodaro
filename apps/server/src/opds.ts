import fs from 'node:fs'
import type http from 'node:http'
import { WORKSPACE_DOC, bookType, encryptedFolderOf, listFolders, type ShelfBook } from '@nodaro/core'
import { archivedNotes, unlockedFilter } from './access'
import { escape } from './feeds'
import { PAPER_GENRE, paperList, paperNotes } from './newspaper'
import type { Store } from './store'
import type { SyncEngine } from './sync'

/**
 * The books in your notes as a catalogue (OPDS 1.2)
 * =================================================
 *
 * KOReader and other reading apps browse it and download from it, read only. koreader.ts has checked the password.
 *
 *   /            what there is      /papers  newspapers, newest first
 *   /new, /all   the books          /search?q=
 *   /book/<file>/<name>, /cover/<file>
 *
 * Books in encrypted and locked folders and in Recently Deleted are neither listed nor given.
 */

const ROOT = '/koreader/opds'
const PAGE = 50
const NAVIGATION = 'application/atom+xml;profile=opds-catalog;kind=navigation'
const ACQUISITION = 'application/atom+xml;profile=opds-catalog;kind=acquisition'

interface Shelved {
  noteId: string
  book: ShelfBook
  title: string
  at: number
}

function shelf(store: Store, sync: SyncEngine): Shelved[] {
  const ws = sync.getDoc(WORKSPACE_DOC)
  if (!ws) return []
  const folders = listFolders(ws)
  const allowed = unlockedFilter(sync)
  const archived = archivedNotes(sync)
  const out = new Map<string, Shelved>()
  for (const n of sync.noteMeta().values()) {
    if (!n.books.length || n.trashedAt || n.sealedMeta || n.template || !allowed(n.id) || archived(n.id) || encryptedFolderOf(n, folders)) continue
    for (const book of n.books) {
      // (the same book in two notes is listed once; a file still on its way isn't)
      const key = book.key ?? book.file
      if (!out.has(key) && store.hasBlob(book.file)) out.set(key, { noteId: n.id, book, title: book.title || book.name.replace(/\.\w+$/, ''), at: book.added ?? n.createdAt })
    }
  }
  return [...out.values()].sort((a, b) => b.at - a.at)
}

export function serveCatalog(store: Store, sync: SyncEngine, req: http.IncomingMessage, res: http.ServerResponse, path: string, query: URLSearchParams) {
  const send = (status: number, type: string, body: string) => {
    res.writeHead(status, { 'Content-Type': type, 'Content-Length': Buffer.byteLength(body), 'Cache-Control': 'no-store' })
    res.end(req.method === 'HEAD' ? undefined : body)
  }
  const missing = () => send(404, 'text/plain; charset=utf-8', 'Not found')
  if (req.method !== 'GET' && req.method !== 'HEAD') return missing()
  const all = shelf(store, sync)
  const isPaper = (s: Shelved) => Boolean(s.book.genres?.includes(PAPER_GENRE))
  const iso = (at: number) => new Date(at).toISOString()
  const now = iso(Date.now())
  const feed = (id: string, title: string, kind: string, inside: string) =>
    send(
      200,
      `${kind};charset=utf-8`,
      `<?xml version="1.0" encoding="UTF-8"?>\n<feed xmlns="http://www.w3.org/2005/Atom" xmlns:opds="http://opds-spec.org/2010/catalog"><id>urn:nodaro:${id}</id><title>${escape(title)}</title><updated>${now}</updated><author><name>Nodaro</name></author><link rel="start" href="${ROOT}" type="${NAVIGATION}"/><link rel="search" href="${ROOT}/search?q={searchTerms}" type="application/atom+xml"/>${inside}</feed>`,
    )
  const entry = ({ book: b, title, at }: Shelved) => {
    const type = bookType(b.name, b.mime)?.mime ?? b.mime
    const size = store.getAttachment(b.file)?.size
    return (
      `<entry><id>urn:nodaro:book:${escape(b.file)}</id><title>${escape(title)}</title><updated>${iso(at)}</updated>` +
      (b.author ? `<author><name>${escape(b.author)}</name></author>` : '') +
      (b.genres ?? []).map((g) => `<category term="${escape(g)}" label="${escape(g)}"/>`).join('') +
      (b.series ? `<summary>${escape(`${b.series}${b.seriesNo === undefined ? '' : ` ${b.seriesNo}`}`)}</summary>` : '') +
      `<link rel="http://opds-spec.org/acquisition" href="${ROOT}/book/${escape(b.file)}/${escape(encodeURIComponent(b.name))}" type="${escape(type)}"${size ? ` length="${size}"` : ''}/>` +
      (b.cover ? ['image', 'image/thumbnail'].map((r) => `<link rel="http://opds-spec.org/${r}" href="${ROOT}/cover/${escape(b.cover!)}" type="${escape(store.getAttachment(b.cover!)?.mime ?? 'image/jpeg')}"/>`).join('') : '') +
      '</entry>'
    )
  }
  const list = (id: string, title: string, some: Shelved[]) => {
    const page = Math.max(1, Math.floor(Number(query.get('page'))) || 1)
    const q = query.get('q')
    const next = some.length > page * PAGE ? `<link rel="next" href="${ROOT}/${id}?${q ? `q=${escape(encodeURIComponent(q))}&amp;` : ''}page=${page + 1}" type="${ACQUISITION}"/>` : ''
    feed(id, title, ACQUISITION, next + some.slice((page - 1) * PAGE, page * PAGE).map(entry).join(''))
  }

  if (path === '' || path === '/') {
    const papers = all.filter(isPaper).length
    const way = (id: string, title: string, about: string) => `<entry><id>urn:nodaro:${id}</id><title>${title}</title><updated>${now}</updated><content type="text">${about}</content><link rel="subsection" href="${ROOT}/${id}" type="${ACQUISITION}"/></entry>`
    return feed('books', 'Nodaro', NAVIGATION, way('papers', 'Newspapers', `${papers}, newest first`) + paperList(store).map(p => way('papers/' + p.id, escape(p.name), 'Newest first')).join('') + way('new', 'New books', 'The latest first') + way('all', 'All books', `${all.length - papers}, A to Z`))
  }
  if (path === '/papers') return list('papers', 'Newspapers', all.filter(isPaper))
  if (path.startsWith('/papers/')) {
    const paper = paperList(store).find(p => path === '/papers/' + p.id)
    if (!paper) return missing()
    const notes = paperNotes(store, paper.id)
    return list('papers/' + paper.id, paper.name, all.filter(s => isPaper(s) && notes.has(s.noteId)))
  }
  if (path === '/new') return list('new', 'New books', all.filter((s) => !isPaper(s)))
  if (path === '/all') return list('all', 'All books', all.filter((s) => !isPaper(s)).sort((a, b) => a.title.localeCompare(b.title)))
  if (path === '/search') {
    const words = (query.get('q') ?? '').toLowerCase().split(/\s+/).filter(Boolean)
    return list('search', 'Search', all.filter((s) => words.every((w) => `${s.title} ${s.book.author ?? ''} ${s.book.series ?? ''} ${(s.book.genres ?? []).join(' ')}`.toLowerCase().includes(w))))
  }

  const file = /^\/(book|cover)\/([A-Za-z0-9_-]{1,64})(?:\/[^/]*)?$/.exec(path)
  const found = file && all.find((s) => (file[1] === 'book' ? s.book.file : s.book.cover) === file[2])
  if (!file || !found || !store.hasBlob(file[2])) return missing()
  const mime = file[1] === 'book' ? (bookType(found.book.name, found.book.mime)?.mime ?? found.book.mime) : (store.getAttachment(file[2])?.mime ?? 'application/octet-stream')
  const { size } = fs.statSync(store.blobPath(file[2]))
  const safe = found.book.name.replace(/[^\x20-\x7e]|["\\]/g, '_')
  res.writeHead(200, {
    'Content-Type': mime,
    'Content-Length': size,
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'private, no-store',
    ...(file[1] === 'book' ? { 'Content-Disposition': `attachment; filename="${safe}"; filename*=UTF-8''${encodeURIComponent(found.book.name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16)}`)}` } : {}),
  })
  if (req.method === 'HEAD') return void res.end()
  fs.createReadStream(store.blobPath(file[2])).on('error', () => res.destroy()).pipe(res)
}
