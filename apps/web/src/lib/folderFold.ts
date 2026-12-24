/**
 * Which folders in the side panel are open, kept on this device. A folder is closed until it's
 * opened; the sections (Pinned, Smart folders, Tags: kept in the same place) are open until closed.
 */
import { Store, safeLocalGet, safeLocalSet } from './store'

const KEY = 'nodaro.collapsed'
/** the sections' folded state, kept with the folders' */
export const TAGS_KEY = '__tags'
export const PINNED_KEY = '__pinned'
export const SMART_KEY = '__smart'
const SECTIONS = [TAGS_KEY, PINNED_KEY, SMART_KEY]

/** true: closed · false: open · missing: never touched */
export type Folds = Record<string, boolean>

export const folds = new Store<{ saved: Folds }>({ saved: safeLocalGet<Folds>(KEY, {}) })

export const isFolded = (saved: Folds, id: string) => saved[id] ?? !SECTIONS.includes(id)

export function setFolded(id: string, folded: boolean) {
  const saved = { ...folds.get().saved, [id]: folded }
  folds.set({ saved })
  safeLocalSet(KEY, saved)
}

/** Open a folder, so that something just put in it shows. */
export const openFolder = (id: string) => setFolded(id, false)
