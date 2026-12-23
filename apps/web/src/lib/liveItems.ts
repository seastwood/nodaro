import { useEffect, useState, type RefObject } from 'react'
import { api } from './api'
import { isSyncConfigured } from './settings'
import { Store, useStore } from './store'
import { getWorkspace, unlockedFolders, useWorkspace } from './workspace'

/**
 * To-dos as they are now, for the links that point at them
 * =======================================================
 *
 * A to-do link is saved with the to-do's text as it was then. While the link
 * is on screen, the server says what the to-do reads now and whether it's
 * done. All links that want to know ask in one request. Offline, or when the
 * server doesn't say (deleted, in a locked or encrypted folder), the link shows the
 * text it was saved with.
 *
 * Asked again when the note the to-do is in changes, and once a minute.
 */

export interface LiveItem {
  noteId: string
  label: string
  done: boolean
}

/** ref ("noteId:aiId") → the to-do. Only in memory: it's forgotten when a folder locks. */
const live = new Store<{ items: Record<string, LiveItem | undefined> }>({ items: {} })
const wanted = new Set<string>()
let timer: ReturnType<typeof setTimeout> | undefined
/** goes up when what's known is forgotten: an answer asked for before that is dropped */
let era = 0

unlockedFolders.subscribe(() => {
  era++
  live.set({ items: {} })
})

const unlocked = () => [...unlockedFolders.get().ids]

/** Ask about this to-do, together with the others wanted at this moment. */
export function wantItem(ref: string) {
  if (!isSyncConfigured()) return
  wanted.add(ref)
  timer ??= setTimeout(() => void askNow(), 120)
}

async function askNow() {
  timer = undefined
  if (!navigator.onLine) return wanted.clear()
  const refs = [...wanted].slice(0, 300)
  for (const r of refs) wanted.delete(r)
  if (wanted.size) timer = setTimeout(() => void askNow(), 120)
  const mine = era
  const r = await api<{ items: Record<string, LiveItem> }>('POST', '/api/items/now', { refs, unlocked: unlocked() }).catch(() => null)
  if (!r || mine !== era) return
  const now = live.get().items
  const same = (a?: LiveItem, b?: LiveItem) => a === b || (a && b && a.noteId === b.noteId && a.label === b.label && a.done === b.done)
  const changed = refs.filter((ref) => !same(now[ref], r.items[ref]))
  if (changed.length) live.set({ items: { ...now, ...Object.fromEntries(changed.map((ref) => [ref, r.items[ref]])) } })
}

/** The to-do this link points at, as it is now (undefined: not known); `el`: the link, asked about while it's on screen. */
export function useLiveItem(noteId: string, aiId: string | undefined, el: RefObject<HTMLElement | null>): LiveItem | undefined {
  const ref = aiId ? `${noteId}:${aiId}` : ''
  const item = useStore(live, (s) => (ref ? s.items[ref] : undefined))
  const at = item?.noteId ?? noteId
  const edited = useWorkspace().allNotes.find((n) => n.id === at)?.updatedAt
  const ids = useStore(unlockedFolders, (s) => s.ids)
  const [seen, setSeen] = useState(false)
  useEffect(() => {
    if (!ref || !el.current) return
    const o = new IntersectionObserver((e) => setSeen(e[e.length - 1].isIntersecting))
    o.observe(el.current)
    return () => o.disconnect()
  }, [ref, el])
  useEffect(() => {
    if (!ref || !seen) return
    const ask = () => !document.hidden && wantItem(ref)
    ask()
    const every = setInterval(ask, 60_000)
    window.addEventListener('online', ask)
    document.addEventListener('visibilitychange', ask)
    return () => {
      clearInterval(every)
      window.removeEventListener('online', ask)
      document.removeEventListener('visibilitychange', ask)
    }
  }, [ref, seen, edited, ids])
  return item
}

/** What a to-do link reads: its own words, else the to-do's text now. */
export function itemLinkLabel(label: unknown, auto: boolean | null, now: LiveItem | undefined): string {
  // (words that are only a number are pasted as one)
  const saved = String(label ?? '')
  // (links from before `auto` was kept: words cut off with "…" were the to-do's)
  return now && (auto ?? (!saved || saved.endsWith('…'))) ? now.label : saved
}

/**
 * What a new link to a to-do is saved with. From a password-protected or encrypted folder: not its words, as
 * they'd be readable in the note the link is in. The link still shows them while the folder is unlocked, when the
 * server can read them.
 */
export function savedWords(noteId: string, label: string, title: string): { label: string; title: string } {
  return getWorkspace().lockedNoteIds.has(noteId) ? { label: 'a to-do', title: '' } : { label, title }
}

export interface FoundTodo {
  noteId: string
  /** its note */
  title: string
  text: string
  label: string
  done: boolean
  aiId: string | null
  i: number
}

/** To-dos with these words, for the [[ picker (none offline). */
export async function searchTodos(q: string): Promise<FoundTodo[]> {
  if (!q.trim() || !isSyncConfigured() || !navigator.onLine) return []
  return api<{ items: FoundTodo[] }>('POST', '/api/items/search', { q, unlocked: unlocked() }).then((r) => r.items, () => [])
}

/** The picked to-do's id, given one when it has none; null when it can't have one (a read-only note, or it changed). */
export async function todoId(t: FoundTodo): Promise<string | null> {
  if (t.aiId) return t.aiId
  return api<{ aiId: string }>('POST', '/api/items/id', { noteId: t.noteId, i: t.i, text: t.text, unlocked: unlocked() }).then((r) => r.aiId, () => null)
}
