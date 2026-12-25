import { SEALED_FILE_HEAD, SEALED_FILE_MIME, newId, openFile, sealFile, sealedFileFolder } from '@nodaro/core'
import { metaDb } from './db'
import { folderKey, folderKeys } from './folderKeys'
import { apiUrl, authHeaders, isSyncConfigured } from './settings'
import { safeLocalGet, safeLocalSet } from './store'
import { showToast } from './toast'

/**
 * Attachments (images, audio, files) are stored in IndexedDB first so they
 * work offline, then uploaded to the server in the background. Other devices
 * download them on demand and cache them locally.
 *
 * In an encrypted folder they're sealed files (see sealed.ts in core): kept
 * and uploaded sealed, opened in memory only while the folder is unlocked.
 * sealFiles.ts seals the ones a note there points at.
 */

const urlCache = new Map<string, string>()
/** shown files that were sealed: which folder's key opened them (their URLs go when it locks) */
const openedUnder = new Map<string, string>()

type BlobRec = { id: string; blob: Blob; name: string; uploaded: boolean; created?: number; pending?: boolean }
/** `created` of a copy made for a note that moves: never held back from uploading (see `setUploadHold`) */
const COPY = 0

export async function addAttachment(file: Blob, name = ''): Promise<string> {
  const id = newId()
  const db = await metaDb()
  await db.put('blobs', { id, blob: file, name, uploaded: false, created: Date.now() })
  void flushUploads()
  return id
}

/** A file for an encrypted folder: sealed before it's kept or uploaded. */
export async function addSealedAttachment(file: Blob, name: string, folder: string, key: CryptoKey): Promise<string> {
  const id = newId()
  const sealed = await sealFile(key, folder, id, new Uint8Array(await file.arrayBuffer()), file.type || 'application/octet-stream', name)
  const db = await metaDb()
  await db.put('blobs', { id, blob: new Blob([sealed as Uint8Array<ArrayBuffer>], { type: SEALED_FILE_MIME }), name: '', uploaded: false, created: Date.now() })
  void flushUploads()
  return id
}

/**
 * Whether new readable files should wait before going up: while an encrypted
 * note is open, a file just added is most likely for it, and gets sealed
 * first (sync.ts says).
 */
let holdPlain: () => boolean = () => false
export const setUploadHold = (fn: () => boolean) => (holdPlain = fn)
const HOLD_MS = 10_000
let holdTimer: ReturnType<typeof setTimeout> | null = null

/** The biggest file the server takes (it says so in /api/health; 200 MB unless it was set up otherwise). */
const MAX_KEY = 'nodaro:maxUpload'
export const setMaxUpload = (bytes: number | undefined) => {
  if (bytes) safeLocalSet(MAX_KEY, bytes)
}

/** The files that can be added; the ones too big for the server (videos, mostly) are left out, with a message. */
export function fitsUpload(files: File[]): File[] {
  if (!isSyncConfigured()) return files
  // (a little room: a file in an encrypted folder grows as it's sealed)
  const max = safeLocalGet<number>(MAX_KEY, 200 * 1024 * 1024) - 64 * 1024
  const ok = files.filter((f) => f.size <= max)
  const big = files.find((f) => f.size > max)
  if (big) {
    const mb = (n: number) => `${Math.round(n / 1024 ** 2)} MB`
    showToast(`${big.name ? `“${big.name}”` : 'That file'} is too big to add (${mb(big.size)}): your server takes files up to ${mb(max)}. A shorter video fits.`)
  }
  return ok
}

/** files the server (or a proxy before it) said are too big: not sent again until the app is opened again */
const refused = new Set<string>()
/** a big file that fails doesn't hold up the ones after it */
const BIG = 20 * 1024 * 1024

let flushing: Promise<void> | null = null
/** asked to upload while a round was already going: another round after it (a file added since) */
let again = false

