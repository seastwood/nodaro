import type { FieldValues } from './noteFields'
import { readCards, writeCards } from './flashcards'
import { readQuestions, writeQuestions } from './quiz'
import * as Y from 'yjs'
import { bookCovers, swapBookFiles, type ShelfBook } from './bookNote'
import { sceneFiles, swapSceneFiles } from './scene'
import { CONTENT_FIELD, TRANSCRIPTS_FIELD } from './schema'

/**
 * Encrypted folders
 * =================
 *
 * A password-protected folder can also be encrypted. Then its notes never
 * reach the server (or this device's storage) as readable text:
 *
 * - The folder has a random 256-bit AES-GCM key. The password unlocks it
 *   (PBKDF2 → a key that unwraps it), so a new password re-wraps one key
 *   instead of re-encrypting every note. The wrapped key is in the folder's
 *   lock, synced like the rest of the workspace.
 *
 * - A note in it is two Yjs documents on each device:
 *   - the *stored* one, the one synced and kept in IndexedDB: it only has
 *     `sealed`, a list of encrypted Yjs updates, and `seal`, which folder's
 *     key they're under;
 *   - the *open* one, only in memory while the folder is unlocked: the real
 *     note, built by decrypting every sealed update. The editor uses it.
 *
 *   An edit to the open note is encrypted and added to `sealed`; an update
 *   another device added is decrypted and applied. The server merges the
 *   stored document as usual (a CRDT list of opaque bytes), so offline edits
 *   on several devices still merge – just inside the open note.
 *
 * - When the list grows, a device adds one sealed copy of the whole note and
 *   deletes the pieces it holds, so the server forgets them (Yjs drops the
 *   bytes of deleted items).
 *
 * - Readable content found in the stored document (a note that was just
 *   moved in, a folder just encrypted, the server's AI writing into it, an
 *   older app) is moved into the open note and deleted from the stored one.
 *   The move replays the same Yjs items, so two devices doing it at once
 *   give the same result, not two copies.
 *
 * - The note's title, preview, tags, links, dates and (for a note made from a
 *   file) the file's name, type and size are sealed in its workspace entry (`sealedMeta`); the readable fields only say
 *   "Encrypted note".
 *
 * - Its photos, files and recordings are sealed files (`sealFile`): the
 *   server only gets opaque bytes, with no name or type, so it can't read,
 *   transcribe or describe them. A file that comes in readable (added to a
 *   note, a note moved in, a folder just encrypted) is sealed under a new id
 *   and the note is pointed at it; the readable copy is then deleted from the
 *   server (see attachments.ts and sealFiles.ts in the web app).
 */

/** the stored document's list of encrypted updates */
export const SEALED_FIELD = 'sealed'
/** the stored document's marker: { key: <folder id> } */
export const SEAL_FIELD = 'seal'
export const ENCRYPTED_TITLE = 'Encrypted note'

/** A folder's key, wrapped by its password (all base64). */
export interface FolderSeal {
  v: 1
  salt: string
  iter: number
  iv: string
  /** the folder key, AES-GCM-encrypted with the password's key */
  key: string
  /** encryption turned off: kept only to open notes not made readable yet */
  off?: boolean
}

/** Sealed note details in the workspace: which folder's key, and the bytes. */
export interface SealedMeta {
  k: string
  d: Uint8Array
}

/** What `sealedMeta` holds once opened. */
export interface OpenMeta {
  title: string
  snippet: string
  tags: string[]
  links: string[]
  due: unknown[]
  /** the note is a book (left out when it isn't) */
  book?: boolean
  /** the books in it (left out when there are none) */
  books?: ShelfBook[]
  /** its values for its folder's fields (left out when there are none) */
  fields?: FieldValues
  /** a note made from a file: that file (left out when it isn't one) */
  file?: FileDetails
}
export type FileDetails = { name: string; mime: string; size: number }

const SEAL_ITERATIONS = 310_000
const ID_LEN = 8
const IV_LEN = 12

