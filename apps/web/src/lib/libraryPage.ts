import { api } from './api'
import { isSyncConfigured } from './settings'
import { Store, safeLocalGet, safeLocalSet, useStore } from './store'

/**
 * Whether the File library is open, and whether your server has one (its fileLibrary.ts). On its own, as
 * the app has it from the start: the page (components/LibraryPage.tsx) and lib/fileLibrary.ts load with it.
 */
export const libraryPage = new Store<{ open: boolean }>({ open: false })
export const showLibrary = () => libraryPage.set({ open: true })
export const closeLibrary = () => {
  if (libraryPage.get().open) libraryPage.set({ open: false })
}

const KEY = 'nodaro.library'
const has = new Store<{ on: boolean }>({ on: safeLocalGet<boolean>(KEY, false) })
export const useHasLibrary = () => useStore(has, (s) => s.on)
/** As the server last said. */
export function heardLibrary(on: boolean) {
  if (has.get().on === on) return
  has.set({ on })
  safeLocalSet(KEY, on)
}
/** Ask the server (offline, or one that's older than the app: as last heard). */
export const checkLibrary = () => {
  if (!isSyncConfigured()) return heardLibrary(false)
  void api<{ on: boolean }>('GET', '/api/library').then((v) => heardLibrary(v.on === true), () => undefined)
}
