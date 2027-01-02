import { randomBytes } from 'node:crypto'
import fs from 'node:fs'
import type http from 'node:http'
import path from 'node:path'
import { WORKSPACE_DOC, folderRules, listFolders } from '@nodaro/core'
import { PACKAGE_FILE, readManifest } from '@nodaro/core/packages'
import { SHARE_HEADERS, esc } from './shares'
import type { ShareContext } from './shareServer'
import type { Store } from './store'
import { readZip } from './zip'

/**
 * A package on a link
 * ===================
 *
 * The package (core's packages.ts) is made in the app and kept here as it is, one for each folder, in the data
 * folder's `packages/`. Anyone with the link sees what it is and downloads it; the folder itself isn't shared, and
 * what's written in it later isn't in the package until a new version is put on the link, which stays the same.
 * While the folder is deleted, or it or one that went in the package has a password, the link shows nothing.
 */

interface Row {
  id: string
  folder: string
  title: string
  author: string
  description: string
  notes: number
  size: number
  made: number
  /** the ids of the folders in it (JSON) */
  folders: string
}

const dirOf = (store: Store) => path.join(store.dataDir, 'packages')
const fileOf = (store: Store, id: string) => path.join(dirOf(store), `${id}.zip`)
const rowOf = (store: Store, folder: string) => store.db.prepare('SELECT * FROM package_links WHERE folder = ?').get(folder) as Row | undefined

export function setupPackageLinks(store: Store) {
  store.db.exec('CREATE TABLE IF NOT EXISTS package_links (id TEXT PRIMARY KEY, folder TEXT UNIQUE, title TEXT, author TEXT, description TEXT, notes INTEGER, size INTEGER, made INTEGER, folders TEXT)')
}

/** Is there nothing to give now: its folder or one in it closed since, or the file gone (a restored backup has only the database)? */
function paused(ctx: Pick<ShareContext, 'store' | 'sync'>, r: Row): boolean {
  if (closed(ctx, r.folder) || !fs.existsSync(fileOf(ctx.store, r.id))) return true
  const rules = folderRules(listFolders(ctx.sync.getDoc(WORKSPACE_DOC)!))
  return (JSON.parse(r.folders) as string[]).some((f) => rules.get(f)?.lockedBy)
}

/** Why this folder can't be given away now, or null. */
function closed({ sync }: Pick<ShareContext, 'sync'>, folder: string): string | null {
  const ws = sync.getDoc(WORKSPACE_DOC)
  const all = ws ? listFolders(ws) : []
  const live = new Map(all.filter((f) => !f.trashedAt).map((f) => [f.id, f]))
  for (let f = live.get(folder), n = 0; ; f = live.get(f.parentId), n++) {
    if (!f || n > 200) return 'This folder hasn’t reached the server yet, or was deleted. Try again once it has synced.'
    if (!f.parentId) break
  }
  return folderRules(all).get(folder)?.lockedBy ? 'A folder with a password (or in one) can’t be shared.' : null
}

type Ctx = Pick<ShareContext, 'store' | 'sync'>
const view = (ctx: Ctx, base: string, { folders: _in, ...r }: Row) => ({ ...r, url: `${base}/s/package/${r.id}`, paused: paused(ctx, { folders: _in, ...r }) })
export const packageLink = (ctx: Ctx, base: string, folder: string) => {
  const r = rowOf(ctx.store, folder)
  return r ? view(ctx, base, r) : null
}
export const packageLinks = (ctx: Ctx, base: string) => (ctx.store.db.prepare('SELECT * FROM package_links ORDER BY rowid DESC').all() as Row[]).map((r) => view(ctx, base, r))

