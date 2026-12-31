import { getNotes, readNote, type CardSource } from '@nodaro/core'
import { api } from './api'
import type { Passage } from './books'
import { hideKeyboardIfTyping, keyboardUp } from './keyboard'
import { localNotesWithItem } from './search'
import { isSyncConfigured } from './settings'
import { showToast } from './toast'
import { workspaceDoc } from './workspace'

/**
 * Links to a single to-do
 * =======================
 *
 * A to-do is known by its id, wherever it is. Whatever points at one (a link
 * in a note, the AI queue, the Jobs tab, a notification) names the note it
 * was in then, only as a hint: openItem() first finds out where the to-do is
 * now (it may have been moved to another note, or put away), then opens that
 * note, scrolls to it and flashes it.
 *
 * Who knows where it is: the note itself when it's open, what this device
 * knows of its notes (search.ts), else the server (its itemLinks.ts).
 */

interface Opener {
  noteId: string
  /** is this to-do in it? */
  has: (aiId: string) => boolean
  /** scroll to the to-do and flash it */
  show: (aiId: string) => void
  /** open another note from this one */
  open: (noteId: string, find?: string) => void
  /** open the book in it at this place */
  read?: (passage: Passage) => void
  /** scroll to a file in it and flash it; false when it isn't there (yet) */
  showFile?: (attachmentId: string, exact?: boolean) => boolean
  /** put these blocks at its end; false when nothing in it may change. `show`: scroll there */
  add?: (blocks: object[], show: boolean) => boolean
}

interface Jump {
  noteId: string
  aiId: string
  moved: boolean
  /** when it was asked for: an old one is forgotten */
  at: number
}
let pending: Jump | null = null
/** the open notes' editors (two, side by side), the last opened last */
const openers = new Map<string, Opener>()
/** the note just opened at a to-do (so it doesn't scroll back to where you last were in it) */
let landing: string | null = null
/** the last link followed: one tapped after it wins */
let turn = 0

/** An open note's editor says it's there. */
export function setItemOpener(o: Opener) {
  openers.delete(o.noteId)
  openers.set(o.noteId, o)
}

/** …and that it's gone (unless a new editor for the note took over already). */
export function clearItemOpener(o: Opener) {
  if (openers.get(o.noteId) !== o) return
  openers.delete(o.noteId)
  if (landing === o.noteId) landing = null
}

/** This note is being opened at a to-do: don't put it back where it was scrolled to last time. */
export const arrivingAtItem = (noteId: string) => pending?.noteId === noteId || landing === noteId || fileFor(noteId) !== null

const isLive = (noteId: string) => {
  const m = getNotes(workspaceDoc).get(noteId)
  return Boolean(m && !readNote(m).trashedAt)
}

export interface OpenItemOptions {
  /** the note the link is in: the other opens from there (its own pane, its own way back) */
  from?: string
  /** how to open the note, when it isn't from a note (the AI queue, a notification) */
  open?: (noteId: string) => void
  /** we already looked up where it is */
  moved?: boolean
}

/** Go to this to-do, wherever it is now; `noteId`: the note it was in. */
export async function openItem(noteId: string, aiId: string, o: OpenItemOptions = {}): Promise<void> {
  const mine = ++turn
  // going to look at something: a keyboard that's up goes now, before anything moves
  if (keyboardUp()) hideKeyboardIfTyping()
  let at = noteId
  let sure = Boolean(o.moved)
  if (!sure && !openers.get(noteId)?.has(aiId)) {
    const now = await whereIsItem(aiId, noteId)
    if (mine !== turn) return
    if (now.noteId) {
      at = now.noteId
      sure = now.sure
    } else if (now.binned) return showToast('That to-do is in a deleted note (in the bin)')
    else if (!isLive(noteId)) return showToast('Couldn’t find that to-do: it may have been deleted')
  }
  const there = openers.get(at)
  if (there) {
    o.open?.(at)
    // (a phone shows the note first)
    if (o.open) setTimeout(() => openers.get(at)?.show(aiId), 350)
    else there.show(aiId)
    return
  }
  pending = { noteId: at, aiId, moved: sure, at: Date.now() }
  const open = o.open ?? (o.from ? openers.get(o.from) : undefined)?.open ?? [...openers.values()].at(-1)?.open
  open?.(at)
}

/** Follow a web address into your own Nodaro (appLinks.ts: ownNoteLink) from inside a note; `from`: the note it's in. `openWith`: how to open the note, when it isn't from one. */
export function openNoteAddress(to: { noteId: string; find?: string; item?: string }, from?: string, openWith?: (noteId: string, find?: string) => void): void {
  if (to.item) return void openItem(to.noteId, to.item, { from })
  turn++
  if (keyboardUp()) hideKeyboardIfTyping()
  if (!isLive(to.noteId)) return showToast('Couldn’t find that note: it may have been deleted')
  const open = openWith ?? (from ? openers.get(from) : undefined)?.open ?? [...openers.values()].at(-1)?.open
  open?.(to.noteId, to.find)
}

/**
 * From a result note to the to-do it was written for: results from before they linked to the to-do
 * itself name only the note it was in then (`noteId`, opened when the to-do can't be found).
 */
