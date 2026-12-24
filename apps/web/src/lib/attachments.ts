import { SEALED_FILE_HEAD, SEALED_FILE_MIME, newId, openFile, sealFile, sealedFileFolder } from '@nodaro/core'
import { metaDb } from './db'
import { folderKey, folderKeys } from './folderKeys'
import { apiUrl, authHeaders, isSyncConfigured } from './settings'
import { safeLocalGet, safeLocalSet } from './store'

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

type BlobRec = { id: string; blob: Blob; name: string; uploaded: boolean; created?: number }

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
    for (const rec of await db.getAll('blobs')) {
      if (rec.uploaded) continue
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
      })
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
type Drop = { id: string; replacedBy: string; tries?: number }
const drops = (): Drop[] => safeLocalGet<Drop[]>(DROPS_KEY, [])
let dropTimer: ReturnType<typeof setTimeout> | null = null

/** Delete from the server the readable copies of files sealed here (once their sealed copies are up). */
async function dropReadableCopies() {
  const todo = drops()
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
  const added = drops().filter((d) => !todo.some((t) => t.id === d.id))
  safeLocalSet(DROPS_KEY, [...left, ...added])
  if (left.some((d) => d.tries) && !dropTimer) dropTimer = setTimeout(() => ((dropTimer = null), void flushUploads()), 30_000)
}

// --- reading -------------------------------------------------------------------

/** The file as kept (sealed or not), from this device or downloaded (and then kept, with `keep`). */
async function rawRecord(id: string, keep: boolean): Promise<BlobRec | null> {
  const db = await metaDb()
  const rec = await db.get('blobs', id)
  if (rec || !isSyncConfigured()) return rec ?? null
  try {
    const res = await fetch(apiUrl(`/api/attachments/${id}`), { headers: authHeaders() })
    if (!res.ok) return null
    const got: BlobRec = { id, blob: await res.blob(), name: '', uploaded: true }
    if (keep) await db.put('blobs', got)
    return got
  } catch {
    return null /* offline */
  }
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
})

// --- sealing and opening files ----------------------------------------------

/** The sealed copy a deleted readable file was replaced by (on another device), if any. */
async function replacedBy(id: string): Promise<string | null> {
  if (!isSyncConfigured()) return null
  try {
    const res = await fetch(apiUrl(`/api/attachments/${id}/replaced`), { headers: authHeaders() })
    return res.ok ? (((await res.json()) as { replacedBy: string | null }).replacedBy ?? null) : null
  } catch {
    return null
  }
}

/**
 * The file sealed under a folder's key: its id if it already is, else the id of
 * a new sealed copy (the readable one is then deleted here, and from the server
 * once the sealed one is up). Null if it can't be done now (not here and not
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
  const nid = newId()
  const bytes = new Uint8Array(await r.blob.arrayBuffer())
  const sealed = await sealFile(key, folder, nid, bytes, r.blob.type || 'application/octet-stream', r.name)
  bytes.fill(0)
  const db = await metaDb()
  await db.put('blobs', { id: nid, blob: new Blob([sealed as Uint8Array<ArrayBuffer>], { type: SEALED_FILE_MIME }), name: '', uploaded: false, created: Date.now() })
  // the readable copy: gone from here now, from the server once the sealed copy is up.
  // (A copy sealed under another folder stays: another note there may still use it.)
  if (!r.folder) {
    await db.delete('blobs', id)
    safeLocalSet(DROPS_KEY, [...drops().filter((d) => d.id !== id), { id, replacedBy: nid }])
  }
  forgetUrl(id)
  void flushUploads()
  return nid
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
