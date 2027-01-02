import * as Y from 'yjs'
import { IndexeddbPersistence, storeState } from 'y-indexeddb'
import { dropLegacyDb, legacyDocDb } from './legacyStorage'
import { HocuspocusProvider, HocuspocusProviderWebsocket } from '@hocuspocus/provider'
import {
  BOOK_DETAILS,
  ENCRYPTED_TITLE,
  SealedNote,
  WORKSPACE_DOC,
  cardTimes,
  countMarks,
  noteWords,
  encryptedFolderOf,
  getContent,
  extractDue,
  extractNote,
  fileNoteOf,
  getNotes,
  hasPlainContent,
  isBookNote,
  listBooks,
  listFolders,
  noteDocName,
  noteFileIds,
  noteIdFromDocName,
  openMeta,
  openStored,
  readNote,
  resealNote,
  sealMeta,
  sealedBy,
  taskNodes,
  unsealNote,
  updateNote,
  type FileDetails,
  noteFields,
  type OpenMeta,
} from '@nodaro/core'
import { Store, safeLocalGet, safeLocalSet } from './store'
import { isSyncConfigured, settings, syncUrl } from './settings'
import { forgetNoteText, saveNoteText } from './search'
import { folderKey, folderKeys } from './folderKeys'
import { checkDropsSoon, flushUploads, setFileUse, setUploadHold, type FileUse } from './attachments'
import { FileMove, FileSealer, SEALER } from './sealFiles'
import { keepLeftFiles } from './leftFiles'
import { convertPlaces } from './readingPlaces'

/**
 * Offline-first sync
 * ==================
 *
 * Every document is stored locally in IndexedDB first (y-indexeddb), so the
 * app works with no network at all. When a server is configured and
 * reachable, the same documents are attached to a single multiplexed
 * WebSocket and exchange Yjs updates with the server. Because Yjs is a CRDT,
 * edits made on several devices while offline are merged automatically when
 * they reconnect – nothing is overwritten and nothing is lost.
 */

export type SyncState = 'local' | 'connecting' | 'online' | 'offline' | 'unauthorized'

export interface SyncStatus {
  state: SyncState
  /** documents with local changes the server hasn't confirmed yet */
  pending: number
  /** notes (and the note list) changed on this device and not on the server yet – kept across restarts */
  unsynced: number
  /** when everything was last in step with the server (kept across restarts) */
  lastSyncedAt: number | null
  backgroundSyncing: boolean
}

/** documents changed here that the server hasn't confirmed (by name), and when all was last in step */
const UNSYNCED = 'nodaro.unsynced'
const LAST_SYNCED = 'nodaro.lastSynced'
const unsynced = new Set(safeLocalGet<string[]>(UNSYNCED, []))

export const syncStatus = new Store<SyncStatus>({
  state: isSyncConfigured() ? 'connecting' : 'local',
  pending: 0,
  unsynced: unsynced.size,
  lastSyncedAt: safeLocalGet<number | null>(LAST_SYNCED, null),
  backgroundSyncing: false,
})

/** A document changed here: unsynced until the server has it. */
function changedHere(name: string) {
  if (!isSyncConfigured() || unsynced.has(name)) return
  unsynced.add(name)
  safeLocalSet(UNSYNCED, [...unsynced])
  syncStatus.set({ unsynced: unsynced.size })
}
/** The server has a document as it is here. */
function confirmed(name: string) {
  if (!unsynced.delete(name)) return
  safeLocalSet(UNSYNCED, [...unsynced])
  syncStatus.set({ unsynced: unsynced.size })
}

/**
 * How a note is opened on this device:
 * - plain: as it's stored (and synced);
 * - sealed: in an encrypted folder (see sealed.ts in core). `doc` is the open
 *   note, only in memory, kept in step with the stored (encrypted) one while
 *   the folder's key is here; without the key it stays empty.
 */
export type NoteMode = { kind: 'plain' } | { kind: 'sealed'; folder: string; unlocked: boolean }
const modeKey = (m: NoteMode) => (m.kind === 'plain' ? 'plain' : `sealed:${m.folder}:${m.unlocked ? 1 : 0}`)

/** The ids of the to-dos in a note. */
const itemIds = (doc: Y.Doc) => taskNodes(doc).map((t) => t.id)

/** The books in a note, when it has any. */
const booksOf = (doc: Y.Doc) => {
  const books = listBooks(doc)
  return books.length ? { books } : {}
}

/** Its values for its folder's fields, when it has any. */
const fieldsOf = (doc: Y.Doc) => {
  const fields = noteFields(doc)
  return Object.keys(fields).length ? { fields } : {}
}

/** What's sealed of a note in the note list (the same order every time: compared as text). */
const detailsOf = (doc: Y.Doc, ex: ReturnType<typeof extractNote>, file: FileDetails | null): OpenMeta => ({
  title: ex.title,
  snippet: ex.snippet,
  tags: ex.tags,
  links: ex.links,
  due: extractDue(doc) as unknown[],
  ...(isBookNote(doc) ? { book: true } : {}),
  ...booksOf(doc),
  ...fieldsOf(doc),
  ...(file ? { file: { name: file.name, mime: file.mime, size: file.size } } : {}),
})