export async function openResultSource(resultId: string, noteId: string, open: (noteId: string) => void): Promise<void> {
  const mine = ++turn
  const r = await ask({ result: resultId })
  if (mine !== turn) return
  if (r?.noteId && r.aiId) return openItem(r.noteId, r.aiId, { from: resultId, moved: true })
  if (isLive(noteId)) open(noteId)
  else showToast('The note this was written for was deleted')
}

/**
 * Links to a place in a book
 * --------------------------
 *
 * The same links, to a note with a book in it: they also say which book, and where. The note opens
 * (or it's open already), and its book over it, at that place. `openWith`: how to open the note, when
 * the link isn't in one (a source of an answer).
 */
let passage: { noteId: string; to: Passage; at: number } | null = null
export function openPassage(noteId: string, to: Passage, from?: string, openWith?: (noteId: string) => void) {
  turn++
  if (!isLive(noteId)) return showToast('The note with that book was deleted')
  const there = openers.get(noteId)
  if (there?.read) {
    // (a phone shows the note first)
    openWith?.(noteId)
    return there.read(to)
  }
  passage = { noteId, to, at: Date.now() }
  const open = openWith ?? (from ? openers.get(from) : undefined)?.open ?? [...openers.values()].at(-1)?.open
  open?.(noteId)
}
/** The place in its book this note was opened for (until `passageShown`; a note that has to be unlocked first takes a while). */
export const passageFor = (noteId: string): Passage | null => (passage?.noteId === noteId && Date.now() - passage.at < 120_000 ? passage.to : null)
export const passageShown = (to: Passage) => {
  if (passage?.to === to) passage = null
}

/** Open a note at a file in it (a book, from the Books page). `exact`: only that file; else a note's only book will do. */
let fileJump: { noteId: string; file: string; exact: boolean; at: number } | null = null
export function openAtFile(noteId: string, file: string, open: (noteId: string) => void, exact = false) {
  turn++
  const there = openers.has(noteId)
  if (!there) fileJump = { noteId, file, exact, at: Date.now() }
  open(noteId)
  // (a phone shows the note first)
  if (there)
    setTimeout(() => {
      if (openers.get(noteId)?.showFile?.(file, exact) === false) showToast(NO_FILE)
    }, 350)
}

/** Where a flash card was made from: its place in the book, its file, or its words in the note. */
export function openCardSource(src: CardSource, from?: string, openWith?: (noteId: string, find?: string) => void) {
  if (src.book && src.cfi) return openPassage(src.noteId, { book: src.book, cfi: src.cfi }, from, openWith)
  if (!src.file) return openNoteAddress({ noteId: src.noteId, find: src.find }, from, openWith)
  if (!isLive(src.noteId)) return showToast('The note with that file was deleted')
  const open = openWith ?? (from ? openers.get(from) : undefined)?.open ?? [...openers.values()].at(-1)?.open
  if (open) openAtFile(src.noteId, src.file, (id) => open(id), true)
}
/** The file this note was opened at (until `fileShown`). */
export const fileFor = (noteId: string): { file: string; exact: boolean } | null => (fileJump?.noteId === noteId && Date.now() - fileJump.at < 20_000 ? fileJump : null)
export const NO_FILE = 'That file isn’t in this note any more'
export const fileShown = (noteId: string) => {
  if (fileJump?.noteId !== noteId) return
  fileJump = null
  landing = noteId
}

/** The note open beside this one, when there is one. */
export const noteBeside = (noteId: string): string | null => [...openers.keys()].filter((id) => id !== noteId).at(-1) ?? null
/** Put these blocks at the end of an open note; false when it can't be changed. */
export const addToOpenNote = (noteId: string, blocks: object[], show: boolean): boolean => openers.get(noteId)?.add?.(blocks, show) ?? false

/** The to-do to show in this note, now that it's open (asked once). */
export function takeItemJump(noteId: string): Jump | null {
  if (pending?.noteId !== noteId) return null
  const p = pending
  pending = null
  if (Date.now() - p.at > 10_000) return null
  landing = noteId
  return p
}

/** Its editor went before the to-do was shown (a note's editor can be made twice as it opens): for the next one. */
export function returnItemJump(jump: Jump) {
  pending ??= jump
}

interface Where {
  noteId: string | null
  aiId?: string
  binned?: boolean
}

/** The server's answer; null when there's none (offline, slow, no server). */
async function ask(q: Record<string, string>): Promise<Where | null> {
  if (!isSyncConfigured() || !navigator.onLine) return null
  const late = new Promise<null>((r) => setTimeout(() => r(null), 4000))
  return Promise.race([api<Where>('GET', `/api/items/where?${new URLSearchParams(q)}`).catch(() => null), late])
}

/**
 * Where a to-do is now. `hint`: the note it was in. `sure`: the server said so (what this device knows can be
 * behind, so the note looks once more when it turns out not to be there).
 */
export async function whereIsItem(aiId: string, hint: string): Promise<{ noteId: string | null; sure: boolean; binned?: boolean }> {
  const local = (await localNotesWithItem(aiId)).filter(isLive)
  if (local.includes(hint)) return { noteId: hint, sure: false }
  const r = await ask({ aiId, note: hint })
  if (r?.noteId) return { noteId: r.noteId, sure: true }
  return { noteId: local[0] ?? null, sure: false, binned: r?.binned }
}
