import { Store, safeLocalGet, safeLocalSet, useStore } from './store'

/**
 * More than one note open at once
 * ===============================
 *
 * Tabs: the notes open in the note area, like a browser's tabs. Opening a note the usual way (the
 * list, search, a link) shows it in the tab you're on; "Open in a new tab" adds one. The tab bar
 * only shows once there are two, so nothing changes until you ask for it. On a phone it's how you
 * flip between a book you're reading and the note you're writing.
 *
 * Side by side (iPad / computer): a second note beside the open one – read one, write in the other.
 * It follows its own links, so a book's chapters can be read there while the main note stays put.
 *
 * Kept on this device (it's about this screen), across restarts.
 */
export interface TabsState {
  /** the notes in the tab bar, in order (the open note is one of them) */
  ids: string[]
  /** the note beside the open one, or null */
  side: string | null
}

const KEY = 'nodaro.tabs'
/** more than this and the oldest tab you're not on is closed */
export const MAX_TABS = 12

const load = (): TabsState => {
  const s = safeLocalGet<Partial<TabsState>>(KEY, {})
  return {
    ids: Array.isArray(s.ids) ? s.ids.filter((x): x is string => typeof x === 'string') : [],
    side: typeof s.side === 'string' ? s.side : null,
  }
}

export const tabs = new Store<TabsState>(load())
const set = (s: TabsState) => {
  const now = tabs.get()
  if (now.side === s.side && now.ids.join() === s.ids.join()) return
  tabs.set(s)
  safeLocalSet(KEY, s)
}

export const useTabs = () => useStore(tabs, (s) => s)

/* ---------------------------------------------------------------- the rules (pure, tested) */

/** too many tabs: drop the oldest that isn't one of these (the open one, the one just opened) */
const cap = (ids: string[], ...keep: (string | null)[]) => {
  const out = [...ids]
  while (out.length > MAX_TABS) {
    const i = out.findIndex((x) => !keep.includes(x))
    out.splice(i, 1)
  }
  return out
}

/**
 * The open note changed from `prev` to `next`: it's shown in the tab you were on (or in its own
 * tab, if it already has one). Opening the note that sits beside it swaps the two over.
 */
export function shownIn(s: TabsState, prev: string | null, next: string | null): TabsState {
  if (!next) return s
  const side = s.side === next ? (prev && prev !== next ? prev : null) : s.side
  if (s.ids.includes(next)) return { ids: s.ids, side }
  const at = prev ? s.ids.indexOf(prev) : -1
  if (at < 0) return { ids: cap([...s.ids, next], next), side }
  // (swapped with the side note: the one you were on goes beside, its tab becomes this one)
  const ids = [...s.ids]
  ids[at] = next
  return { ids, side }
}

/** a new tab for `id`, just after the one you're on (the tab it already has, if any) */
export function withTab(s: TabsState, current: string | null, id: string): TabsState {
  let ids = s.ids.includes(current ?? '') || !current ? [...s.ids] : [...s.ids, current]
  if (!ids.includes(id)) {
    const at = current ? ids.indexOf(current) : -1
    ids.splice(at < 0 ? ids.length : at + 1, 0, id)
  }
  ids = cap(ids, current, id)
  return { ids, side: s.side === id ? null : s.side }
}

/** close `id`'s tab; when it's the open one, which note to show instead (its neighbour), or null */
export function withoutTab(s: TabsState, current: string | null, id: string): { state: TabsState; open: string | null | undefined } {
  const at = s.ids.indexOf(id)
  if (at < 0) return { state: s, open: undefined }
  const ids = s.ids.filter((x) => x !== id)
  const open = id === current ? (ids[at] ?? ids[at - 1] ?? null) : undefined
  return { state: { ids, side: s.side }, open }
}

/** the tab after (or before) the open one, round the end */
export function nextTab(s: TabsState, current: string | null, dir: 1 | -1): string | null {
  if (s.ids.length < 2) return null
  const at = current ? s.ids.indexOf(current) : -1
  return s.ids[(at + dir + s.ids.length) % s.ids.length]
}

/** the tab beside the open one, or null at that end (a phone's swipes) */
export function besideTab(s: TabsState, current: string | null, dir: 1 | -1): string | null {
  const at = current ? s.ids.indexOf(current) : -1
  return at < 0 ? null : (s.ids[at + dir] ?? null)
}