/** Does the note list still have something readable about a note (from before its folder was encrypted)? */
const listedReadable = (m: Y.Map<unknown>) => {
  const n = readNote(m)
  return Boolean((n.title && n.title !== ENCRYPTED_TITLE) || n.snippet || n.tags?.length || n.links?.length || n.due?.length || n.file || n.book || n.books?.length || Object.keys(n.fields).length)
}

/** how long this device's copy of a note may take to be read before the server's is asked for instead */
const DISK_WAIT = 3000

class DocHandle {
  /** the document as stored here and on the server */
  readonly stored = new Y.Doc()
  /** the document to read and edit: the stored one, or for an encrypted note the open one */
  readonly doc: Y.Doc
  readonly idb: IndexeddbPersistence
  provider: HocuspocusProvider | null = null
  sealed: SealedNote | null = null
  /** keeps the open encrypted note's photos, files and recordings sealed */
  files: FileSealer | null = null
  refs = 0
  readonly loaded: Promise<void>
  /** it may go to the server: this device's copy is read, or (a readable note) is taking too long */
  readonly mayAttach: Promise<void>
  /** this device's copy is read: until then, what was changed here before may not have been sent */
  diskRead = false
  readonly disk: Promise<void>
  /** changes made here earlier were still to be sent when it was opened */
  readonly hadUnsent: boolean
  private serverSynced: () => void = () => {}
  /** an encrypted note: all the server has of it was read here (or there's no server): if it's empty then, it's taken to be really empty */
  whole = false
  onWhole: () => void = () => {}
  /** its mode no longer fits (encrypted, moved, locked): replaced as soon as it's free */
  retired = false
  /** its note was made readable, or put under another key: its details aren't this one's to seal any more */
  converted = false
  private releaseTimer: ReturnType<typeof setTimeout> | null = null

  constructor(
    readonly name: string,
    private manager: SyncManager,
    readonly mode: NoteMode = { kind: 'plain' },
  ) {
    this.doc = mode.kind === 'sealed' ? new Y.Doc() : this.stored
    this.idb = new IndexeddbPersistence(`nodaro:${name}`, this.stored)
    // this device's copy from when the app was called Reconnotes: read into the new one, then dropped
    let legacy: IndexeddbPersistence | null = null
    const fromLegacy = legacyDocDb(name).then(async (old) => {
      if (!old) return
      await this.idb.whenSynced // the new copy stores updates only once it's open
      legacy = new IndexeddbPersistence(old, this.stored)
      await legacy.whenSynced
      await legacy.destroy()
      dropLegacyDb(old)
    })
    const readable = mode.kind === 'plain' && name !== WORKSPACE_DOC
    const whole = Promise.all([this.idb.whenSynced, fromLegacy.catch(() => {})]).then(() => undefined)
    const waited = new Promise<void>((r) => setTimeout(r, DISK_WAIT))
    // (one damaged piece makes y-indexeddb give up on all of them, without a word)
    const fromDisk = readable ? Promise.race([whole, waited.then(() => this.readPieces())]) : whole
    this.hadUnsent = unsynced.has(name)
    this.disk = fromDisk.then(() => void (this.diskRead = true))
    if (!readable) {
      this.loaded = mode.kind === 'sealed' && mode.unlocked ? fromDisk.then(() => this.openSealed(mode.folder)) : fromDisk
      this.mayAttach = this.loaded
    } else {
      // this device's copy can fail to open, or never answer (y-indexeddb then waits for good): the note
      // opens with the server's copy. If this device's is read after all, the two merge.
      this.mayAttach = Promise.race([fromDisk, waited])
      this.loaded = Promise.race([fromDisk, new Promise<void>((r) => {
        // (nothing on the server, but there's something here still to be sent: not shown as an empty note)
        this.serverSynced = () => {
          if (!this.hadUnsent || getContent(this.stored).length) r()
        }
      })])
    }
    // a change made here (not one from the server or read back from this device's copy)
    this.stored.on('update', (_u: Uint8Array, origin: unknown) => {
      if (origin !== this.provider && origin !== this.idb && (!legacy || origin !== legacy)) changedHere(name)
    })
  }

  /**
   * This device's copy wasn't read in time: its pieces one by one, leaving out what's damaged (nothing is
   * deleted). Done only once there's something to show for it, or it really is empty.
   */
  private async readPieces(): Promise<void> {
    const never = new Promise<void>(() => {})
    const db = this.idb.db
    if (!db || this.idb.synced) return never
    const pieces = await new Promise<Uint8Array[] | null>((resolve) => {
      try {
        const req = db.transaction('updates', 'readonly').objectStore('updates').getAll()
        req.onsuccess = () => resolve(req.result as Uint8Array[])
        req.onerror = () => resolve(null)
      } catch {
        resolve(null)
      }
    })
    if (!pieces || this.stored.isDestroyed) return never
    let damaged = 0
    for (const piece of pieces) {
      try {
        Y.applyUpdate(this.stored, piece, this.idb)
      } catch {
        damaged++
      }
    }
    if (damaged) console.warn(`Nodaro: ${damaged} damaged piece(s) left out of ${this.name}`)
    if (damaged && !getContent(this.stored).length) return never
  }

