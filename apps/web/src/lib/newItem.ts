import type * as Y from 'yjs'
import { ENCRYPTED_TITLE, createNote, deleteNoteForever, encryptedFolderOf, findDailyNote, getContent, listFolders, newId, noteDocName, sealMeta, updateNote, type FileDetails } from '@nodaro/core'
import { addAttachment, addSealedAttachment } from './attachments'
import { folderKey } from './folderKeys'
import { sync } from './sync'

/**
 * Where something added goes
 * ==========================
 *
 * Everything that makes a note out of what's added or imported asks here first. In an encrypted
 * folder nothing about it may reach the server readable, not even for a moment: its files are
 * sealed before they're kept (`attachTo`) and its title is sealed from what's in it (`fillNewNote`).
 * In a locked one there's no key to seal it with, and it would be lost: refused.
 */

/** An encrypted folder, unlocked here, and its key. null: nothing to seal. */
export type SealedPlace = { folder: string; key: CryptoKey } | null

/** The encrypted folder that seals what's in this folder (itself, or one it's in), or null. */
export const encryptedFolder = (folderId: string | null): string | null => encryptedFolderOf({ folderId }, listFolders(sync.workspace.doc))

/** Where a new item in this folder goes. Throws when it's in a locked encrypted folder. */
export function placeFor(folderId: string | null): SealedPlace {
  const folder = encryptedFolder(folderId)
  if (!folder) return null
  const key = folderKey(folder)
  if (!key) throw new Error('This folder is locked. Unlock it first, then add it again.')
  return { folder, key }
}

/** Keep a file for a note there. Returns its attachment id. */
export const attachTo = (place: SealedPlace, file: Blob, name: string): Promise<string> =>
  place ? addSealedAttachment(file, name, place.folder, place.key) : addAttachment(file, name)

/** Another device made that day's note while this one was being made: nothing was made here. */
export class DayTaken extends Error {}

/** A new note with this in it. `file`: the file it's made from; `daily`: the day it's the daily note of. Returns its id. */
export async function fillNewNote(opts: { folderId: string | null; title: string; place: SealedPlace; id?: string; file?: FileDetails | null; daily?: string }, write: (content: Y.XmlFragment) => void): Promise<string> {
  const ws = sync.workspace.doc
  const { place, title, file, daily } = opts
  const id = opts.id ?? newId()
  const sealedMeta = place && (await sealMeta(place.key, place.folder, id, { title, snippet: '', tags: [], links: [], due: [], ...(file ? { file } : {}) }))
  if (daily && findDailyNote(ws, daily)) throw new DayTaken('There’s a note for that day already.')
  ws.transact(() => {
    createNote(ws, { id, folderId: opts.folderId, title: sealedMeta ? ENCRYPTED_TITLE : title })
    if (sealedMeta) updateNote(ws, id, { sealedMeta })
    else if (file) updateNote(ws, id, { file })
    if (daily) updateNote(ws, id, { daily })
  })
  const { handle, close } = sync.open(noteDocName(id))
  try {
    await handle.loaded
    if (handle.mode.kind === 'sealed' && !handle.sealed) {
      // locked meanwhile (even while it was opening): nothing would seal what's written now, and it would be lost
      deleteNoteForever(ws, id)
      throw new Error('This folder was locked before that was in it. Unlock it and add it again.')
    }
    write(getContent(handle.doc))
  } finally {
    close()
  }
  return id
}
