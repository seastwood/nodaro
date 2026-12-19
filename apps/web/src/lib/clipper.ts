import { makeZip, type ZipEntry } from './zip'

/**
 * The browser clipper (extensions/clipper), handed out from Settings: a zip
 * with a config.json inside that already holds the server's address and a
 * key of its own, so the extension is connected the moment it's added.
 */

export type BrowserKind = 'chrome' | 'edge' | 'firefox' | 'safari' | 'ios' | 'android' | 'other'

export function detectBrowser(ua = navigator.userAgent, touch = navigator.maxTouchPoints): BrowserKind {
  if (/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && touch > 1)) return 'ios'
  if (/Android/.test(ua)) return 'android'
  if (/Firefox\//.test(ua)) return 'firefox'
  if (/Edg\//.test(ua)) return 'edge'
  if (/Chrome\/|Chromium\//.test(ua)) return 'chrome' // and Brave, Arc, Opera, Vivaldi
  if (/Safari\//.test(ua)) return 'safari'
  return 'other'
}

export const BROWSER_NAMES: Record<BrowserKind, string> = {
  chrome: 'Chrome',
  edge: 'Edge',
  firefox: 'Firefox',
  safari: 'Safari',
  ios: 'Safari',
  android: 'Android',
  other: 'Browser',
}

// the extension's files, read at build time (nothing is loaded until the download is asked for)
const texts = import.meta.glob('../../../../extensions/clipper/*.{js,html,css,json}', { query: '?raw', import: 'default' }) as Record<string, () => Promise<string>>
const pictures = import.meta.glob('../../../../extensions/clipper/icons/*.png', { query: '?url', import: 'default' }) as Record<string, () => Promise<string>>

const inZip = (path: string) => path.replace(/^.*\/extensions\/clipper\//, '')

/** The clipper as a zip, connected to `server` with `key`. */
export async function clipperZip(server: string, key: string): Promise<Uint8Array> {
  const entries: ZipEntry[] = []
  for (const [path, load] of Object.entries(texts)) entries.push({ name: inZip(path), data: await load() })
  for (const [path, load] of Object.entries(pictures)) {
    const r = await fetch(await load())
    entries.push({ name: inZip(path), data: new Uint8Array(await r.arrayBuffer()) })
  }
  if (!entries.some((e) => e.name === 'manifest.json')) throw new Error('This copy of Nodaro was built without the clipper.')
  entries.push({ name: 'config.json', data: JSON.stringify({ server: server.replace(/\/+$/, ''), key }, null, 2) + '\n' })
  return makeZip(entries)
}

/** Save bytes as a file (a download). */
export function download(name: string, bytes: Uint8Array, type = 'application/zip') {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

/**
 * A bookmark that works in any browser, phones too: it opens Nodaro's
 * "Import a page" with the page you're on. (The server fetches the page, so
 * it must be public – the extension sends signed-in pages as you see them.)
 */
export function bookmarklet(server: string): string {
  const base = JSON.stringify(server.replace(/\/+$/, '') + '/#clip=')
  return `javascript:(function(){window.open(${base}+encodeURIComponent(location.href),'_blank')})()`
}