  private async openSealed(folder: string) {
    const key = folderKey(folder)
    const noteId = noteIdFromDocName(this.name)
    if (!key || !noteId) return
    const hadPlain = hasPlainContent(this.stored)
    // readable content is sealed only while the note is (still) meant to be in this folder
    this.sealed = new SealedNote(this.stored, this.doc, key, folder, noteId, () => this.manager.targetFolder(noteId) === folder)
    await this.sealed.ready
    this.files = new FileSealer(this.doc, folder)
    // where you are in its books: kept from before it was encrypted, or by a device that didn't know yet
    if (this.manager.targetFolder(noteId) === folder) void convertPlaces(this.manager.workspace.doc, noteId, folder).catch(() => undefined)
    // what this device kept from when it was readable: written over with the encrypted copy
    if (hadPlain) {
      await storeState(this.idb, true).catch(() => undefined)
      void forgetNoteText(noteId)
    }
  }

  /** See `whole`. */
  async checkWhole(): Promise<boolean> {
    if (this.whole || !this.sealed) return this.whole
    if (isSyncConfigured() && !this.provider?.isSynced) return false
    if (!(await this.sealed?.caughtUp()) || this.whole) return this.whole
    this.whole = true
    this.onWhole()
    return true
  }

  attach(socket: HocuspocusProviderWebsocket) {
    if (this.provider) return
    this.provider = new HocuspocusProvider({
      websocketProvider: socket,
      name: this.name,
      document: this.stored,
      token: () => settings.get().token,
      onAuthenticationFailed: () => syncStatus.set({ state: 'unauthorized' }),
      onSynced: () => {
        this.serverSynced()
        void this.checkWhole()
        this.manager.recount()
      },
      onUnsyncedChanges: () => this.manager.recount(),
    })
    this.provider.attach()
  }

  detach() {
    this.provider?.destroy()
    this.provider = null
  }

  get synced(): boolean {
    return Boolean(this.provider?.isSynced && this.provider.unsyncedChanges === 0)
  }

  /** The server has all that was changed here (also what's only in this device's copy). */
  get allSent(): boolean {
    return this.synced && (this.diskRead || !this.hadUnsent)
  }

  /** In step with the server, if there is one and it's reachable (or there's none to wait for). */
  async settle(timeout = 20_000) {
    if (!this.manager.online) return
    await waitUntil(() => this.synced, timeout).catch(() => undefined)
  }

  retain() {
    this.refs++
    if (this.releaseTimer) clearTimeout(this.releaseTimer)
    this.releaseTimer = null
  }

  release() {
    this.refs--
    if (this.refs > 0 || this.name === WORKSPACE_DOC) return
    if (this.retired) return this.manager.destroy(this)
    // Keep recently used notes warm for a bit so switching back is instant.
    const later = () => {
      this.releaseTimer = setTimeout(() => {
        // what was typed is only in memory while this device's copy can't be read: kept until the server has it
        if (!this.diskRead && this.provider && !this.synced) later()
        else this.manager.destroy(this)
      }, 60_000)
    }
    later()
  }

  beforeDestroy: () => void = () => {}

  /** Done once its last edits are sealed and sent. */
  async destroy() {
    if (this.releaseTimer) clearTimeout(this.releaseTimer)
    this.beforeDestroy()
    this.files?.destroy()
    await this.sealed?.destroy().catch(() => undefined)
    this.detach()
    void this.idb.destroy().catch(() => undefined) // closes the IndexedDB connection; data stays
    if (this.doc !== this.stored) this.doc.destroy()
    this.stored.destroy()
  }
}

export class SyncManager {
  private socket: HocuspocusProviderWebsocket | null = null
  private handles = new Map<string, DocHandle>()
  private bgTimer: ReturnType<typeof setInterval> | null = null
  /** handles being closed (their last sealed edits on the way): a new one for the name waits for it */
  private closing = new Map<string, Promise<void>>()
  readonly workspace: DocHandle
  /** goes up when open notes have to be opened afresh (a folder was encrypted, locked, a note moved…) */
  readonly generation = new Store<{ n: number }>({ n: 0 })

  constructor() {
    this.workspace = this.handle(WORKSPACE_DOC)
    this.workspace.retain()
    // a file just added while an encrypted note is open waits to be sealed before it goes up
    setUploadHold(() => [...this.handles.values()].some((h) => h.refs > 0 && h.mode.kind === 'sealed' && h.mode.unlocked))
    this.configure()
    // a readable file that was sealed goes only if no other note uses it
    setFileUse((ids) => this.fileUse(ids))
    // encryption: a note whose mode no longer fits is opened afresh
    let t: ReturnType<typeof setTimeout> | null = null
    const later = () => {
      if (t) clearTimeout(t)
      t = setTimeout(() => this.refit(), 200)
    }
    let r: ReturnType<typeof setTimeout> | null = null
    this.workspace.stored.on('update', (_u: Uint8Array, origin: unknown) => {
      later()
      // a change made here (a move, a folder encrypted): convert what it affects
      // (with no server there's no provider, and a change made here can have no origin)
      if ((origin && origin === this.workspace.provider) || origin === this.workspace.idb || !folderKeys.get().keys.size) return
      if (r) clearTimeout(r)
      r = setTimeout(() => void this.reconcile(), 1000)
    })
    folderKeys.subscribe(() => {
      this.refit()
      if (folderKeys.get().keys.size) void this.reconcile()
    })
    settings.subscribe(() => {
      const s = settings.get()
      if (s.serverUrl !== this.configured.url || s.token !== this.configured.token) this.configure()
    })
    window.addEventListener('online', () => this.socket?.connect())
  }

