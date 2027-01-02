import { Capacitor, registerPlugin } from '@capacitor/core'
import { Store } from './store'
import { applyConnectData } from './connectLink'
import { getFolders, linkAddress } from '@nodaro/core'
import { knowsItem } from './search'
import { settings } from './settings'
import { knowsNote, workspaceDoc } from './workspace'

/**
 * Quick capture links
 * ===================
 *
 *   nodaro://new[?text=…]  a new note (with that text)
 *   nodaro://record        a new note, recording straight away
 *   nodaro://scan          a new note, scanning straight away
 *   nodaro://today         today's daily note
 *   nodaro://open?note=ID[&find=…|&item=ID]  open a note (at that text, or go to that to-do wherever it is now)
 *   nodaro://search?q=…    search
 *   nodaro://chat?thread=ID[&note=ID|&folder=ID]  a chat at a conversation (an answer)
 *   nodaro://connect?data= connect to a server (setup link)
 *   nodaro://clip?url=…    Import a page, with that address (the clipper bookmark: #clip=…)
 *
 * They come from the Home Screen / Lock Screen widget and Siri / Shortcuts
 * in the iOS app, and as #new, #record, #scan, #today from the web app's own
 * home-screen shortcuts (and #note=ID from calendar events).
 */

export type LinkAction =
  | { kind: 'new'; text?: string; then?: 'record' | 'scan' }
  | { kind: 'folder'; folderId: string }
  | { kind: 'open'; noteId: string; find?: string; item?: string }
  | { kind: 'search'; query: string }
  | { kind: 'today' }
  | { kind: 'chat'; thread: string; note?: string; folder?: string }
  | { kind: 'clip'; url: string }

interface AppLinksPlugin {
  take(): Promise<{ urls: string[] }>
  openExternal(options: { url: string }): Promise<void>
}
const AppLinks = registerPlugin<AppLinksPlugin>('AppLinks')

/** Links that may be opened from a note (never javascript: and the like). */
export function openableUrl(href: string): string | null {
  const h = href.trim()
  if (localFolderLink.test(h)) return h
  if (/^(https?|mailto|tel|sms|maps|facetime|webcal):/i.test(h)) return h
  if (/^www\./i.test(h)) return `https://${h}`
  return null
}

/** Open a link from a note: Safari (or the right app) in the iOS app, a new tab on the web. */
export function openExternal(href: string) {
  const url = openableUrl(href)
  if (!url) return
  const folder = localFolderLink.exec(url)
  if (folder) return openFolderLink(folder[1])
  if (Capacitor.isNativePlatform() && Capacitor.isPluginAvailable('AppLinks')) {
    void AppLinks.openExternal({ url }).catch(() => window.open(url, '_blank', 'noopener'))
  } else window.open(url, '_blank', 'noopener,noreferrer')
}

/** What a link asks for (null: not one of ours). */
export function parseLink(raw: string): LinkAction | 'connected' | null {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return null
  }
  if (url.protocol !== 'nodaro:' && url.protocol !== 'reconnotes:') return null // (links made before the rename too)
  // nodaro://new → host "new"; nodaro:new → pathname "new"
  const what = (url.host || url.pathname.replace(/^\/+/, '')).toLowerCase()
  const p = url.searchParams
  switch (what) {
    case 'new':
      return { kind: 'new', text: p.get('text') ?? undefined }
    case 'record':
      return { kind: 'new', then: 'record' }
    case 'scan':
      return { kind: 'new', then: 'scan' }
    case 'today':
      return { kind: 'today' }
    case 'open':
      return p.get('note') ? { kind: 'open', noteId: p.get('note')!, find: p.get('find') ?? undefined, ...(p.get('item') ? { item: p.get('item')! } : {}) } : null
    case 'folder': {
      const folderId = p.get('id') ?? ''
      return validFolderId.test(folderId) ? { kind: 'folder', folderId } : null
    }
    case 'search':
      return { kind: 'search', query: p.get('q') ?? '' }
    case 'chat':
      return p.get('thread') ? { kind: 'chat', thread: p.get('thread')!, note: p.get('note') ?? undefined, folder: p.get('folder') ?? undefined } : null
    case 'clip': {
      const u = p.get('url') ?? ''
      return /^https?:\/\//i.test(u) ? { kind: 'clip', url: u } : null
    }
    case 'connect':
      return p.get('data') && applyConnectData(p.get('data')!) ? 'connected' : null
    default:
      return null
  }
}

export const localFolderLink = /^nodaro:\/\/folder\?id=([a-z0-9]{8,64})$/
const validFolderId = /^[a-z0-9]{8,64}$/
const folderHash = (hash: string) => {
  const id = hash.startsWith('#folder=') ? hash.slice(8) : ''
  return validFolderId.test(id) ? id : null
}

