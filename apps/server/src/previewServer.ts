import crypto from 'node:crypto'
import http from 'node:http'
import https from 'node:https'
import net from 'node:net'
import path from 'node:path'
import type { Duplex } from 'node:stream'
import type { Caller } from './devices'
import { log } from './log'
import { ERRORS_PATH, ERRORS_SCRIPT, STORAGE_SCRIPT, framed, isPage, withCors, withErrors } from './previewErrors'
import { isSecure } from './terminal'
import type { UserSsh } from './userSsh'

/**
 * The preview address
 * ===================
 *
 * A port of its own (NODARO_PREVIEW_PORT, 8791 unless set) that shows a project
 * you run in the Workspace (runs.ts), beside its code. Code you're trying out
 * isn't to be trusted with your notes, so it never comes from Nodaro's own
 * address: a page here is another origin to the browser, with none of the app's
 * storage or keys, and this port has no app, no API, no sync and no MCP.
 *
 *   - Sign-in: the unlocked app gets a ticket, good once and for a minute
 *     (POST /api/projects/<id>/preview). /__nodaro/open swaps it for a cookie of
 *     this address (HttpOnly). It ends with the workspace's unlock.
 *   - Requests and WebSockets go to the one port saved for the project, on its
 *     computer's own localhost, never anywhere a page asks for. The cookie and
 *     Nodaro's keys are taken out first.
 *   - Plain HTML files are read from the project's folder: no hidden files
 *     (.env, .git), nothing outside the folder, not even through a link.
 *   - Projects share this address, so a browser shows one at a time: opening
 *     another clears the first one's storage and cookies. Service workers would
 *     outlive that (and answer for the next project): they aren't allowed.
 *   - A page in the app's frame tells the app its errors, by one script added to
 *     it (previewErrors.ts). It can post words to the app, as any page can, and no more.
 *
 * Plain files, where this port can't be reached (a domain that forwards only Nodaro's own), are played through
 * Nodaro's address instead, under PLAY: every answer there is sandboxed by the browser (Content-Security-Policy),
 * so the page is an origin of its own, with none of the app's storage or keys. Its address is the sign-in (no
 * cookie), and ends with the unlock. Only files, never a port.
 */

export type PreviewTarget =
  | { kind: 'port'; ssh: Pick<UserSsh, 'forward'>; port: number; where: string }
  | { kind: 'files'; ssh: Pick<UserSsh, 'realpath' | 'stat' | 'stream'>; root: string; windows: boolean; where: string }

export interface PreviewsCtx {
  /** what a project shows now (null: nothing set, or the project is gone) */
  target: (projectId: string) => Promise<PreviewTarget | null>
  /** is the unlock it was opened with still good, and the device still allowed? */
  alive: (unlock: string, caller: Caller | undefined) => boolean
  /** a key of Nodaro's (a device's): never passed on */
  isKey: (token: string) => boolean
  /** names of the cookies each project set, to take away when another is shown (kept over restarts) */
  cookies: { get: () => Record<string, [name: string, path: string][]>; set: (v: Record<string, [string, string][]>) => void }
}

interface Session {
  project: string
  unlock: string
  caller: Caller | undefined
  at: number
  /** when the unlock was last looked at */
  checked: number
  sockets: Set<Duplex>
}

const TICKET_MS = 60_000
const SESSION_MS = 12 * 60 * 60_000
const CHECK_MS = 5_000
/** __Host-: only this very address can set it, over https (a page here can't put one of its own in its place) */
const COOKIE = '__Host-nodaro-preview'
/** the project this browser showed last */
const LAST = '__Host-nodaro-preview-last'
const OWN = '/__nodaro/'
/** said to the app by the page shown when the sign-in is over: it opens the preview again (PreviewTab.tsx) */
export const CLOSED_MESSAGE = 'nodaro-preview:closed'
/** plain files played through Nodaro's own address: /__play/<key>/… */
export const PLAY = '/__play/'
/** never allow-same-origin: that would hand the page the app's storage */
const BOX = 'sandbox allow-scripts allow-forms allow-modals allow-pointer-lock'
const PLAY_SCRIPT = '/__nodaro/page.js'

