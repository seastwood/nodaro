import { readFieldDefs } from './fields'
import { FIELDS_FIELD, type FieldDef, type FieldValues } from './noteFields'
import * as Y from 'yjs'
import { BOOKS_FIELD } from './bookNote'
import { CANVAS_FIELD } from './canvas'
import { keepMemory } from './decks'
import { readCards, resetCards, writeCards, type CardSource } from './flashcards'
import { newId } from './ids'
import { cleanGrid } from './pixels'
import { readQuestions, readTries, writeQuestions, writeTries } from './quiz'
import { BOOK_INK, CONTENT_FIELD, DRAWINGS_FIELD, TRANSCRIPTS_FIELD, type Stroke } from './schema'
import { transcriptSourceKey } from './render'
import { noteFileIds, replaceFileIds } from './sealed'
import { SCENE_FIELD, SCENE_SECONDS, VIDEO_SHAPES, VIDEO_SIZES, type FolderVideo } from './scene'
import { extractNote, extractTags } from './text'
import { MAX_DAY_NOTE, readFields, readGraph, type TrackerField, type TrackerGraph, type TrackerSet } from './trackers'

/**
 * Packages: a folder to give to someone else (web: lib/packages.ts makes and reads the zip)
 * =========================================================================================
 *
 * A course, a set of recipes, a training plan: a folder with its subfolders and notes in one zip, made
 * into new notes wherever it's imported. It holds plain JSON, never the notes' own Yjs data: that would
 * carry their history along, and couldn't be checked.
 *
 * A package comes from a stranger, so nothing in it is taken as it is. Only the kinds of blocks, marks
 * and settings listed here are read, each value checked; whatever else is in it is left out. Above all it
 * can't give your AI work or orders: to-dos lose everything that hands them to AI, and no note in the folder
 * it becomes is context or a skill (its `fromPackage`: server, mcpContext.ts); #ai-context and #ai-skill
 * written in its notes are made plain text too (`calm`), for when you move one out. Everything gets new ids, so it can't touch what you have.
 *
 * The same check runs when a package is made: what isn't on the list isn't given away either. Your own
 * progress (ticks, when cards are due, quiz results, logged sets, marks in books) only goes along when
 * you say so. A new kind of block or attribute has to be added here to travel in packages.
 */

export const PACKAGE_FILE = 'nodaro-package.json'
export const PACKAGE_VERSION = 1

export interface PackFolder {
  id: string
  /** null: the package's own folder, always the first */
  parent: string | null
  name: string
  kind?: 'binder'
  color?: string
  icon?: string
  ordered?: boolean
  readOnly?: boolean
  words?: { goal?: number }
  book?: { title?: string; author?: string }
  video?: FolderVideo
  fields?: FieldDef[]
}
export interface PackNoteInfo {
  id: string
  folder: string
  title: string
  color?: string
  pinned?: boolean
  words?: { goal?: number }
  /** the file it was made from: shown as that file */
  file?: { name: string; mime: string; size: number }
}
export interface PackTracker {
  id: string
  name: string
  description: string
  category: string
  fields: TrackerField[]
  graph: TrackerGraph
  sets?: Omit<TrackerSet, 'id'>[]
  done?: string[]
  /** day → what was written about it */
  notes?: Record<string, string>
}
export interface PackFile {
  path: string
  name: string
  type: string
}
/** What's in the package's nodaro-package.json. Folders and notes are in the order they're shown. */
export interface PackManifest {
  format: 'nodaro-package'
  version: number
  title: string
  author: string
  description: string
  made: number
  folders: PackFolder[]
  notes: PackNoteInfo[]
  trackers: PackTracker[]
  files: Record<string, PackFile>
}

/** A block (`t`, its attributes `a`, what's in it `c`) or a run of text (`x`: words and their marks). */
export type PackNode = { t: string; a?: Record<string, unknown>; c?: PackNode[] } | { x: [string, Record<string, unknown>?][] }
export interface PackNote {
  content: PackNode[]
  ink?: Record<string, Stroke[]>
  drawings?: Record<string, { height: number }>
  canvas?: Record<string, unknown>
  transcripts?: Record<string, string>
  books?: Record<string, unknown>
  bookmarks?: Record<string, unknown>
  highlights?: Record<string, unknown>
  /** in a folder made into a video: how long the next version is, and whether it's left out (not the versions made so far) */
  scene?: Record<string, unknown>
  /** its values for its folder's fields (noteFields.ts) */
  fields?: FieldValues
}

