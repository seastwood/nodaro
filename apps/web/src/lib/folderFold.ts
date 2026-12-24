/**
 * Which folders in the side panel are open, kept on this device. A folder is closed until it's
 * opened; the Tags section (kept in the same place) is open until it's closed.
 */
import { Store, safeLocalGet, safeLocalSet } from './store'

const KEY = 'nodaro.collapsed'
/** the Tags section's folded state, kept with the folders' */
export const TAGS_KEY = '__tags'

/** true: closed · false: open · missing: never touched */
export type Folds = Record<string, boolean>

export const folds = new Store<{ saved: Folds }>({ saved: safeLocalGet<Folds>(KEY, {}) })

export const isFolded = (saved: Folds, id: string) => saved[id] ?? id !== TAGS_KEY

export function setFolded(id: string, folded: boolean) {
  const saved = { ...folds.get().saved, [id]: folded }
  folds.set({ saved })
  safeLocalSet(KEY, saved)
}

/** Open a folder, so that something just put in it shows. */
export const openFolder = (id: string) => setFolded(id, false)