const subtle = (): SubtleCrypto => {
  const s = globalThis.crypto?.subtle
  if (!s) throw new Error('Encryption needs a secure connection (https) – open Nodaro over https to use encrypted folders.')
  return s
}
export const canEncrypt = () => Boolean(globalThis.crypto?.subtle)

const b64 = (b: Uint8Array) => {
  let s = ''
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000))
  return btoa(s)
}
const unb64 = (s: string): Uint8Array<ArrayBuffer> => Uint8Array.from(atob(s), (c) => c.charCodeAt(0))
const random = (n: number) => crypto.getRandomValues(new Uint8Array(n))
const enc = new TextEncoder()

async function passwordKey(password: string, salt: Uint8Array<ArrayBuffer>, iter: number): Promise<CryptoKey> {
  const base = await subtle().importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveKey'])
  return subtle().deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: iter }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
}

/** A new random folder key. */
export async function newFolderKey(): Promise<CryptoKey> {
  return subtle().generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt'])
}

/** The folder key, wrapped by a password (to keep in the folder's lock). */
export async function wrapFolderKey(key: CryptoKey, password: string, iter = SEAL_ITERATIONS): Promise<FolderSeal> {
  const salt = random(16)
  const iv = random(IV_LEN)
  const raw = new Uint8Array(await subtle().exportKey('raw', key))
  const wrapped = new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode('nodaro-folder-key') }, await passwordKey(password, salt, iter), raw))
  raw.fill(0)
  return { v: 1, salt: b64(salt), iter, iv: b64(iv), key: b64(wrapped) }
}

/** The folder key from its password; null if the password is wrong. */
export async function unwrapFolderKey(seal: FolderSeal, password: string): Promise<CryptoKey | null> {
  try {
    const pk = await passwordKey(password, unb64(seal.salt), seal.iter)
    const raw = await subtle().decrypt({ name: 'AES-GCM', iv: unb64(seal.iv), additionalData: enc.encode('nodaro-folder-key') }, pk, unb64(seal.key))
    return await subtle().importKey('raw', raw, { name: 'AES-GCM' }, true, ['encrypt', 'decrypt'])
  } catch {
    return null
  }
}

/** bytes → id(8) | iv(12) | AES-GCM(bytes), bound to `context` (a note can't take another's pieces) */
export async function sealBytes(key: CryptoKey, bytes: Uint8Array, context: string): Promise<Uint8Array> {
  const id = random(ID_LEN)
  const iv = random(IV_LEN)
  const ct = new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(context) }, key, bytes as Uint8Array<ArrayBuffer>))
  const out = new Uint8Array(ID_LEN + IV_LEN + ct.length)
  out.set(id)
  out.set(iv, ID_LEN)
  out.set(ct, ID_LEN + IV_LEN)
  return out
}

/** The bytes back; null if it isn't ours (wrong key, other note, damaged). */
export async function openBytes(key: CryptoKey, sealed: Uint8Array, context: string): Promise<Uint8Array | null> {
  if (!(sealed instanceof Uint8Array) || sealed.length < ID_LEN + IV_LEN + 16) return null
  try {
    const iv = sealed.slice(ID_LEN, ID_LEN + IV_LEN)
    return new Uint8Array(await subtle().decrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(context) }, key, sealed.slice(ID_LEN + IV_LEN)))
  } catch {
    return null
  }
}

const pieceId = (b: Uint8Array) => b64(b.subarray(0, ID_LEN))
const noteContext = (noteId: string) => `nodaro-note:${noteId}`
const metaContext = (noteId: string) => `nodaro-meta:${noteId}`

export async function sealMeta(key: CryptoKey, keyFolder: string, noteId: string, meta: OpenMeta): Promise<SealedMeta> {
  return { k: keyFolder, d: await sealBytes(key, enc.encode(JSON.stringify(meta)), metaContext(noteId)) }
}
export async function openMeta(key: CryptoKey, noteId: string, sealed: SealedMeta): Promise<OpenMeta | null> {
  const b = await openBytes(key, sealed.d, metaContext(noteId))
  if (!b) return null
  try {
    return JSON.parse(new TextDecoder().decode(b)) as OpenMeta
  } catch {
    return null
  }
}