/** Upload what hasn't been: resolves once everything added before the call is on the server (or it couldn't be). */
export function flushUploads(): Promise<void> {
  if (!isSyncConfigured()) return Promise.resolve()
  if (flushing) {
    again = true
    return flushing
  }
  flushing = (async () => {
    try {
      do {
        again = false
        if (!(await uploadPending())) break
      } while (again)
      await dropReadableCopies()
    } finally {
      flushing = null
    }
  })()
  return flushing
}

/** One round: every file not uploaded yet. false: stopped (offline, or the server said no) – retried on reconnect. */
async function uploadPending(): Promise<boolean> {
  try {
    const db = await metaDb()
    for (const { id } of (await db.getAll('blobs')).filter((r) => !r.uploaded)) {
      // (as it is now: it may have been sealed, and be gone, while the ones before it went up)
      const rec = await db.get('blobs', id)
      if (!rec || rec.uploaded || rec.pending || refused.has(id)) continue
      // sealed, and only kept in case another note uses it: it must not go up readable unless one does
      if (waiting().some((d) => d.id === rec.id)) continue
      const sealed = rec.blob.type === SEALED_FILE_MIME
      if (!sealed && Date.now() - (rec.created ?? 0) < HOLD_MS && holdPlain()) {
        holdTimer ??= setTimeout(() => ((holdTimer = null), void flushUploads()), HOLD_MS)
        continue
      }
      const res = await fetch(apiUrl(`/api/attachments/${rec.id}`), {
        method: 'PUT',
        headers: {
          ...authHeaders(),
          'Content-Type': sealed ? SEALED_FILE_MIME : rec.blob.type || 'application/octet-stream',
          'X-File-Name': sealed ? '' : encodeURIComponent(rec.name),
        },
        body: rec.blob,
      }).catch((e) => {
        // (a file cut off for its size can look like no connection at all)
        if (rec.blob.size < BIG || !navigator.onLine) throw e
        return null
      })
      if (!res) continue
      // too big for the server: it stays on this device, and doesn't hold up the others
      if (res.status === 413) {
        refused.add(rec.id)
        showToast(`${rec.name && !sealed ? `“${rec.name}”` : 'A file'} is too big for your server, so it stays on this device only`)
        continue
      }
      if (!res.ok) return false
      // (sealed meanwhile: its readable record is gone, and stays gone)
      if (await db.get('blobs', rec.id)) await db.put('blobs', { ...rec, uploaded: true })
    }
    return true
  } catch {
    return false
  }
}

// --- the readable copies of files now sealed -------------------------------

const DROPS_KEY = 'nodaro:dropFiles'
/** `check`: still on this device, until it's known that no other note here uses it (a new value each time a note's file is sealed: a look begun before that doesn't count) */
type Drop = { id: string; replacedBy: string; tries?: number; check?: string }
const drops = (): Drop[] => safeLocalGet<Drop[]>(DROPS_KEY, [])
const waiting = () => drops().filter((d) => d.check)
const sameDrop = (a: Drop, b: Drop) => a.id === b.id && a.replacedBy === b.replacedBy && a.check === b.check
let dropTimer: ReturnType<typeof setTimeout> | null = null

/**
 * Which of these files other notes on this device use (sync.ts says). `used`: by a readable note.
 * `unsure`: by a note that's still to be sealed, or a note couldn't be looked at. Null: can't be told now.
 */
export type FileUse = { used: Set<string>; unsure: Set<string> }
let fileUse: (ids: string[]) => Promise<FileUse | null> = async () => null
export function setFileUse(fn: typeof fileUse) {
  fileUse = fn
  // (the app closed before they were looked for)
  checkDropsSoon()
}

/** a moment after the last file is sealed: one look through the notes for all of a note's files, which then points at the sealed ones */
const CHECK_MS = 2000
const CHECK_AGAIN_MS = 30_000
let checkTimer: ReturnType<typeof setTimeout> | null = null
let checkWait = CHECK_AGAIN_MS
let checking = false

