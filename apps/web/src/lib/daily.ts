import * as Y from 'yjs'
import { dailyFolder, dailyTitle, findDailyNote, folderRules, getContent, getFolders, getNotes, getSealed, isoDate, listFolders, listNotes, noteArchived, noteDocName, openMeta, readNote } from '@nodaro/core'
import { folderKey } from './folderKeys'
import { DayTaken, encryptedFolder, fillNewNote, placeFor, type SealedPlace } from './newItem'
import { isSyncConfigured } from './settings'
import { sync, syncStatus } from './sync'
import { EmptyTemplate, dailyFromTemplate } from './templates'
import { showToast } from './toast'
import { workspaceDoc } from './workspace'

/**
 * "Today": open today's daily note (see core daily.ts), making it the first
 * time. A new one starts as a copy of your template called "Daily note" (or
 * "Daily"), with {{date}} and {{weekday}} filled in, if you have one; else
 * with the day as its heading.
 *
 * It's made like any other new note (newItem.ts): in an encrypted folder its
 * title is sealed from the start, and in a locked one it isn't made. Only its
 * day stays readable: a device where the folder is locked has to know there's
 * a note for that day already.
 */

/** A template called "Daily note" or "Daily" (any case) to use there. One from an encrypted folder is never copied into a readable one. */
async function dailyTemplate(place: SealedPlace): Promise<string | null> {
  const rules = folderRules(listFolders(workspaceDoc))
  for (const n of listNotes(workspaceDoc)) {
    if (!n.template || n.trashedAt || noteArchived(n, rules)) continue
    const sealedIn = n.sealedMeta?.k ?? encryptedFolder(n.folderId)
    const key = folderKey(sealedIn)
    if (sealedIn && (!place || !key)) continue
    const title = n.sealedMeta ? (await openMeta(key!, n.id, n.sealedMeta))?.title : n.title
    if (/^daily( note)?$/i.test(title?.trim() ?? '')) return n.id
  }
  return null
}

const dayHeading = (title: string) => (content: Y.XmlFragment) => {
  const heading = new Y.XmlElement('heading')
  heading.setAttribute('level', 1 as unknown as string)
  heading.insert(0, [new Y.XmlText(title)])
  content.insert(0, [heading, new Y.XmlElement('paragraph')])
}

async function makeDay(date: string): Promise<string> {
  const folderId = dailyFolder(workspaceDoc)
  if (encryptedFolder(folderId) && !folderKey(encryptedFolder(folderId))) throw new Error('Its folder is locked. Unlock it first, then try again.')
  const place = placeFor(folderId)
  const title = dailyTitle(date)
  const template = await dailyTemplate(place)
  if (template) {
    try {
      return await dailyFromTemplate(template, folderId, title, date)
    } catch (e) {
      if (!(e instanceof EmptyTemplate)) throw e
    }
  }
  return fillNewNote({ folderId, title, place, daily: date }, dayHeading(title))
}

const neverWritten = (doc: Y.Doc) => Y.decodeStateVector(Y.encodeStateVector(doc)).size === 0

/**
 * Daily notes made while their encrypted folder was locked used to stay empty. One of those gets what it
 * should have started with once it's opened with the folder unlocked – only if nothing was ever written in it.
 */
export async function fillIfLeftEmpty(id: string, date: string) {
  const m = getNotes(workspaceDoc).get(id)
  const n = m && readNote(m)
  if (!n || !encryptedFolder(n.folderId)) return
  const key = folderKey(encryptedFolder(n.folderId))
  if (!key) return
  // (its details say there's something in it, which may not have arrived here yet)
  if (n.sealedMeta && (await openMeta(key, id, n.sealedMeta))?.title !== '') return
  const { handle, close } = sync.open(noteDocName(id))
  try {
    await handle.loaded
    if (!neverWritten(handle.doc)) return
    await handle.settle(5000)
    // what another device wrote in it may still be on its way
    // (its sealed pieces arrive before they're opened)
    const empty = () => handle.sealed && !getSealed(handle.stored).length && (!isSyncConfigured() || handle.synced) && neverWritten(handle.doc)
    if (!empty()) return
    const write = async (fill: (content: Y.XmlFragment) => void) => {
      if (!empty()) throw new DayTaken('Something was written in it meanwhile.')
      fill(getContent(handle.doc))
      return id
    }
    const title = dailyTitle(date)
    const template = await dailyTemplate(placeFor(n.folderId))
    const plain = () => write(dayHeading(title))
    if (template) await dailyFromTemplate(template, n.folderId, title, date, write).catch((e) => (e instanceof EmptyTemplate ? plain() : Promise.reject(e)))
    else await plain()
  } finally {
    close()
  }
}

/** days being opened: a second tap waits for the first instead of making another note */
const opening = new Map<string, Promise<string>>()

/** The daily note for a day ("YYYY-MM-DD"), any day – past or future – made now if there isn't one yet. Throws when it can't be. */
export function openDay(date: string): Promise<string> {
  let p = opening.get(date)
  if (!p) {
    p = findOrMake(date).finally(() => opening.delete(date))
    opening.set(date, p)
  }
  return p
}

/**
 * The note list as the server has it, before anything is made: the day's note may be there already, or its
 * folder encrypted since. Offline, this device's own list has to do – but not one that never arrived: the
 * note would go in a second, readable "Daily notes" folder.
 */
async function listArrived() {
  if (!isSyncConfigured()) return
  const here = () => Boolean(sync.workspace.provider?.isSynced)
  for (const t = Date.now(); !here() && syncStatus.get().state !== 'offline' && Date.now() - t < 8000; ) await new Promise((r) => setTimeout(r, 100))
  if (!here() && !getFolders(workspaceDoc).size && !getNotes(workspaceDoc).size) throw new Error('Your notes haven’t arrived on this device yet. Try again once it’s connected.')
}

async function findOrMake(date: string): Promise<string> {
  await sync.workspace.loaded // (opened from a widget or shortcut as the app starts)
  const have = findDailyNote(workspaceDoc, date)
  if (have) return have
  await listArrived()
  const arrived = findDailyNote(workspaceDoc, date)
  if (arrived) return arrived
  try {
    return await makeDay(date)
  } catch (e) {
    const other = e instanceof DayTaken && findDailyNote(workspaceDoc, date)
    if (other) return other
    throw e
  }
}

/** Go to a day's daily note; says so when it can't be made (its folder is locked, say). */
export async function showDay(date: string, open: (noteId: string) => void) {
  let id: string
  try {
    id = await openDay(date)
  } catch (e) {
    showToast(`The daily note couldn’t be made. ${(e as Error).message}`)
    return
  }
  open(id)
}

/** Go to today's daily note. */
export const showToday = (open: (noteId: string) => void) => showDay(isoDate(new Date()), open)