/**
 * The file a note was made from, read from the note itself: its first line is the file's name and
 * the file comes right after (as files added to a folder are kept). Null when it doesn't look so.
 * For when the details don't say: an app version from before they were sealed left them out.
 */
export function fileNoteOf(doc: Y.Doc): FileDetails | null {
  const [first, block] = doc.getXmlFragment(CONTENT_FIELD).toArray()
  if (!(first instanceof Y.XmlElement) || first.nodeName !== 'paragraph' || !(block instanceof Y.XmlElement)) return null
  const line = first.toArray()
  if (line.length !== 1 || !(line[0] instanceof Y.XmlText)) return null
  const name = (line[0].toDelta() as { insert: unknown }[]).map((d) => (typeof d.insert === 'string' ? d.insert : '')).join('')
  const attr = (k: string) => block.getAttribute(k) as unknown
  if (!name || !attr('attachmentId') || attr('original')) return null
  const ext = /\.([^.]+)$/.exec(name)?.[1].toLowerCase()
  if (block.nodeName === 'file' && attr('name') === name) return { name, mime: String(attr('mime') || 'application/octet-stream'), size: Number(attr('size')) || 0 }
  if (block.nodeName === 'audio' && attr('name') === name && ext) return { name, mime: `audio/${ext}`, size: 0 }
  if (block.nodeName === 'image' && ext && attr('alt') === name.slice(0, -ext.length - 1)) return { name, mime: `image/${ext === 'jpg' ? 'jpeg' : ext}`, size: 0 }
  return null
}

// --- the stored document -------------------------------------------------

export const getSealed = (doc: Y.Doc) => doc.getArray<Uint8Array>(SEALED_FIELD)
const getSeal = (doc: Y.Doc) => doc.getMap<unknown>(SEAL_FIELD)

/** The folder whose key a stored note is sealed under, or null (a readable note). */
export function sealedBy(doc: Y.Doc): string | null {
  if (!doc.share.has(SEAL_FIELD)) return null
  const k = getSeal(doc).get('key')
  return typeof k === 'string' && k ? k : null
}

/** The readable parts of a stored note (everything but the sealed list and its marker), typed. */
function plainTypes(doc: Y.Doc): (Y.XmlFragment | Y.Array<unknown> | Y.Map<unknown>)[] {
  const out: (Y.XmlFragment | Y.Array<unknown> | Y.Map<unknown>)[] = []
  for (const [name, t] of doc.share) {
    if (name === SEALED_FIELD || name === SEAL_FIELD) continue
    if (name === CONTENT_FIELD) out.push(doc.getXmlFragment(name))
    else if (name.startsWith('ink:')) out.push(doc.getArray(name))
    else if (t instanceof Y.Map || t instanceof Y.Array || t instanceof Y.XmlFragment) out.push(t)
    // a type only known from an update: a map has keys, a list has items
    else if ((t as unknown as { _map: Map<string, unknown> })._map.size) out.push(doc.getMap(name))
    else out.push(doc.getArray(name))
  }
  return out
}

/** Whether a stored note has readable content (to move into the open note, or that would leak). */
export function hasPlainContent(doc: Y.Doc): boolean {
  return plainTypes(doc).some((t) => (t instanceof Y.Map ? t.size > 0 : t.length > 0))
}

/** Delete a stored note's readable content (the server then forgets the text). */
export function clearPlainContent(doc: Y.Doc, origin?: unknown) {
  doc.transact(() => {
    for (const t of plainTypes(doc)) {
      if (t instanceof Y.Map) for (const k of [...t.keys()]) t.delete(k)
      else if (t.length) t.delete(0, t.length)
    }
  }, origin)
}

/**
 * The stored note's readable content as one Yjs update, made of its own
 * items (so applying it on two devices gives one copy) – without the sealed
 * list, which isn't part of the note.
 */
