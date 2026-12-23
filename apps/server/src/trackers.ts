import * as Y from 'yjs'
import { WORKSPACE_DOC, getContent, listTrackers, noteDocName, sessions, setText, trackerDone, trackerLinesFor, trackerSets, trackerSummary, type Session, type TrackerData } from '@nodaro/core'
import type { SyncEngine } from './sync'

/**
 * What your trackers say, for an AI
 * =================================
 *
 * A note only holds a block that points at a tracker; what was logged is in the
 * workspace. So a note's text alone never says how much you lifted. This gives:
 *
 * - the last sessions, as lines of the note a tracker is in (noteTrackerLines);
 * - one summary line per tracker that a question is about, also from notes the
 *   search didn't find (trackerSources), as extra sources for Ask.
 *
 * A tracker is only used through a note the asker may read: one that's in no such
 * note (only in a locked or encrypted one, or in none) is left out, and so are
 * deleted ones.
 */

/** Text found outside the notes' own, to be cited as a part of a note. */
export interface ExtraSource {
  noteId: string
  /** shown after the note's title */
  section: string
  text: string
}

/** sessions of a tracker shown in its note's text: the summary has the longer view */
const NOTE_SESSIONS = 5
/** of the 16,000 characters Ask reads in all */
const TRACKER_CHARS = 6000

/** For noteToMarkdown: the last sessions of each tracker in a note (a deleted one: only its name). */
export function noteTrackerLines(sync: SyncEngine): (id: string) => string[] | null {
  const ws = sync.getDoc(WORKSPACE_DOC)
  const lines = trackerLinesFor(ws, NOTE_SESSIONS)
  const deleted = new Set(ws ? listTrackers(ws).filter((t) => t.trashedAt).map((t) => t.id) : [])
  return (id) => (deleted.has(id) ? null : lines(id))
}

const ME = /\b(?:i|i'm|i've|im|my|me|mine|we|our)\b/i
const TRACKED =
  /\b(?:strong(?:er|est)?|strength|weak(?:er|est|ness|nesses)?|work(?:ing|ed)?[ -]?outs?|exercis\w*|lift(?:s|ed|ing)?|gym|fit(?:ter|ness)?|in shape|muscles?|personal (?:best|record)s?|one[- ]rep|1 ?rm|plateau\w*|cardio|habits?|streaks?|trackers?|tracking|tracked|logged)\b/i

/** "How strong am I?", "is my workout working?": about what's logged, whether or not it names a tracker. */
export const asksAboutTracked = (question: string) => {
  const q = question.replace(/’/g, "'")
  return ME.test(q) && TRACKED.test(q)
}

/** the trackers shown in a note, in order */
function trackersIn(doc: Y.Doc): string[] {
  const out: string[] = []
  const walk = (el: Y.XmlElement | Y.XmlFragment) => {
    for (const c of el.toArray()) {
      if (!(c instanceof Y.XmlElement)) continue
      const id = c.nodeName === 'tracker' ? c.getAttribute('trackerId') : null
      if (typeof id === 'string' && id) out.push(id)
      else walk(c)
    }
  }
  walk(getContent(doc))
  return out
}

const stem = (w: string) => w.replace(/(?:ing|es|s)$/, '')
const nameWords = (s: string) => [...new Set((s.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? []).map(stem))]
/** how many of the question's words a tracker's name or category has ("squats" finds "Squat"), and whether it has the whole name */
function nameHits(t: TrackerData, words: string[]): { count: number; whole: boolean } {
  const asked = new Set(words.map(stem))
  const name = nameWords(t.name)
  return { count: nameWords(`${t.name} ${t.category}`).filter((w) => asked.has(w)).length, whole: name.length > 0 && name.every((w) => asked.has(w)) }
}

const isoDay = (ms: number, tz: number) => new Date(ms - tz * 60_000).toISOString().slice(0, 10)

/**
 * The trackers a question is about, summed up, grouped by the note they're in:
 * all of a note asked about; else those it names, all of them when it asks how
 * you're doing, those logged in the time it asks about, and those in the notes found.
 */
