import crypto from 'node:crypto'
import * as Y from 'yjs'
import { WORKSPACE_DOC, boardCards, completeDue, extractTasks, getContent, itemLabel, listFolders, folderPaths, effectiveFolderId, noteDocName, setBoardColumn, setTaskDone, setTaskDates, setAfter, taskAt, idOf, type BoardCard, type BoardColumn, type Repeat, type TaskItem } from '@nodaro/core'
import type { Store } from './store'
import type { SyncEngine } from './sync'
import { TaskGraph, forgetNote, type StuckKind } from './taskGraph'

/**
 * Tasks across all notes
 * ======================
 *
 * Every checklist item in every note, read from the notes themselves (so the
 * ones the AI wrote – meeting action items, extracted to-dos – are there
 * too, even before a device opened that note). Kept per note until the note
 * changes, so asking again is quick on a big library.
 */

export interface NoteTask extends TaskItem {
  noteId: string
  title: string
  /** the folder path, e.g. ["FRC", "Pit crew"] */
  folder: string[]
  noteUpdatedAt: number
}

export interface NoteCard extends BoardCard {
  noteId: string
  title: string
  folder: string[]
  /** the unfinished to-dos it comes after, by their text ('' for one in a locked note) */
  waits?: string[]
  /** for the timeline: every to-do it comes after, also finished ones (`text` is '' for one in a locked note) */
  after?: { ref: string; text: string; done: boolean }[]
  /** for the flow: how many open to-dos wait for it (however far down, also outside the board), and why that's up to you, if it is */
  holds?: number
  stuck?: StuckKind
  /** for the flow: what it was made from, a to-do or (`note`) a note like a plan; `text` is '' in a locked note */
  from?: { ref: string; text: string; done: boolean; note?: true }
}

/** How many to-dos came from one (or from a note), for its button in the note. */
export interface RelatedCount {
  /** made from it, however far down, and how many of those are finished */
  made: number
  done: number
  /** all that came from the same origin, with itself */
  of: number
}

/** A to-do as the board knows it: its place among its note's checklist items, and its text. */
export interface TaskPlace {
  noteId: string
  i: number
  text: string
}

/** The most finished cards sent for a board, the last edited notes' first: a long-lived folder has thousands. */
const DONE_CARDS = 200

export class Tasks {
  private cache = new Map<string, { at: number; tasks: TaskItem[] }>()

  constructor(
    private store: Store,
    private sync: SyncEngine,
  ) {}

  /** Every task (or only open ones) in the notes `allowed` lets through. */
  list(allowed: (noteId: string) => boolean, opts: { done?: boolean } = {}): NoteTask[] {
    const meta = this.sync.noteMeta()
    const ws = this.sync.getDoc(WORKSPACE_DOC)
    const folders = ws ? listFolders(ws) : []
    const paths = folderPaths(folders)
    const live = new Set(paths.keys())
    // when each note was last saved: re-read only those that changed
    const saved = new Map(
      (this.store.db.prepare("SELECT name, updated_at FROM documents WHERE name LIKE 'note:%'").all() as { name: string; updated_at: number }[]).map((r) => [r.name, r.updated_at]),
    )
    const out: NoteTask[] = []
    for (const m of meta.values()) {
      if (m.trashedAt || m.template || !allowed(m.id)) continue
      const name = noteDocName(m.id)
      // a note being edited right now: its saved copy may be a moment behind
      const at = this.sync.hocuspocus.documents.has(name) ? -1 : (saved.get(name) ?? 0)
      let hit = this.cache.get(m.id)
      if (!hit || hit.at !== at || at === -1) {
        const doc = this.sync.getDoc(name)
        hit = { at, tasks: doc ? extractTasks(doc).filter((t) => t.text) : [] }
        this.cache.set(m.id, hit)
      }
      const f = effectiveFolderId(m, live)
      for (const t of hit.tasks) {
        if (opts.done !== undefined && t.done !== opts.done) continue
        out.push({ ...t, noteId: m.id, title: m.title, folder: f ? (paths.get(f) ?? []) : [], noteUpdatedAt: m.updatedAt })
      }
    }
    return out
  }

  /** Tick or untick one (a repeating one moves to its next date instead). Returns false if the note changed. */
  async setDone(noteId: string, i: number, text: string, done: boolean): Promise<boolean> {
    let ok = false
    await this.sync.change(noteDocName(noteId), (doc) => {
      const t = extractTasks(doc).find((x) => x.i === i)
      if (done && t?.text === text && t.repeat && t.due) {
        // the due date's id: complete it the way the Due view does
        const id = dueIdAt(doc, i)
        if (id && completeDue(doc, id) !== null) return void (ok = true)
      }
      ok = setTaskDone(doc, i, text, done)
    })
    this.cache.delete(noteId)
    return ok
  }

