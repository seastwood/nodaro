import { getNotes, noteDocName, noteFileIds, readNote, sealedBy } from '@nodaro/core'
import { flushUploads, sealedFilesHere, type NoCopy } from './attachments'
import { folderKey, folderKeys } from './folderKeys'
import { forgetLeftFile, leftFiles } from './leftFiles'
import { unsealFiles } from './sealFiles'
import { apiUrl, authHeaders, isSyncConfigured } from './settings'
import { sync, syncStatus } from './sync'

/**
 * What still needs an encrypted folder's key
 * ==========================================
 *
 * A folder's lock holds the only copy of its key: once it's gone (the password removed, the folder
 * deleted for good), whatever is still sealed under it can never be opened again. A note takes its
 * files along when it leaves the folder, but some may be left behind: by an app version that didn't,
 * or because a file couldn't be found then. Those are repaired whenever their key is here, and
 * looked for before a key goes.
 */

interface Strays {
  /** encrypted files, by id: the folder whose key they're under */
  files: Map<string, string>
  /** readable notes pointing at them */
  notes: Map<string, string[]>
}

/** Is this a note that's readable, and meant to be? */
const isPlain = (id: string) => sync.modeFor(noteDocName(id)).kind === 'plain'

/** Work on a note, once what's here of it is loaded and in step with the server. Throws when it can't be: what's here may be old. */
async function withNote<T>(id: string, fn: (h: ReturnType<typeof sync.open>['handle']) => Promise<T> | T): Promise<T> {
  const { handle, close } = sync.open(noteDocName(id))
  try {
    await handle.loaded
    await handle.settle()
    if (isSyncConfigured() && !(sync.online && handle.synced)) throw new Error('Not every note is up to date on this device yet. Try again once you’re connected.')
    return await fn(handle)
  } finally {
    close()
  }
}

/** Readable notes that point at encrypted files: the server knows; without one, this device's notes are looked through. */
async function findStrays(): Promise<Strays> {
  // (what's only here goes up first, so the server knows of it)
  await flushUploads()
  const files = await sealedFilesHere()
  let onlyHere = [...files.keys()]
  const notes = new Map<string, string[]>()
  const exists = getNotes(sync.workspace.doc)
  if (isSyncConfigured()) {
    let res: Response
    try {
      res = await fetch(apiUrl('/api/sealed-files'), { headers: authHeaders() })
    } catch {
      throw new Error('Your server can’t be reached to check its files. Try again once you’re connected.')
    }
    if (res.ok) {
      const got = (await res.json()) as { files: Record<string, string>; notes: { note: string; file: string }[] }
      for (const [id, folder] of Object.entries(got.files)) files.set(id, folder)
      for (const { note, file } of got.notes) if (exists.has(note)) notes.set(note, [...(notes.get(note) ?? []), file])
      onlyHere = onlyHere.filter((id) => !(id in got.files))
    }
    // (404: a server from before it could say)
    else if (res.status !== 404) throw new Error(`Your server couldn’t check its files (${res.status}). Try again in a moment.`)
  }
  // files the server doesn't know of: this device's notes are looked through for them
  if (!onlyHere.length) return { files, notes }
  for (const id of [...exists.keys()]) {
    if (!isPlain(id)) continue
    const named = await withNote(id, (h) => noteFileIds(h.doc).filter((f) => onlyHere.includes(f)))
    if (named.length) notes.set(id, [...(notes.get(id) ?? []), ...named])
  }
  return { files, notes }
}

/** Make readable what readable notes still point at sealed, where the key is here. */
async function repair(strays: Strays): Promise<Map<string, Map<string, NoCopy>>> {
  const failed = new Map<string, Map<string, NoCopy>>()
  for (const [id, named] of strays.notes) {
    if (!isPlain(id) || !named.some((f) => folderKey(strays.files.get(f)))) continue
    await withNote(id, async (h) => {
      // (still sealed itself: it takes its files along when it's made readable)
      if (h.mode.kind !== 'plain' || h.retired || sealedBy(h.stored)) return
      failed.set(id, await unsealFiles(h.doc, (f) => Boolean(folderKey(strays.files.get(f)))))
    }).catch(() => undefined) // (not now: the others still are)
  }
  return failed
}