export function plainUpdate(doc: Y.Doc): Uint8Array {
  const tmp = new Y.Doc()
  Y.applyUpdate(tmp, Y.encodeStateAsUpdate(doc))
  tmp.transact(() => {
    const s = getSealed(tmp)
    if (s.length) s.delete(0, s.length)
    const m = getSeal(tmp)
    for (const k of [...m.keys()]) m.delete(k)
  })
  const u = Y.encodeStateAsUpdate(tmp)
  tmp.destroy()
  return u
}

const BRIDGE = Symbol('sealed-bridge')

/**
 * Keeps a stored (sealed) note and its open note in step while the folder
 * is unlocked. `ready` resolves once every sealed piece there is now has been
 * read into the open note.
 */
export class SealedNote {
  readonly ready: Promise<void>
  /** pieces read into the open note (or written from it), by id */
  private applied = new Set<string>()
  /** pieces that couldn't be opened: kept, never deleted */
  private unreadable = new Set<string>()
  private pending: Uint8Array[] = []
  private timer: ReturnType<typeof setTimeout> | null = null
  private firstPendingAt = 0
  private reading: Promise<void> = Promise.resolve()
  private writing: Promise<void> = Promise.resolve()
  private destroyed = false
  /** compact once there are this many pieces */
  compactAt = 64
  /** wait this long after an edit before sealing it (edits in that time go as one piece) */
  delayMs = 150

  constructor(
    readonly stored: Y.Doc,
    readonly open: Y.Doc,
    private key: CryptoKey,
    readonly keyFolder: string,
    readonly noteId: string,
    /** whether the note still belongs under this key (readable content found is then sealed) */
    private allowTake: () => boolean = () => true,
  ) {
    this.open.on('update', this.onOpenUpdate)
    this.stored.on('afterTransaction', this.onStoredChange)
    this.ready = this.read().then(() => this.takePlain())
  }

  /** the stored note changed (here or from elsewhere): read new pieces, move readable content in */
  private onStoredChange = (tr: Y.Transaction) => {
    if (tr.origin === BRIDGE || this.destroyed) return
    void this.read().then(() => this.takePlain())
  }

  private onOpenUpdate = (u: Uint8Array, origin: unknown) => {
    if (origin === BRIDGE || this.destroyed) return
    this.pending.push(u)
    if (!this.firstPendingAt) this.firstPendingAt = Date.now()
    if (this.timer) clearTimeout(this.timer)
    // keep typing from holding it back for long
    const wait = Date.now() - this.firstPendingAt > 1000 ? 0 : this.delayMs
    this.timer = setTimeout(() => void this.flush(), wait)
  }

  /** Read every sealed piece not read yet into the open note. */
  private read(): Promise<void> {
    this.reading = this.reading.then(async () => {
      if (this.destroyed) return
      const todo = getSealed(this.stored)
        .toArray()
        .filter((b) => b instanceof Uint8Array && !this.applied.has(pieceId(b)) && !this.unreadable.has(pieceId(b)))
      const opened = await Promise.all(todo.map((b) => openBytes(this.key, b, noteContext(this.noteId))))
      if (this.destroyed) return
      const updates: Uint8Array[] = []
      todo.forEach((b, i) => {
        const u = opened[i]
        if (u) (updates.push(u), this.applied.add(pieceId(b)))
        else this.unreadable.add(pieceId(b))
      })
      if (updates.length) Y.applyUpdate(this.open, Y.mergeUpdates(updates), BRIDGE)
    })
    return this.reading
  }

  /** Readable content in the stored note goes into the open note (sealed with it), then out of the stored one. */
  private async takePlain() {
    if (this.destroyed) return
    const by = sealedBy(this.stored)
    // sealed under another folder's key now (another device moved it): not ours to touch
    if (by && by !== this.keyFolder) return
    // moved out of the folder (it's being made readable): leave its content be
    if (!this.allowTake()) return
    const marked = by === this.keyFolder
    if (!hasPlainContent(this.stored)) {
      if (!marked) this.stored.transact(() => getSeal(this.stored).set('key', this.keyFolder), BRIDGE)
      return
    }
    // an edit to the open note: sealed by onOpenUpdate
    Y.applyUpdate(this.open, plainUpdate(this.stored))
    await this.flush()
    if (this.destroyed) return
    this.stored.transact(() => {
      if (!marked) getSeal(this.stored).set('key', this.keyFolder)
      clearPlainContent(this.stored)
    }, BRIDGE)
  }

