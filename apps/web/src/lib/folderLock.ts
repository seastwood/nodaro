import { useMemo } from 'react'
import {
  canEncrypt,
  effectiveFolderId,
  folderRules,
  getFolders,
  getNotes,
  newFolderKey,
  readFolder,
  readNote,
  unwrapFolderKey,
  updateFolder,
  wrapFolderKey,
  type FolderData,
  type FolderLock,
  type FolderSeal,
  type NoteData,
} from '@nodaro/core'
import { useStore } from './store'
import { noteDetails, unlockedFolders as unlocked, useWorkspace, workspaceDoc } from './workspace'
import { clearFolderKeys, folderKey, setFolderKey } from './folderKeys'
import { forgetMemoryOnly } from './search'
import { sync } from './sync'
import { copiesUploaded } from './attachments'
import { keyNeeds } from './keyNeeds'
import { apiUrl, isSyncConfigured } from './settings'

/** Why encryption can't be offered here: browsers only give pages their crypto tools over https. */
export const INSECURE = `Encrypting needs a secure connection, and this page is open over plain http. Open Nodaro at its https address (usually https://${typeof location === 'undefined' ? '<your server>' : location.hostname}:8443) or in the iPhone/iPad app to encrypt.`

/**
 * Password-protected folders
 * ==========================
 *
 * A folder can have a password: its notes (and its subfolders') are hidden
 * everywhere – lists, search, tags, Due, "Ask your notes" – until it's
 * unlocked on this device. It locks again when the app has been in the
 * background for a minute, or with "Lock now".
 *
 * On its own this is a privacy lock, not encryption: the password is kept
 * only as a salted hash (synced, so it's the same on every device), but the
 * notes themselves are stored and synced as usual, so your server can still
 * search them and its AI read them when you ask from an unlocked device.
 *
 * A locked folder can also be encrypted (see sealed.ts in core): then
 * unlocking it also unwraps the folder's key, kept in memory until it locks,
 * and its notes are only ever stored and synced encrypted.
 */

const ITERATIONS = 210_000
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('')
const unhex = (s: string): Uint8Array<ArrayBuffer> => new Uint8Array(s.match(/../g)?.map((h) => parseInt(h, 16)) ?? [])

async function derive(password: string, salt: Uint8Array<ArrayBuffer>, iter: number): Promise<string> {
  // only on secure (https) pages does the browser have its own: otherwise ours
  if (!globalThis.crypto?.subtle) {
    const { pbkdf2Sha256 } = await import('./pbkdf2')
    return hex(pbkdf2Sha256(new TextEncoder().encode(password), salt, iter).buffer as ArrayBuffer)
  }
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits'])
  return hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: iter }, key, 256))
}

export async function makeLock(password: string): Promise<FolderLock> {
  const salt = crypto.getRandomValues(new Uint8Array(16))
  return { salt: hex(salt.buffer), hash: await derive(password, salt, ITERATIONS), iter: ITERATIONS }
}

export async function checkPassword(lock: FolderLock, password: string): Promise<boolean> {
  return (await derive(password, unhex(lock.salt), lock.iter)) === lock.hash
}

export const useUnlocked = () => useStore(unlocked, (s) => s.ids)
export const isUnlocked = (folderId: string) => unlocked.get().ids.has(folderId)
export function lockAll() {
  clearFolderKeys()
  forgetMemoryOnly()
  if (unlocked.get().ids.size) unlocked.set({ ids: new Set() })
}
export function lockFolder(folderId: string) {
  if (folderKey(folderId)) {
    setFolderKey(folderId, null)
    forgetMemoryOnly()
  }
  const ids = new Set(unlocked.get().ids)
  ids.delete(folderId)
  unlocked.set({ ids })
}

const folder = (id: string): FolderData | null => {
  const m = getFolders(workspaceDoc).get(id)
  return m ? readFolder(m) : null
}

/** Try a password; true (and unlocked) if it's right. An encrypted folder's key comes with it. */
export async function unlockFolder(folderId: string, password: string): Promise<boolean> {
  const f = folder(folderId)
  if (!f?.lock) return true
  if (!(await checkPassword(f.lock, password))) return false
  if (f.lock.seal) {
    const key = await unwrapFolderKey(f.lock.seal, password)
    if (!key) throw new Error('The password is right, but the folder’s encryption key didn’t open – it may have been changed on another device mid-sync. Try again in a moment.')
    setFolderKey(folderId, key)
  }
  unlocked.set({ ids: new Set([...unlocked.get().ids, folderId]) })
  return true
}