/** Put a package on its folder's link (made now if it has none). Returns what's wrong with it, or null. */
export function putPackage(ctx: Pick<ShareContext, 'store' | 'sync'>, folder: string, zip: Buffer): string | null {
  const { store } = ctx
  const no = closed(ctx, folder)
  if (no) return no
  let m: ReturnType<typeof readManifest>
  try {
    const list = readZip(zip).find((e) => e.name === PACKAGE_FILE)
    if (!list || list.size > 100 * 1024 * 1024) return 'That isn’t a Nodaro package.'
    m = readManifest(list.data(100 * 1024 * 1024).toString('utf8'))
  } catch {
    return 'That isn’t a Nodaro package.'
  }
  if (m.folders[0].id !== folder) return 'That package is of another folder.'
  const id = rowOf(store, folder)?.id ?? randomBytes(18).toString('base64url')
  const file = fileOf(store, id)
  const part = `${file}.${randomBytes(4).toString('hex')}.part`
  fs.mkdirSync(dirOf(store), { recursive: true })
  try {
    fs.writeFileSync(part, zip)
    fs.renameSync(part, file)
  } catch (e) {
    fs.rmSync(part, { force: true })
    if ((e as NodeJS.ErrnoException).code === 'ENOSPC') return 'Your server’s disk is full, so the package couldn’t be kept there.'
    throw e
  }
  store.db
    .prepare(
      `INSERT INTO package_links (id, folder, title, author, description, notes, size, made, folders) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(folder) DO UPDATE SET title=excluded.title, author=excluded.author, description=excluded.description, notes=excluded.notes, size=excluded.size, made=excluded.made, folders=excluded.folders`,
    )
    .run(id, folder, m.title, m.author, m.description, m.notes.length, zip.length, m.made, JSON.stringify(m.folders.map((f) => f.id)))
  return null
}

/** The link stops working at once, and the package is removed from the server. */
export function stopPackage(store: Store, folder: string) {
  const r = rowOf(store, folder)
  if (!r) return
  store.db.prepare('DELETE FROM package_links WHERE id = ?').run(r.id)
  fs.rmSync(fileOf(store, r.id), { force: true })
}

const sizeText = (n: number) => (n < 1e6 ? `${Math.max(1, Math.round(n / 1000))} KB` : `${(n / 1e6).toFixed(1)} MB`)

/** What the link shows: the page's title and text. null: nothing. */
export function packagePage(ctx: ShareContext, id: string): { title: string; html: string } | null {
  const r = ctx.store.db.prepare('SELECT * FROM package_links WHERE id = ?').get(id) as Row | undefined
  if (!r || paused(ctx, r)) return null
  const about = [r.author && `by ${r.author}`, r.made > 0 && new Date(r.made).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })].filter(Boolean).join(' · ')
  return {
    title: r.title,
    html: `<h1 class="folder">📦 ${esc(r.title)}</h1><div class="meta">${esc(about)}</div>
${r.description ? `<p style="white-space:pre-line;overflow-wrap:anywhere">${esc(r.description)}</p>` : ''}
<p><a href="/s/package/${r.id}/download" download style="display:inline-block;padding:10px 18px;border-radius:10px;background:var(--accent);color:#1d1d1f;font-weight:600;text-decoration:none">Download (${r.notes} note${r.notes === 1 ? '' : 's'}, ${sizeText(r.size)})</a></p>
<p>This is a package of notes for Nodaro. In Nodaro, choose <b>Import</b> in the notes list’s ⋯ menu and pick the file you downloaded, as it is.</p>
<p>Had an older version? Import this one too: Nodaro offers to update your folder, and keeps your ticks, card schedules and everything you wrote.</p>`,
  }
}

/** The package itself. False: there's none. */
export function sendPackage(ctx: ShareContext, res: http.ServerResponse, id: string, head: boolean): boolean {
  const page = packagePage(ctx, id)
  if (!page) return false
  const file = fileOf(ctx.store, id)
  res.writeHead(200, {
    ...SHARE_HEADERS,
    'Content-Type': 'application/zip',
    'Content-Length': fs.statSync(file).size,
    'Content-Disposition': `attachment; filename="package.zip"; filename*=UTF-8''${encodeURIComponent(`${page.title.replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').trim().slice(0, 80) || 'Package'} (Nodaro package).zip`).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}`,
  })
  if (head) res.end()
  else fs.createReadStream(file).on('error', () => res.destroy()).pipe(res)
  return true
}