/** Look soon whether the readable files that were sealed can go (also when that may be known now: connected, a folder unlocked). */
export function checkDropsSoon() {
  if (!waiting().length) return
  checkWait = CHECK_AGAIN_MS
  checkIn(CHECK_MS)
}
function checkIn(ms: number) {
  if (checkTimer) clearTimeout(checkTimer)
  checkTimer = setTimeout(() => {
    checkTimer = null
    void checkDrops()
  }, ms)
}

/** The readable files now sealed: deleted here if no other note uses them, else kept as an ordinary file. */
async function checkDrops() {
  // (asked for while it's at it: once more after it)
  if (checking) return checkIn(CHECK_MS)
  const todo = waiting()
  if (!todo.length) return
  checking = true
  try {
    const use = await fileUse(todo.map((d) => d.id))
    if (!use) return
    const db = await metaDb()
    for (const d of todo) {
      if (use.unsure.has(d.id) && !use.used.has(d.id)) continue
      // (sealed once more meanwhile: that one gets its own look)
      if (!drops().some((x) => sameDrop(x, d))) continue
      const used = use.used.has(d.id)
      if (!used) {
        await db.delete('blobs', d.id)
        forgetUrl(d.id)
      }
      safeLocalSet(DROPS_KEY, drops().flatMap((x) => (!sameDrop(x, d) ? [x] : used ? [] : [{ id: d.id, replacedBy: d.replacedBy }])))
    }
    // the kept ones go up, the others go from the server
    void flushUploads()
  } catch (e) {
    console.warn('Couldn’t look for notes using a file that was encrypted', e)
  } finally {
    checking = false
    if (waiting().length && !checkTimer) {
      checkIn(checkWait)
      checkWait = Math.min(checkWait * 2, 600_000)
    }
  }
}

/** Delete from the server the readable copies of files sealed here (once their sealed copies are up). */
async function dropReadableCopies() {
  const todo = drops().filter((d) => !d.check)
  if (!todo.length) return
  const left: Drop[] = []
  for (const d of todo) {
    try {
      const res = await fetch(apiUrl(`/api/attachments/${d.id}?replacedBy=${d.replacedBy}`), { method: 'DELETE', headers: authHeaders() })
      // a readable note still uses it (or the server hasn't stored the note as encrypted yet): later, a few times
      if (res.status === 409 && (d.tries ?? 0) < 5) left.push({ ...d, tries: (d.tries ?? 0) + 1 })
      else if (!res.ok && res.status !== 404 && res.status !== 409) left.push(d)
    } catch {
      left.push(d) // offline
    }
  }
  // (one sealed while this ran)
  const added = drops().filter((d) => d.check || !todo.some((t) => sameDrop(t, d)))
  safeLocalSet(DROPS_KEY, [...left.filter((d) => !added.some((a) => a.id === d.id)), ...added])
  if (left.some((d) => d.tries) && !dropTimer) dropTimer = setTimeout(() => ((dropTimer = null), void flushUploads()), 30_000)
}

// --- reading -------------------------------------------------------------------

/** Not to be had now (offline, the server had a problem), or neither here nor on the server. */
type NoFile = 'later' | 'missing'

/** no more of a download for this long: the connection is gone, whatever the browser says */
const STALLED_MS = 30_000

/** A download, given up when nothing arrives any more (a connection lost while the app slept can hang for good). `null`: the server said no, with `status`. */
export async function download(id: string, onProgress?: (part: number) => void, stalled = STALLED_MS): Promise<{ blob: Blob | null; status: number }> {
  const stop = new AbortController()
  let timer = setTimeout(() => stop.abort(), stalled)
  const alive = () => {
    clearTimeout(timer)
    timer = setTimeout(() => stop.abort(), stalled)
  }
  try {
    const res = await fetch(apiUrl(`/api/attachments/${id}`), { headers: authHeaders(), signal: stop.signal })
    if (!res.ok) return { blob: null, status: res.status }
    const type = res.headers.get('Content-Type') ?? ''
    if (!res.body) return { blob: await res.blob(), status: res.status }
    const total = Number(res.headers.get('Content-Length')) || 0
    const parts: Uint8Array<ArrayBuffer>[] = []
    let got = 0
    const reader = res.body.getReader()
    for (;;) {
      alive()
      const { done, value } = await reader.read()
      if (done) break
      parts.push(value)
      got += value.length
      if (total) onProgress?.(Math.min(1, got / total))
    }
    return { blob: new Blob(parts, { type }), status: res.status }
  } finally {
    clearTimeout(timer)
  }
}