const HOP = new Set(['connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization', 'proxy-connection', 'te', 'trailer', 'transfer-encoding', 'upgrade'])
/** answers' headers that would reach beyond this address (other ports and names of the host), or keep it out of the frame */
const NOT_BACK = new Set([...HOP, 'x-frame-options', 'strict-transport-security', 'clear-site-data', 'alt-svc', 'set-cookie'])
const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0)$/

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.map': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.xml': 'application/xml',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/plain; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.pdf': 'application/pdf',
  '.wasm': 'application/wasm',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)

function cookiesOf(req: http.IncomingMessage): [name: string, value: string][] {
  return (req.headers.cookie ?? '')
    .split(';')
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => (p.includes('=') ? [p.slice(0, p.indexOf('=')).trim(), p.slice(p.indexOf('=') + 1)] : [p, '']))
}
const cookieOf = (req: http.IncomingMessage, name: string) => cookiesOf(req).find(([n]) => n === name)?.[1] ?? null

/** Cookies that are Nodaro's own on this host: previews' sign-in, and share links' passcodes (shareServer.ts). */
const ownCookie = (name: string) => /^__Host-nodaro-/i.test(name) || /^rn_[\w-]{12}$/.test(name)

/** A place on this address, never another one: "/path?query#hash". */
export function safePath(to: unknown): string {
  try {
    const u = new URL(String(to ?? '/') || '/', 'http://preview')
    if (u.host !== 'preview' || u.protocol !== 'http:') return '/'
    const p = u.pathname.replace(/^\/+/, '/')
    return p.startsWith(OWN) ? '/' : p + u.search + u.hash
  } catch {
    return '/'
  }
}

/** Set-Cookie as this address may give it: for this host only, never one of Nodaro's own names. null: left out. */
export function ownSetCookie(line: string): { line: string; name: string; path: string } | null {
  const [pair, ...attrs] = line.split(';')
  const name = pair.slice(0, Math.max(0, pair.indexOf('='))).trim()
  if (!name || ownCookie(name)) return null
  const at = attrs.map((a) => /^\s*path\s*=(.*)$/i.exec(a)?.[1].trim()).filter(Boolean).pop()
  return { line: [pair, ...attrs.filter((a) => !/^\s*domain\s*=/i.test(a))].join(';'), name, path: at?.startsWith('/') ? at : '/' }
}

export class Previews {
  private tickets = new Map<string, { at: number; project: string; unlock: string; caller: Caller | undefined; to: string }>()
  private sessions = new Map<string, Session>()
  /** plain files played through Nodaro's own address, by the key in it */
  private plays = new Map<string, Session>()
  private timer: NodeJS.Timeout
  /** its port is open */
  listening = false

  constructor(private ctx: PreviewsCtx) {
    // locked, or its time is up: what's still open (live reload's sockets) closes too
    this.timer = setInterval(() => this.sweep(), 15_000)
    this.timer.unref()
  }

  close() {
    clearInterval(this.timer)
    for (const k of [...this.sessions.keys()]) this.end(k)
    for (const k of [...this.plays.keys()]) this.end(k, this.plays)
    this.tickets.clear()
  }

  /** The address (without its start) that opens the preview once, within a minute. Asked for by the unlocked app. */
  ticket(o: { project: string; unlock: string; caller: Caller | undefined; to?: unknown }): string {
    const now = Date.now()
    for (const [t, v] of this.tickets) if (v.at < now - TICKET_MS) this.tickets.delete(t)
    const ticket = crypto.randomBytes(24).toString('base64url')
    this.tickets.set(ticket, { at: now, project: o.project, unlock: o.unlock, caller: o.caller, to: safePath(o.to) })
    return `${OWN}open?ticket=${ticket}`
  }