/**
 * Set (or change) a folder's password. An encrypted folder keeps its key,
 * wrapped by the new password; `encrypt`: encrypt a newly locked folder.
 */
export async function setFolderPassword(folderId: string, password: string, opts: { encrypt?: boolean } = {}) {
  const lock: FolderLock = await makeLock(password)
  // (looked at only now: making the lock takes a moment, and a key that arrived meanwhile mustn't be lost)
  const old = folder(folderId)?.lock
  if (old?.seal) {
    const key = folderKey(folderId)
    if (!key) throw new Error('Unlock the folder first.')
    lock.seal = { ...(await wrapFolderKey(key, password)), ...(old.seal.off ? { off: true } : {}) }
  } else if (opts.encrypt) {
    const key = await newFolderKey()
    lock.seal = await wrapFolderKey(key, password)
    setFolderKey(folderId, key)
  }
  updateFolder(workspaceDoc, folderId, { lock })
  unlocked.set({ ids: new Set([...unlocked.get().ids, folderId]) })
}

/**
 * Can a forgotten password be replaced? Only for a folder that's just locked: an encrypted one's key opens
 * with its password alone (also once encrypting is turned off: some notes or files may still need it). And only with a server, as that's who checks the access token.
 */
export function canResetPassword(folderId: string): boolean {
  const lock = folder(folderId)?.lock
  return Boolean(lock && !lock.seal && isSyncConfigured())
}

/**
 * Is this the server's own access token (NODARO_TOKEN)? A device's own key doesn't count: every connected
 * device has one. Throws when the server can't be asked.
 */
