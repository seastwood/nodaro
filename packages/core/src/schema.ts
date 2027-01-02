import * as Y from 'yjs'
import type { ShelfBook } from './bookNote'
import type { FieldDef, FieldValues } from './noteFields'
import type { FolderVideo } from './scene'
import type { FolderSeal, SealedMeta } from './sealed'
import type { FolderBook, WordCounting } from './writing'

/**
 * Data model
 * ==========
 *
 * Everything that syncs is a Yjs document (a CRDT). Edits made on different
 * devices while offline are merged automatically when they reconnect: no edit
 * is ever thrown away, so two devices editing the same note produce a note
 * containing both sets of changes.
 *
 * There are two kinds of documents:
 *
 *  - `workspace`        – the folder tree and the list of notes (metadata only).
 *  - `note:<noteId>`    – the content of one note: rich text, drawings, and
 *                          machine-generated text (handwriting transcripts).
 *
 * Each folder / note entry inside the workspace is its own nested Y.Map so
 * that concurrent edits to different fields (rename on the iPhone, move on the
 * iPad) merge field-by-field instead of one overwriting the other.
 */

export const WORKSPACE_DOC = 'workspace'
export const NOTE_DOC_PREFIX = 'note:'

export const noteDocName = (noteId: string) => `${NOTE_DOC_PREFIX}${noteId}`
export const noteIdFromDocName = (name: string): string | null =>
  name.startsWith(NOTE_DOC_PREFIX) ? name.slice(NOTE_DOC_PREFIX.length) : null

/** Y.Map<cardId, [s, d, at, due, box]>: what's remembered of each flash card, where older apps don't erase it (decks.ts keepMemory). */
export const CARDS_FIELD = 'cards'
/** Name of the XmlFragment holding the TipTap/ProseMirror document. */
export const CONTENT_FIELD = 'content'
/** Y.Map<drawingId, {height}> holding per-drawing settings. */
export const DRAWINGS_FIELD = 'drawings'
/** Y.Map<string, string> holding generated text: handwriting transcripts etc. */
export const TRANSCRIPTS_FIELD = 'transcripts'

export type SortMode = 'manual' | 'title' | 'created' | 'updated'

export interface FolderData {
  id: string
  name: string
  /** null for top-level folders */
  parentId: string | null
  /** fractional index used for manual ordering */
  order: string
  createdAt: number
  /** how the folder's children are sorted */
  sort: SortMode
  /** that order turned around: oldest first, Z to A */
  sortReverse: boolean
  trashedAt: number | null
  /** put in the archive then, with everything in it, or null – see archive.ts */
  archivedAt: number | null
  /** a password is needed to open it (and its subfolders) – see folderRules */
  lock: FolderLock | null
  /** left out of search and "Ask your notes" (with its subfolders), unless searched on purpose */
  noSearch: boolean
  /** its notes (and its subfolders') can't be edited by accident – see noteReadOnly */
  readOnly: boolean
  /**
   * 'binder': a compact folder for notes that pile up (a day's AI results, a sequence). It shows
   * in the notes list only, not the folder panel, and opens in place with a way back.
   */
  kind: FolderKind
  /** a colour for its icon and name (CSS colour), or null */
  color: string | null
  /** an icon name in place of the folder or binder icon, or null */
  icon: string | null
  /** its notes (and its subfolders') are read in order, as one piece: dragged into order, numbered – see order.ts */
  ordered: boolean
  /** read in order, and a video is made of it, each note a scene – see scene.ts */
  video: FolderVideo | null
  /** its word count is shown (all its notes', read in order), with a goal – see writing.ts */
  words: WordCounting | null
  /** the title, author and cover of an EPUB made of it */
  book: FolderBook | null
  /** it came in a package from someone else: no note in it (or its subfolders) is context or a skill for your AI, whatever it says – see packages.ts */
  fromPackage: boolean
  /** run as a project: it (with its subfolders and notes) has a board, with its own columns – see board.ts */
  project: FolderProject | null
  /** what its notes (and its subfolders') have besides their text: a status, a price… – see noteFields.ts */
  fields: FieldDef[]
}

/** `off`: not a project any more; its columns are kept for when it's one again. */
export interface FolderProject {
  columns?: { id: string; name: string }[]
  /** its to-dos can be seen on a timeline too, with start dates and what comes after what – see timeline.ts */
  timeline?: boolean
  off?: boolean
}

export type FolderKind = 'folder' | 'binder'

/** A folder password, stored only as a salted PBKDF2-SHA-256 hash (hex). */
export interface FolderLock {
  salt: string
  hash: string
  iter: number
  /** encrypted too: the folder key, wrapped by the password (see sealed.ts) */
  seal?: FolderSeal
}

