import type http from 'node:http'

/**
 * The public demo (NODARO_DEMO=1)
 * ===============================
 *
 * A Nodaro anyone on the internet can open to try the app. The visitor's notes
 * live only in their own browser (the app works without a server); this server
 * just hands out the web app. It refuses everything else, here and not only in
 * the UI: every /api call but the health check, sync, the terminal, MCP, share
 * links, uploads and AI. Requests are rate-limited per visitor.
 *
 * config.ts turns the risky parts off as well (terminal, AI, share port), so a
 * gap in this list still finds nothing switched on behind it.
 */

export const DEMO_REFUSED = 'This is the Nodaro demo: it only shows the app. Nothing can be saved, uploaded or run on this server.'

/** What a demo server answers: the web app's files and the health check, read only. */
export function demoAllows(method: string, pathname: string): boolean {
  if (method !== 'GET' && method !== 'HEAD') return false
  if (pathname === '/api/health') return true
  if (pathname.startsWith('/api/') || pathname === '/api') return false
  if (pathname.startsWith('/mcp') || pathname.startsWith('/s/') || pathname.startsWith('/calendar/')) return false
  if (pathname === '/ca.crt' || pathname === '/sync' || pathname === '/terminal') return false
  return true
}

/**
 * Who's asking. Behind Cloudflare → HAProxy the socket is the proxy, so the
 * visitor's address comes from CF-Connecting-IP, else the last X-Forwarded-For
 * entry (the one the nearest proxy added). Only used for rate limiting.
 */
export function clientIp(req: http.IncomingMessage): string {
  const cf = req.headers['cf-connecting-ip']
  if (typeof cf === 'string' && cf.trim()) return cf.trim()
  const xff = req.headers['x-forwarded-for']
  const last = (Array.isArray(xff) ? xff.join(',') : (xff ?? '')).split(',').map((s) => s.trim()).filter(Boolean).pop()
  return last || req.socket.remoteAddress || 'unknown'
}

/** At most `limit` requests per `windowMs` per visitor (a fixed window; old entries are swept). */
export class RateLimit {
  private hits = new Map<string, { n: number; start: number }>()

  constructor(
    private limit: number,
    private windowMs: number,
    private now: () => number = Date.now,
  ) {}

  allow(key: string): boolean {
    const t = this.now()
    if (this.hits.size > 10_000) for (const [k, h] of this.hits) if (t - h.start >= this.windowMs) this.hits.delete(k)
    const h = this.hits.get(key)
    if (!h || t - h.start >= this.windowMs) {
      this.hits.set(key, { n: 1, start: t })
      return true
    }
    h.n++
    return h.n <= this.limit
  }
}