  /** Seal the edits made so far and add them to the stored note. */
  flush(): Promise<void> {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    this.writing = this.writing.then(async () => {
      if (!this.pending.length) return
      const u = Y.mergeUpdates(this.pending)
      this.pending = []
      this.firstPendingAt = 0
      const piece = await sealBytes(this.key, u, noteContext(this.noteId))
      this.applied.add(pieceId(piece))
      // a local change to the stored note (so it's sent and counted as unsynced) – but not read back
      this.stored.transact(() => getSealed(this.stored).push([piece]), BRIDGE)
      if (getSealed(this.stored).length >= this.compactAt) await this.compactNow()
    })
    return this.writing
  }

  /**
   * One sealed copy of the whole note in place of the pieces already in it.
   * Only when the open note holds all of them (no updates waiting on others).
   */
  private async compactNow() {
    const store = this.open.store as unknown as { pendingStructs: unknown; pendingDs: unknown }
    if (store.pendingStructs || store.pendingDs) return
    const pieces = getSealed(this.stored).toArray()
    const done = new Set(pieces.filter((b) => b instanceof Uint8Array && this.applied.has(pieceId(b))).map(pieceId))
    if (done.size < 2) return
    const whole = await sealBytes(this.key, Y.encodeStateAsUpdate(this.open), noteContext(this.noteId))
    if (this.destroyed) return
    this.applied.add(pieceId(whole))
    this.stored.transact(() => {
      const arr = getSealed(this.stored)
      for (let i = arr.length - 1; i >= 0; i--) {
        const b = arr.get(i)
        if (b instanceof Uint8Array && done.has(pieceId(b))) arr.delete(i, 1)
      }
      arr.push([whole])
    }, BRIDGE)
  }

  /** Compact now if it's worth it (e.g. after opening a note with many pieces). */
  async compact() {
    await this.ready
    await this.flush()
    if (getSealed(this.stored).length > 1) await this.compactNow()
  }

  /**
   * Everything the stored note has now is read into the open note. False if it isn't: a piece couldn't be
   * opened, readable content wasn't taken in, or the note was closed meanwhile.
   */
  async caughtUp(): Promise<boolean> {
    await this.ready
    await this.read()
    return !this.destroyed && !this.unreadable.size && (!hasPlainContent(this.stored) || this.allowTake())
  }

  /** Pieces this device couldn't open (sealed under another key, or damaged). */
  get unreadableCount() {
    return this.unreadable.size
  }

  async destroy() {
    await this.flush().catch(() => undefined)
    this.destroyed = true
    this.open.off('update', this.onOpenUpdate)
    this.stored.off('afterTransaction', this.onStoredChange)
  }
}

/** Every sealed piece of a note opened, as a document of its own (destroy it after); null if some piece can't be. */
export async function openStored(stored: Y.Doc, key: CryptoKey, noteId: string): Promise<Y.Doc | null> {
  for (;;) {
    const pieces = getSealed(stored).toArray()
    const opened = await Promise.all(pieces.map((b) => openBytes(key, b, noteContext(noteId))))
    if (opened.some((u) => !u)) return null
    // (a piece arrived meanwhile: it would be deleted unread)
    const now = getSealed(stored).toArray()
    if (now.length !== pieces.length || now.some((b, i) => b !== pieces[i])) continue
    const open = new Y.Doc()
    if (opened.length) Y.applyUpdate(open, Y.mergeUpdates(opened as Uint8Array[]))
    return open
  }
}

/**
 * The copies of its files (old id → new id) a note is pointed at as it's converted, given the ids
 * it names; null: not all of them are made yet, so the note isn't converted now.
 */
export type FileCopies = (ids: string[]) => ReadonlyMap<string, string> | null