export interface NoteData {
  id: string
  title: string
  snippet: string
  folderId: string | null
  order: string
  createdAt: number
  updatedAt: number
  pinned: boolean
  trashedAt: number | null
  /** put in the archive then, or null (a note in an archived folder is in the archive too) – see archive.ts */
  archivedAt: number | null
  /** #tags found in the note (lower case, without #) */
  tags: string[]
  /** a template for new notes (listed under Templates, not with the notes) */
  template: boolean
  piece?: boolean
  /** ids of the notes this note links to */
  links: string[]
  /** due dates in the note (see due.ts) */
  due: { id: string; date: string; text: string; done: boolean; repeat?: import('./due').Repeat | null; time?: string | null }[]
  /** set when the note was made from a file added to a folder: shown as that file */
  file: { name: string; mime: string; size: number } | null
  /** the web page it was imported from (checked for updates) */
  source: string | null
  /** read only (true), editable even in a read-only folder (false), or as its folder is (null) – see noteReadOnly */
  readOnly: boolean | null
  /** a daily note: its day (YYYY-MM-DD) – see daily.ts */
  daily: string | null
  /** in an encrypted folder: its title, preview, tags, links and dates, sealed (the readable ones say "Encrypted note") */
  sealedMeta: SealedMeta | null
  /** a colour for its title (CSS colour), or null */
  color: string | null
  /** the text colour its title is written in, or null (kept in step with the note, like title) */
  titleColor: string | null
  /** its word count is shown, with a goal – see writing.ts */
  words: WordCounting | null
  /** the note is a book (kept in step with the note, like title) – see bookNote.ts */
  book: boolean
  /** the books in the note, with what's known of them (kept in step with it) – see bookNote.ts */
  books: ShelfBook[]
  /** its values for its folder's fields (kept in step with the note, like title) – see noteFields.ts */
  fields: FieldValues
  /** the server keeps its AI to-dos sorted (server/sortTodos.ts) */
  aiSort: boolean
}

export type FolderMap = Y.Map<unknown>
export type NoteMetaMap = Y.Map<unknown>

export function getFolders(doc: Y.Doc): Y.Map<FolderMap> {
  return doc.getMap<FolderMap>('folders')
}

export function getNotes(doc: Y.Doc): Y.Map<NoteMetaMap> {
  return doc.getMap<NoteMetaMap>('notes')
}

export function getSettings(doc: Y.Doc): Y.Map<unknown> {
  return doc.getMap('settings')
}

/** The Workspace folder (projects' notes folders go in it), as the server marked it: known by id, whatever its name. */
export const workspaceFolderId = (doc: Y.Doc) => (getSettings(doc).get('workspaceFolder') as string | undefined) ?? null
export const setWorkspaceFolderId = (doc: Y.Doc, id: string) => void getSettings(doc).set('workspaceFolder', id)

export function readFolder(m: FolderMap): FolderData {
  return {
    id: m.get('id') as string,
    name: (m.get('name') as string) ?? 'Untitled folder',
    parentId: (m.get('parentId') as string | null) ?? null,
    order: (m.get('order') as string) ?? 'a0',
    createdAt: (m.get('createdAt') as number) ?? 0,
    sort: (m.get('sort') as SortMode) ?? 'manual',
    sortReverse: Boolean(m.get('sortReverse')),
    trashedAt: (m.get('trashedAt') as number | null) ?? null,
    archivedAt: (m.get('archivedAt') as number | null | undefined) ?? null,
    lock: (m.get('lock') as FolderLock | null | undefined) ?? null,
    noSearch: Boolean(m.get('noSearch')),
    readOnly: Boolean(m.get('readOnly')),
    kind: m.get('kind') === 'binder' ? 'binder' : 'folder',
    color: (m.get('color') as string | null | undefined) ?? null,
    icon: (m.get('icon') as string | null | undefined) ?? null,
    ordered: Boolean(m.get('ordered')),
    video: (m.get('video') as FolderVideo | null | undefined) ?? null,
    words: (m.get('words') as WordCounting | null | undefined) ?? null,
    book: (m.get('book') as FolderBook | null | undefined) ?? null,
    fromPackage: Boolean(m.get('fromPackage')),
    project: (m.get('project') as FolderProject | null | undefined) ?? null,
    fields: (m.get('fields') as FieldDef[] | null | undefined) ?? [],
  }
}

