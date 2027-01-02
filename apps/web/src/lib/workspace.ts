import { useEffect, useState, useSyncExternalStore } from 'react'
import * as Y from 'yjs'
import { ENCRYPTED_TITLE, effectiveFolderId, folderArchived, folderRules, getFolders, getNotes, getSettings, isTag, listFolders, noteArchived, openMeta, readNote, workspaceFolderId, type FolderData, type NoteData, type OpenMeta, type SortMode } from '@nodaro/core'
import { showToast } from './toast'
import { sync } from './sync'
import { Store } from './store'
import { folderKey, folderKeys } from './folderKeys'

/** folders whose password was given on this device (see folderLock.ts) */
export const unlockedFolders = new Store<{ ids: Set<string> }>({ ids: new Set() })

/** Snapshot of the workspace for rendering; recomputed on every change. */
export interface WorkspaceSnapshot {
  folders: FolderData[]
  /** those not in the archive (core/archive.ts): what lists and pickers show */
  activeFolders: FolderData[]
  /** the folders in the archive, with the ones inside them */
  archivedFolderIds: Set<string>
  /** the notes you can see: not those in password-protected folders that are locked, or in the archive */
  notes: NoteData[]
  /** the same with the archive's: to look up one note, wherever it is */
  openNotes: NoteData[]
  /** just the archive's */
  archivedNotes: NoteData[]
  /** how many notes locked folders hide */
  hiddenNotes: number
  /** every note, locked or not, in the archive or not – only for things that must keep working while locked (reminders) */
  allNotes: NoteData[]
  /** notes in a password-protected folder (locked or unlocked) */
  lockedNoteIds: Set<string>
  rootSort: SortMode
  /** the top folders' order turned around */
  rootSortReverse: boolean
  /** the Workspace folder's id, whatever it's called (null: none yet) */
  workspaceFolder: string | null
  loaded: boolean
}

let snapshot: WorkspaceSnapshot = { folders: [], activeFolders: [], archivedFolderIds: new Set(), notes: [], openNotes: [], archivedNotes: [], hiddenNotes: 0, allNotes: [], lockedNoteIds: new Set(), rootSort: 'manual', rootSortReverse: false, workspaceFolder: null, loaded: false }
const listeners = new Set<() => void>()
const doc = sync.workspace.doc

/**
 * Each note's details, read once and kept until that note changes: with
 * thousands of notes, an edit re-reads one note, not all of them (and the
 * others keep the same object, so their rows don't redraw).
 */
const noteCache = new WeakMap<Y.Map<unknown>, NoteData>()
function readNotes(): NoteData[] {
  const out: NoteData[] = []
  getNotes(doc).forEach((m) => {
    let n = noteCache.get(m)
    if (!n) noteCache.set(m, (n = withOpened(readNote(m))))
    out.push(n)
  })
  return out
}

/**
 * Encrypted notes' details (title, preview, tags, links, dates, its file's name), opened with
 * their folder's key while it's unlocked here – kept by the sealed bytes, so
 * a change opens them again. Only in memory.
 */
const opened = new Map<string, { k: string; d: Uint8Array; meta: OpenMeta }>()
const opening = new Set<string>()
function withOpened(n: NoteData): NoteData {
  const s = n.sealedMeta
  if (!s) return n
  const key = folderKey(s.k)
  if (!key) return n
  const have = opened.get(n.id)
  if (have && have.d === s.d) {
    const m = have.meta
    return { ...n, title: m.title, snippet: m.snippet, tags: (m.tags ?? []).filter(isTag), links: m.links ?? [], due: (m.due ?? []) as NoteData['due'], file: m.file ?? n.file, book: Boolean(m.book), books: m.books ?? [], fields: m.fields ?? {} }
  }
  if (!opening.has(n.id)) {
    opening.add(n.id)
    void openMeta(key, n.id, s)
      .then((meta) => {
        if (meta && folderKey(s.k) === key) opened.set(n.id, { k: s.k, d: s.d, meta })
      })
      .finally(() => {
        opening.delete(n.id)
        // read that note again
        const m = getNotes(doc).get(n.id)
        if (m) noteCache.delete(m)
        schedule()
      })
  }
  return n
}
folderKeys.subscribe(() => {
  // a key came or went: every encrypted note is read again (and what's opened forgotten when locked)
  for (const [id, o] of opened) if (!folderKey(o.k)) opened.delete(id)
  getNotes(doc).forEach((m) => {
    if (m.get('sealedMeta')) noteCache.delete(m)
  })
  schedule()
})