/**
 * Turn a sealed note back into a readable one (it was moved out of an
 * encrypted folder, or the folder's encryption was turned off): the open
 * note's content is copied into the stored note as new content, pointing at
 * `files`, then the sealed pieces and the marker are deleted. False if some
 * piece couldn't be opened, or a file has no copy yet (then nothing changes).
 */
export async function unsealNote(stored: Y.Doc, key: CryptoKey, noteId: string, files?: FileCopies): Promise<boolean> {
  const open = await openStored(stored, key, noteId)
  if (!open) return false
  try {
    const swaps = files?.(noteFileIds(open))
    if (swaps === null) return false
    if (swaps) replaceFileIds(open, swaps)
    stored.transact(() => {
      copyContent(open, stored)
      const arr = getSealed(stored)
      if (arr.length) arr.delete(0, arr.length)
      const m = getSeal(stored)
      for (const k of [...m.keys()]) m.delete(k)
    })
    return true
  } finally {
    open.destroy()
  }
}

/**
 * Move a sealed note under another folder's key (it was moved from one
 * encrypted folder to another), without it ever being readable in between:
 * its pieces are opened with the old key and sealed again, as one, with the
 * new, pointing at `files`. False if some piece couldn't be opened, or a file
 * has no copy yet (then nothing changes).
 */
export async function resealNote(stored: Y.Doc, from: CryptoKey, to: CryptoKey, toFolder: string, noteId: string, files?: FileCopies): Promise<boolean> {
  for (;;) {
    const pieces = getSealed(stored).toArray()
    const open = await openStored(stored, from, noteId)
    if (!open) return false
    let whole: Uint8Array | null = null
    try {
      const swaps = files?.(noteFileIds(open))
      if (swaps === null) return false
      if (swaps) replaceFileIds(open, swaps)
      whole = pieces.length ? Y.encodeStateAsUpdate(open) : null
    } finally {
      open.destroy()
    }
    const piece = whole ? await sealBytes(to, whole, noteContext(noteId)) : null
    const now = getSealed(stored).toArray()
    if (now.length !== pieces.length || now.some((b, i) => b !== pieces[i])) continue
    stored.transact(() => {
      const arr = getSealed(stored)
      if (arr.length) arr.delete(0, arr.length)
      if (piece) arr.push([piece])
      getSeal(stored).set('key', toFolder)
    })
    return true
  }
}

/**
 * Copy a note's content into another as new items, after what's there. (Not
 * the same items: the stored note may already know them as deleted, from when
 * they were moved into the sealed note.)
 */
function copyContent(from: Y.Doc, to: Y.Doc) {
  const src = from.getXmlFragment(CONTENT_FIELD)
  const dst = to.getXmlFragment(CONTENT_FIELD)
  const nodes = src.toArray().map((n) => (n as Y.XmlElement | Y.XmlText).clone())
  if (nodes.length) dst.insert(dst.length, nodes)
  for (const [name, t] of from.share) {
    if (name === CONTENT_FIELD || name === SEALED_FIELD || name === SEAL_FIELD) continue
    if (name.startsWith('ink:')) {
      const items = from.getArray(name).toArray()
      if (items.length) to.getArray(name).push(items)
    } else if (t instanceof Y.Map || (t as unknown as { _map: Map<string, unknown> })._map.size) {
      const dm = to.getMap(name)
      from.getMap(name).forEach((v, k) => dm.set(k, v instanceof Y.AbstractType ? (v as unknown as { clone(): unknown }).clone() : v))
    }
  }
}


// --- sealed files ----------------------------------------------------------

/**
 * A sealed file: "NDSF1" | folder id length (1 byte) | folder id |
 * sealBytes(header length (4 bytes) | {mime, name} JSON | the file), bound to
 * the file's id, so one file's bytes can't stand in for another's.
 */
const FILE_MAGIC = [0x4e, 0x44, 0x53, 0x46, 0x31] // "NDSF1"
/** the type a sealed file is uploaded with (the real one is inside) */
export const SEALED_FILE_MIME = 'application/x-nodaro-sealed'
const fileContext = (id: string) => `nodaro-file:${id}`