export const MAX_PACK_NOTES = 5000
const MAX_FOLDERS = 2000
const MAX_TRACKERS = 1000
const MAX_FILES = 20_000
const MAX_NODES = 300_000
const MAX_DEPTH = 60
/** the characters a note's text may have: far more than any book */
const MAX_TEXT = 10_000_000

export class BadPackage extends Error {}

// --- values ---------------------------------------------------------------------

type Obj = Record<string, unknown>
type Check = (v: unknown) => unknown
const isObj = (v: unknown): v is Obj => Boolean(v) && typeof v === 'object' && !Array.isArray(v)
const obj = (v: unknown): Obj => (isObj(v) ? v : {})
const entries = (v: unknown): [string, unknown][] => Object.entries(obj(v))

/** undefined, here and below: left out */
const text =
  (max: number): Check =>
  (v) =>
    typeof v === 'string' ? v.slice(0, max) : undefined
const line = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '')
const num =
  (min: number, max: number): Check =>
  (v) =>
    typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : undefined
const whole =
  (min: number, max: number): Check =>
  (v) =>
    typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max ? v : undefined
const like =
  (re: RegExp): Check =>
  (v) =>
    typeof v === 'string' && re.test(v) ? v : undefined
const yes: Check = (v) => (v === true || v === 'true' ? true : undefined)

