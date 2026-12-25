import { descendantFolderIds, extractNote, listFolders, listNotes, noteDocName } from '@nodaro/core'
import { metaDb } from './db'
import { download } from './attachments'
import { folderKeys } from './folderKeys'
import { isSyncConfigured } from './settings'
import { Store, safeLocalGet, safeLocalSet, useStore } from './store'
import { sync, syncStatus } from './sync'
import { onWorkspaceChange, workspaceDoc } from './workspace'

/**
 * Keep a folder offline
 * =====================
 *
 * Every note's text and ink is always on every device. Pictures, recordings
 * and files are downloaded when first shown – unless their folder is kept
 * offline on this device: then they're all downloaded ahead of time (and
 * new ones as they arrive), so nothing says "not downloaded yet" on a plane.
 * The choice is per device.
 */

const KEY = 'nodaro.offlineFolders'

export interface OfflineState {
  folders: string[]
  /** downloading now: what's done of how many */
  progress: { done: number; total: number } | null
}

export const offline = new Store<OfflineState>({ folders: safeLocalGet<string[]>(KEY, []), progress: null })
export const useOffline = <S,>(select: (s: OfflineState) => S) => useStore(offline, select)

export function setKeepOffline(folderId: string, keep: boolean) {
  const folders = offline.get().folders.filter((f) => f !== folderId)
  if (keep) folders.push(folderId)
  offline.set({ folders })
  safeLocalSet(KEY, folders)
  if (keep) {
    failed.clear()
    void downloadOfflineFolders()
  }
}

/** A folder is kept offline itself or inside one that is. */
export function isKeptOffline(folderId: string): 'self' | 'parent' | null {
  const kept = offline.get().folders
  if (kept.includes(folderId)) return 'self'
  const folders = listFolders(workspaceDoc)
  return kept.some((k) => descendantFolderIds(folders, k).has(folderId)) ? 'parent' : null
}

let running: Promise<void> | null = null
/** asked for while a round was going: another one after it, of everything or of what changed */
let again: 'all' | 'changed' | null = null
/** notes whose files are all here, as they were then: note id → when it was changed */
const looked = new Map<string, number>()
/** files that couldn't be had or kept: not asked for again before `at` (ms), however often notes change */
const failed = new Map<string, { at: number; wait: number }>()
const failedNow = (id: string, least: number) => {
  const wait = Math.min(3_600_000, Math.max(least, (failed.get(id)?.wait ?? 0) * 2))
  failed.set(id, { at: Date.now() + wait, wait })
}
/** rounds in a row that left something for a moment later */
let tries = 0

/** Download every attachment in the folders kept offline that isn't on this device yet. 'changed': only of notes that changed, or came to these folders, since the last look. */
export function downloadOfflineFolders(what: 'all' | 'changed' = 'all'): Promise<void> {
  if (!isSyncConfigured() || !offline.get().folders.length) return Promise.resolve()
  if (running) {
    if (again !== 'all') again = what
    return running
  }
  running = (async () => {
    try {
      const folders = listFolders(workspaceDoc)
      const wanted = new Set<string>()
      for (const k of offline.get().folders) for (const id of descendantFolderIds(folders, k)) wanted.add(id)
      for (const k of offline.get().folders) wanted.add(k)
      const notes = listNotes(workspaceDoc).filter((n) => !n.trashedAt && n.folderId && wanted.has(n.folderId) && (what === 'all' || looked.get(n.id) !== n.updatedAt))

      // which attachments these notes hold
      const ids = new Set<string>()
      const filesOf = new Map<string, string[]>()
      for (const n of notes) {
        const { handle, close } = sync.open(noteDocName(n.id))
        try {
          await handle.loaded
          // (changed on another device: what it holds now)
          if (what === 'changed') await handle.settle(10_000)
          const files = extractNote(handle.doc).attachments
          for (const a of files) ids.add(a)
          // (one whose text may still be on its way is looked at again)
          if (handle.synced) filesOf.set(n.id, files)
        } finally {
          close()
        }
      }
      const db = await metaDb()
      const missing: string[] = []
      for (const id of ids) if (!(await db.get('blobs', id))) missing.push(id)
      const without = new Set(missing)
      const todo = missing.filter((id) => (failed.get(id)?.at ?? 0) <= Date.now())
      let done = 0
      if (todo.length) offline.set({ progress: { done, total: todo.length } })
      for (const id of todo) {
        let blob: Blob | null = null
        try {
          blob = (await download(id)).blob
        } catch {
          if (syncStatus.get().state !== 'online') break // offline again: carry on next time
        }
        // (not on the server yet, or it stalled)
        if (!blob) failedNow(id, 9_000)
        else {
          try {
            // (opened meanwhile, so it's here already: that record stays)
            if (!(await db.get('blobs', id))) await db.put('blobs', { id, blob, name: '', uploaded: true })
            without.delete(id)
            failed.delete(id)
          } catch (e) {
            console.warn('No room to keep a file offline', e)
            failedNow(id, 3_600_000)
          }
        }
        offline.set({ progress: { done: ++done, total: todo.length } })
      }
      let left = false
      for (const n of notes) {
        if (filesOf.get(n.id)?.every((a) => !without.has(a))) looked.set(n.id, n.updatedAt)
        else left = true
      }
      // a note still arriving, or a file its own device is still sending: soon again, a few times (then with the ten-minute rounds)
      if (!left) tries = 0
      else if (syncStatus.get().state === 'online' && tries < 6) soon(10_000 * ++tries)
    } finally {
      offline.set({ progress: null })
      running = null
      if (again) {
        const next = again
        again = null
        void downloadOfflineFolders(next)
      }
    }
  })()
  return running
}

/** a little after the last change */
let timer: ReturnType<typeof setTimeout> | null = null
function soon(ms = 8000) {
  if (!offline.get().folders.length) return
  if (timer) clearTimeout(timer)
  timer = setTimeout(() => void downloadOfflineFolders('changed'), ms)
}

/** Keep the offline folders complete: when connected, soon after a note changes or an encrypted folder is unlocked, and every 10 minutes. */
export function startOfflineFolders() {
  onWorkspaceChange(() => ((tries = 0), soon()))
  folderKeys.subscribe(() => void (folderKeys.get().keys.size && setTimeout(() => void downloadOfflineFolders(), 3000)))
  let was = syncStatus.get().state
  syncStatus.subscribe(() => {
    const now = syncStatus.get().state
    if (now === 'online' && was !== 'online') setTimeout(() => void downloadOfflineFolders(), 3000)
    was = now
  })
  setInterval(() => void downloadOfflineFolders(), 10 * 60_000)
  setTimeout(() => void downloadOfflineFolders(), 5000)
}
