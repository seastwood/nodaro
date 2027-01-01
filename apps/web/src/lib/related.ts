import { useEffect } from 'react'
import { noteDocName } from '@nodaro/core'
import { aiQueueStore } from './aiQueue'
import { api } from './api'
import { isSyncConfigured } from './settings'
import { Store } from './store'
import { sync } from './sync'
import { unlockedFolders } from './workspace'

/** How many to-dos came from a to-do or a note (server/tasks.ts, RelatedCount). */
export interface Related {
  made: number
  done: number
  /** all from the same origin, with itself */
  of: number
}

/** By to-do id, and by note id for what was made from a note: the open notes', as the server last said. */
export const relatedStore = new Store<{ by: Record<string, Related> }>({ by: {} })

const toDos = (n: number) => `${n} to-do${n === 1 ? '' : 's'}`
export const relatedText = (r: Related, from = 'this') =>
  r.made ? `${toDos(r.made)} made from ${from}${r.done ? ` · ${r.done === r.made ? 'all' : r.done} done` : ''}` : r.of > 1 ? `One of ${r.of} related to-dos` : 'See what it was made from'

/** Keeps an open note's counts: asked for when it opens, and again when the AI queue was (at most every 10 seconds). */
export function useRelatedCounts(noteId: string) {
  useEffect(() => {
    // (the server can't read an encrypted note)
    if (!isSyncConfigured() || sync.modeFor(noteDocName(noteId)).kind !== 'plain') return
    let gone = false
    let mine: string[] = []
    let at = 0
    let q = aiQueueStore.get().q
    const load = async () => {
      at = Date.now()
      const r = await api<{ items: Record<string, Related>; note: Related | null }>('GET', `/api/related-todos?note=${noteId}&unlocked=${encodeURIComponent([...unlockedFolders.get().ids].join(','))}`).catch(() => null)
      // (offline, or an older server: as it was)
      if (gone || !r?.items) return
      const now = { ...r.items, ...(r.note ? { [noteId]: r.note } : {}) }
      const { by } = relatedStore.get()
      const keys = Object.keys(now)
      if (keys.length === mine.length && keys.every((k) => JSON.stringify(by[k]) === JSON.stringify(now[k]))) return
      const next = { ...by }
      for (const k of mine) delete next[k]
      mine = keys
      relatedStore.set({ by: { ...next, ...now } })
    }
    void load()
    // (one ticked by you isn't in the queue: a note with related to-dos asks by itself too)
    const t = setInterval(() => mine.length && !document.hidden && Date.now() - at > 15_000 && void load(), 5_000)
    const stop = aiQueueStore.subscribe(() => {
      const now = aiQueueStore.get().q
      if (now === q || document.hidden || Date.now() - at < 9_000) return
      q = now
      void load()
    })
    return () => {
      gone = true
      stop()
      clearInterval(t)
      // (opened again, it may have none left)
      const next = { ...relatedStore.get().by }
      for (const k of mine) delete next[k]
      if (mine.length) relatedStore.set({ by: next })
    }
  }, [noteId])
}