const ID = /^[A-Za-z0-9_-]{1,64}$/
const id = like(ID)
const isId = (v: unknown): v is string => typeof v === 'string' && ID.test(v)
/** a colour (or the folders' gradients): nothing that could end a style and start another, or load something */
const color: Check = (v) => (typeof v === 'string' && /^[\w#(),.%\s-]{1,100}$/.test(v) && !/url|expression|image|attr/i.test(v) ? v : undefined)
/** the same addresses links in notes open (and ▶ links into a recording) */
const href: Check = (v) => (typeof v === 'string' && v.length < 4000 && /^(?:(?:https?|mailto|tel|sms|maps|facetime|webcal):|www\.|listen:[a-z0-9]+@\d+$)/i.test(v.trim()) ? v.trim() : undefined)
const day = like(/^\d{4}-\d{2}-\d{2}$/)

const pick = (from: Obj, checks: Record<string, Check>): Obj => {
  const out: Obj = {}
  for (const [k, check] of Object.entries(checks)) {
    const v = Object.hasOwn(from, k) ? check(from[k]) : undefined
    if (v !== undefined) out[k] = v
  }
  return out
}

// --- blocks ---------------------------------------------------------------------

const MARKS: Record<string, Record<string, Check>> = {
  bold: {},
  italic: {},
  strike: {},
  underline: {},
  code: {},
  uncertain: {},
  link: { href },
  highlight: { color },
  textStyle: { color },
}

const textBlock = { indent: whole(0, 8) }
const cell = {
  colspan: whole(1, 100),
  rowspan: whole(1, 1000),
  colwidth: ((v) => (Array.isArray(v) && v.length <= 100 && v.every((n) => n === null || (typeof n === 'number' && n >= 0 && n < 10_000)) ? v : undefined)) as Check,
  align: like(/^(left|center|right)$/),
}
const name = text(300)

/** Every kind of block a package can hold, and its attributes. (Flash cards, trackers, links to notes: see `cleanBlock`.) */
const BLOCKS: Record<string, Record<string, Check>> = {
  paragraph: textBlock,
  heading: { ...textBlock, level: whole(1, 6) },
  blockquote: {},
  bulletList: {},
  orderedList: { start: whole(0, 1_000_000), type: like(/^[1aAiI]$/) },
  listItem: {},
  taskList: { kind: like(/^[a-z]{1,20}$/) },
  // (its id, so links to it work; nothing else of AI_ATTRS: no status, no orders)
  taskItem: { checked: yes, aiId: id, start: day },
  codeBlock: { language: like(/^[\w+#.-]{1,40}$/) },
  horizontalRule: {},
  hardBreak: {},
  table: {},
  tableRow: {},
  tableCell: cell,
  tableHeader: cell,
  drawing: { drawingId: id },
  image: { attachmentId: id, alt: text(2000), width: (v) => num(1, 10_000)(v) ?? like(/^\d{1,5}(\.\d+)?(px|%)?$/)(v), drawingId: id },
  audio: { attachmentId: id, name, startedAt: num(0, 1e14), endedAt: num(0, 1e14) },
  file: { attachmentId: id, name, mime: like(/^[\w.+-]+\/[\w.+-]+$/), size: num(0, 1e13), original: yes, play: yes },
  // (as it is now: not its older versions, nor what was asked of the AI)
  model3d: { modelId: id, title: name, script: text(200_000), glb: id, png: id },
  picture: { pictureId: id, asked: text(4000), shape: like(/^[a-z]{1,20}$/) },
  flashcards: { deckId: id, title: name },
  tracker: { trackerId: id, name },
  video: { src: (v) => (typeof v === 'string' && v.length < 4000 && /^https?:\/\//i.test(v) ? v : undefined), title: name },
  dueDate: { date: day, id, repeat: (v) => plain(v, 2), time: like(/^\d{2}:\d{2}$/) },
  noteLink: { noteId: id, title: name, label: name, find: text(500), item: id, auto: (v) => (typeof v === 'boolean' ? v : undefined), book: text(100), place: text(1000) },
}
/** the ones that are only ever one of a kind: a copy gets an id of its own */
const OWN_ID: Record<string, string> = { model3d: 'modelId', picture: 'pictureId', flashcards: 'deckId', dueDate: 'id' }

/** Words, numbers and lists of them, `depth` deep. */
function plain(v: unknown, depth: number): unknown {
  if (typeof v === 'string') return v.slice(0, 10_000)
  if (typeof v === 'boolean' || v === null || (typeof v === 'number' && Number.isFinite(v))) return v
  if (depth <= 0) return undefined
  if (Array.isArray(v)) return v.slice(0, 1000).map((x) => plain(x, depth - 1)).filter((x) => x !== undefined)
  if (!isObj(v)) return undefined
  const out: Obj = {}
  for (const [k, x] of Object.entries(v).slice(0, 100)) {
    const c = plain(x, depth - 1)
    if (c !== undefined && /^[\w-]{1,64}$/.test(k) && k !== '__proto__') out[k] = c
  }
  return out
}

export interface Rules {
  /** your progress goes along */
  progress: boolean
  /** a note's or tracker's id where this is going; null: not in the package */
  note: (id: string) => string | null
  tracker: (id: string) => string | null
  /** importing: what's one of a kind gets a new id */
  fresh: boolean
  /** …made from this (the note's id here) and the id in the package, so an update finds the same deck again (packUpdate.ts) */
  seed?: string
}

interface Seen {
  nodes: number
  text: number
  drawings: Set<string>
  /** how many of each one-of-a-kind there were, by its id in the package */
  own: Map<string, number>
}

/** A short code that stands for a text: the same each time, and different for another text. */
export function codeOf(s: string): string {
  const half = (seed: number) => {
    let a = 0xdeadbeef ^ seed
    let b = 0x41c6ce57 ^ seed
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i)
      a = Math.imul(a ^ c, 2654435761)
      b = Math.imul(b ^ c, 1597334677)
    }
    a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909)
    b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909)
    return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36).padStart(11, '0')
  }
  return half(0) + half(7919)
}

const wordsOf = (s: string): PackNode => ({ x: [[s]] })

function cleanBlock(t: string, raw: Obj, r: Rules, seen: Seen): PackNode | null {
  const checks = Object.hasOwn(BLOCKS, t) ? BLOCKS[t] : null
  if (!checks) return null
  const a = pick(raw, checks)
  if (t === 'taskItem') a.checked = r.progress && a.checked === true
  if (t === 'noteLink') {
    const to = isId(a.noteId) ? r.note(a.noteId) : null
    // a link to a note that isn't in the package: its words stay
    if (!to) return wordsOf(String(a.label || a.title || ''))
    a.noteId = to
  }
  if (t === 'tracker') {
    const to = isId(a.trackerId) ? r.tracker(a.trackerId) : null
    if (!to) return a.name ? { t: 'paragraph', c: [wordsOf(String(a.name))] } : null
    a.trackerId = to
  }
  if (t === 'video' && !a.src) return null
  if (t === 'flashcards') {
    const src = <T extends { src?: CardSource }>({ src: s, ...rest }: T): T => {
      const to = s && r.note(s.noteId)
      return (to ? { ...rest, src: { ...s, noteId: to } } : rest) as T
    }
    const cards = readCards(raw.cards)
    a.cards = writeCards((r.progress ? cards : resetCards(cards)).map(src))
    if (raw.words) a.words = '1'
    if (typeof raw.quiz === 'string') {
      a.quiz = writeQuestions(readQuestions(raw.quiz).map(src))
      if (r.progress && raw.tries) a.tries = writeTries(readTries(raw.tries))
    }
  }
  if (r.fresh && OWN_ID[t]) {
    const was = `${t}:${a[OWN_ID[t]] ?? ''}`
    const nth = seen.own.get(was) ?? 0
    seen.own.set(was, nth + 1)
    a[OWN_ID[t]] = r.seed ? `p${codeOf(`${r.seed}:${was}:${nth}`)}` : newId()
  }
  for (const k of ['drawingId']) if (isId(a[k])) seen.drawings.add(a[k] as string)
  return { t, ...(Object.keys(a).length ? { a } : {}) }
}

function cleanNodes(raw: unknown, r: Rules, seen: Seen, depth = 0): PackNode[] {
  if (!Array.isArray(raw)) return []
  if (depth > MAX_DEPTH) throw new BadPackage('A note in this package is nested too deep to read.')
  const out: PackNode[] = []
  const add = (n: PackNode) => {
    const last = out.at(-1)
    if ('x' in n && last && 'x' in last) last.x.push(...n.x)
    else out.push(n)
  }
  for (const n of raw) {
    if (!isObj(n)) continue
    if (++seen.nodes > MAX_NODES) throw new BadPackage('A note in this package is too long to read.')
    if (Array.isArray(n.x)) {
      const x: [string, Obj?][] = []
      for (const run of n.x) {
        if (!Array.isArray(run) || typeof run[0] !== 'string' || !run[0]) continue
        if (++seen.nodes > MAX_NODES || (seen.text += run[0].length) > MAX_TEXT) throw new BadPackage('A note in this package is too long to read.')
        const marks: Obj = {}
        for (const [k, v] of entries(run[1])) {
          // (a mark that overlaps another of its kind has a hash after its name)
          const kind = k.split('--')[0]
          if (!Object.hasOwn(MARKS, kind) || !/^[A-Za-z]+(--[\w+/=-]{1,40})?$/.test(k)) continue
          const attrs = pick(obj(v), MARKS[kind])
          if (Object.keys(MARKS[kind]).length && !Object.keys(attrs).length && kind !== 'highlight') continue
          marks[k] = attrs
        }
        x.push(Object.keys(marks).length ? [run[0], marks] : [run[0]])
      }
      if (x.length) add({ x })
      continue
    }
    if (typeof n.t !== 'string') continue
    const b = cleanBlock(n.t, obj(n.a), r, seen)
    if (!b) continue
    if ('t' in b && !b.c) {
      const c = cleanNodes(n.c, r, seen, depth + 1)
      if (c.length) b.c = c
    }
    if ('x' in b && !b.x[0][0]) continue
    add(b)
  }
  return out
}

// --- ink and the rest ---------------------------------------------------------------

const points = (v: unknown, lo: number, hi: number): number[] | undefined => (Array.isArray(v) && v.length <= 600_000 && v.every((n) => typeof n === 'number' && n >= lo && n <= hi) ? v : undefined)

function cleanStroke(v: unknown): Stroke | null {
  const o = obj(v)
  const pts = points(o.pts, -1e6, 1e6)
  if (!pts || !isId(o.id)) return null
  const s = pick(o, {
    id,
    tool: like(/^(pen|marker|highlighter|pencil|pixel)$/),
    color: like(/^#[0-9a-fA-F]{3,8}$|^[a-z]{1,30}$/),
    size: num(0.01, 2000),
    t: num(0, 1e14),
    pr: num(0, 10),
    smooth: yes,
    tilt: (x) => points(x, -360, 360),
    shade: num(0, 1),
    roll: (x) => points(x, -1e5, 1e5),
  }) as unknown as Stroke
  if (!s.tool || !s.color || !s.size) return null
  return { ...s, pts }
}

/** One note, checked: only what's known here comes out. Used on a note going into a package and on one coming out. */
export function cleanNote(raw: unknown, r: Rules): PackNote {
  const o = obj(raw)
  const seen: Seen = { nodes: 0, text: 0, drawings: new Set(), own: new Map() }
  const out: PackNote = { content: cleanNodes(o.content, r, seen) }
  // a drawing's own ink, and its layers' and frames'; a book's only with your progress
  const ours = (drawing: string) => (drawing.startsWith(BOOK_INK) ? r.progress : seen.drawings.has(drawing))
  const put = <T>(key: keyof PackNote, k: string, v: T | undefined) => {
    if (v !== undefined) ((out[key] ??= {} as never) as Record<string, T>)[k] = v
  }
  for (const [k, v] of entries(o.ink)) {
    const m = /^([\w-]{1,200})(?:\/[\w-]{1,64}\/[\w-]{1,64})?$/.exec(k)
    if (!m || !ours(m[1]) || !Array.isArray(v)) continue
    const strokes = v.map(cleanStroke).filter((s): s is Stroke => s !== null)
    if (strokes.length) put('ink', k, strokes)
  }
  for (const [k, v] of entries(o.drawings)) {
    const height = num(10, 100_000)(obj(v).height) as number | undefined
    if (ours(k) && height) put('drawings', k, { height })
  }
  for (const [k, v] of entries(o.canvas)) {
    const m = /^(frames:)?([\w-]{1,200})(\/[\w-]{1,64})?$/.exec(k)
    if (!m || !ours(m[2])) continue
    const c = m[1]
      ? pick(obj(v), { order: num(-1e9, 1e9), hold: whole(1, 99) })
      : m[3]
        ? pick(obj(v), { name: text(100), order: num(-1e9, 1e9), opacity: num(0, 1), hidden: yes, locked: yes, still: yes, stillFrom: id, gone: yes })
        : pick(obj(v), { bg: color, art: yes, fps: num(1, 30), grid: (g) => cleanGrid(g) ?? undefined })
    put('canvas', k, c)
  }
  // what was read in drawings, pictures and recordings ("att:<file>", "timing:att:<file>", a drawing's id…)
  const files = new Set<string>()
  const look = (nodes: PackNode[]) => {
    for (const n of nodes) {
      if (!('t' in n)) continue
      if (isId(n.a?.attachmentId)) files.add(n.a!.attachmentId as string)
      if (n.c) look(n.c)
    }
  }
  look(out.content)
  for (const [k, v] of entries(o.transcripts)) {
    // (which ink it was read from, and by whom: without it, it would all be read again)
    const ink = k.endsWith('#src') ? k.slice(0, -4) : null
    if (ink && transcriptSourceKey(ink) === k && ours(ink) && typeof v === 'string' && /^(device|server):[\w-]{1,40}$/.test(v)) put('transcripts', k, v)
    const at = /^(?:[a-z]{1,20}:){0,3}([\w-]{1,200})$/i.exec(k)?.[1]
    if (at && typeof v === 'string' && (/(^|:)att:/.test(k) ? files.has(at) : ours(at))) put('transcripts', k, v.slice(0, 5_000_000))
  }
  for (const [k, v] of entries(o.books)) {
    if (k.startsWith('f:')) {
      const b = obj(v)
      const list = Array.isArray(b.genres) ? b.genres.filter((g): g is string => typeof g === 'string').slice(0, 20).map((g) => g.slice(0, 100)) : []
      if (files.has(k.slice(2)) && typeof b.key === 'string' && /^[\w-]{1,100}$/.test(b.key))
        put('books', k, { key: b.key, title: line(b.title, 300), author: line(b.author, 300), genres: list, series: line(b.series, 300), seriesNo: num(0, 1e5)(b.seriesNo) ?? null, cover: id(b.cover) ?? null, rating: num(0, 5)(b.rating) ?? null, added: null })
    } else if (r.progress && /^((stars|done|rtl|check):[\w-]{1,100}|later:[\w-]{1,100}:\d{1,5})$/.test(k) && (typeof v === 'boolean' || typeof v === 'number')) put('books', k, v)
  }
  for (const [k, v] of entries(o.fields).slice(0, 200)) {
    if (!/^[\w-]{1,64}$/.test(k) || k === '__proto__') continue
    if (isObj(v)) {
      // a link to a note that isn't in the package is left out
      const to = isId(v.note) ? r.note(v.note) : null
      if (to) put('fields', k, { note: to, title: line(v.title, 200) })
    } else if (typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v))) put('fields', k, v)
    else if (typeof v === 'string') put('fields', k, v.slice(0, 2000))
  }
  const scene = pick(obj(o.scene), { seconds: whole(SCENE_SECONDS.min, SCENE_SECONDS.max), skip: yes })
  if (Object.keys(scene).length) out.scene = scene
  if (r.progress)
    for (const field of ['bookmarks', 'highlights'] as const)
      for (const [k, v] of entries(o[field])) {
        const m = plain(v, 1)
        if (!isId(k) || !isObj(m) || typeof m.book !== 'string' || typeof m.cfi !== 'string') continue
        if (field === 'highlights' && !/^[a-z]{1,20}$/.test(String(m.color))) m.color = 'yellow'
        put(field, k, { ...m, fraction: num(0, 1)(m.fraction) ?? 0, label: String(m.label ?? ''), text: String(m.text ?? ''), at: num(0, 1e14)(m.at) ?? 0, ...(field === 'highlights' ? { note: String(m.note ?? '') } : {}) })
      }
  return out
}

/** What's in a note's document, not checked: as `cleanNote` takes it. */
export function rawNote(doc: Y.Doc) {
  const read = (parent: Y.XmlFragment | Y.XmlElement): unknown[] =>
    parent.toArray().map((n) => {
      if (n instanceof Y.XmlText) return { x: (n.toDelta() as { insert: unknown; attributes?: Obj }[]).map((d) => [d.insert, d.attributes]) }
      return n instanceof Y.XmlElement ? { t: n.nodeName, a: n.getAttributes(), c: read(n) } : null
    })
  const map = (field: string) => (doc.share.has(field) ? Object.fromEntries(doc.getMap(field).entries()) : {})
  const ink: Record<string, unknown> = {}
  for (const k of [...doc.share.keys()]) if (k.startsWith('ink:')) ink[k.slice(4)] = doc.getArray(k).toArray()
  return { content: read(doc.getXmlFragment(CONTENT_FIELD)), ink, drawings: map(DRAWINGS_FIELD), canvas: map(CANVAS_FIELD), transcripts: map(TRANSCRIPTS_FIELD), books: map(BOOKS_FIELD), bookmarks: map('bookmarks'), highlights: map('highlights'), scene: map(SCENE_FIELD), fields: map(FIELDS_FIELD) }
}

/** What's in a note's document, as it goes in a package. */
export function packNote(doc: Y.Doc, opts: { progress: boolean; notes: ReadonlySet<string>; trackers: ReadonlySet<string> }): PackNote {
  return cleanNote(rawNote(doc), { progress: opts.progress, note: (n) => (opts.notes.has(n) ? n : null), tracker: (n) => (opts.trackers.has(n) ? n : null), fresh: false })
}

/** Of a mark's attributes, the ones a package can have (the editor adds others, like a link's target). */
export const markAttrs = (mark: string, attrs: unknown): Obj => {
  const kind = mark.split('--')[0]
  return Object.hasOwn(MARKS, kind) ? pick(obj(attrs), MARKS[kind]) : obj(attrs)
}
/** The attribute that names a block that's one of a kind. */
export const ownIdOf = (block: string): string | undefined => OWN_ID[block]

// --- a note made from it -------------------------------------------------------------

/** Tags that make a note something your AI goes by (server: mcpContext.ts, mcpSkills.ts). */
const AI_TAGS = ['ai-context', 'ai-skill']
const hasAiTag = (doc: Y.Doc) => extractNote(doc).tags.some((t) => AI_TAGS.includes(t))

/** Every # in the words that can be read as a tag gets an invisible joiner after it, which ends the tag (as in the AI's own write-ups: notContext in aiTaskWrite.ts). */
function calm(note: PackNote): PackNote {
  const fix = (v: unknown) => (typeof v === 'string' ? v.replaceAll('#', '#\u2060') : v)
  const nodes = (all: PackNode[]): PackNode[] =>
    all.map((n) => {
      if ('x' in n) return { x: n.x.map(([s, ...marks]) => [fix(s), ...marks] as [string, Obj?]) }
      const a = n.a && Object.fromEntries(Object.entries(n.a).map(([k, v]) => [k, ['name', 'alt', 'title', 'label', 'asked', 'cards', 'quiz'].includes(k) ? fix(v) : v]))
      return { ...n, ...(a ? { a } : {}), ...(n.c ? { c: nodes(n.c) } : {}) }
    })
  return { ...note, content: nodes(note.content), ...(note.transcripts ? { transcripts: Object.fromEntries(Object.entries(note.transcripts).map(([k, v]) => [k, k.includes('#') ? v : (fix(v) as string)])) } : {}) }
}

/** The note without a tag that speaks to your AI; `hadOrders`: it had one (then none of its tags are tags any more). */
export function withoutOrders(note: PackNote): { note: PackNote; hadOrders: boolean } {
  const doc = toDoc(note)
  const had = hasAiTag(doc)
  doc.destroy()
  return { note: had ? calm(note) : note, hadOrders: had }
}

/** One block (or words) of a package's note, to put in a document. */
export function buildBlock(n: PackNode): Y.XmlElement | Y.XmlText {
  if ('x' in n) {
    const words = new Y.XmlText()
    words.applyDelta(n.x.map(([insert, attributes]) => ({ insert, ...(attributes ? { attributes } : {}) })))
    return words
  }
  const el = new Y.XmlElement(n.t)
  for (const [k, v] of Object.entries(n.a ?? {})) el.setAttribute(k, v as string)
  if (n.c?.length) el.insert(0, n.c.map(buildBlock))
  return el
}

/** A package's note as a document, its files still under the package's own ids. */
function toDoc(note: PackNote): Y.Doc {
  const doc = new Y.Doc()
  doc.transact(() => {
    doc.getXmlFragment(CONTENT_FIELD).insert(0, note.content.map(buildBlock))
    for (const [k, v] of Object.entries(note.ink ?? {})) doc.getArray(`ink:${k}`).insert(0, v)
    const maps = { [DRAWINGS_FIELD]: note.drawings, [CANVAS_FIELD]: note.canvas, [TRANSCRIPTS_FIELD]: note.transcripts, [BOOKS_FIELD]: note.books, bookmarks: note.bookmarks, highlights: note.highlights, [SCENE_FIELD]: note.scene, [FIELDS_FIELD]: note.fields }
    for (const [field, values] of Object.entries(maps)) for (const [k, v] of Object.entries(values ?? {})) doc.getMap(field).set(k, v)
    keepMemory(doc)
  })
  return doc
}

/** The files a package's note uses. */
export function packFileIds(note: PackNote): string[] {
  const doc = toDoc(note)
  try {
    return noteFileIds(doc)
  } finally {
    doc.destroy()
  }
}

/**
 * A package's note (from `cleanNote`, when importing) as an update for a new note's document. `files`: where its
 * files went; one that isn't there gets an id nothing has.
 */
export function unpackNote(note: PackNote, files: ReadonlyMap<string, string>): Uint8Array {
  const doc = toDoc(note)
  try {
    const ids = new Map(files)
    for (const f of noteFileIds(doc)) if (!ids.has(f)) ids.set(f, newId())
    replaceFileIds(doc, ids)
    return Y.encodeStateAsUpdate(doc)
  } finally {
    doc.destroy()
  }
}

// --- the list of what's in it ----------------------------------------------------------

const goal = (v: unknown) => {
  if (!isObj(v)) return undefined
  const n = whole(1, 10_000_000)(v.goal)
  return n ? { goal: n as number } : {}
}

/** A package's nodaro-package.json, checked. Throws BadPackage when it isn't one this app can read. */
export function readManifest(json: string): PackManifest {
  let raw: unknown
  try {
    raw = JSON.parse(json)
  } catch {
    throw new BadPackage('That package is damaged: its list of contents can’t be read.')
  }
  const o = obj(raw)
  if (o.format !== 'nodaro-package' || typeof o.version !== 'number') throw new BadPackage('That isn’t a Nodaro package.')
  if (o.version > PACKAGE_VERSION) throw new BadPackage('That package is from a newer Nodaro: update the app first.')
  const list = (v: unknown, max: number, what: string): Obj[] => {
    const all = Array.isArray(v) ? v.filter(isObj) : []
    if (all.length > max) throw new BadPackage(`That package has too many ${what} (${all.length}; at most ${max}).`)
    return all
  }
  // each folder is in one before it, so there are no circles; the first holds everything
  const folders: PackFolder[] = []
  const known = new Map<string, number>()
  for (const f of list(o.folders, MAX_FOLDERS, 'folders')) {
    if (!isId(f.id) || known.has(f.id)) continue
    const parent = folders.length ? (isId(f.parent) && known.has(f.parent) ? f.parent : folders[0].id) : null
    const depth = parent ? known.get(parent)! + 1 : 0
    if (depth > MAX_DEPTH) throw new BadPackage('The folders in that package are nested too deep.')
    known.set(f.id, depth)
    const book = isObj(f.book) ? { title: line(f.book.title, 300), author: line(f.book.author, 300) } : null
    const words = goal(f.words)
    const fields = readFieldDefs(f.fields).filter((d) => !d.off)
    folders.push({
      id: f.id,
      parent,
      name: line(f.name, 200) || 'Untitled folder',
      ...(f.kind === 'binder' ? { kind: 'binder' as const } : {}),
      ...(pick(f, { color, icon: like(/^[\w-]{1,40}$/), ordered: yes, readOnly: yes }) as Partial<PackFolder>),
      ...(words ? { words } : {}),
      ...(isObj(f.video) ? { video: pick(f.video, { shape: (v) => VIDEO_SHAPES.find((x) => x === v), size: (v) => VIDEO_SIZES.find((x) => x === v) }) as FolderVideo } : {}),
      ...(book && (book.title || book.author) ? { book } : {}),
      ...(fields.length ? { fields } : {}),
    })
  }
  if (!folders.length) throw new BadPackage('That package is empty.')
  const notes: PackNoteInfo[] = []
  const noteIds = new Set<string>()
  for (const n of list(o.notes, MAX_PACK_NOTES, 'notes')) {
    if (!isId(n.id) || noteIds.has(n.id)) continue
    noteIds.add(n.id)
    const words = goal(n.words)
    const file = isObj(n.file) ? pick(n.file, { name, mime: BLOCKS.file.mime, size: BLOCKS.file.size }) : null
    notes.push({
      id: n.id,
      folder: isId(n.folder) && known.has(n.folder) ? n.folder : folders[0].id,
      title: line(n.title, 200),
      ...(pick(n, { color, pinned: yes }) as Partial<PackNoteInfo>),
      ...(words ? { words } : {}),
      ...(file?.name ? { file: { name: String(file.name), mime: String(file.mime ?? ''), size: Number(file.size ?? 0) } } : {}),
    })
  }
  const trackers: PackTracker[] = []
  for (const t of list(o.trackers, MAX_TRACKERS, 'trackers')) {
    if (!isId(t.id) || trackers.some((x) => x.id === t.id)) continue
    const fields = readFields(t.fields).map((f) => ({ ...f, id: f.id.slice(0, 64), name: f.name.slice(0, 100), ...(f.unit ? { unit: f.unit.slice(0, 20) } : {}) }))
    const sets: Omit<TrackerSet, 'id'>[] = []
    for (const s of Array.isArray(t.sets) ? t.sets.slice(0, 50_000).filter(isObj) : []) {
      if (!day(s.day)) continue
      const v: TrackerSet['v'] = {}
      for (const f of fields) {
        const x = obj(s.v)[f.id]
        if (typeof x === 'boolean' || (typeof x === 'number' && Number.isFinite(x))) v[f.id] = x
        else if (typeof x === 'string') v[f.id] = x.slice(0, 500)
      }
      sets.push({ day: s.day as string, t: (num(0, 1e14)(s.t) as number | undefined) ?? 0, v })
    }
    const done = Array.isArray(t.done) ? t.done.slice(0, 50_000).filter((d): d is string => Boolean(day(d))) : []
    const notes: Record<string, string> = {}
    for (const [d, x] of Object.entries(obj(t.notes)).slice(0, 50_000)) if (day(d) && typeof x === 'string' && x.trim()) notes[d] = x.slice(0, MAX_DAY_NOTE)
    trackers.push({ id: t.id, name: extractTags(line(t.name, 120)).some((x) => AI_TAGS.includes(x)) ? line(t.name, 120).replaceAll('#', '') : line(t.name, 120), description: String(text(2000)(t.description) ?? ''), category: line(t.category, 40), fields, graph: readGraph(t.graph, fields), ...(sets.length ? { sets } : {}), ...(done.length ? { done } : {}), ...(Object.keys(notes).length ? { notes } : {}) })
  }
  const files: Record<string, PackFile> = {}
  const given = entries(o.files)
  if (given.length > MAX_FILES) throw new BadPackage('That package has too many files.')
  for (const [k, v] of given) {
    const f = obj(v)
    if (!isId(k) || k === '__proto__' || typeof f.path !== 'string') continue
    files[k] = { path: f.path, name: line(f.name, 300), type: String(BLOCKS.file.mime(f.type) ?? '') }
  }
  return { format: 'nodaro-package', version: PACKAGE_VERSION, title: line(o.title, 200) || folders[0].name, author: line(o.author, 200), description: String(text(4000)(o.description) ?? '').trim(), made: (num(0, 1e14)(o.made) as number | undefined) ?? 0, folders, notes, trackers, files }
}

/** What's in some notes, to say before they're imported or given away. */
export interface PackCounts {
  cards: number
  questions: number
  models: number
  drawings: number
}
export function countPack(notes: PackNote[]): PackCounts {
  const n: PackCounts = { cards: 0, questions: 0, models: 0, drawings: 0 }
  const look = (nodes: PackNode[]) => {
    for (const x of nodes) {
      if (!('t' in x)) continue
      if (x.t === 'flashcards') typeof x.a?.quiz === 'string' ? (n.questions += readQuestions(x.a.quiz).length) : (n.cards += readCards(x.a?.cards).length)
      if (x.t === 'model3d' && x.a?.glb) n.models++
      if (x.t === 'drawing') n.drawings++
      if (x.c) look(x.c)
    }
  }
  for (const note of notes) look(note.content)
  return n
}