  private configured = { url: '', token: '' }

  /** (Re)connect according to the current settings. */
  configure() {
    const s = settings.get()
    this.configured = { url: s.serverUrl, token: s.token }
    for (const h of this.handles.values()) h.detach()
    this.socket?.destroy()
    this.socket = null
    if (this.bgTimer) clearInterval(this.bgTimer)
    if (!isSyncConfigured()) {
      syncStatus.set({ state: 'local', pending: 0 })
      return
    }
    syncStatus.set({ state: 'connecting' })
    this.socket = new HocuspocusProviderWebsocket({
      url: syncUrl(),
      maxDelay: 30_000,
      onStatus: ({ status }) => {
        if (syncStatus.get().state === 'unauthorized') return
        if (status === 'connected') {
          syncStatus.set({ state: 'online' })
          void flushUploads()
          void this.backgroundSync()
          checkDropsSoon()
        } else if (status === 'disconnected') syncStatus.set({ state: 'offline' })
        else syncStatus.set({ state: 'connecting' })
      },
    })
    for (const h of this.handles.values()) void h.mayAttach.then(() => this.socket && this.handles.get(h.name) === h && h.attach(this.socket))
    // Periodically make sure every note is on this device (and on the server).
    this.bgTimer = setInterval(() => void this.backgroundSync(), 10 * 60_000)
  }

  get online() {
    return Boolean(this.socket) && syncStatus.get().state === 'online'
  }

  /** The encrypted folder a note is in now (its key should seal it), or null. */
  targetFolder(noteId: string): string | null {
    const ws = this.workspace.doc
    const m = getNotes(ws).get(noteId)
    return m ? encryptedFolderOf(readNote(m), listFolders(ws)) : null
  }

  /** Is this an encrypted folder that's in Recently Deleted? */
  private trashedSealed(folderId: string | null): boolean {
    const f = listFolders(this.workspace.doc).find((x) => x.id === folderId)
    return Boolean(f?.trashedAt && f.lock?.seal && !f.lock.seal.off)
  }

  /** An open note's connection to the server, if it has one – without keeping the note open. */
  providerOf(doc: Y.Doc) {
    return [...this.handles.values()].find((h) => h.doc === doc)?.provider ?? null
  }

  /** Is this open note in an encrypted folder? (what it says stays off the server) */
  isEncrypted(doc: Y.Doc): boolean {
    return [...this.handles.values()].some((h) => h.doc === doc && h.mode.kind === 'sealed')
  }

  /** How a note should be opened here now (see NoteMode). */
  modeFor(name: string): NoteMode {
    const noteId = noteIdFromDocName(name)
    if (!noteId || !this.workspace) return { kind: 'plain' }
    const ws = this.workspace.doc
    const m = getNotes(ws).get(noteId)
    if (!m) return { kind: 'plain' }
    const note = readNote(m)
    // sealed under a folder's key already, or going to be
    const folder = note.sealedMeta?.k ?? encryptedFolderOf(note, listFolders(ws))
    return folder ? { kind: 'sealed', folder, unlocked: Boolean(folderKey(folder)) } : { kind: 'plain' }
  }

  private handle(name: string): DocHandle {
    let h = this.handles.get(name)
    if (h?.retired && h.refs <= 0) {
      this.destroy(h)
      h = undefined
    }
    if (!h) {
      h = new DocHandle(name, this, this.modeFor(name))
      this.handles.set(name, h)
      const handle = h
      const before = this.closing.get(name)
      void Promise.all([h.mayAttach, before]).then(() => {
        if (this.socket && this.handles.get(name) === handle) handle.attach(this.socket)
      })
      if (noteIdFromDocName(name)) this.watchNote(h)
    }
    return h
  }

  /** Open a document; call the returned function when done with it. */
  open(name: string): { handle: DocHandle; close: () => void } {
    const h = this.handle(name)
    h.retain()
    let closed = false
    return {
      handle: h,
      close: () => {
        if (!closed) h.release()
        closed = true
      },
    }
  }

  destroy(h: DocHandle) {
    if (h.refs > 0 || this.handles.get(h.name) !== h) return
    if (h.allSent) confirmed(h.name)
    this.handles.delete(h.name)
    const done = h.destroy().finally(() => {
      if (this.closing.get(h.name) === done) this.closing.delete(h.name)
    })
    this.closing.set(h.name, done)
    this.recount()
  }