/** The file as kept (sealed or not), from this device or downloaded (and then kept, with `keep`; 'try': if there's room for it). */
async function findRecord(id: string, keep: boolean | 'try', onProgress?: (part: number) => void): Promise<BlobRec | NoFile> {
  const db = await metaDb()
  const rec = await db.get('blobs', id)
  // (a note names it, so it's in use: the app closed just before saying so)
  if (rec?.pending) await releaseCopies([id])
  if (rec) return rec
  if (!isSyncConfigured()) return 'missing'
  try {
    const { blob, status } = await download(id, onProgress)
    if (!blob) return status === 404 ? 'missing' : 'later'
    const got: BlobRec = { id, blob, name: '', uploaded: true }
    if (keep) {
      await db.put('blobs', got).catch((e: unknown) => {
        if (keep !== 'try') throw e
        console.warn('No room to keep the file on this device', e)
      })
    }
    return got
  } catch {
    return 'later' /* offline */
  }
}
async function rawRecord(id: string, keep: boolean): Promise<BlobRec | null> {
  const rec = await findRecord(id, keep)
  return typeof rec === 'string' ? null : rec
}

/** The folder whose key a file is sealed under, or null (a readable file). */
async function sealedFolderOf(blob: Blob): Promise<string | null> {
  if (blob.size < 6) return null
  return sealedFileFolder(new Uint8Array(await blob.slice(0, SEALED_FILE_HEAD).arrayBuffer()))
}

/** A kept file as it really is: opened if sealed (null while its folder is locked). */
async function readable(rec: BlobRec): Promise<{ blob: Blob; name: string; folder: string | null } | null> {
  const folder = await sealedFolderOf(rec.blob)
  if (!folder) return { blob: rec.blob, name: rec.name, folder: null }
  const key = folderKey(folder)
  if (!key) return null
  const f = await openFile(key, rec.id, new Uint8Array(await rec.blob.arrayBuffer()))
  return f ? { blob: new Blob([f.bytes as Uint8Array<ArrayBuffer>], { type: f.mime }), name: f.name, folder } : null
}

/** The attachment's file, from this device or downloaded from the server (null if it's in a locked folder). */
export async function attachmentBlob(id: string): Promise<Blob | null> {
  const rec = await rawRecord(id, false)
  return rec ? ((await readable(rec))?.blob ?? null) : null
}

/** The same, kept on this device from now on if there's room: it's there offline too (a book). */
export async function keptBlob(id: string, onProgress?: (part: number) => void): Promise<Blob | null> {
  const rec = await findRecord(id, 'try', onProgress)
  return typeof rec === 'string' ? null : ((await readable(rec))?.blob ?? null)
}

/** Get a displayable URL for an attachment, fetching and caching it if needed. */
export async function attachmentUrl(id: string): Promise<string | null> {
  const cached = urlCache.get(id)
  if (cached) return cached
  const rec = await rawRecord(id, true)
  const r = rec && (await readable(rec))
  if (!r) return null
  const url = URL.createObjectURL(r.blob)
  urlCache.set(id, url)
  if (r.folder) openedUnder.set(id, r.folder)
  return url
}

function forgetUrl(id: string) {
  const u = urlCache.get(id)
  if (u) URL.revokeObjectURL(u)
  urlCache.delete(id)
  openedUnder.delete(id)
}