  /** The path on Nodaro's own address that plays a project's plain files. Asked for by the unlocked app. */
  here(o: { project: string; unlock: string; caller: Caller | undefined; to?: unknown }): string {
    let key = [...this.plays].find(([, s]) => s.project === o.project && s.unlock === o.unlock && JSON.stringify(s.caller) === JSON.stringify(o.caller))?.[0]
    if (key) this.plays.get(key)!.at = Date.now()
    else {
      key = crypto.randomBytes(32).toString('base64url')
      this.plays.set(key, { project: o.project, unlock: o.unlock, caller: o.caller, at: Date.now(), checked: Date.now(), sockets: new Set() })
    }
    return PLAY + key + safePath(o.to)
  }

  /** A request under PLAY, on Nodaro's own server: everything answered here is sandboxed. */
  async play(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    res.setHeader('Content-Security-Policy', BOX)
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    // to the browser the page is nobody's: its own modules and fetches are "another site's"
    res.setHeader('Access-Control-Allow-Origin', '*')
    const m = /^\/__play\/([\w-]+)(\/[^?]*)?(\?.*)?$/.exec(req.url ?? '')
    const s = m ? this.plays.get(m[1]) : undefined
    if (!m || !s) return this.closed(res)
    if (!this.good(s)) {
      this.end(m[1], this.plays)
      return this.closed(res)
    }
    const base = PLAY + m[1]
    const pathname = m[2]
    if (!pathname) return void res.writeHead(302, { Location: `${base}/${m[3] ?? ''}`, 'Cache-Control': 'no-store' }).end()
    if (pathname === PLAY_SCRIPT) {
      res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-cache' })
      return void res.end(STORAGE_SCRIPT + ERRORS_SCRIPT)
    }
    let target: PreviewTarget | null
    try {
      target = await this.ctx.target(s.project)
    } catch (e) {
      return this.page(res, 503, 'The preview can’t be reached', (e as Error).message, 5)
    }
    if (target?.kind !== 'files') return this.page(res, 404, 'Nothing to show here', 'Only plain files play this way.')
    return this.file(s, target, req, res, pathname, pathname + (m[3] ?? ''), base)
  }

  private end(id: string, from = this.sessions) {
    const s = from.get(id)
    from.delete(id)
    for (const x of s?.sockets ?? []) x.destroy()
  }

  /** Close what was opened with an unlock that's over. */
  sweep() {
    for (const from of [this.sessions, this.plays]) for (const [k, s] of from) if (!this.good(s, true)) this.end(k, from)
  }

  private good(s: Session, look = false): boolean {
    const now = Date.now()
    if (s.at < now - SESSION_MS) return false
    if (!look && s.checked > now - CHECK_MS) return true
    s.checked = now
    return this.ctx.alive(s.unlock, s.caller)
  }

  private session(req: http.IncomingMessage): Session | null {
    const id = cookieOf(req, COOKIE)
    const s = id ? this.sessions.get(id) : undefined
    if (!s || !isSecure(req)) return null
    if (this.good(s)) return s
    this.end(id!)
    return null
  }

  // ---- requests ---------------------------------------------------------------