  /**
   * Notes open in a mode that no longer fits – their folder was encrypted or
   * locked, a key arrived, they were moved – are replaced: at once if nothing
   * uses them, else when the last user lets go (and `generation` tells the
   * open editor to reopen).
   */
  refit() {
    let bump = false
    for (const h of [...this.handles.values()]) {
      if (h.name === WORKSPACE_DOC || h.retired) continue
      if (modeKey(this.modeFor(h.name)) === modeKey(h.mode)) continue
      h.retired = true
      if (h.refs <= 0) this.destroy(h)
      else bump = true
    }
    if (bump) this.generation.set((g) => ({ n: g.n + 1 }))
  }

  /** A note's handle is being replaced (a conversion changed its mode). */
  retire(h: DocHandle) {
    h.retired = true
    if (h.refs <= 0) this.destroy(h)
    else this.generation.set((g) => ({ n: g.n + 1 }))
  }

  recount() {
    let pending = 0
    for (const h of this.handles.values()) {
      if (h.provider && h.provider.unsyncedChanges > 0) pending++
      if (h.allSent) confirmed(h.name)
    }
    const allSynced = [...this.handles.values()].every((h) => !h.provider || h.synced)
    const now = allSynced && this.socket && syncStatus.get().state === 'online' ? Date.now() : null
    if (now) safeLocalSet(LAST_SYNCED, now)
    syncStatus.set({ pending, ...(now ? { lastSyncedAt: now } : {}) })
  }

  /** An encrypted note whose text isn't here (or open) yet, as far as is known: the note list knows more. */
  private textMissing(h: DocHandle, meta: Y.Map<unknown> | undefined): boolean {
    if (!meta || h.whole || getContent(h.doc).length) return false
    return Boolean(meta.get('sealedMeta')) || listedReadable(meta)
  }

  /**
   * Keep the workspace's note list (title, preview, modified time) and the
   * local search index up to date as a note changes – locally or remotely.
   */
  private watchNote(h: DocHandle) {
    const noteId = noteIdFromDocName(h.name)!
    const sealed = h.mode.kind === 'sealed'
    // an encrypted note without its key: nothing here to read, nothing to write
    if (sealed && !h.mode.unlocked) return
    let timer: ReturnType<typeof setTimeout> | null = null
    let localChange = false
    const flush = () => {
      timer = null
      // a readable note still sealed here (moved out of an encrypted folder, its key not here yet): its details stay as they are
      if (!sealed && sealedBy(h.stored)) return
      // this device's copy isn't read yet and the server has nothing: the note list knows more
      if (!h.diskRead && !sealed && !getContent(h.doc).length) return
      const ws = this.workspace.doc
      const meta = getNotes(ws).get(noteId)
      // an encrypted note whose text isn't here (or open) yet: the same
      if (sealed && meta?.get('sealedMeta') && !getContent(h.doc).length) return
      // (its details not sealed yet: they are once it's known to be really empty, see onWhole)
      if (sealed && this.textMissing(h, meta)) return
      const ex = extractNote(h.doc)
      const touched = localChange
      localChange = false
      if (sealed) return void this.sealDetails(h, noteId, ex, touched).catch(() => undefined)
      if (meta) {
        const patch: Record<string, unknown> = { title: ex.title, snippet: ex.snippet }
        if ((meta.get('titleColor') ?? null) !== ex.titleColor) patch.titleColor = ex.titleColor
        const oldTags = (meta.get('tags') as string[] | undefined) ?? []
        if (oldTags.join('\u0000') !== ex.tags.join('\u0000')) patch.tags = ex.tags
        const oldLinks = (meta.get('links') as string[] | undefined) ?? []
        if (oldLinks.join('\u0000') !== ex.links.join('\u0000')) patch.links = ex.links
        const due = extractDue(h.doc)
        if (JSON.stringify(meta.get('due') ?? []) !== JSON.stringify(due)) patch.due = due
        const book = isBookNote(h.doc)
        if (Boolean(meta.get('book')) !== book) patch.book = book
        const books = listBooks(h.doc)
        if (JSON.stringify(meta.get('books') ?? []) !== JSON.stringify(books)) patch.books = books
        const fields = noteFields(h.doc)
        if (JSON.stringify(meta.get('fields') ?? {}) !== JSON.stringify(fields)) patch.fields = fields
        if (touched) patch.updatedAt = Date.now()
        if (meta.get('sealedMeta')) {
          patch.sealedMeta = null
          const file = meta.get('file') ? null : fileNoteOf(h.doc)
          if (file) patch.file = file
        }
        updateNote(ws, noteId, patch)
      }
      void saveNoteText(noteId, ex.title, ex.text, { items: itemIds(h.doc), cards: cardTimes(h.doc), words: noteWords(h.doc), marks: countMarks(h.doc) })
    }
    h.doc.on('update', (_u: Uint8Array, origin: unknown) => {
      // (an encrypted note's open doc only changes from here or from the sealed pieces)
      if (origin !== h.provider && origin !== h.idb && origin !== SEALER && origin !== BOOK_DETAILS && !(sealed && typeof origin === 'symbol')) localChange = true
      if (timer) clearTimeout(timer)
      timer = setTimeout(flush, 600)
    })
    // Flush pending metadata/search updates before the doc is closed.
    h.beforeDestroy = () => {
      if (timer) {
        clearTimeout(timer)
        flush()
      }
    }
    if (sealed) h.onWhole = () => {
      if (!timer) flush()
    }
    void h.loaded.then(async () => {
      if (sealed) await h.checkWhole()
      if (sealed || h.doc.share.size) flush()
      if (!sealed && sealedBy(h.stored)) {
        await h.disk
        await this.unsealHere(h, noteId)
      }
    })
  }