async function isServerToken(token: string): Promise<boolean> {
  // (a header can't hold anything else)
  if (!/^[\x20-\x7e]+$/.test(token)) return false
  const res = await fetch(apiUrl('/api/auth/check'), { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' }).catch(() => null)
  if (res?.status === 401) return false
  if (!res?.ok) throw new Error('your server couldn’t be reached to check the access token. Try again once you’re connected.')
  const { caller } = (await res.json()) as { caller?: { kind?: string } }
  return caller?.kind === 'main'
}

/** Set a new password without the old one, for whoever has the server's access token; false if that's not it. */
export async function resetFolderPassword(folderId: string, token: string, password: string): Promise<boolean> {
  if (!(await isServerToken(token.trim()))) return false
  // This device's copy may be behind: writing over a lock that has a key by now would lose the key, and the notes with it
  await sync.workspace.settle()
  if (!sync.online || !sync.workspace.synced) throw new Error('this device isn’t up to date with your server yet. Try again in a moment.')
  // (it may have been encrypted, or its password removed, on another device meanwhile)
  if (!canResetPassword(folderId)) throw new Error('this folder’s password can’t be reset: it’s encrypted (or was), or no longer locked.')
  await setFolderPassword(folderId, password)
  return true
}

/** The folder's notes still encrypted with its key. */
export function sealedNotesIn(folderId: string): number {
  let n = 0
  getNotes(workspaceDoc).forEach((m) => {
    if (readNote(m).sealedMeta?.k === folderId) n++
  })
  return n
}

/**
 * Encrypt a locked folder's notes (it needs the password, to wrap the new
 * key). Its notes are encrypted on this device, one by one, then synced.
 */
export async function encryptFolder(folderId: string, password: string): Promise<boolean> {
  if (!canEncrypt()) throw new Error('Encryption needs a secure connection: open Nodaro over https (or in the app).')
  const f = folder(folderId)
  if (!f?.lock || !(await checkPassword(f.lock, password))) return false
  // encrypted before (and turned off): the same key again, so notes not made readable yet still open
  let key = f.lock.seal ? await unwrapFolderKey(f.lock.seal, password) : null
  let seal: FolderSeal
  if (key && f.lock.seal) {
    seal = { ...f.lock.seal }
    delete seal.off
  } else seal = await wrapFolderKey((key = await newFolderKey()), password)
  setFolderKey(folderId, key)
  updateFolder(workspaceDoc, folderId, { lock: { ...f.lock, seal } })
  unlocked.set({ ids: new Set([...unlocked.get().ids, folderId]) })
  void sync.reconcile()
  return true
}

/**
 * Stop encrypting a folder: its notes are made readable again on this
 * device, with their files. Resolves to how many couldn't be yet (offline, not downloaded) –
 * they're done the next time it's unlocked here with a connection.
 */
export async function stopEncrypting(folderId: string, password: string): Promise<number | false> {
  const f = folder(folderId)
  if (!f?.lock?.seal) return 0
  if (!(await unlockFolder(folderId, password))) return false
  updateFolder(workspaceDoc, folderId, { lock: { ...f.lock, seal: { ...f.lock.seal, off: true } } })
  await sync.reconcile()
  return sealedNotesIn(folderId)
}

/** Files may still need the folder's key, and that can't be settled here: removing it anyway is up to the user. */
export class KeyStillNeeded extends Error {}

/** “A”, “B” and 3 more */
export function named(titles: string[]): string {
  const some = titles.slice(0, 3).map((t) => `“${t || 'Untitled'}”`)
  const more = titles.length - some.length
  return more ? `${some.join(', ')} and ${more} more` : some.length > 1 ? `${some.slice(0, -1).join(', ')} and ${some.at(-1)}` : (some[0] ?? '')
}
export const noteNames = (ids: string[]) => named(ids.map((id) => noteDetails(id)?.title ?? ''))
export const folderNames = (ids: string[]) => named(ids.map((id) => folder(id)?.name ?? ''))

/**
 * Take the password off. An encrypted folder's notes and files are made readable first; while some
 * can't be, it stays locked: its key goes with the password. `anyway`: also when files that can't be
 * found or checked would need it (else that's a KeyStillNeeded).
 */
export async function removeFolderPassword(folderId: string, password: string, opts: { anyway?: boolean } = {}): Promise<boolean> {
  const f = folder(folderId)
  if (f?.lock && !(await checkPassword(f.lock, password))) return false
  if (f?.lock?.seal) {
    const left = await stopEncrypting(folderId, password)
    if (left) throw new Error(`${left} of its notes are still encrypted (not on this device yet, or you’re offline). Try again once you’re connected – they’re made readable as soon as they arrive.`)
    const needs = await keyNeeds(folderId)
    if (needs.waiting.length) throw new Error(`Some files in ${noteNames(needs.waiting)} are still encrypted with this folder’s key and couldn’t be downloaded now. Try again in a moment.`)
    if (!(await copiesUploaded())) throw new Error('The readable copies of its files aren’t all on your server yet. Try again once you’re connected.')
    if (!opts.anyway && (needs.missing.length || needs.locked.length))
      throw new KeyStillNeeded(
        [
          needs.missing.length ? `Some files in ${noteNames(needs.missing)} aren’t on this device or your server. Another of your devices may still have them: open Nodaro there first.` : '',
          needs.locked.length ? `Notes in ${folderNames(needs.locked)} may use files from this folder. Unlock ${needs.locked.length > 1 ? 'those folders' : 'that folder'} first, so they can be checked.` : '',
          'If you remove the password anyway, those files can’t be opened any more.',
        ]
          .filter(Boolean)
          .join(' '),
      )
    // (a note moved in, or back, while that went on)
    if (sealedNotesIn(folderId)) throw new Error('Some of its notes are still encrypted. Try again in a moment.')
  }
  updateFolder(workspaceDoc, folderId, { lock: null })
  lockFolder(folderId)
  return true
}

// lock again after a minute in the background
let hiddenAt = 0
if (typeof document !== 'undefined')
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) hiddenAt = Date.now()
    else if (hiddenAt && Date.now() - hiddenAt > 60_000) lockAll()
  })

/**
 * What's hidden right now: the locked folders (not unlocked here), and the
 * notes inside them; plus the folders left out of search.
 */
export function useFolderAccess() {
  const ws = useWorkspace()
  const ids = useUnlocked()
  return useMemo(() => {
    const rules = folderRules(ws.folders)
    const live = new Set(ws.folders.filter((f) => !f.trashedAt).map((f) => f.id))
    const lockedFolder = (folderId: string | null | undefined) => {
      const by = folderId ? rules.get(folderId)?.lockedBy : null
      return Boolean(by && !ids.has(by))
    }
    const noteFolder = (n: NoteData) => effectiveFolderId(n, live)
    return {
      rules,
      /** this folder is locked (by itself or a folder it's in) and not unlocked here */
      lockedFolder,
      /** the folder whose password opens this one */
      lockOwner: (folderId: string) => rules.get(folderId)?.lockedBy ?? null,
      /** this note is in a locked folder */
      noteHidden: (n: NoteData) => lockedFolder(noteFolder(n)),
      /** left out of search (unless that folder is searched on purpose) */
      noteNoSearch: (n: NoteData) => {
        const f = noteFolder(n)
        return Boolean(f && rules.get(f)?.noSearch)
      },
      /** unlocked folders that have a lock: the server may search these */
      unlockedIds: [...ids],
    }
  }, [ws.folders, ids])
}
