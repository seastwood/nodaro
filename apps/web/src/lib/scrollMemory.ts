/**
 * Where each note was scrolled to, so switching between notes doesn't lose your place. Kept on this
 * device (it's about this screen's size), across restarts of the app; the most recent 300 notes.
 */
const KEY = 'nodaro.scroll'
const MAX = 300

/**
 * How far down a note was: the line at the top of the screen, and how far that is from the top of the note's box (px).
 * Not only `y`, how far it was scrolled: that's another place once a picture above has another size, and with the
 * keyboard up a note scrolls further than without it.
 */
export interface Place {
  y: number
  /** which of the note's lines (holdPlace.ts, staying()) */
  line?: number
  off?: number
  /** that line's text, in short: finds it again when lines were added above. Only kept in memory, as a note can be encrypted. */
  mark?: number
}

let places: Map<string, Place> | null = null
function load(): Map<string, Place> {
  if (places) return places
  places = new Map()
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '[]') as [string, number, number?, number?][]
    if (Array.isArray(raw))
      for (const [id, y, line, off] of raw)
        if (typeof id === 'string' && Number.isFinite(y)) places.set(id, Number.isInteger(line) && Number.isFinite(off) ? { y, line, off } : { y })
  } catch {
    /* nothing remembered */
  }
  return places
}

let saveTimer: ReturnType<typeof setTimeout> | null = null
function persist() {
  if (saveTimer) return
  saveTimer = setTimeout(() => {
    saveTimer = null
    try {
      localStorage.setItem(KEY, JSON.stringify([...load()].slice(-MAX).map(([id, p]) => (p.line === undefined ? [id, p.y] : [id, p.y, p.line, p.off]))))
    } catch {
      /* storage full or off: remembered until the app closes */
    }
  }, 500)
}

/** How far down this note was; null: at the top, or never opened. */
export const scrollPlace = (noteId: string): Place | null => load().get(noteId) ?? null

/** Remember how far down this note is (the most recent last, so the oldest are dropped first). */
export function rememberScroll(noteId: string, place: Place | null) {
  const m = load()
  m.delete(noteId)
  if (place && place.y > 0) m.set(noteId, { ...place, y: Math.round(place.y) })
  persist()
}
