import * as Y from 'yjs'
import { WORKSPACE_DOC, effectiveFolderId, folderRules, getContent, listFolders, noteDocName, noteToMarkdown, plainOf, type FolderData, type NoteData } from '@nodaro/core'
import type { SyncEngine } from './sync'
import { PLANS_FOLDER } from './aiPlans'

/**
 * Context for AI apps
 * ===================
 *
 * A note tagged #ai-context tells AI apps what they should know before they
 * work: who you are, where a project's code lives, how you like things done.
 * One in a folder applies to that folder and every folder inside it; one in
 * no folder applies everywhere. An app is only ever given the ones it may
 * read. They go into what the server says when an app connects, come back
 * with each task an app takes, and get_context gives them for any folder.
 *
 * And for a task: where in its note it sits (the headings above it) and the
 * notes its text links to, so the app starts with what the user meant.
 */

export const CONTEXT_TAG = 'ai-context'

/** The folders that came in a package from someone else, with what's in them: no note there tells your AI anything (core: packages.ts). */
export function packageFolders(sync: SyncEngine): Set<string> {
  const ws = sync.getDoc(WORKSPACE_DOC)
  return new Set(ws ? [...folderRules(listFolders(ws))].filter(([, r]) => r.fromPackage).map(([id]) => id) : [])
}
const MAX_PER_NOTE = 6_000
const MAX_TOTAL = 16_000

/** What mcp.ts knows about what a key may see. */
export interface ContextView {
  folders: Map<string, { folder: FolderData; path: string }>
  canRead: (n: NoteData) => boolean
  meta: Map<string, NoteData>
  liveFolders: Set<string>
}

export interface ContextNote {
  note: NoteData
  /** the folder it applies to (null: everything) */
  folderId: string | null
  /** shown as: "everything" or the folder's path */
  scope: string
  text: string
  /** past the size it was given: named only (get_context reads it) */
  left?: boolean
}

/** A folder and the folders it's inside, nearest first (only those the app may see). */
function upFrom(v: ContextView, folderId: string | null): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  for (let id = folderId; id && v.folders.has(id) && !seen.has(id); id = v.folders.get(id)!.folder.parentId) {
    seen.add(id)
    out.push(id)
  }
  return out
}

