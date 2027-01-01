import { Archive, CalendarCheck, CalendarDays, FolderCode, FolderSearch, Highlighter, Layers, LibraryBig, ListChecks, Loader, MessagesSquare, NotebookText, Search, type LucideIcon } from 'lucide-react'
import { featuresOff, type Feature } from './features'
import { useHasLibrary } from './libraryPage'
import { useSavedSearches } from './searchHistory'
import { useSettings } from './settings'
import { Store, safeLocalGet, safeLocalSet, useStore } from './store'
import { useWorkspace } from './workspace'

/**
 * What's in the bar along the bottom of a phone (components/PhoneNav.tsx)
 * ======================================================================
 *
 * You choose the places and their order in Settings › General › Bottom bar (or by holding a finger on
 * the bar). It's kept on this device. Notes is always one of them: it's the way back to your folders.
 * A new place for the bar goes in PLACES, and what its tab does in App's onPhoneTab.
 */
type FixedPlace = 'notes' | 'tasks' | 'search' | 'chats' | 'workspace' | 'today' | 'calendar' | 'books' | 'flashcards' | 'highlights' | 'library' | 'jobs' | 'archive'
/** one of the app's places, a folder, or a saved search */
export type PlaceId = FixedPlace | `folder:${string}` | `search:${string}`

export const PLACES: { id: FixedPlace; label: string; icon: LucideIcon; feature?: Feature; server?: boolean }[] = [
  { id: 'notes', label: 'Notes', icon: NotebookText },
  { id: 'tasks', label: 'Tasks', icon: ListChecks, server: true },
  { id: 'search', label: 'Search', icon: Search },
  { id: 'chats', label: 'Chats', icon: MessagesSquare, feature: 'chat', server: true },
  { id: 'workspace', label: 'Workspace', icon: FolderCode, feature: 'workspace', server: true },
  { id: 'today', label: 'Today', icon: CalendarCheck, feature: 'daily' },
  { id: 'calendar', label: 'Calendar', icon: CalendarDays },
  { id: 'books', label: 'Books', icon: LibraryBig },
  { id: 'flashcards', label: 'Flash cards', icon: Layers, feature: 'flashcards' },
  { id: 'highlights', label: 'Highlights', icon: Highlighter },
  { id: 'library', label: 'File library', icon: FolderSearch, server: true },
  { id: 'jobs', label: 'Jobs', icon: Loader, server: true },
  { id: 'archive', label: 'Archive', icon: Archive },
]
export const USUAL: PlaceId[] = ['notes', 'tasks', 'search', 'chats', 'workspace']
/** more than this and the names no longer fit on a small phone */
export const MAX_IN_BAR = 5

export const placeFolder = (id: PlaceId) => (id.startsWith('folder:') ? id.slice(7) : null)
export const placeSearch = (id: PlaceId) => (id.startsWith('search:') ? id.slice(7) : null)

/** The places the bar shows: the chosen ones that are there now, Notes always among them. */
export function shownPlaces(chosen: PlaceId[], isThere: (id: PlaceId) => boolean): PlaceId[] {
  const there = [...new Set(chosen)].filter(isThere)
  if (!there.includes('notes')) there.unshift('notes')
  const cut = there.slice(0, MAX_IN_BAR)
  return cut.includes('notes') ? cut : [...cut.slice(0, -1), 'notes']
}

/** What to keep once the shown places were changed: the ones not there now (a feature that's off) stay, at the end. */
export const keepPlaces = (chosen: PlaceId[], next: PlaceId[], isThere: (id: PlaceId) => boolean): PlaceId[] => [...next, ...new Set(chosen.filter((id) => !isThere(id) && !next.includes(id)))]

const KEY = 'nodaro.phoneBar'
/** null: never changed, so it follows the usual bar */
const saved = safeLocalGet<{ places: unknown }>(KEY, { places: null }).places
const store = new Store<{ places: PlaceId[] | null }>({ places: Array.isArray(saved) ? saved.filter((x): x is PlaceId => typeof x === 'string') : null })
function save(places: PlaceId[] | null) {
  store.set({ places })
  safeLocalSet(KEY, { places })
}
export const resetPhonePlaces = () => save(null)

export function usePhonePlaces() {
  const chosen = useStore(store, (s) => s.places)
  const off = useStore(featuresOff, (s) => s.off)
  const synced = useSettings((s) => Boolean(s.serverUrl && s.token))
  const hasLibrary = useHasLibrary()
  const { activeFolders: folders } = useWorkspace()
  const searches = useSavedSearches()
  const isThere = (id: PlaceId) => {
    const folder = placeFolder(id)
    if (folder) return folders.some((f) => f.id === folder && !f.trashedAt)
    const search = placeSearch(id)
    if (search) return searches.some((s) => s.id === search)
    if (id === 'library' && !hasLibrary) return false
    const p = PLACES.find((x) => x.id === id)
    return Boolean(p && (!p.server || synced) && !(p.feature && off.includes(p.feature)))
  }
  const list = chosen ?? USUAL
  return {
    places: shownPlaces(list, isThere),
    usual: chosen === null,
    isThere,
    folders,
    searches,
    setPlaces: (next: PlaceId[]) => save(keepPlaces(list, next, isThere)),
  }
}