export function readNote(m: NoteMetaMap): NoteData {
  return {
    id: m.get('id') as string,
    title: (m.get('title') as string) ?? '',
    snippet: (m.get('snippet') as string) ?? '',
    folderId: (m.get('folderId') as string | null) ?? null,
    order: (m.get('order') as string) ?? 'a0',
    createdAt: (m.get('createdAt') as number) ?? 0,
    updatedAt: (m.get('updatedAt') as number) ?? 0,
    pinned: Boolean(m.get('pinned')),
    trashedAt: (m.get('trashedAt') as number | null) ?? null,
    archivedAt: (m.get('archivedAt') as number | null | undefined) ?? null,
    tags: (m.get('tags') as string[] | undefined) ?? [],
    template: Boolean(m.get('template')),
    piece: Boolean(m.get('piece')),
    links: (m.get('links') as string[] | undefined) ?? [],
    due: (m.get('due') as NoteData['due'] | undefined) ?? [],
    file: (m.get('file') as NoteData['file'] | undefined) ?? null,
    source: (m.get('source') as string | undefined) ?? null,
    readOnly: typeof m.get('readOnly') === 'boolean' ? (m.get('readOnly') as boolean) : null,
    daily: (m.get('daily') as string | undefined) ?? null,
    sealedMeta: (m.get('sealedMeta') as SealedMeta | undefined) ?? null,
    color: (m.get('color') as string | null | undefined) ?? null,
    titleColor: (m.get('titleColor') as string | null | undefined) ?? null,
    words: (m.get('words') as WordCounting | null | undefined) ?? null,
    book: Boolean(m.get('book')),
    books: (m.get('books') as ShelfBook[] | null | undefined) ?? [],
    fields: (m.get('fields') as FieldValues | null | undefined) ?? {},
    aiSort: Boolean(m.get('aiSort')),
  }
}

export function listFolders(doc: Y.Doc): FolderData[] {
  const out: FolderData[] = []
  getFolders(doc).forEach((m) => out.push(readFolder(m)))
  return out
}

export function listNotes(doc: Y.Doc): NoteData[] {
  const out: NoteData[] = []
  getNotes(doc).forEach((m) => out.push(readNote(m)))
  return out
}

// ---------------------------------------------------------------------------
// Note documents
// ---------------------------------------------------------------------------

export type Tool = 'pen' | 'marker' | 'highlighter' | 'pencil'

/**
 * One stroke of ink. Coordinates are in "drawing units": every drawing is
 * DRAWING_WIDTH units wide regardless of screen size, so ink lines up on an
 * iPhone, an iPad and a desktop browser alike.
 */
export interface Stroke {
  id: string
  /** `pixel`: a sprite's pixels, see pixels.ts */
  tool: Tool | 'pixel'
  color: string
  size: number
  /** flat list of x, y, pressure triples */
  pts: number[]
  /**
   * How far the pen leaned at each point, in degrees from upright (one for each three `pts`). Only a pencil's,
   * and only if it leaned enough to shade (tilt.ts).
   */
  tilt?: number[]
  /** How dark the side of its lead shades, 0 to 1, as chosen when it was drawn (tilt.ts). Unset (older ink): as it was then. */
  shade?: number
  /** How far a marker or highlighter was rolled about its own length at each point, in degrees: it has a flat tip that turns (tilt.ts). */
  roll?: number[]
  /** when it was written (ms since 1970) – links it to a recording made at the time */
  t?: number
  /**
   * How much pen pressure changes the width (0 = not at all, 1 = normal),
   * fixed when it was written so the ink looks the same on every device.
   * Unset (older ink): the original gentle response.
   */
  pr?: number
  /**
   * Written with "Smooth my lines" on: shakes, pressure and ends are evened out when it's drawn
   * (`pts` stay as written). Unset: drawn exactly as written.
   */
  smooth?: boolean
}

export const DRAWING_WIDTH = 1000
export const DEFAULT_DRAWING_HEIGHT = 500

export function getContent(doc: Y.Doc): Y.XmlFragment {
  return doc.getXmlFragment(CONTENT_FIELD)
}

/**
 * Ink for a drawing lives in a *top-level* Y.Array named `ink:<drawingId>`.
 * Top-level types are created implicitly by name, so two devices touching the
 * same drawing for the first time can never create competing copies (which
 * would happen with a lazily-created nested Y.Array and lose strokes).
 */
export function getStrokes(doc: Y.Doc, drawingId: string): Y.Array<Stroke> {
  return doc.getArray<Stroke>(`ink:${drawingId}`)
}

/** Ink drawn in a book (apps/web/src/lib/books.ts) has ids that start with this: it's in the note's document, but not in its text. */
export const BOOK_INK = 'book-'

/** Per-drawing settings such as height (last writer wins, that's fine). */
export function getDrawingMeta(doc: Y.Doc): Y.Map<{ height: number }> {
  return doc.getMap<{ height: number }>(DRAWINGS_FIELD)
}

export function getDrawingHeight(doc: Y.Doc, drawingId: string): number {
  return getDrawingMeta(doc).get(drawingId)?.height ?? DEFAULT_DRAWING_HEIGHT
}

export function getTranscripts(doc: Y.Doc): Y.Map<string> {
  return doc.getMap<string>(TRANSCRIPTS_FIELD)
}