function contextText(sync: SyncEngine, n: NoteData): string {
  const doc = sync.getDoc(noteDocName(n.id))
  if (!doc) return ''
  let md = noteToMarkdown(doc, { attachmentText: false }).trim()
  // its title is said separately; the tag says nothing to the app
  const lines = md.split('\n')
  if (lines[0]?.replace(/^#+\s*/, '').trim() === n.title.trim()) lines.shift()
  md = lines.join('\n').replace(new RegExp(`(^|\\s)#${CONTEXT_TAG}\\b`, 'gi'), '$1').trim()
  return md.length > MAX_PER_NOTE ? md.slice(0, MAX_PER_NOTE) + '\n…(the rest of this note was left out)' : md
}

/** The projects' memory notes (projects.ts). */
const memoryNotes = (sync: SyncEngine) => new Set((sync.store.getSetting<{ memoryNoteId?: string | null }[]>('projects') ?? []).flatMap((p) => (p.memoryNoteId ? [p.memoryNoteId] : [])))

/** The tag is in the note's title, or on a line with nothing but tags. */
function taggedOnPurpose(sync: SyncEngine, n: NoteData): boolean {
  const tag = new RegExp(`(^|\\s)#${CONTEXT_TAG}(?![\\w-])`, 'i')
  if (tag.test(n.title)) return true
  const doc = sync.getDoc(noteDocName(n.id))
  return Boolean(doc) && noteToMarkdown(doc!, { attachmentText: false }).split('\n').some((l) => tag.test(l) && l.trim().split(/\s+/).every((w) => w.startsWith('#')))
}

/** Every context note the app may read, everywhere first, then by folder. */
export function allContext(sync: SyncEngine, v: ContextView, max = MAX_TOTAL): ContextNote[] {
  const out: ContextNote[] = []
  const foreign = packageFolders(sync)
  const memories = memoryNotes(sync)
  for (const n of v.meta.values()) {
    if (!n.tags.includes(CONTEXT_TAG) || !v.canRead(n)) continue
    const folderId = effectiveFolderId(n, v.liveFolders)
    if (folderId && foreign.has(folderId)) continue
    // a plan that mentions the tag isn't context: each to-do's session is told which plan to read
    if (upFrom(v, folderId).some((id) => v.folders.get(id)!.folder.name === PLANS_FOLDER)) continue
    // a project's memory only mentions the tag (its sessions start with the newest of it), unless you put it in the title or on a line of its own
    if (memories.has(n.id) && !taggedOnPurpose(sync, n)) continue
    out.push({ note: n, folderId, scope: folderId ? (v.folders.get(folderId)?.path ?? '') : 'everything', text: '' })
  }
  out.sort((a, b) => Number(Boolean(a.folderId)) - Number(Boolean(b.folderId)) || a.scope.localeCompare(b.scope) || a.note.title.localeCompare(b.note.title))
  return fill(sync, out, max)
}

/** The context notes for work in this folder: everywhere's, then each enclosing folder's, the nearest last (skip: a note that's given apart). */
export function contextFor(sync: SyncEngine, v: ContextView, folderId: string | null, skip?: string): ContextNote[] {
  const chain = upFrom(v, folderId).reverse()
  const rank = (f: string | null) => (f === null ? -1 : chain.indexOf(f))
  return fill(
    sync,
    allContext(sync, v)
      .filter((c) => c.note.id !== skip && (c.folderId === null || chain.includes(c.folderId)))
      .sort((a, b) => rank(a.folderId) - rank(b.folderId)),
  )
}

/** Their text, up to max characters in all; the notes past that are named only (with max below MAX_TOTAL), or left out. */
function fill(sync: SyncEngine, list: ContextNote[], max = MAX_TOTAL): ContextNote[] {
  let total = 0
  const out: ContextNote[] = []
  for (const c of list) {
    const text = c.text || contextText(sync, c.note)
    if (!text) continue
    if (total + text.length > max) {
      if (max >= MAX_TOTAL) break
      out.push({ ...c, text: '', left: true })
      continue
    }
    total += text.length
    out.push({ ...c, text })
  }
  return out
}

/** Context notes as Markdown for an app to read. */
export function contextMarkdown(list: ContextNote[]): string {
  const scope = (c: ContextNote) => (c.scope === 'everything' ? 'everything' : `“${c.scope}”`)
  const full = list.filter((c) => !c.left).map((c) => `### ${c.note.title || 'Untitled'} (id: ${c.note.id}) – for ${scope(c)}\n\n${c.text}`)
  const named = list.filter((c) => c.left).map((c) => `- ${c.note.title || 'Untitled'} (id: ${c.note.id}) – for ${scope(c)}`)
  if (named.length) full.push(`More of them, not repeated here (get_context with the folder reads them; a claimed task's brief has its folder's):\n${named.join('\n')}`)
  return full.join('\n\n')
}

/** The headings above a block in its note, outermost first ("Plans › This week"). */
export function headingTrail(doc: Y.Doc, el: Y.XmlElement): string[] {
  const root = getContent(doc)
  let top: Y.XmlElement | null = el
  while (top && top.parent !== root) top = top.parent instanceof Y.XmlElement ? top.parent : null
  if (!top) return []
  const trail: { level: number; text: string }[] = []
  for (const c of root.toArray()) {
    if (c === top) break
    if (!(c instanceof Y.XmlElement) || c.nodeName !== 'heading') continue
    const level = Number(c.getAttribute('level')) || 1
    while (trail.length && trail[trail.length - 1].level >= level) trail.pop()
    const text = plainOf(c).trim()
    if (text) trail.push({ level, text })
  }
  return trail.map((t) => t.text)
}

/** Notes an element links to ([[links]] in it and what's nested under it), that the app may read. */
export function linkedNotes(v: ContextView, el: Y.XmlElement): NoteData[] {
  const ids = new Set<string>()
  const walk = (e: Y.XmlElement) => {
    if (e.nodeName === 'noteLink' && e.getAttribute('noteId')) ids.add(e.getAttribute('noteId') as string)
    for (const c of e.toArray()) if (c instanceof Y.XmlElement) walk(c)
  }
  walk(el)
  return [...ids].map((id) => v.meta.get(id)).filter((n): n is NoteData => Boolean(n && v.canRead(n)))
}