  /**
   * A board's cards (core/board.ts), the last edited note first; `done` counts the finished ones, also those not sent.
   * `visible`: whose text may be told where a card waits for it (it can be outside the board).
   * `links`: with what each comes `after` and holds up, for the timeline and the flow.
   * `related`: only the to-dos related to this one ("noteId:aiId") or made from this note ("noteId"), steps inside an AI's to-do too.
   */
  board(allowed: (noteId: string) => boolean, visible: (noteId: string) => boolean = allowed, links = false, related: string | null = null): { cards: NoteCard[]; done: number } {
    const ws = this.sync.getDoc(WORKSPACE_DOC)
    const paths = folderPaths(ws ? listFolders(ws) : [])
    const live = new Set(paths.keys())
    const cards: NoteCard[] = []
    let done = 0
    let graph: TaskGraph | null = related ? TaskGraph.build(this.sync) : null
    const only = related ? graph!.related(graph!.get(related)?.ref ?? related) : null
    if (only) {
      const [all, notesOf] = [allowed, new Set([...only].map((r) => r.split(':')[0]))]
      allowed = (id) => notesOf.has(id) && all(id)
    }
    const words = (b: { noteId: string; text: string }) => (visible(b.noteId) ? itemLabel(b.text) : '')
    const meta = this.sync.noteMeta()
    const source = (ref: string): NoteCard['from'] => {
      const from = graph!.madeFrom(ref)
      if (!from) return undefined
      const it = graph!.get(from)
      if (it) return { ref: from, text: words(it), done: it.done }
      return { ref: from, text: visible(from) ? meta.get(from)?.title || 'Untitled' : '', done: false, note: true }
    }
    const notes = [...meta.values()].filter((m) => !m.trashedAt && !m.template && allowed(m.id)).sort((a, b) => b.updatedAt - a.updatedAt)
    // (the notes with to-dos, from the list kept per note: only those are read again)
    const withTasks = new Set(this.list(allowed).map((t) => t.noteId))
    for (const m of notes) {
      if (!withTasks.has(m.id)) continue
      const doc = this.sync.getDoc(noteDocName(m.id))
      if (!doc) continue
      const f = effectiveFolderId(m, live)
      const folder = f ? (paths.get(f) ?? []) : []
      for (const c of boardCards(doc, Date.now(), Boolean(only))) {
        if (only && !(c.id && only.has(`${m.id}:${c.id}`))) continue
        const holds = links && c.id ? (graph ??= TaskGraph.build(this.sync)).heldUp(`${m.id}:${c.id}`) : 0
        const stuck = holds ? graph!.needsYou(`${m.id}:${c.id}`) : null
        // (one an AI dropped while others wait for it is always sent)
        if (c.column === 'done' && ++done > DONE_CARDS && !stuck && !only) continue
        const waits = (c.column === 'todo' || (c.go && c.column === 'waiting')) && c.id ? (graph ??= TaskGraph.build(this.sync)).blockers(`${m.id}:${c.id}`).map(words) : []
        const after = links && c.id ? (graph ??= TaskGraph.build(this.sync)).comesAfter(`${m.id}:${c.id}`).map((b) => ({ ref: b.ref, text: words(b), done: b.done })) : []
        const from = links && c.id ? source(`${m.id}:${c.id}`) : undefined
        cards.push({ ...c, noteId: m.id, title: m.title, folder, ...(waits.length ? { waits } : {}), ...(after.length ? { after } : {}), ...(holds ? { holds } : {}), ...(stuck ? { stuck } : {}), ...(from ? { from } : {}) })
      }
    }
    return { cards, done }
  }

  /** For the buttons in a note: how many to-dos were made from each of its to-dos, and from the note itself. Those that aren't related to any aren't in it. */
  related(noteId: string, visible: (noteId: string) => boolean): { items: Record<string, RelatedCount>; note: RelatedCount | null } {
    const graph = TaskGraph.build(this.sync)
    const count = (ref: string): RelatedCount | null => {
      const made = graph.madeOf(ref).filter((it) => visible(it.noteId))
      const origin = graph.originOf(ref)
      if (!made.length && origin === ref) return null
      const all = origin === ref ? made : graph.madeOf(origin).filter((it) => visible(it.noteId))
      return { made: made.length, done: made.filter((it) => it.done).length, of: all.length + (graph.get(origin) ? 1 : 0) }
    }
    const items: Record<string, RelatedCount> = {}
    for (const it of graph.all()) {
      const c = it.noteId === noteId ? count(it.ref) : null
      if (c) items[it.id] = c
    }
    return { items, note: count(noteId) }
  }