// a folder locked: what was opened with its key goes from memory
folderKeys.subscribe(() => {
  const { keys } = folderKeys.get()
  for (const [id, folder] of [...openedUnder]) if (!keys.has(folder)) forgetUrl(id)
  checkDropsSoon()
})

// --- sealing and opening files ----------------------------------------------

/** The sealed copy a deleted readable file was replaced by (here or on another device), if any. undefined: can't be asked now. */
async function replacedBy(id: string): Promise<string | null | undefined> {
  // (sealed here, and the server doesn't know yet, or there's none)
  const here = drops().find((d) => d.id === id)
  if (here) return here.replacedBy
  if (!isSyncConfigured()) return null
  try {
    const res = await fetch(apiUrl(`/api/attachments/${id}/replaced`), { headers: authHeaders() })
    if (!res.ok) return res.status === 404 ? null : undefined
    return ((await res.json()) as { replacedBy: string | null }).replacedBy ?? null
  } catch {
    return undefined
  }
}

/**
 * The file sealed under a folder's key: its id if it already is, else the id of
 * a new sealed copy (the readable one then goes, see `dropReadable`). Null if it can't be done now (not here and not
 * downloadable, or sealed under another folder that's locked).
 */
export async function sealAttachment(id: string, folder: string, key: CryptoKey): Promise<string | null> {
  const rec = await rawRecord(id, false)
  if (!rec) {
    // sealed on another device already, and the readable copy deleted
    const other = await replacedBy(id)
    const got = other && (await rawRecord(other, true))
    return got && (await sealedFolderOf(got.blob)) === folder ? other : null
  }
  const r = await readable(rec)
  if (!r) return null
  if (r.folder === folder) return id
  // sealed for this folder a moment ago, for another note there
  const before = drops().find((d) => d.id === id)?.replacedBy
  const copy = before && (await (await metaDb()).get('blobs', before))
  if (copy && (await sealedFolderOf(copy.blob)) === folder) {
    dropReadable(id, before)
    return before
  }
  const nid = await keepCopy(r, { folder, key })
  // (A copy sealed under another folder stays: another note there may still use it.)
  if (!r.folder) dropReadable(id, nid)
  forgetUrl(id)
  void flushUploads()
  return nid
}

/**
 * A readable file now sealed as `nid`: gone from here once no other note on this device turns out to
 * use it (a copy of the note shares its files, and this may be the only place that has them), then
 * from the server.
 */
export function dropReadable(id: string, nid: string) {
  safeLocalSet(DROPS_KEY, [...drops().filter((d) => d.id !== id), { id, replacedBy: nid, check: newId() }])
  forgetUrl(id)
  checkDropsSoon()
}

/** Keep a copy of an opened file for a place (sealed under its key; null: readable). Returns its id. */
async function keepCopy(r: { blob: Blob; name: string }, place: { folder: string; key: CryptoKey } | null, pending = false): Promise<string> {
  const id = newId()
  let blob = r.blob
  if (place) {
    const bytes = new Uint8Array(await r.blob.arrayBuffer())
    const sealed = await sealFile(place.key, place.folder, id, bytes, r.blob.type || 'application/octet-stream', r.name)
    bytes.fill(0)
    blob = new Blob([sealed as Uint8Array<ArrayBuffer>], { type: SEALED_FILE_MIME })
  }
  await (await metaDb()).put('blobs', { id, blob, name: place ? '' : r.name, uploaded: false, created: COPY, ...(pending ? { pending } : {}) })
  return id
}

/**
 * Why a file has no copy: can't be reached now; not on this device or the
 * server (another device may still have it); under the key of a folder that's
 * locked here; damaged.
 */
export type NoCopy = NoFile | 'locked' | 'broken'
export interface FileCopiesMade {
  /** old id → its new copy's id (none for a file that's as it should be already) */
  copies: Map<string, string>
  /** the copies made now (another may be one that was there already) */
  made: string[]
  failed: Map<string, NoCopy>
  /** the ones copied that were readable (see `dropReadable`) */
  wereReadable: Set<string>
}