  /** The file a note was made from, as the note list has it: readable, or sealed under a key that's here. */
  private async fileOf(noteId: string): Promise<FileDetails | null> {
    const m = getNotes(this.workspace.doc).get(noteId)
    if (!m) return null
    const { file, sealedMeta } = readNote(m)
    const key = folderKey(sealedMeta?.k)
    return file ?? (sealedMeta && key ? (await openMeta(key, noteId, sealedMeta))?.file : null) ?? null
  }

  /** An encrypted note's title, preview, tags, links, dates and file details: sealed in its workspace entry. */
  private async sealDetails(h: DocHandle, noteId: string, ex: ReturnType<typeof extractNote>, touched: boolean) {
    if (h.mode.kind !== 'sealed' || h.converted) return
    const folder = h.mode.folder
    const key = folderKey(folder)
    const ws = this.workspace.doc
    const m = getNotes(ws).get(noteId)
    if (!key || !m) return
    const rebuilt = fileNoteOf(h.doc)
    const details = detailsOf(h.doc, ex, null)
    const file = (await this.fileOf(noteId)) ?? rebuilt
    if (file) details.file = { name: file.name, mime: file.mime, size: file.size }
    const now = readNote(m).sealedMeta
    const same = now?.k === folder && JSON.stringify(await openMeta(key, noteId, now)) === JSON.stringify(details)
    // (converted while that was looked up: the note list has its details already)
    if (h.converted) return
    // searchable on this device while it's unlocked – never written to its storage
    void saveNoteText(noteId, ex.title, ex.text, { memoryOnly: true, items: itemIds(h.doc), cards: cardTimes(h.doc), words: noteWords(h.doc), marks: countMarks(h.doc) })
    if (same && !touched && readNote(m).title === ENCRYPTED_TITLE && !m.get('file') && !m.get('book') && !m.get('books') && !m.get('fields')) return
    const patch: Record<string, unknown> = { title: ENCRYPTED_TITLE, snippet: '', tags: [], links: [], due: [] }
    if (m.get('titleColor')) patch.titleColor = null
    if (m.get('file')) patch.file = null
    if (m.get('book')) patch.book = false
    if (m.get('books')) patch.books = null
    if (m.get('fields')) patch.fields = null
    if (!same) patch.sealedMeta = await sealMeta(key, folder, noteId, details)
    if (touched) patch.updatedAt = Date.now()
    if (h.converted) return
    updateNote(ws, noteId, patch)
  }

  /**
   * A readable note still sealed (moved out of an encrypted folder, or the
   * folder's encryption turned off): made readable once its folder's key is
   * here, every sealed piece has arrived and its files can be had.
   */
  private async unsealHere(h: DocHandle, noteId: string) {
    const by = sealedBy(h.stored)
    const key = folderKey(by)
    if (!by || !key || !(await this.inStep(h))) return
    // (not closed while its files are copied)
    h.retain()
    const move = new FileMove(null)
    let moved = false
    try {
      const open = await openStored(h.stored, key, noteId)
      if (!open) return
      const copied = await move.copy(open).finally(() => open.destroy())
      if (!copied || h.retired || !(await this.inStep(h))) return
      const file = await this.fileOf(noteId)
      if (h.retired || !(await unsealNote(h.stored, key, noteId, move.files))) return
      moved = true
      keepLeftFiles(this.workspace.doc, noteId, by, move.missing)
      await move.finish()
      await this.madeReadable(h, noteId, file ?? fileNoteOf(h.stored))
      void convertPlaces(this.workspace.doc, noteId, null).catch(() => undefined)
    } finally {
      if (!moved) await move.cancel()
      h.release()
    }
  }

  /** Has this document all the server has (opened, when it's encrypted), so it can be compared and written over? */
  async upToDate(h: DocHandle): Promise<boolean> {
    return (await this.inStep(h)) && (h.mode.kind !== 'sealed' || Boolean(await h.sealed?.caughtUp()))
  }

  /** Has it all the pieces: online and in step with the server, or with no server? */
  private async inStep(h: DocHandle): Promise<boolean> {
    if (!isSyncConfigured()) return true
    if (!this.online) return false
    await h.settle()
    // (this device's copy may be readable already where the server's isn't: converting both would double the text)
    return h.synced && h.diskRead
  }