  /** Move a card of yours. A repeating one that's done moves to its next date, back in To do. */
  async moveCard(noteId: string, i: number, text: string, column: BoardColumn): Promise<'ok' | 'changed' | 'ai'> {
    let r: 'ok' | 'changed' | 'ai' = 'changed'
    await this.sync.change(noteDocName(noteId), (doc) => {
      const t = extractTasks(doc).find((x) => x.i === i)
      const repeats = column === 'done' && t && !t.done && t.repeat && t.due ? dueIdAt(doc, i) : null
      r = setBoardColumn(doc, i, text, repeats ? 'todo' : column)
      if (r === 'ok' && repeats) completeDue(doc, repeats)
    })
    this.cache.delete(noteId)
    return r
  }

  /** Set or clear when a to-do starts and is due (core/timeline.ts). */
  async setDates(at: TaskPlace, dates: { start?: string | null; due?: string | null }): Promise<'ok' | 'changed' | 'order'> {
    let r: 'ok' | 'changed' | 'order' = 'changed'
    await this.sync.change(noteDocName(at.noteId), (doc) => void (r = setTaskDates(doc, at.i, at.text, dates)))
    this.cache.delete(at.noteId)
    return r
  }

  /** Make a to-do come after another. Both get an id if they have none; neither is handed to AI by it. `readOnly`: the other one's note is, so it can't get one. */
  async linkAfter(at: TaskPlace, on: TaskPlace, readOnly = false): Promise<'ok' | 'changed' | 'loop' | 'readonly'> {
    if (at.noteId === on.noteId && at.i === on.i) return 'loop'
    const now = (p: TaskPlace) => {
      const doc = this.sync.getDoc(noteDocName(p.noteId))
      const el = doc && taskAt(doc, p.i, p.text)
      return el ? { id: (el.getAttribute('aiId') as string | undefined) || null } : null
    }
    const [a, b] = [now(at), now(on)]
    if (!a || !b) return 'changed'
    // (one without an id has no links yet, so it can't be in a loop)
    if (a.id && b.id && TaskGraph.build(this.sync).wouldLoop(`${at.noteId}:${a.id}`, [`${on.noteId}:${b.id}`])) return 'loop'
    if (!b.id && readOnly) return 'readonly'
    let id = b.id
    if (!id) {
      await this.sync.change(noteDocName(on.noteId), (doc) => {
        const el = taskAt(doc, on.i, on.text)
        if (el) id = idOf(el)
      })
      forgetNote(this.sync, on.noteId)
    }
    if (!id) return 'changed'
    return this.changeAfter(at, `${on.noteId}:${id}`, true)
  }

  /** It doesn't come after that one ("noteId:aiId") any more. */
  unlinkAfter = (at: TaskPlace, ref: string) => this.changeAfter(at, ref, false)

  private async changeAfter(at: TaskPlace, ref: string, on: boolean): Promise<'ok' | 'changed'> {
    let r: 'ok' | 'changed' = 'changed'
    await this.sync.change(noteDocName(at.noteId), (doc) => {
      const el = taskAt(doc, at.i, at.text)
      if (!el) return
      if (on) idOf(el)
      setAfter(el, at.noteId, ref, on)
      r = 'ok'
    })
    forgetNote(this.sync, at.noteId)
    return r
  }

  // ---------------------------------------------------------------------------
  // Calendar feed

  /** The secret in the calendar feed's address (made the first time). */
  feedToken(reset = false): string {
    let t = this.store.getSetting<string>('calendarFeedToken')
    if (!t || reset) {
      t = crypto.randomBytes(18).toString('base64url')
      this.store.setSetting('calendarFeedToken', t)
    }
    return t
  }

