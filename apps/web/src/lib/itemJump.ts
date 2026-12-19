import { api } from './api'
import { isSyncConfigured } from './settings'

/**
 * Links to a single to-do
 * =======================
 *
 * A note link can point at one to-do in its note (the link's `item`: the
 * to-do's id, the "note:item" ids the AI tools use). Following it opens the
 * note, scrolls to that to-do and flashes it. A to-do that was moved since
 * (to a Backlog note, put away) keeps its id, so if it isn't in the note the
 * link names, the server says where it is now and that note opens instead.
 *
 * The note opening is the app's (App.tsx, through the editor's onFollowLink);
 * this only remembers which to-do to show once the note's editor is up.
 */

let pending: { noteId: string; aiId: string; moved: boolean } | null = null
/** the open note's editor: shows a to-do in itself, or opens another note */
let opener: { noteId: string; show: (aiId: string) => void; open: (noteId: string) => void } | null = null

/** the note just opened at a to-do (so it doesn't scroll back to where you last were in it) */
let landing: string | null = null

/** The open note's editor says it's there. */
export function setItemOpener(o: NonNullable<typeof opener>) {
  opener = o
}

/** …and that it's gone (unless another note's editor took over already). */
export function clearItemOpener(noteId: string) {
  if (opener?.noteId === noteId) opener = null
  if (landing === noteId) landing = null
}

/** This note is being opened at a to-do: don't put it back where it was scrolled to last time. */
export const arrivingAtItem = (noteId: string) => pending?.noteId === noteId || landing === noteId

/** Open this note at this to-do (`moved`: we already looked it up, so don't again). */
export function openItem(noteId: string, aiId: string, moved = false) {
  if (opener?.noteId === noteId) return opener.show(aiId)
  pending = { noteId, aiId, moved }
  opener?.open(noteId)
}

/** The to-do to show in this note, now that it's open (asked once). */
export function takeItemJump(noteId: string): { aiId: string; moved: boolean } | null {
  if (pending?.noteId !== noteId) return null
  const p = pending
  pending = null
  landing = noteId
  return { aiId: p.aiId, moved: p.moved }
}

/** Where a to-do with this id is now (it may have moved to another note), or null if it's gone or there's no server. */
export async function whereIsItem(aiId: string): Promise<string | null> {
  if (!isSyncConfigured()) return null
  try {
    const r = await api<{ noteId: string | null }>('GET', `/api/items/where?aiId=${encodeURIComponent(aiId)}`)
    return r.noteId
  } catch {
    return null
  }
}