function sameAppAddress(url: URL): boolean {
  const place = (u: URL) => u.host + u.pathname.replace(/\/$/, '')
  const own = [settings.get().serverUrl, linkAddress(workspaceDoc), ...(Capacitor.isNativePlatform() ? [] : [location.origin + location.pathname])]
  return own.some((base) => base && place(new URL(base)) === place(url))
}

export function ownFolderLink(href: string): string | null {
  const local = localFolderLink.exec(href)
  if (local) return local[1]
  try {
    const url = new URL(href)
    const id = /^https?:$/.test(url.protocol) ? folderHash(url.hash) : null
    return id && (getFolders(workspaceDoc).has(id) || sameAppAddress(url)) ? id : null
  } catch {
    return null
  }
}

export function openFolderLink(folderId: string) {
  window.dispatchEvent(new CustomEvent('nodaro:folder-link', { detail: folderId }))
}

/** `#note=ID[&find=…|&item=ID]` at the end of a web address, as a nodaro:// link (null: something else). */
function noteHash(hash: string): string | null {
  // (find: a calendar event, lands on its item; item: a copied link to a to-do)
  const m = /^#note=([a-z0-9]{8,64})(?:&find=([^&]*)|&item=([a-z0-9]{6,64}))?$/.exec(hash)
  return m && `nodaro://open?note=${m[1]}${m[2] ? `&find=${m[2]}` : ''}${m[3] ? `&item=${m[3]}` : ''}`
}

/**
 * The note (and to-do) a web address of your own Nodaro goes to; null for any other address.
 * Its domain or IP can change, a note's id never does: with a note of yours in it, or a to-do (which can outlive its note),
 * it's yours whatever it starts with.
 */
export function ownNoteLink(href: string): Extract<LinkAction, { kind: 'open' }> | null {
  try {
    const url = new URL(href)
    const link = /^https?:$/.test(url.protocol) ? noteHash(url.hash) : null
    if (!link) return null
    const a = parseLink(link)
    if (!a || a === 'connected' || a.kind !== 'open') return null
    return knowsNote(a.noteId) || (a.item && knowsItem(a.item)) || sameAppAddress(url) ? a : null
  } catch {
    return null
  }
}

/** Something to do in a note once it's open (record / scan), set by a link. */
export const quickAction = new Store<{ noteId: string | null; action: 'record' | 'scan' | 'meeting' | null }>({ noteId: null, action: null })

export function takeQuickAction(noteId: string, action: 'record' | 'scan' | 'meeting'): boolean {
  const q = quickAction.get()
  if (q.noteId !== noteId || q.action !== action) return false
  quickAction.set({ noteId: null, action: null })
  return true
}

/** Hand every link (now and later) to `handle`; returns how to stop. */
export function startAppLinks(handle: (a: LinkAction) => void): () => void {
  const stop = new AbortController()
  const { signal } = stop
  const run = (raw: string) => {
    const a = parseLink(raw)
    if (a && a !== 'connected') handle(a)
  }
  // web app: home-screen shortcuts open /#new, /#record, /#scan, /#today; calendar events link to /#note=ID
  const fromHash = () => {
    const m = /^#(new|record|scan|today)$/.exec(location.hash)
    const note = noteHash(location.hash)
    const folder = folderHash(location.hash)
    // (#clip=<address> – the clipper bookmark)
    const clip = /^#clip=(.+)$/.exec(location.hash)
    if (!m && !note && !folder && !clip) return
    history.replaceState(null, '', location.pathname + location.search)
    if (clip) return run(`nodaro://clip?url=${clip[1]}`)
    if (folder) return handle({ kind: 'folder', folderId: folder })
    run(note ?? `nodaro://${m![1]}`)
  }
  fromHash()
  window.addEventListener('hashchange', fromHash, { signal })
  window.addEventListener('nodaro:folder-link', (e) => handle({ kind: 'folder', folderId: (e as CustomEvent<string>).detail }), { signal })
  // an address of your own notes in a page of text (an answer, a folder read in order): here, not in a new tab.
  // (In a note being edited: editor/linkOpener.ts)
  document.addEventListener('click', (e) => {
    if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
    const a = (e.target as Element | null)?.closest?.('a[href]')
    if (!a || a.closest('.ProseMirror')) return
    const href = a.getAttribute('href')!
    const folderId = ownFolderLink(href)
    const action = folderId ? { kind: 'folder' as const, folderId } : ownNoteLink(href)
    if (!action) return
    e.preventDefault()
    handle(action)
  }, { signal })
  if (!Capacitor.isNativePlatform() || !Capacitor.isPluginAvailable('AppLinks')) return () => stop.abort()
  const take = () => void AppLinks.take().then(({ urls }) => urls.forEach(run)).catch(() => undefined)
  take()
  window.addEventListener('nodaro:app-link', take, { signal })
  return () => stop.abort()
}