  /** A note just made readable: kept that way here, and listed with what it says. */
  private async madeReadable(h: DocHandle, noteId: string, file: FileDetails | null) {
    // (this device's copy not read: it's written once it is, see y-indexeddb)
    if (h.diskRead) await storeState(h.idb, true).catch(() => undefined)
    const ex = extractNote(h.stored)
    updateNote(this.workspace.doc, noteId, { title: ex.title, snippet: ex.snippet, tags: ex.tags, links: ex.links, due: extractDue(h.stored), file, book: isBookNote(h.stored), books: listBooks(h.stored), fields: noteFields(h.stored), sealedMeta: null })
    void saveNoteText(noteId, ex.title, ex.text, { items: itemIds(h.stored), cards: cardTimes(h.stored), words: noteWords(h.stored), marks: countMarks(h.stored) })
  }

  /**
   * An encrypted note whose folder changed: under the new folder's key (both
   * keys here), or readable again (moved out of every encrypted folder). Its
   * files go along: false (and nothing changes) while one can't be had.
   */
  private async moveSealed(h: DocHandle, noteId: string): Promise<boolean> {
    if (h.mode.kind !== 'sealed' || h.retired) return false
    const target = this.targetFolder(noteId)
    const from = h.mode.folder
    if (target === from) return true
    const fromKey = folderKey(from)
    const toKey = folderKey(target)
    if (!fromKey || (target && !toKey)) return false
    if (!(await this.inStep(h))) return false
    const move = new FileMove(target ? { folder: target, key: toKey! } : null)
    // its new files aren't sealed for the old folder meanwhile
    await h.files?.stop()
    h.files = null
    let stopped = false
    let moved = false
    try {
      // copies of its files, while the note stays as it is (and what's typed is kept)
      if (!(await move.copy(h.doc)) || !(await this.inStep(h))) return false
      // (moved on, or locked meanwhile)
      if (h.retired || this.targetFolder(noteId) !== target || !folderKey(from) || (target && !folderKey(target))) return false
      const file = (await this.fileOf(noteId)) ?? fileNoteOf(h.doc)
      // stop keeping the open note in step (it would mark the note as its folder's again)
      stopped = true
      await h.sealed?.destroy()
      h.sealed = null
      // (one added just before that)
      if (!(await move.copy(h.doc))) return false
      if (target) {
        if (!(await resealNote(h.stored, fromKey, toKey!, target, noteId, move.files))) return false
        moved = h.converted = true
        const ex = extractNote(h.doc)
        updateNote(this.workspace.doc, noteId, { file: null, sealedMeta: await sealMeta(toKey!, target, noteId, detailsOf(h.doc, ex, file)) })
      } else {
        if (!(await unsealNote(h.stored, fromKey, noteId, move.files))) return false
        moved = h.converted = true
        await this.madeReadable(h, noteId, file)
      }
      keepLeftFiles(this.workspace.doc, noteId, from, move.missing)
      await move.finish()
      await convertPlaces(this.workspace.doc, noteId, target).catch(() => undefined)
      return true
    } finally {
      if (!moved) await move.cancel()
      if (stopped) this.retire(h)
      else if (!h.retired) h.files = new FileSealer(h.doc, from)
    }
  }

  /**
   * Bring notes in line with their folders' encryption, with the keys here:
   * notes in an encrypted folder get sealed, notes moved out (or whose folder
   * stopped encrypting) made readable, notes moved between encrypted folders
   * put under the new key. Runs after a change made on this device (a move,
   * an unlock, turning encryption on or off) – so two devices don't both make
   * the same note readable (that would copy its text twice).
   * Returns how many notes still need it (offline, a file that can't be had now, or a key not here).
   */
  private reconciling: Promise<number> | null = null
  private reconcileAgain = false
  reconcile(): Promise<number> {
    if (this.reconciling) {
      this.reconcileAgain = true
      return this.reconciling
    }
    this.reconciling = this.reconcileAll()
    return this.reconciling
  }
  private async reconcileAll(): Promise<number> {
    try {
      let left = 0
      do {
        this.reconcileAgain = false
        left = 0
        await this.workspace.loaded
        const ws = this.workspace.doc
        const todo: { id: string; ok: boolean }[] = []
        getNotes(ws).forEach((m, id) => {
          const n = readNote(m)
          if (n.trashedAt && !n.sealedMeta) return
          const actual = n.sealedMeta?.k ?? null
          // in Recently Deleted with its encrypted folder: stays as it is
          if (n.trashedAt && this.trashedSealed(actual)) return
          const target = this.targetFolder(id)
          // (sealed already, but its file's name still readable: from before that was sealed too)
          if (actual === target && !(n.file && folderKey(actual))) return
          // sealing: needs the target's key; anything else needs the key it's under now (and the new one)
          const ok = actual ? Boolean(folderKey(actual) && (!target || folderKey(target))) : Boolean(folderKey(target))
          todo.push({ id, ok })
        })
        for (const { id, ok } of todo) {
          if (!ok) {
            left++
            continue
          }
          const { handle, close } = this.open(noteDocName(id))
          try {
            await within(handle.loaded, 20_000)
            if (handle.mode.kind === 'sealed' && handle.mode.unlocked && handle.mode.folder !== this.targetFolder(id)) {
              if (!(await this.moveSealed(handle, id))) left++
            } else {
              // sealing happens on opening; wait for the server's copy so all of it is sealed
              await handle.settle()
              await handle.sealed?.flush()
              await handle.checkWhole()
              if (handle.sealed && this.textMissing(handle, getNotes(ws).get(id))) left++
              else if (handle.sealed && getNotes(ws).get(id)?.get('file')) await this.sealDetails(handle, id, extractNote(handle.doc), false)
            }
          } catch {
            left++
          } finally {
            close()
          }
        }
      } while (this.reconcileAgain)
      return left
    } finally {
      // (in the same step as the last check: asked again from here on, it starts afresh)
      this.reconciling = null
    }
  }