  async handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const raw = req.url ?? '/'
    if (!raw.startsWith('/')) return this.page(res, 400, 'Not an address of a preview', '')
    const pathname = raw.split('?')[0]
    if (pathname.startsWith(OWN)) return this.own(req, res, pathname, new URLSearchParams(raw.split('?')[1] ?? ''))
    const s = this.session(req)
    if (!s) return this.closed(res)
    // one kept from this project would answer for the next one shown here, before this server is even asked
    if (req.headers['service-worker']) return this.page(res, 403, 'Service workers don’t run in a preview', 'Projects share this address, and a service worker of one would answer for the others.')
    let target: PreviewTarget | null
    try {
      target = await this.ctx.target(s.project)
    } catch (e) {
      return this.page(res, 503, 'The preview can’t be reached', (e as Error).message, 5)
    }
    if (!target) return this.page(res, 404, 'Nothing to show yet', 'Set how this project is run in its Preview tab. If its port isn’t known yet, it shows once the command says it.', 3)
    if (target.kind === 'files') return this.file(s, target, req, res, pathname, raw)
    return this.pass(s, target, req, res)
  }

  /** This address's own pages: whether it's there, and swapping a ticket for the cookie. */
  private own(req: http.IncomingMessage, res: http.ServerResponse, pathname: string, q: URLSearchParams): void {
    if (pathname === `${OWN}ping` && req.method === 'GET') {
      // the app asks whether this address reaches the preview port, before it shows it
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' })
      res.end('{"nodaroPreview":true}')
      return
    }
    if (pathname === ERRORS_PATH && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' })
      return void res.end(ERRORS_SCRIPT)
    }
    if (pathname !== `${OWN}open` || req.method !== 'GET') return this.page(res, 404, 'Not found', '')
    const key = q.get('ticket') ?? ''
    const t = this.tickets.get(key)
    this.tickets.delete(key)
    if (!t || t.at < Date.now() - TICKET_MS || !this.ctx.alive(t.unlock, t.caller)) return this.closed(res)
    if (!isSecure(req)) return this.page(res, 403, 'Previews open only over https', 'Reach this address with https://, like Nodaro itself.')
    const before = cookieOf(req, COOKIE)
    const same = before ? this.sessions.get(before) : undefined
    // the same project again (a reload, its own window): what's open beside it, like its live reload, stays
    const keep = same?.project === t.project && same.unlock === t.unlock
    if (before && !keep) this.end(before)
    const id = keep ? before! : crypto.randomBytes(32).toString('base64url')
    if (keep) same.at = Date.now()
    else this.sessions.set(id, { project: t.project, unlock: t.unlock, caller: t.caller, at: Date.now(), checked: Date.now(), sockets: new Set() })
    // in the iPhone app the frame is on another site than the app: such a cookie must say so, and is kept for that frame only
    const apart = req.headers['sec-fetch-site'] === 'cross-site' && req.headers['sec-fetch-dest'] === 'iframe'
    const attrs = `Path=/; Secure; HttpOnly; ${apart ? 'SameSite=None; Partitioned' : 'SameSite=Lax'}`
    const cookies = [`${COOKIE}=${id}; ${attrs}`, `${LAST}=${t.project}; Max-Age=31536000; ${attrs}`]
    const last = cookieOf(req, LAST)
    if (last === t.project) {
      res.writeHead(303, { Location: t.to, 'Set-Cookie': cookies, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' })
      res.end()
      return
    }
    // another project was shown here (or it isn't known): what it kept in this browser goes first.
    // Clear-Site-Data's "cookies" would sign you out of everything else on this host too, so only the ones it's known to have set.
    const all = this.ctx.cookies.get()
    for (const [name, at] of (last && Object.hasOwn(all, last) ? all[last] : [])) cookies.push(`${name}=; Path=${at}; Max-Age=0${/^__(Host|Secure)-/i.test(name) ? '; Secure' : ''}`)
    const nonce = crypto.randomBytes(12).toString('base64')
    const js = `(async()=>{try{localStorage.clear();sessionStorage.clear()}catch(e){}try{for(const k of await caches.keys())await caches.delete(k)}catch(e){}try{for(const d of await indexedDB.databases())indexedDB.deleteDatabase(d.name)}catch(e){}location.replace(${JSON.stringify(t.to).replace(/</g, '\\u003c')})})()`
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy': `default-src 'none'; script-src 'nonce-${nonce}'`,
      'Clear-Site-Data': '"cache", "storage"',
      'Set-Cookie': cookies,
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
    })
    res.end(`<!doctype html><meta charset="utf-8"><title>Opening the preview…</title><script nonce="${nonce}">${js}</script>`)
  }

  private closed(res: http.ServerResponse) {
    this.page(res, 401, 'This preview is closed', 'Open it again from the project’s Preview tab in Nodaro’s Workspace.', 0, `parent!==window&&parent.postMessage(${JSON.stringify(CLOSED_MESSAGE)},'*')`)
  }

  /** A page of Nodaro's own, in the preview's place. `again`: look again by itself after that many seconds. */
  private page(res: http.ServerResponse, status: number, title: string, text: string, again = 0, script = '') {
    if (res.headersSent) return void res.destroy()
    const nonce = crypto.randomBytes(12).toString('base64')
    // a sandbox already asked for (play) stays
    const box = res.getHeader('Content-Security-Policy')
    res.writeHead(status, {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy': `${box ? `${String(box)}; ` : ''}default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}'`,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
    })
    res.end(
      `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width">${again ? `<meta http-equiv="refresh" content="${again}">` : ''}<title>${esc(title)}</title><style>:root{color-scheme:light dark}body{font:15px/1.5 system-ui,sans-serif;max-width:32em;margin:18vh auto;padding:0 20px;text-align:center}h1{font-size:18px}p{opacity:.75}</style><h1>${esc(title)}</h1><p>${esc(text)}</p>${script ? `<script nonce="${nonce}">${script}</script>` : ''}</html>`,
    )
  }

  /** The request's headers as the project may see them. */
  private headersFor(req: http.IncomingMessage, port: number): http.OutgoingHttpHeaders {
    const out: http.OutgoingHttpHeaders = {}
    const here = String(req.headers.host ?? '')
    const local = `localhost:${port}`
    for (const [k, v] of Object.entries(req.headers)) {
      if (v === undefined || HOP.has(k) || k === 'host' || k === 'cookie' || k === 'x-terminal-unlock' || k === 'forwarded' || k.startsWith('x-forwarded-') || k === 'x-real-ip') continue
      if (k === 'authorization' && this.ctx.isKey(String(v).replace(/^Bearer\s+/i, ''))) continue
      if (k === 'origin' || k === 'referer') {
        // dev servers check that a request comes from their own page
        try {
          const u = new URL(String(v))
          out[k] = u.host === here ? (k === 'origin' ? `http://${local}` : `http://${local}${u.pathname}${u.search}`) : String(v)
        } catch {
          out[k] = String(v)
        }
        continue
      }
      out[k] = v
    }
    // many dev servers refuse a host name they don't know
    out.host = local
    const cookies = cookiesOf(req).filter(([n]) => !ownCookie(n))
    if (cookies.length) out.cookie = cookies.map(([n, v]) => `${n}=${v}`).join('; ')
    return out
  }

  /** The project's answer's headers as the browser may see them. */
  private headersBack(s: Session, r: http.IncomingMessage, port: number): http.OutgoingHttpHeaders {
    const out: http.OutgoingHttpHeaders = {}
    for (const [k, v] of Object.entries(r.headers)) if (v !== undefined && !NOT_BACK.has(k)) out[k] = v
    for (const k of ['content-security-policy', 'content-security-policy-report-only']) {
      if (!out[k]) continue
      // it's shown in a frame of the app
      const csp = String(out[k]).split(';').filter((d) => !/^\s*frame-ancestors\b/i.test(d)).join(';')
      if (csp.trim()) out[k] = csp
      else delete out[k]
    }
    if (typeof out.location === 'string') {
      try {
        const u = new URL(out.location)
        if (LOCAL.test(u.hostname) && Number(u.port || 80) === port) out.location = u.pathname.replace(/^\/+/, '/') + u.search + u.hash
      } catch {
        /* a path already */
      }
    }
    const set = (r.headers['set-cookie'] ?? []).map(ownSetCookie).filter((c) => c !== null)
    if (set.length) {
      out['set-cookie'] = set.map((c) => c.line)
      this.remember(s.project, set)
    }
    return out
  }

  private remember(project: string, set: { name: string; path: string }[]) {
    const all = this.ctx.cookies.get()
    const mine = Object.hasOwn(all, project) ? all[project] : []
    const fresh = set.filter((c) => /^[\w!#$%&'*+.^`|~-]{1,200}$/.test(c.name) && /^[\x21-\x3a\x3c-\x7e]{1,300}$/.test(c.path) && !mine.some(([n, p]) => n === c.name && p === c.path))
    if (fresh.length) this.ctx.cookies.set({ ...all, [project]: [...mine, ...fresh.map((c): [string, string] => [c.name, c.path])].slice(-60) })
  }

  /** Hand a request to the project's port, and its answer back. */
  private async pass(s: Session, t: Extract<PreviewTarget, { kind: 'port' }>, req: http.IncomingMessage, res: http.ServerResponse) {
    const waiting = () => this.page(res, 502, `Nothing answers on port ${t.port} yet`, `On ${t.where}. This page looks again by itself: is the project running, and on that port?`, 2)
    let socket: Duplex
    try {
      socket = await t.ssh.forward(t.port)
    } catch (e) {
      return /refused|connect failed|open failure/i.test((e as Error).message) ? waiting() : this.page(res, 502, 'The preview can’t be reached', (e as Error).message, 5)
    }
    if (res.destroyed) return void socket.destroy()
    const headers = this.headersFor(req, t.port)
    // its errors are told to the app: a page as it is, not packed, and not "the same as you have" (that may be without the script)
    const watch = framed(req.method, req.headers)
    if (watch) {
      for (const h of ['if-none-match', 'if-modified-since']) delete headers[h]
      headers['accept-encoding'] = 'identity'
    }
    // a body of unknown length stays one
    if (req.headers['transfer-encoding']) headers['transfer-encoding'] = 'chunked'
    const up = http.request({ method: req.method, path: req.url, headers, setHost: false, createConnection: () => socket as net.Socket })
    up.on('response', (r) => {
      const add = watch && isPage(r.statusCode ?? 502, r.headers)
      try {
        const back = this.headersBack(s, r, t.port)
        if (add) delete back['content-length']
        res.writeHead(r.statusCode ?? 502, back)
      } catch {
        // an answer no server may give (a status of 99…): thrown here, it would take all of Nodaro down
        up.destroy()
        return this.page(res, 502, 'The project’s answer can’t be shown', 'What answers on its port doesn’t keep to http.')
      }
      if (add) r.pipe(withErrors()).pipe(res)
      else r.pipe(res)
      r.on('error', () => res.destroy())
      r.on('aborted', () => res.destroy())
    })
    up.on('error', () => (res.headersSent ? res.destroy() : waiting()))
    // a stream it's listening to ends with the sign-in; and when the page goes away, so does the connection
    s.sockets.add(socket)
    res.on('close', () => (s.sockets.delete(socket), up.destroy(), socket.destroy()))
    req.pipe(up)
  }

  /** A WebSocket (live reload, a game's own): from this address's own pages only. */
  async upgrade(req: http.IncomingMessage, client: Duplex, head: Buffer): Promise<void> {
    client.on('error', () => client.destroy())
    const refuse = (status: string) => void client.end(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`)
    const s = this.session(req)
    const url = req.url ?? '/'
    if (!s) return refuse('401 Unauthorized')
    if (!url.startsWith('/') || url.startsWith(OWN) || !/^websocket$/i.test(String(req.headers.upgrade ?? ''))) return refuse('400 Bad Request')
    let from = ''
    try {
      from = new URL(String(req.headers.origin)).host
    } catch {
      /* none, or "null" */
    }
    if (from !== req.headers.host) return refuse('403 Forbidden')
    let socket: Duplex
    let port: number
    try {
      const t = await this.ctx.target(s.project)
      if (t?.kind !== 'port') return refuse('404 Not Found')
      port = t.port
      socket = await t.ssh.forward(port)
    } catch {
      return refuse('502 Bad Gateway')
    }
    if (client.destroyed) return void socket.destroy()
    const up = http.request({ method: 'GET', path: url, headers: { ...this.headersFor(req, port), connection: 'Upgrade', upgrade: 'websocket' }, setHost: false, createConnection: () => socket as net.Socket })
    up.on('error', () => refuse('502 Bad Gateway'))
    up.on('response', (r) => (r.resume(), refuse(`${r.statusCode ?? 502} ${http.STATUS_CODES[r.statusCode ?? 502] ?? 'Refused'}`), up.destroy()))
    up.on('upgrade', (r, sock, first) => {
      try {
        this.join(s, r, port, client, head, sock, first)
      } catch {
        client.destroy()
        sock.destroy()
      }
    })
    client.on('close', () => socket.destroy())
    up.end()
  }

  /** The project took the WebSocket: from here on the two talk to each other. */
  private join(s: Session, r: http.IncomingMessage, port: number, client: Duplex, head: Buffer, sock: Duplex, first: Buffer) {
    const lines = Object.entries(this.headersBack(s, r, port)).flatMap(([k, v]) => (Array.isArray(v) ? v : [v]).map((x) => `${k}: ${x}`))
    client.write(`HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n${lines.map((l) => `${l}\r\n`).join('')}\r\n`)
    if (first.length) client.write(first)
    if (head.length) sock.write(head)
    s.sockets.add(client)
    const over = () => (s.sockets.delete(client), client.destroy(), sock.destroy())
    for (const x of [client, sock]) x.on('close', over).on('error', over)
    sock.pipe(client)
    client.pipe(sock)
  }

  /** A file of the project's folder, for plain HTML. `base`: what its addresses start with, when played (PLAY). */
  private async file(session: Session, t: Extract<PreviewTarget, { kind: 'files' }>, req: http.IncomingMessage, res: http.ServerResponse, pathname: string, raw: string, base = '') {
    const head = req.method === 'HEAD'
    if (req.method !== 'GET' && !head) return this.page(res, 405, 'Only files here', 'This preview shows plain files: nothing can be sent to it. A project that needs a server runs with a command.')
    const missing = () => this.page(res, 404, 'Not found', 'There’s no such file in the folder this preview shows.')
    try {
      const parts: string[] = []
      for (const p of pathname.split('/').filter(Boolean)) {
        const d = decodeURIComponent(p)
        // hidden files (.env, .git), and names that mean something else to a file system
        if (d.startsWith('.') || /[/\\\0]/.test(d) || (t.windows && /[:~]|[. ]$/.test(d))) return missing()
        parts.push(d)
      }
      const root = await t.ssh.realpath(t.root)
      if (!root) return missing()
      const under = root.endsWith('/') ? root : `${root}/`
      /** the file itself once its links are followed: still in the folder, and still not hidden */
      const real = async (rel: string[]) => {
        const f = await t.ssh.realpath(path.posix.join(t.root, ...rel))
        if (!f || (f !== root && (!f.startsWith(under) || f.slice(under.length).split('/').some((x) => x.startsWith('.'))))) return null
        const st = await t.ssh.stat(f)
        return st && { f, ...st }
      }
      let it = await real(parts)
      if (it?.dir) {
        if (!pathname.endsWith('/')) {
          const q = raw.indexOf('?')
          res.writeHead(302, { Location: `${base}/${parts.map(encodeURIComponent).join('/')}/${q < 0 ? '' : raw.slice(q)}`, 'Cache-Control': 'no-store' })
          return void res.end()
        }
        it = await real([...parts, 'index.html'])
        if (!it) return this.page(res, 404, 'No index.html here', 'Add an index.html to this folder, or open a page by its name in the address box above.', 3)
      }
      if (!it?.file) return missing()
      const etag = `"${it.size.toString(36)}-${Math.round(it.mtime).toString(36)}"`
      const headers: http.OutgoingHttpHeaders = {
        'Content-Type': MIME[path.posix.extname(it.f).toLowerCase()] ?? 'application/octet-stream',
        'X-Content-Type-Options': 'nosniff',
        // edited in the next tab: always asked for again
        'Cache-Control': 'no-cache',
        'Accept-Ranges': 'bytes',
        ETag: etag,
      }
      // a page in the app's frame: with the script that tells its errors, so never "the same as you have"
      // played, a page in a window of its own gets the script too: it needs its storage
      // (browsers don't say what a request is for over plain http on a network address)
      const shown = base ? req.method === 'GET' && /^(document|i?frame)?$/.test(String(req.headers['sec-fetch-dest'] ?? '')) : framed(req.method, req.headers)
      const add = shown && isPage(200, { 'content-type': headers['Content-Type'] }) && !req.headers.range
      if (!add && req.headers['if-none-match'] === etag) return res.writeHead(304, headers), void res.end()
      let [start, end] = [0, it.size - 1]
      // sound and video are asked for in pieces (Safari plays nothing otherwise)
      const r = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range ?? ''))
      const part = Boolean(r && (r[1] || r[2])) && (!req.headers['if-range'] || req.headers['if-range'] === etag)
      if (part && r) {
        if (r[1]) ((start = Number(r[1])), (end = r[2] ? Math.min(Number(r[2]), end) : end))
        else start = Math.max(0, it.size - Number(r[2]))
        if (start > end) return res.writeHead(416, { 'Content-Range': `bytes */${it.size}` }), void res.end()
        headers['Content-Range'] = `bytes ${start}-${end}/${it.size}`
      }
      if (!add) headers['Content-Length'] = end - start + 1
      if (head || it.size === 0) return res.writeHead(part ? 206 : 200, headers), void res.end()
      const s = await t.ssh.stream(it.f, start, end)
      s.on('error', () => (res.headersSent ? res.destroy() : missing()))
      const file = s as unknown as Duplex
      // the page stopped waiting for it meanwhile
      if (res.destroyed) return void file.destroy()
      session.sockets.add(file)
      file.on('close', () => session.sockets.delete(file))
      res.on('close', () => file.destroy())
      res.writeHead(part ? 206 : 200, headers)
      if (add && base) s.pipe(withCors()).pipe(withErrors(base + PLAY_SCRIPT)).pipe(res)
      else if (add) s.pipe(withErrors()).pipe(res)
      else s.pipe(res)
    } catch (e) {
      if (e instanceof URIError) return missing()
      this.page(res, 503, 'The preview can’t be reached', (e as Error).message, 5)
    }
  }
}

/**
 * The preview port's server. It takes both https (with Nodaro's certificate, when there is one) and http
 * from a reverse proxy that did the https itself, on the one port: a TLS connection starts with a byte http never does.
 */
export function createPreviewServer(previews: Previews, tls: { cert: Buffer; key: Buffer } | null): net.Server {
  const handle = (req: http.IncomingMessage, res: http.ServerResponse) => {
    previews.handle(req, res).catch((e: Error) => {
      // (never the address: it may hold a ticket)
      log.warn(`preview: ${e.message}`)
      res.destroy()
    })
  }
  const upgrade = (req: http.IncomingMessage, socket: Duplex, head: Buffer) => {
    previews.upgrade(req, socket, head).catch(() => socket.destroy())
  }
  const plain = http.createServer(handle).on('upgrade', upgrade)
  const secure = tls ? https.createServer({ cert: tls.cert, key: tls.key }, handle).on('upgrade', upgrade) : null
  const open = new Set<net.Socket>()
  const server = net.createServer((socket) => {
    open.add(socket)
    socket.on('close', () => open.delete(socket)).on('error', () => socket.destroy())
    const timer = setTimeout(() => socket.destroy(), 20_000)
    socket.once('close', () => clearTimeout(timer))
    socket.once('data', (first: Buffer) => {
      clearTimeout(timer)
      socket.pause()
      socket.unshift(first)
      ;(secure && first[0] === 0x16 ? secure : plain).emit('connection', socket)
      process.nextTick(() => socket.resume())
    })
  })
  server.on('listening', () => (previews.listening = true))
  server.on('close', () => (previews.listening = false))
  const close = server.close.bind(server)
  server.close = (cb) => {
    for (const s of open) s.destroy()
    return close(cb)
  }
  return server
}
