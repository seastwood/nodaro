import { Store, safeLocalGet, safeLocalSet, useStore } from './store'

/**
 * The notes you opened last (on this device), newest first – offered in ⌘K, under the search
 * box before you type, and in the notes list ("Recent"). When each note was last opened is kept
 * too, for the "Last viewed" order. Never in the note itself: looking at a note isn't an edit.
 */
const KEY = 'nodaro.recentNotes'
const VIEWS_KEY = 'nodaro.noteViews'
const MAX = 12
/** more notes than this and the ones not opened for longest are forgotten */
export const MAX_VIEWS = 3000

/** note id → when it was last opened (ms). Below REAL_TIME: the order is known, not the time. */
export type Views = Record<string, number>
const REAL_TIME = 1e12
export const viewedAt = (views: Views, id: string): number | null => (views[id] >= REAL_TIME ? views[id] : null)

/** a note was opened: its time, and the oldest dropped when there are too many */
export function withView(views: Views, id: string, now: number, max = MAX_VIEWS): Views {
  const next = { ...views, [id]: now }
  const ids = Object.keys(next)
  if (ids.length <= max) return next
  ids.sort((a, b) => next[b] - next[a])
  return Object.fromEntries(ids.slice(0, max).map((x) => [x, next[x]]))
}

const savedIds = safeLocalGet<string[]>(KEY, [])
const savedViews = safeLocalGet<Views>(VIEWS_KEY, {})
const recent = new Store<{ ids: string[]; views: Views }>({
  ids: savedIds,
  // opened before times were kept: at least their order
  views: { ...Object.fromEntries(savedIds.map((id, i) => [id, savedIds.length - i])), ...savedViews },
})

/** the latest time given out: two notes opened in the same millisecond still have an order */
let lastAt = 0

export function noteOpened(id: string | null) {
  if (!id) return
  const s = recent.get()
  lastAt = Math.max(Date.now(), lastAt + 1)
  const views = withView(s.views, id, lastAt)
  safeLocalSet(VIEWS_KEY, views)
  const ids = [id, ...s.ids.filter((x) => x !== id)].slice(0, MAX)
  // (the same list object when nothing moved, so only the times' readers redraw)
  if (ids.join() === s.ids.join()) return recent.set({ views })
  recent.set({ ids, views })
  safeLocalSet(KEY, ids)
}

export const useRecentNotes = () => useStore(recent, (s) => s.ids)
export const useNoteViews = () => useStore(recent, (s) => s.views)

export const recentNoteIds = () => recent.get().ids
/** Call `fn` whenever the recent notes change. */
export const onRecentNotes = (fn: () => void) => recent.subscribe(fn)