  /**
   * An iCalendar (.ics) feed of the open to-dos with a due date, as all-day
   * events (or at their time, when they have one) – subscribe to it in Apple Calendar, Google Calendar or Outlook.
   * Locked folders are left out (a calendar app can't unlock them).
   */
  ics(allowed: (noteId: string) => boolean, appUrl: string): string {
    const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/[,;]/g, (c) => `\\${c}`)
    const day = (d: string) => d.replace(/-/g, '')
    const nextDay = (d: string) => {
      const [y, m, dd] = d.split('-').map(Number)
      const n = new Date(Date.UTC(y, m - 1, dd + 1))
      return n.toISOString().slice(0, 10).replace(/-/g, '')
    }
    const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z')
    const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Nodaro//Due dates//EN', 'CALSCALE:GREGORIAN', 'X-WR-CALNAME:Nodaro', 'REFRESH-INTERVAL;VALUE=DURATION:PT1H', 'X-PUBLISHED-TTL:PT1H']
    for (const t of this.list(allowed, { done: false })) {
      if (!t.due) continue
      const uid = crypto.createHash('sha1').update(`${t.noteId}|${t.i}|${t.text}`).digest('hex').slice(0, 24)
      lines.push(
        'BEGIN:VEVENT',
        `UID:${uid}@nodaro`,
        `DTSTAMP:${stamp}`,
        // with a time: at that time (the calendar's own time zone – "floating"), with an alert; else all day
        ...(t.time
          ? [`DTSTART:${day(t.due)}T${t.time.replace(':', '')}00`, 'DURATION:PT30M']
          : [`DTSTART;VALUE=DATE:${day(t.due)}`, `DTEND;VALUE=DATE:${nextDay(t.due)}`]),
        `SUMMARY:${esc(t.text)}`,
        `DESCRIPTION:${esc(`From “${t.title || 'Untitled'}”${t.folder.length ? ` in ${t.folder.join(' › ')}` : ''}\nOpen it in the app: nodaro://open?note=${t.noteId}&find=${encodeURIComponent(findText(t.text))}`)}`,
        // (opening it lands on the item in the note)
        `URL:${appUrl}/#note=${t.noteId}&find=${encodeURIComponent(findText(t.text))}`,
        ...(t.repeat ? [`RRULE:${RRULE[t.repeat]}`] : []),
        'TRANSP:TRANSPARENT',
        ...(t.time ? ['BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${esc(t.text)}`, 'TRIGGER:PT0M', 'END:VALARM'] : []),
        'END:VEVENT',
      )
    }
    lines.push('END:VCALENDAR')
    // lines of at most 75 octets, folded (RFC 5545)
    return lines.map(fold).join('\r\n') + '\r\n'
  }
}

const RRULE: Record<Repeat, string> = {
  daily: 'FREQ=DAILY',
  weekdays: 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR',
  weekly: 'FREQ=WEEKLY',
  biweekly: 'FREQ=WEEKLY;INTERVAL=2',
  monthly: 'FREQ=MONTHLY',
  yearly: 'FREQ=YEARLY',
}

function fold(line: string): string {
  const bytes = Buffer.from(line)
  if (bytes.length <= 75) return line
  const parts: string[] = []
  let cur = ''
  for (const ch of line) {
    if (Buffer.byteLength(cur + ch) > (parts.length ? 74 : 75)) {
      parts.push(cur)
      cur = ''
    }
    cur += ch
  }
  parts.push(cur)
  return parts.join('\r\n ')
}

/** The id of the due date inside checklist item i (counted the way extractTasks counts). */
function dueIdAt(doc: Y.Doc, i: number): string | null {
  const own = (el: Y.XmlElement): string | null => {
    for (const c of el.toArray()) {
      if (!(c instanceof Y.XmlElement) || ['taskList', 'bulletList', 'orderedList'].includes(c.nodeName)) continue
      if (c.nodeName === 'dueDate') return (c.getAttribute('id') as string | undefined) ?? null
      const inner = own(c)
      if (inner) return inner
    }
    return null
  }
  let n = -1
  let hit: Y.XmlElement | null = null
  const walk = (el: Y.XmlElement | Y.XmlFragment) => {
    for (const c of el.toArray()) {
      if (hit || !(c instanceof Y.XmlElement)) continue
      if (c.nodeName === 'taskItem' && ++n === i) return void (hit = c)
      walk(c)
    }
  }
  walk(getContent(doc))
  return hit ? own(hit) : null
}

/** What to look for in a note to land on an item: its first words, without its due date, ▶ links or marks. */
export function findText(text: string): string {
  const plain = text
    .replace(/\s*\[▶[^\]]*\]\(listen:[^)]*\)/g, '')
    .replace(/\s*!\d{4}-\d{2}-\d{2}(?:@\d{1,2}:\d{2})?/g, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[*_`#>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  let out = ''
  for (const w of plain.split(' ')) {
    if (`${out} ${w}`.trim().length > 48) break
    out = `${out} ${w}`.trim()
  }
  return out || plain.slice(0, 48)
}

/** The id of an item's own due date (not one of the items inside it), when it repeats. */
export function repeatingDue(el: Y.XmlElement): string | null {
  for (const c of el.toArray()) {
    if (!(c instanceof Y.XmlElement) || ['taskList', 'bulletList', 'orderedList'].includes(c.nodeName)) continue
    if (c.nodeName === 'dueDate' && c.getAttribute('repeat')) return (c.getAttribute('id') as string | undefined) ?? null
    const inner = repeatingDue(c)
    if (inner) return inner
  }
  return null
}