export async function sealFile(key: CryptoKey, keyFolder: string, id: string, bytes: Uint8Array, mime: string, name: string): Promise<Uint8Array> {
  const folder = enc.encode(keyFolder)
  if (folder.length > 255) throw new Error('folder id too long')
  const header = enc.encode(JSON.stringify({ mime, name }))
  const payload = new Uint8Array(4 + header.length + bytes.length)
  new DataView(payload.buffer).setUint32(0, header.length)
  payload.set(header, 4)
  payload.set(bytes, 4 + header.length)
  const ct = await sealBytes(key, payload, fileContext(id))
  payload.fill(0)
  const out = new Uint8Array(FILE_MAGIC.length + 1 + folder.length + ct.length)
  out.set(FILE_MAGIC)
  out[FILE_MAGIC.length] = folder.length
  out.set(folder, FILE_MAGIC.length + 1)
  out.set(ct, FILE_MAGIC.length + 1 + folder.length)
  return out
}

/** The folder whose key a file is sealed under, or null (a readable file). Enough to pass the first 261 bytes. */
export function sealedFileFolder(bytes: Uint8Array): string | null {
  if (bytes.length < FILE_MAGIC.length + 1 || FILE_MAGIC.some((b, i) => bytes[i] !== b)) return null
  const n = bytes[FILE_MAGIC.length]
  if (!n || bytes.length < FILE_MAGIC.length + 1 + n) return null
  return new TextDecoder().decode(bytes.subarray(FILE_MAGIC.length + 1, FILE_MAGIC.length + 1 + n))
}
/** how many first bytes `sealedFileFolder` needs at most */
export const SEALED_FILE_HEAD = FILE_MAGIC.length + 1 + 255

/** The file back; null if it isn't a sealed file, or not this one, or not under this key. */
export async function openFile(key: CryptoKey, id: string, bytes: Uint8Array): Promise<{ bytes: Uint8Array; mime: string; name: string } | null> {
  const folder = sealedFileFolder(bytes)
  if (folder == null) return null
  const start = FILE_MAGIC.length + 1 + enc.encode(folder).length
  const payload = await openBytes(key, bytes.subarray(start), fileContext(id))
  if (!payload || payload.length < 4) return null
  const n = new DataView(payload.buffer, payload.byteOffset).getUint32(0)
  if (payload.length < 4 + n) return null
  try {
    const { mime, name } = JSON.parse(new TextDecoder().decode(payload.subarray(4, 4 + n))) as { mime?: unknown; name?: unknown }
    return { bytes: payload.slice(4 + n), mime: typeof mime === 'string' ? mime : 'application/octet-stream', name: typeof name === 'string' ? name : '' }
  } catch {
    return null
  }
}

/** JSON kept in an attribute, or null if it isn't there or is broken. */
const jsonAttr = (el: Y.XmlElement, name: string): unknown => {
  const v = el.getAttribute(name) as unknown
  if (typeof v !== 'string' || !v) return null
  try {
    return JSON.parse(v)
  } catch {
    return null
  }
}

/** In a list of objects kept as JSON in an attribute: pass every file id under `keys` (one id, or a list of them) through `swap`. */
function swapInList(el: Y.XmlElement, attr: string, keys: string[], swap: (id: string) => string) {
  const list = jsonAttr(el, attr)
  if (!Array.isArray(list)) return
  let changed = false
  const one = (v: unknown) => {
    if (typeof v !== 'string' || !v) return v
    const to = swap(v)
    if (to !== v) changed = true
    return to
  }
  for (const o of list as (Record<string, unknown> | null)[]) {
    if (!o || typeof o !== 'object') continue
    for (const k of keys) if (k in o) o[k] = Array.isArray(o[k]) ? (o[k] as unknown[]).map(one) : one(o[k])
  }
  if (changed) el.setAttribute(attr, JSON.stringify(list))
}

/**
 * Where each kind of block names its files: attributes holding an id, and
 * lists kept as JSON in an attribute. Any block not here: `attachmentId`.
 * A new block with files of its own goes here, or they stay readable in an
 * encrypted folder.
 */