export function trackerSources(
  sync: SyncEngine,
  o: {
    /** the notes found, best first (or the ones asked about) */
    noteIds: string[]
    /** only those notes */
    pinned: boolean
    usable: (noteId: string) => boolean
    question: string
    words: string[]
    range: { from: number; to: number } | null
    tz: number
  },
): ExtraSource[] {
  const ws = sync.getDoc(WORKSPACE_DOC)
  const trackers = new Map((ws ? listTrackers(ws) : []).filter((t) => !t.trashedAt).map((t) => [t.id, t]))
  if (!ws || !trackers.size) return []
  const history = new Map<string, Session[]>()
  const historyOf = (id: string) => history.get(id) ?? history.set(id, sessions(trackerSets(ws, id), trackerDone(ws, id))).get(id)!

  // asked about a time: what was logged then
  const from = o.range ? isoDay(o.range.from, o.tz) : ''
  const to = o.range ? isoDay(o.range.to - 1, o.tz) : ''
  const then = (id: string) => (o.range ? historyOf(id).filter((s) => s.day >= from && s.day <= to) : [])

  const hits = new Map([...trackers.values()].map((t) => [t.id, nameHits(t, o.words)]))
  const mostHits = Math.max(0, ...[...hits.values()].map((h) => h.count))
  const general = asksAboutTracked(o.question)
  // the ones named in full or best ("bench press": not every other press)
  const named = (id: string) => hits.get(id)!.whole || (mostHits > 0 && hits.get(id)!.count === mostHits)
  const wanted = new Set([...trackers.keys()].filter((id) => (!o.pinned && (general || named(id))) || then(id).length))

  // which note each is in: those found first, then (for one that's wanted) any other the asker may read
  const home = new Map<string, string>()
  const look = (noteId: string, take: (id: string) => boolean) => {
    const doc = sync.getDoc(noteDocName(noteId))
    if (doc) for (const id of trackersIn(doc)) if (trackers.has(id) && !home.has(id) && take(id)) home.set(id, noteId)
  }
  const found = o.noteIds.filter(o.usable)
  // (a question about a time finds whatever was edited then: only what was logged then counts)
  found.forEach((id, i) => look(id, (t) => wanted.has(t) || o.pinned || (!o.range && i < 5)))
  if (!o.pinned && [...wanted].some((id) => !home.has(id))) {
    const seen = new Set(found)
    for (const m of [...sync.noteMeta().values()].sort((a, b) => b.updatedAt - a.updatedAt)) {
      if (seen.has(m.id) || !o.usable(m.id)) continue
      look(m.id, (t) => wanted.has(t))
      if ([...wanted].every((id) => home.has(id))) break
    }
  }

  // the most to the point first, then the latest logged, while they fit
  const latest = (id: string) => historyOf(id)[0]?.day ?? ''
  const order = [...home.keys()].sort((a, b) => hits.get(b)!.count - hits.get(a)!.count || Number(wanted.has(b)) - Number(wanted.has(a)) || latest(b).localeCompare(latest(a)))
  const byNote = new Map<string, string[]>()
  let used = 0
  let left = 0
  for (const id of order) {
    const t = trackers.get(id)!
    const logged = then(id).map((s) => `${s.day}: ${s.sets.map((x) => setText(x, t.fields)).filter(Boolean).join('; ') || 'done'}`)
    const summary = !o.range || o.pinned || general || named(id) ? trackerSummary(t, historyOf(id)) : `📈 ${t.name || 'Untitled'}`
    const line = logged.length ? `${summary} | logged in the time asked about: ${logged.join(' / ')}`.slice(0, 1500) : summary
    if (used + line.length > TRACKER_CHARS) {
      left++
      continue
    }
    used += line.length
    const note = home.get(id)!
    byNote.set(note, [...(byNote.get(note) ?? []), line])
  }
  const out = [...byNote].map(([noteId, lines]) => ({ noteId, section: 'Trackers', text: lines.join('\n') }))
  if (left && out.length) out[out.length - 1].text += `\n(${left} more tracker${left === 1 ? '' : 's'} not shown here: there wasn't room.)`
  return out
}
