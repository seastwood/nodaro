import { sortNotes, type NoteData, type SortMode } from '@nodaro/core'
import { Store, safeLocalGet, safeLocalSet, useStore } from './store'
import type { Views } from './recentNotes'

/**
 * Orders only All Notes (and "Not in a folder") has, on top of the ones folders have. They are
 * kept on this device, not synced: what was viewed last is different on each one, and an older
 * app wouldn't know them.
 */
export type LocalSort = 'viewed' | 'folder'
export type ListSort = SortMode | LocalSort
export const isLocalSort = (m: unknown): m is LocalSort => m === 'viewed' || m === 'folder'

const KEY = 'nodaro.allSort'
const saved = safeLocalGet<{ mode: string; reverse: boolean }>(KEY, { mode: '', reverse: false })
const store = new Store<{ mode: LocalSort | null; reverse: boolean }>({ mode: isLocalSort(saved.mode) ? saved.mode : null, reverse: saved.reverse === true })

export const useLocalSort = () => useStore(store, (s) => s)
/** null: back to the synced order */
export function setLocalSort(mode: LocalSort | null, reverse = false) {
  store.set({ mode, reverse })
  safeLocalSet(KEY, { mode: mode ?? '', reverse })
}

const pinnedFirst = (a: NoteData, b: NoteData) => Number(b.pinned) - Number(a.pinned)

/** Last viewed first (`reverse`: longest ago first); notes never opened here come after, by date edited. */
export function sortByViewed(notes: NoteData[], views: Views, reverse = false): NoteData[] {
  const dir = reverse ? -1 : 1
  return sortNotes(notes, 'updated').sort((a, b) => {
    const va = views[a.id] ?? 0
    const vb = views[b.id] ?? 0
    return pinnedFirst(a, b) || Number(!va) - Number(!vb) || dir * (vb - va)
  })
}

/** By folder name (`reverse`: Z to A), newest edit first in each; notes in no folder last. */
export function sortByFolder(notes: NoteData[], folderName: (n: NoteData) => string | null, reverse = false): NoteData[] {
  const dir = reverse ? -1 : 1
  const names = new Map(notes.map((n) => [n.id, folderName(n)]))
  return sortNotes(notes, 'updated').sort((a, b) => {
    const fa = names.get(a.id) ?? null
    const fb = names.get(b.id) ?? null
    return (
      pinnedFirst(a, b) ||
      Number(fa === null) - Number(fb === null) ||
      dir * (fa ?? '').localeCompare(fb ?? '', undefined, { numeric: true, sensitivity: 'base' }) ||
      // two folders with the same name stay apart
      (fa === null ? 0 : (a.folderId ?? '').localeCompare(b.folderId ?? ''))
    )
  })
}