const BLOCK_FILES: Record<string, { attrs: string[]; lists?: Record<string, string[]> }> = {
  model3d: { attrs: ['attachmentId', 'png', 'glb'], lists: { versions: ['glb', 'png'] } },
  flashcards: { attrs: [], lists: { cards: ['frontImgs', 'backImgs'] } },
}

/** Pass every file id a block names through `swap`, writing back the ones it changes. */
function swapBlockFiles(el: Y.XmlElement, swap: (id: string) => string) {
  const { attrs, lists } = BLOCK_FILES[el.nodeName] ?? { attrs: ['attachmentId'] }
  for (const a of attrs) {
    const v = el.getAttribute(a) as unknown
    if (typeof v !== 'string' || !v) continue
    const to = swap(v)
    if (to !== v) el.setAttribute(a, to)
  }
  for (const [attr, keys] of Object.entries(lists ?? {})) swapInList(el, attr, keys, swap)
}

/** The attachment ids a note points at (pictures, recordings, files, 3D models' files, flash cards' pictures, every version of its scene, its books' covers). */
export function noteFileIds(doc: Y.Doc): string[] {
  const ids = new Set<string>()
  walkElements(doc.getXmlFragment(CONTENT_FIELD), (el) => swapBlockFiles(el, (id) => (ids.add(id), id)))
  for (const id of [...sceneFiles(doc), ...bookCovers(doc)]) ids.add(id)
  return [...ids]
}

function walkElements(node: Y.XmlFragment | Y.XmlElement, fn: (el: Y.XmlElement) => void) {
  for (const child of node.toArray()) {
    if (child instanceof Y.XmlElement) {
      fn(child)
      walkElements(child, fn)
    }
  }
}

/**
 * Point a note at other copies of its files (old id → new id): every place
 * naming them, and what's kept with them (a transcript, word times, speakers…
 * keyed "…att:<id>"). Several at once, so a big deck is written once and not
 * once per picture.
 */
export function replaceFileIds(doc: Y.Doc, swaps: ReadonlyMap<string, string>, origin?: unknown) {
  if (!swaps.size) return
  doc.transact(() => {
    walkElements(doc.getXmlFragment(CONTENT_FIELD), (el) => {
      swapBlockFiles(el, (id) => swaps.get(id) ?? id)
      if (el.nodeName !== 'flashcards') return
      // the file a question was made from
      const questions = readQuestions(el.getAttribute('quiz'))
      if (questions.some((q) => q.src?.file && swaps.has(q.src.file))) el.setAttribute('quiz', writeQuestions(questions.map((q) => (q.src?.file ? { ...q, src: { ...q.src, file: swaps.get(q.src.file) ?? q.src.file } } : q))))
      // the file a card was made from (not one of the deck's own: noteFileIds leaves it out)
      const cards = readCards(el.getAttribute('cards') as unknown)
      if (!cards.some((c) => c.src?.file && swaps.has(c.src.file))) return
      el.setAttribute('cards', writeCards(cards.map((c) => (c.src?.file ? { ...c, src: { ...c.src, file: swaps.get(c.src.file) ?? c.src.file } } : c))))
    })
    swapSceneFiles(doc, (id) => swaps.get(id) ?? id)
    swapBookFiles(doc, (id) => swaps.get(id) ?? id)
    if (!doc.share.has(TRANSCRIPTS_FIELD)) return
    const t = doc.getMap<unknown>(TRANSCRIPTS_FIELD)
    for (const k of [...t.keys()]) {
      const at = k.lastIndexOf('att:')
      const to = at < 0 ? undefined : swaps.get(k.slice(at + 4))
      if (!to) continue
      const nk = k.slice(0, at + 4) + to
      if (!t.has(nk)) t.set(nk, t.get(k))
      t.delete(k)
    }
  }, origin)
}

/** Point a note at another copy of one file. */
export const replaceFileId = (doc: Y.Doc, from: string, to: string, origin?: unknown) => replaceFileIds(doc, new Map([[from, to]]), origin)