/**
 * Copies of files for a place: sealed under a folder's key, or readable
 * (null). The originals stay, and no note is changed: once one points at the
 * copies, `releaseCopies` (they aren't uploaded before that), else
 * `discardCopies`. When a file can't be reached now ('later'), no copies are
 * made at all: try again later.
 */
export async function copyFiles(ids: string[], place: { folder: string; key: CryptoKey } | null): Promise<FileCopiesMade> {
  const out: FileCopiesMade = { copies: new Map(), made: [], failed: new Map(), wereReadable: new Set() }
  // first have them all here
  const from = new Map<string, string>()
  for (const id of ids) {
    let rec = await findRecord(id, true)
    if (rec === 'missing') {
      // sealed on another device meanwhile, and the readable copy deleted
      const other = await replacedBy(id)
      if (other === undefined) rec = 'later'
      else if (other) rec = await findRecord(other, true)
    }
    if (typeof rec === 'string') out.failed.set(id, rec)
    else from.set(id, rec.id)
  }
  if ([...out.failed.values()].includes('later')) return out
  try {
    for (const [id, source] of from) {
      const rec = await findRecord(source, true)
      if (typeof rec === 'string') {
        out.failed.set(id, rec)
        continue
      }
      const sealed = await sealedFolderOf(rec.blob)
      if (sealed === (place?.folder ?? null)) {
        if (source !== id) out.copies.set(id, source)
        continue
      }
      const r = await readable(rec)
      if (!r) {
        out.failed.set(id, folderKey(sealed) ? 'broken' : 'locked')
        continue
      }
      const nid = await keepCopy(r, place, true)
      out.copies.set(id, nid)
      out.made.push(nid)
      if (!sealed) out.wereReadable.add(id)
    }
  } catch (e) {
    // (no room left, say)
    await discardCopies(out.made).catch(() => undefined)
    throw e
  }
  return out
}

/** A note points at these copies now: they can go up. */
export async function releaseCopies(ids: string[]) {
  const db = await metaDb()
  for (const id of ids) {
    const rec = await db.get('blobs', id)
    if (rec?.pending) await db.put('blobs', { ...rec, pending: false })
  }
  if (ids.length) void flushUploads()
}

/** Copies made (`made`) that no note was pointed at after all: gone again (they were only here). */
export async function discardCopies(ids: string[]) {
  const db = await metaDb()
  for (const id of ids) await db.delete('blobs', id)
}

/** Whether every copy made for a moved note is on the server (or there's none to send them to). */
export async function copiesUploaded(): Promise<boolean> {
  if (!isSyncConfigured()) return true
  await flushUploads()
  // (a readable one that's sealed since doesn't go up)
  const kept = new Set(waiting().map((d) => d.id))
  return !(await (await metaDb()).getAll('blobs')).some((r) => !r.uploaded && !r.pending && r.created === COPY && !kept.has(r.id))
}

/** Which of these files are kept on this device. */
export async function filesHere(ids: string[]): Promise<string[]> {
  const db = await metaDb()
  const out: string[] = []
  for (const id of ids) if (await db.get('blobs', id)) out.push(id)
  return out
}

/** The encrypted files kept on this device: id → the folder whose key they're under. */
export async function sealedFilesHere(): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  for (const r of await (await metaDb()).getAll('blobs')) {
    const folder = await sealedFolderOf(r.blob)
    if (folder) out.set(r.id, folder)
  }
  return out
}

/**
 * A sealed file made readable again (its note left the encrypted folder): the
 * id of a new readable copy, its own id if it isn't sealed, null if it can't
 * be opened now.
 */
export async function unsealAttachment(id: string): Promise<string | null> {
  const rec = await rawRecord(id, false)
  if (!rec) return null
  const r = await readable(rec)
  if (!r) return null
  if (!r.folder) return id
  return addAttachment(r.blob, r.name)
}