/** one at a time: two at once would make two copies of the same files */
let last: Promise<unknown> = Promise.resolve()
function inTurn<T>(fn: () => Promise<T>): Promise<T> {
  const p = last.then(fn)
  last = p.catch(() => undefined)
  return p
}

export interface KeyNeeds {
  /** notes with files that need the key, and could be made readable (or put under their own folder's key) later */
  waiting: string[]
  /** notes with files that are neither here nor on the server */
  missing: string[]
  /** encrypted folders that are locked here: their notes can't be looked through */
  locked: string[]
}

/**
 * What files still need this folder's key, after repairing what can be. `ignore`: notes that don't
 * matter (they're going too). Throws when the server can't be asked.
 */
export function keyNeeds(folder: string, ignore: (noteId: string) => boolean = () => false): Promise<KeyNeeds> {
  return inTurn(async () => {
    const strays = await findStrays()
    const failed = await repair(strays)
    const waiting = new Set<string>()
    const missing = new Set<string>()
    const locked = new Set<string>()
    const notes = getNotes(sync.workspace.doc)

    for (const [id, named] of strays.notes) {
      if (ignore(id) || !isPlain(id)) continue
      const under = named.filter((f) => strays.files.get(f) === folder)
      if (!under.length) continue
      const still = await withNote(id, (h) => noteFileIds(h.doc).filter((f) => under.includes(f)))
      for (const f of still) {
        const why = failed.get(id)?.get(f)
        // (damaged: the key doesn't open it either)
        if (why === 'missing') missing.add(id)
        else if (why !== 'broken') waiting.add(id)
      }
    }

    // notes in other encrypted folders: opening one puts its files under its own key
    if ([...strays.files.values()].includes(folder))
      for (const [id, m] of [...notes.entries()]) {
        // (or going to be sealed there: just moved in, its folder locked)
        const k = readNote(m).sealedMeta?.k ?? sync.targetFolder(id)
        if (!k || k === folder || ignore(id)) continue
        if (!folderKey(k)) {
          locked.add(k)
          continue
        }
        const still = await withNote(id, async (h) => {
          await h.files?.retry()
          return noteFileIds(h.doc).filter((f) => strays.files.get(f) === folder)
        })
        if (still.length) waiting.add(id)
      }

    // the ones that couldn't be found when their note left the folder
    const ws = sync.workspace.doc
    for (const l of leftFiles(ws)) {
      if (l.folder !== folder) continue
      const m = notes.get(l.note)
      // (deleted, or going too: kept in case that's undone)
      if (!m || ignore(l.note)) continue
      const k = readNote(m).sealedMeta?.k ?? sync.targetFolder(l.note)
      // (in a locked folder: can't be looked at, so it counts)
      if ((k && !folderKey(k)) || (await withNote(l.note, (h) => noteFileIds(h.doc).includes(l.file)))) missing.add(l.note)
      else forgetLeftFile(ws, l)
    }
    return { waiting: [...waiting], missing: [...missing].filter((id) => !waiting.has(id)), locked: [...locked] }
  })
}

/** Repair what can be with the keys here now. */
export const repairFiles = () =>
  inTurn(async () => {
    if (folderKeys.get().keys.size) await repair(await findStrays())
  })

// when a folder is unlocked, or its device comes back online: once its notes are in line
let timer: ReturnType<typeof setTimeout> | null = null
function soon() {
  if (timer) clearTimeout(timer)
  timer = null
  if (!folderKeys.get().keys.size) return
  timer = setTimeout(() => {
    void sync
      .reconcile()
      .then(repairFiles)
      .catch(() => undefined)
  }, 3000)
}
folderKeys.subscribe(soon)
let was = syncStatus.get().state
syncStatus.subscribe(() => {
  const { state } = syncStatus.get()
  if (state === was) return
  was = state
  if (state === 'online') soon()
})