  /**
   * Download every note to this device and upload anything changed while
   * offline, a few at a time. Runs on connect and every 10 minutes.
   */
  private bgRunning = false
  async backgroundSync() {
    if (this.bgRunning || !this.socket) return
    this.bgRunning = true
    syncStatus.set({ backgroundSyncing: true })
    try {
      await this.workspace.loaded
      const ids: string[] = []
      getNotes(this.workspace.doc).forEach((_m, id) => ids.push(id))
      // what was changed here first (it's only on this device until then)
      const names = ids.map(noteDocName)
      const queue = [...names.filter((n) => unsynced.has(n)), ...names.filter((n) => !unsynced.has(n))].filter((n) => !this.handles.has(n))
      // notes deleted for good since: nothing to send
      for (const n of [...unsynced]) if (n !== WORKSPACE_DOC && !names.includes(n)) confirmed(n)
      const worker = async () => {
        for (let name = queue.shift(); name; name = queue.shift()) {
          if (!this.socket || syncStatus.get().state !== 'online') return
          const { handle, close } = this.open(name)
          try {
            // (one note that can't be opened here doesn't hold up the others)
            await within(handle.loaded, 20_000)
            await waitUntil(() => handle.allSent, 20_000)
            confirmed(name)
          } catch {
            /* slow or offline – picked up next round */
          } finally {
            close()
            this.destroy(handle)
          }
        }
      }
      await Promise.all([worker(), worker(), worker(), worker()])
    } finally {
      this.bgRunning = false
      syncStatus.set({ backgroundSyncing: false })
      this.recount()
    }
  }

  /**
   * Which of these readable files the notes here use, Recently Deleted included. A note that isn't
   * read, or not in step with the server, may name any of them. What a locked note says can't be
   * looked at: it counts only for what it has readable (just moved in, not sealed yet).
   */
  private async fileUse(files: string[]): Promise<FileUse | null> {
    const upToDate = (h: DocHandle) => (isSyncConfigured() ? this.online && h.allSent : h.diskRead)
    await this.workspace.loaded
    await this.workspace.settle()
    if (!upToDate(this.workspace)) return null
    const used = new Set<string>()
    const unsure = new Set<string>()
    const seen = new Set<string>()
    const notes = getNotes(this.workspace.doc)
    const look = async (id: string) => {
      const name = noteDocName(id)
      const wasOpen = this.handles.has(name)
      const { handle, close } = this.open(name)
      try {
        await within(handle.loaded, 20_000)
        await waitUntil(() => upToDate(handle), 20_000)
        // (just sealed by opening it: its files too, or closing it would stop that halfway every time)
        if (handle.files) await within(handle.files.run(), 20_000)
        const named = new Set(noteFileIds(handle.stored))
        if (handle.sealed) for (const f of noteFileIds(handle.doc)) named.add(f)
        // (one that's to be sealed gets its own copy first, and then drops the file itself)
        const into = this.modeFor(name).kind === 'plain' ? used : unsure
        for (const f of files) if (named.has(f)) into.add(f)
      } catch {
        for (const f of files) unsure.add(f)
      } finally {
        close()
        if (!wasOpen) this.destroy(handle)
      }
    }
    // (again for notes made meanwhile)
    for (;;) {
      const queue = [...notes.keys()].filter((id) => !seen.has(id))
      if (!queue.length) return { used, unsure }
      for (const id of queue) seen.add(id)
      const worker = async () => {
        for (let id = queue.shift(); id; id = queue.shift()) {
          if (files.every((f) => used.has(f))) return
          if (isSyncConfigured() && !this.online) return void files.forEach((f) => unsure.add(f))
          await look(id)
        }
      }
      await Promise.all([worker(), worker(), worker(), worker()])
    }
  }

  /** Force a reconnect attempt right now. */
  reconnect() {
    if (syncStatus.get().state === 'unauthorized') this.configure()
    else this.socket?.connect()
  }
}

function within<T>(p: Promise<T>, timeout: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('timeout')), timeout)
    p.then(resolve, reject).finally(() => clearTimeout(t))
  })
}

function waitUntil(cond: () => boolean, timeout: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const start = Date.now()
    const tick = () => {
      if (cond()) resolve()
      else if (Date.now() - start > timeout) reject(new Error('timeout'))
      else setTimeout(tick, 100)
    }
    tick()
  })
}

export const sync = new SyncManager()