/** forget notes that are gone (deleted, or not on this device any more) */
export function onlyThese(s: TabsState, exists: (id: string) => boolean): TabsState {
  const ids = s.ids.filter(exists)
  const side = s.side && exists(s.side) ? s.side : null
  return ids.length === s.ids.length && side === s.side ? s : { ids, side }
}

/* ---------------------------------------------------------------- doing it */

export const noteShown = (prev: string | null, next: string | null) => set(shownIn(tabs.get(), prev, next))
export const addTab = (current: string | null, id: string) => set(withTab(tabs.get(), current, id))
export function closeTab(current: string | null, id: string): string | null | undefined {
  const { state, open } = withoutTab(tabs.get(), current, id)
  set(state)
  return open
}
export const setSide = (id: string | null) => set({ ...tabs.get(), side: id })
export const pruneTabs = (exists: (id: string) => boolean) => set(onlyThese(tabs.get(), exists))

/**
 * Opening a note in a new tab, or beside the open one, from anywhere (the notes list's menu, a
 * link): the app shows it (App sets this up).
 */
type Opener = { inTab: (id: string) => void; beside: (id: string) => void; canBeside: () => boolean }
let opener: Opener = { inTab: () => undefined, beside: () => undefined, canBeside: () => false }
export function setTabOpener(o: Opener) {
  opener = o
}
export const openInNewTab = (id: string) => opener.inTab(id)
export const openBeside = (id: string) => opener.beside(id)
/** side by side needs room: not on a phone */
export const canOpenBeside = () => opener.canBeside()

/* ---------------------------------------------------------------- how the two notes share the space */

/**
 * Where the second note sits, next to the open one: right, left, below or above it, and how much
 * of the room it takes (0.2–0.8). Drag its bar to an edge of the note area to move it, and the line
 * between the two to resize them; kept on this device. A layout-neutral "what's in the pane" (a
 * note id now) so a book or another view can sit there later.
 */
export type SplitPlace = 'right' | 'left' | 'below' | 'above'
export interface SplitLayout {
  place: SplitPlace
  /** the second note's share of the room */
  size: number
}
const SPLIT_KEY = 'nodaro.split'
const PLACES: SplitPlace[] = ['right', 'left', 'below', 'above']
export const SPLIT_MIN = 0.2
export const SPLIT_MAX = 0.8
export const DEFAULT_SPLIT: SplitLayout = { place: 'right', size: 0.5 }

/** a size kept inside the limits (and the panes' least room in pixels, when the room is known) */
export function clampSplit(size: number, room?: number, minPx = 260): number {
  let lo = SPLIT_MIN
  let hi = SPLIT_MAX
  if (room && room > 0) {
    const m = Math.min(0.5, minPx / room)
    lo = Math.max(lo, m)
    hi = Math.min(hi, 1 - m)
  }
  if (!Number.isFinite(size)) return DEFAULT_SPLIT.size
  return Math.min(hi, Math.max(lo, size))
}

/** what was saved, made sound */
export function readSplit(v: unknown): SplitLayout {
  const s = (v && typeof v === 'object' ? v : {}) as Partial<SplitLayout>
  return {
    place: PLACES.includes(s.place as SplitPlace) ? (s.place as SplitPlace) : DEFAULT_SPLIT.place,
    size: typeof s.size === 'number' ? clampSplit(s.size) : DEFAULT_SPLIT.size,
  }
}

/** the panes are one above the other */
export const stackedSplit = (p: SplitPlace) => p === 'below' || p === 'above'

/** the edge of the note area nearest a point (x, y as 0–1 across it): where a dropped note goes */
export function nearestPlace(x: number, y: number): SplitPlace {
  const d: [SplitPlace, number][] = [
    ['left', x],
    ['right', 1 - x],
    ['above', y],
    ['below', 1 - y],
  ]
  return d.reduce((a, b) => (b[1] < a[1] ? b : a))[0]
}

export const split = new Store<SplitLayout>(readSplit(safeLocalGet<unknown>(SPLIT_KEY, {})))
export const useSplit = () => useStore(split, (s) => s)
export function setSplit(patch: Partial<SplitLayout>) {
  const now = split.get()
  const next = readSplit({ ...now, ...patch })
  if (next.place === now.place && next.size === now.size) return
  split.set(next)
  safeLocalSet(SPLIT_KEY, next)
}