function recompute() {
  const folders = listFolders(doc)
  const all = readNotes()
  const rules = folderRules(folders)
  const live = new Set(rules.keys())
  const open = unlockedFolders.get().ids
  const openNotes = all.filter((n) => {
    const by = rules.get(effectiveFolderId(n, live) ?? '')?.lockedBy
    return !by || open.has(by)
  })
  const archived = new Set(openNotes.filter((n) => noteArchived(n, rules)))
  const archivedFolderIds = new Set(folders.filter((f) => folderArchived(f.id, rules)).map((f) => f.id))
  snapshot = {
    folders,
    activeFolders: archivedFolderIds.size ? folders.filter((f) => !archivedFolderIds.has(f.id)) : folders,
    archivedFolderIds,
    notes: archived.size ? openNotes.filter((n) => !archived.has(n)) : openNotes,
    openNotes,
    archivedNotes: [...archived],
    hiddenNotes: all.length - openNotes.length,
    allNotes: all,
    lockedNoteIds: new Set(all.filter((n) => rules.get(effectiveFolderId(n, live) ?? '')?.lockedBy).map((n) => n.id)),
    rootSort: (getSettings(doc).get('rootSort') as SortMode) ?? 'manual',
    rootSortReverse: Boolean(getSettings(doc).get('rootSortReverse')),
    workspaceFolder: workspaceFolderId(doc),
    loaded: true,
  }
  listeners.forEach((l) => l())
}

let scheduled = false
const schedule = () => {
  if (scheduled) return
  scheduled = true
  queueMicrotask(() => {
    scheduled = false
    recompute()
  })
}
getFolders(doc).observeDeep(schedule)
getNotes(doc).observeDeep((events) => {
  // forget the details of the notes that changed
  // (a change inside a note's details: the path starts with that note's id)
  for (const e of events) {
    const m = e.path.length ? getNotes(doc).get(String(e.path[0])) : e.target !== getNotes(doc) ? (e.target as Y.Map<unknown>) : null
    if (m) noteCache.delete(m as Y.Map<unknown>)
  }
  schedule()
})
getSettings(doc).observe(schedule)
unlockedFolders.subscribe(schedule)
void sync.workspace.loaded.then(recompute)

export function useWorkspace(): WorkspaceSnapshot {
  return useSyncExternalStore(subscribeWorkspace, () => snapshot)
}

function subscribeWorkspace(l: () => void) {
  listeners.add(l)
  return () => {
    listeners.delete(l)
  }
}

const byId = new WeakMap<NoteData[], Map<string, NoteData>>()
function noteMap(notes: NoteData[]) {
  let map = byId.get(notes)
  if (!map) byId.set(notes, (map = new Map(notes.map((n) => [n.id, n]))))
  return map
}

/**
 * One note's details (`openNotes`: only if it isn't in a locked folder). For what a note draws many of, like
 * links: it's drawn again when that note changes, not at every change to any note.
 */
export function useNoteDetails(id: string, list: 'openNotes' | 'allNotes'): NoteData | undefined {
  return useSyncExternalStore(subscribeWorkspace, () => noteMap(snapshot[list]).get(id))
}

/** The same, outside a component. */
export const getWorkspace = (): WorkspaceSnapshot => snapshot

export const workspaceDoc = doc

/** Is this one of your notes (in the bin or a locked folder too)? */
export const knowsNote = (noteId: string) => getNotes(doc).has(noteId)

/** A note's details as shown here now: an encrypted one's opened while its folder is unlocked ('' for a title that can't be). */
export function noteDetails(noteId: string): NoteData | null {
  const m = getNotes(doc).get(noteId)
  if (!m) return null
  const n = withOpened(readNote(m))
  return n.sealedMeta && n.title === ENCRYPTED_TITLE ? { ...n, title: '' } : n
}

/** Open a note document for the lifetime of a component. */
export function useNoteDoc(noteId: string | null): { doc: Y.Doc; ready: boolean; provider: unknown } | null {
  const [state, setState] = useState<{ doc: Y.Doc; ready: boolean; provider: unknown } | null>(null)
  // opened afresh when its mode changes (its folder was encrypted, a key arrived…)
  const generation = useSyncExternalStore(sync.generation.subscribe, () => sync.generation.get().n)
  useEffect(() => {
    if (!noteId) {
      setState(null)
      return
    }
    const { handle, close } = sync.open(`note:${noteId}`)
    let alive = true
    setState({ doc: handle.doc, ready: false, provider: handle.provider })
    void handle.loaded.then(() => {
      if (!alive) return
      setState({ doc: handle.doc, ready: true, provider: handle.provider })
      if (handle.diskRead) return
      showToast(
        handle.hadUnsent
          ? 'Opened from your server: this device’s copy can’t be read right now, so changes made here earlier may be missing.'
          : 'Opened from your server: this device’s copy can’t be read right now. Stay connected while you write.',
      )
    })
    return () => {
      alive = false
      close()
    }
  }, [noteId, generation])
  return state
}

/** Listen for workspace changes outside React (e.g. to schedule reminders). */
export function onWorkspaceChange(fn: (s: WorkspaceSnapshot) => void): () => void {
  const l = () => fn(snapshot)
  listeners.add(l)
  if (snapshot.loaded) l()
  return () => listeners.delete(l)
}

/**
 * The note list says this note has something in it (a title, a preview or sealed details).
 * On a second device a note can open before its text has arrived: it looks empty, but isn't new.
 */
export function noteHasContent(noteId: string): boolean {
  const m = getNotes(doc).get(noteId)
  return Boolean(m && (m.get('title') || m.get('snippet') || m.get('sealedMeta')))
}
