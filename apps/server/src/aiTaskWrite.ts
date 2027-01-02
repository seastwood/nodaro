import * as Y from 'yjs'
import { AI_ATTRS, ANSWER_MARK, NEEDS_YOU_MARK, REPLY_AT, SKILL_IDEA, WORKSPACE_DOC, needsYouIn, createFolder, createNote, dayLabel, extractNote, listFolders, listNotes, moveNote, updateFolder, findAiTasks, getContent, noteDocName, setAiAttrs, updateNote, type AiStatus, type AiTask, type NoteData } from '@nodaro/core'
import type { Store } from './store'
import type { SyncEngine } from './sync'
import type { Notifier } from './notify'
import { markdownToNodes, type Ctx as MdCtx } from './importNotes'
import { clipText, inlineImageAttacher } from './inlineImages'
import { snapshotNow } from './versions'
import { forgetNote } from './taskGraph'
import { log } from './log'
import { ideaById, ideaLine } from './skillIdeas'
import { SkillLog, skillWords } from './skillLog'

/**
 * Writing an AI task's outcome into its note
 * ==========================================
 *
 * Shared by AI apps over MCP (mcp.ts) and your own AI on the server
 * (yourAi.ts): find the item, change it in one step (no other claim can slip
 * in between), and when it's finished put the outcome under it – with a
 * result note for a longer write-up, a version saved first, and a
 * notification.
 */

export class TaskError extends Error {}

interface Ctx {
  store: Store
  sync: SyncEngine
  notifier?: Notifier
}

export const itemLine = (t: AiTask) => (t.text.length > 80 ? t.text.slice(0, 79) + '…' : t.text) || 'a to-do'

/** Find a task and change it, in one step. `before`: save a version first, with this label. */
export async function changeTask<T>(ctx: Ctx, noteId: string, aiId: string, fn: (t: AiTask, doc: Y.Doc) => T, before?: string): Promise<T> {
  const name = noteDocName(noteId)
  if (before) {
    // what the note was like before the agent wrote in it: in its version history
    const d = ctx.sync.getDoc(name)
    if (d) snapshotNow(ctx.store, name, d, before)
  }
  let out: T | undefined
  let err: unknown = null
  await ctx.sync.change(name, (doc) => {
    const t = findAiTasks(doc).find((x) => x.id === aiId)
    if (!t) return void (err = new TaskError('That task is gone: the item was deleted, or the user took it back from AI.'))
    try {
      out = fn(t, doc)
    } catch (e) {
      err = e
    }
  })
  forgetNote(ctx.sync, noteId)
  if (err) throw err
  return out as T
}

/** A new to-do with this id: `blocks` are its line and what goes under it (only paragraphs may); `attrs`: AI_ATTRS by name. */
export function newTaskItem(id: string, blocks: Y.XmlElement[], attrs: Parameters<typeof setAiAttrs>[1] = {}): Y.XmlElement {
  const item = new Y.XmlElement('taskItem')
  item.setAttribute('checked', false as unknown as string)
  item.setAttribute(AI_ATTRS.id, id)
  for (const [k, val] of Object.entries(attrs)) if (val !== null && val !== undefined) item.setAttribute(AI_ATTRS[k as keyof typeof AI_ATTRS], val as unknown as string)
  item.insert(0, blocks)
  return item
}

/** Put a to-do at the end of the note: in the list it ends with (unless `apart` says that one is something else's), or a new one. */
export function appendTaskItem(doc: Y.Doc, item: Y.XmlElement, apart: (before: unknown) => boolean = () => false): void {
  const root = getContent(doc)
  const last = root.length ? root.get(root.length - 1) : null
  const before = root.length > 1 ? root.get(root.length - 2) : null
  if (last instanceof Y.XmlElement && last.nodeName === 'taskList' && last.getAttribute('kind') !== 'list' && !apart(before)) return void last.push([item])
  const list = new Y.XmlElement('taskList')
  list.insert(0, [item])
  root.push([list])
}

/** Result notes go in a folder of their own, inside the task's folder, so they don't crowd the notes. */
export const RESULTS_FOLDER = 'AI results'

/** The task's folder's "AI results" folder (made the first time), or the folder itself when it is one. */
export function resultsFolder(ws: Y.Doc, folderId: string | null): string | null {
  const folders = listFolders(ws).filter((f) => !f.trashedAt)
  const here = folderId ? folders.find((f) => f.id === folderId) : null
  if (folderId && !here) return folderId // a folder that's gone: beside the note, as it is
  if (here?.name === RESULTS_FOLDER) return here.id
  // a day's binder in "AI results" (a to-do in a result note): that "AI results"
  const up = here?.kind === 'binder' && here.parentId ? folders.find((f) => f.id === here.parentId) : null
  if (up?.name === RESULTS_FOLDER) return up.id
  const found = folders.find((f) => !f.archivedAt && (f.parentId ?? null) === folderId && f.name === RESULTS_FOLDER)
  if (found) return found.id
  const id = createFolder(ws, { name: RESULTS_FOLDER, parentId: folderId })
  // its day binders, newest first
  updateFolder(ws, id, { sort: 'created' })
  return id
}

const startOfDay = (at: number) => {
  const d = new Date(at)
  d.setHours(0, 0, 0, 0)
  return d.getTime()
}

/** The binder for the day of `at` in this folder ("Wed, Dec 23, 2026"), made the first time. */
export function dayBinder(ws: Y.Doc, parentId: string, at: number): string {
  const name = dayLabel(at)
  const found = listFolders(ws).find((f) => !f.trashedAt && !f.archivedAt && f.parentId === parentId && f.kind === 'binder' && f.name === name)
  return found ? found.id : createFolder(ws, { name, parentId, kind: 'binder', createdAt: startOfDay(at) })
}

/** Where a result note written now goes: today's binder in the task's folder's "AI results". */
export function resultsBinder(ws: Y.Doc, folderId: string | null, at = Date.now()): string | null {
  const results = resultsFolder(ws, folderId)
  // a folder that's gone: beside the note, as it is
  const isResults = results && listFolders(ws).some((f) => f.id === results && !f.trashedAt && f.name === RESULTS_FOLDER)
  return isResults ? dayBinder(ws, results, at) : results
}

/** The notes lying loose in an "AI results" folder (or "AI Plans"): into a binder for the day each was written. */
export function binResults(ws: Y.Doc, resultsId: string, which: (n: NoteData) => boolean = () => true): number {
  const loose = listNotes(ws).filter((n) => !n.trashedAt && n.folderId === resultsId && which(n))
  for (const n of loose) moveNote(ws, n.id, dayBinder(ws, resultsId, n.createdAt || Date.now()))
  return loose.length
}

const BINNED = 'resultsBinned'

/**
 * Once per server: the result notes written before day binders, into them – in every
 * "AI results" folder. Only once, so a note you put back loose stays there.
 */
export const binOldResults = (ctx: Pick<Ctx, 'sync' | 'store'>) => binOnce(ctx, { setting: BINNED, folder: RESULTS_FOLDER, what: 'AI result note' })

/** Once per server (`setting` remembers it): the loose notes in every folder with this name, into day binders. */
export async function binOnce(ctx: Pick<Ctx, 'sync' | 'store'>, o: { setting: string; folder: string; what: string; which?: (n: NoteData) => boolean }): Promise<number> {
  if (ctx.store.getSetting(o.setting)) return 0
  let moved = 0
  await ctx.sync.change(WORKSPACE_DOC, (ws) => {
    for (const f of listFolders(ws)) {
      if (f.trashedAt || f.kind === 'binder' || f.name !== o.folder) continue
      const n = binResults(ws, f.id, o.which)
      if (n && f.sort === 'manual') updateFolder(ws, f.id, { sort: 'created' })
      moved += n
    }
  })
  ctx.store.setSetting(o.setting, { at: Date.now(), moved })
  if (moved) log.info(`put ${moved} ${o.what}${moved === 1 ? '' : 's'} into day binders`)
  return moved
}

/**
 * Result notes written before a folder had its "AI results" folder: into it.
 * They're the "Result: …" notes the folder's AI to-dos link to, still beside them.
 */
export async function tidyResults(ctx: Pick<Ctx, 'sync'>, folderId: string | null, resultsId: string): Promise<number> {
  const meta = ctx.sync.noteMeta()
  const here = (n: NoteData | undefined): n is NoteData => Boolean(n && !n.trashedAt && (n.folderId ?? null) === folderId)
  const move = new Set<string>()
  const links = (el: Y.XmlElement, out: string[] = []) => {
    if (el.nodeName === 'noteLink' && el.getAttribute('noteId')) out.push(el.getAttribute('noteId') as string)
    for (const c of el.toArray()) if (c instanceof Y.XmlElement) links(c, out)
    return out
  }
  for (const n of meta.values()) {
    if (!here(n)) continue
    const doc = ctx.sync.getDoc(noteDocName(n.id))
    if (!doc) continue
    for (const t of findAiTasks(doc)) for (const id of links(t.el)) if (here(meta.get(id)) && meta.get(id)!.title.startsWith('Result: ')) move.add(id)
  }
  if (move.size)
    await ctx.sync.change(WORKSPACE_DOC, (ws) => {
      move.forEach((id) => moveNote(ws, id, resultsId))
      binResults(ws, resultsId)
    })
  return move.size
}

/** A note's title, preview and tags in the list, after the server wrote in it (`edited`: and its time of last edit). */
export async function refreshMeta(ctx: Pick<Ctx, 'sync'>, noteId: string, edited = false) {
  const d = ctx.sync.getDoc(noteDocName(noteId))
  if (!d) return
  const ex = extractNote(d)
  await ctx.sync.change(WORKSPACE_DOC, (ws) =>
    updateNote(ws, noteId, { title: ex.title, snippet: ex.snippet, tags: ex.tags, links: ex.links, ...(edited ? { updatedAt: Date.now() } : {}) }),
  )
}

/** The most lines (paragraphs) and characters an outcome puts under its item; more goes in a result note. */
export const MAX_LINES = 40
export const MAX_CHARS = 8000

/** Would this outcome be cut short under its item? Then the whole of it goes in a result note too. */
export const overflows = (md: string) => md.trim().length > MAX_CHARS || flatLines(md).split('\n\n').length > MAX_LINES

/**
 * Paragraphs (from Markdown) to put under an item. Never cut silently: a long one (a plan with
 * several lists) once lost everything after its 8th line, the very questions the user had to answer,
 * and the link to its result note with them. Now it says where it was cut, and the link always stays.
 */
export function resultBlocks(md: string, link?: { id: string; title: string }, itemFor?: MdCtx['itemFor'], noteFor?: MdCtx['noteFor'], /** said at the end, however long the rest is */ tail = ''): Y.XmlElement[] {
  const all = flatLines(md.trim()).split('\n\n')
  let lines = all.slice(0, MAX_LINES)
  let cut = lines.length < all.length
  let total = 0
  lines = lines.filter((l) => {
    total += l.length
    if (total > MAX_CHARS) cut = true
    return total <= MAX_CHARS || l === lines[0]
  })
  if (cut) lines.push(link ? `… (cut off here: all of it is in the result note)` : '… (cut off here)')
  lines[lines.length - 1] += tail
  if (link) lines[lines.length - 1] += ` → [[${link.title}]]`
  return markdownToNodes(lines.join('\n\n'), { attach: () => null, noteFor: (t) => (link && t === link.title ? link.id : (noteFor?.(t) ?? null)), ...(itemFor ? { itemFor } : {}) }).filter(
    (b) => b.nodeName === 'paragraph',
  )
}

/** The same blocks, marked with when they were written (the app shows it above the reply, see REPLY_AT). */
function stamped(blocks: Y.XmlElement[], at = Date.now()): Y.XmlElement[] {
  for (const b of blocks) if (b.nodeName === 'paragraph') b.setAttribute(REPLY_AT, at as unknown as string)
  return blocks
}

/**
 * Only paragraphs go under a to-do, so lists, headings and quotes would be
 * lost (a question like "I need two things:\n1. …\n2. …" showed only its
 * first line). Every line becomes a paragraph of its own: list markers stay
 * as text ("• ", "1."), heading and quote marks and code fences go.
 */
export function flatLines(md: string): string {
  return md
    .split('\n')
    .filter((l) => !/^\s*(```|~~~)/.test(l))
    .map((l) =>
      l
        .replace(/^\s*>\s?/, '')
        .replace(/^\s*#{1,6}\s+/, '')
        .replace(/^\s*[-*+]\s+(\[[ xX]\]\s+)?/, '• ')
        .replace(/^\s*(\d+)[.)]\s+/, '$1\\. ')
        .trim(),
    )
    .filter(Boolean)
    .join('\n\n')
}

/**
 * Finish a task: done (ticked, with a summary), dropped (with the reason) or a question for you.
 * `details`: a longer write-up, as a result note in the "AI results" folder inside the task's folder, linked from the item.
 * `guard` is checked before anything is written and again as the outcome goes in.
 */
/**
 * An AI's write-up that mentions #ai-context (explaining the feature) would make its note a context note:
 * sent, in full, to every AI session after that. A word joiner after the # keeps it looking the same
 * without being a tag. Only the user tags a note as context.
 */
export const notContext = (md: string) => md.replace(/#(?=ai-context(?![\p{L}\p{N}_-]))/giu, '#\u2060')

/**
 * A note named in quotes ("Look at the preview in “Result: Workspace jobs list…”") becomes a link to it:
 * whatever an AI points the user at, they can tap to open. Only names of notes it may read; links stay as they are.
 */
export function linkQuoted(md: string, noteFor?: MdCtx['noteFor']): string {
  if (!noteFor) return md
  return md
    .split(/(\[\[[^\]]*\]\])/)
    .map((part, i) =>
      i % 2
        ? part
        : part.replace(/[“"]([^“”"\n\[\]]{3,150})[”"]/g, (all, name: string) => (noteFor(name) ? `[[${name.trim()}]]` : all)),
    )
    .join('')
}

export async function writeOutcome(
  ctx: Ctx,
  note: NoteData,
  aiId: string,
  o: {
    status: Extract<AiStatus, 'done' | 'dropped' | 'question'>
    words: string
    details?: string
    /** done, and the user has this to do now (test it, run a command…): see NEEDS_YOU_MARK. Unset: found in `words` if it says so. */
    needs?: string
    by: string
    key: string
    guard: (t: AiTask) => void
    /** [[noteId:aiId]] links to one to-do: where it is (only among the notes the AI may read) */
    itemFor?: MdCtx['itemFor']
    /** [[Note title]] links in what it wrote: the note with that title (only among the notes the AI may read) */
    noteFor?: MdCtx['noteFor']
  },
): Promise<{ item: string; link?: { id: string; title: string }; asked: boolean; needs: string | null; left: string[] }> {
  const item = await changeTask(
    ctx,
    note.id,
    aiId,
    (t) => {
      o.guard(t)
      return itemLine(t)
    },
    `Before ${o.by} wrote in it`,
  )
  let link: { id: string; title: string } | undefined
  // the data: pictures in `details` that weren't kept (cut off, too big…)
  const left: string[] = []
  // too long to go whole under the item (a long question): the whole of it in a result note as well, so nothing is lost
  const details = (o.details || (overflows(o.words) ? o.words : '')) && notContext(o.details || o.words).trim()
  if (details) {
    const title = `Result: ${item}`.slice(0, 120)
    let id = ''
    let results: string | null = null
    let made = false
    await ctx.sync.change(WORKSPACE_DOC, (ws) => {
      const before = listFolders(ws).length
      results = resultsFolder(ws, note.folderId)
      made = listFolders(ws).length > before
      id = createNote(ws, { title, folderId: resultsBinder(ws, note.folderId) })
    })
    // the folder's first: the results written before it go in with it
    if (made && results) await tidyResults(ctx, note.folderId ?? null, results)
    const attach = inlineImageAttacher(ctx.store)
    await ctx.sync.change(noteDocName(id), (doc) => {
      const head = markdownToNodes(`# ${title}`, { attach: () => null, noteFor: () => null })
      // a result always leads back to the to-do it came from (opens its note at that to-do), and to that note
      const from = note.title || 'Untitled'
      const body = markdownToNodes(`${clipText(details, 200_000)}\n\n*${o.status === 'question' ? 'Asked' : 'Written'} by ${o.by} for the to-do* [[${note.id}:${aiId}]] *in* [[${from}]]`, {
        attach,
        noteFor: (t) => (t === from ? note.id : (o.noteFor?.(t) ?? null)),
        itemFor: (n, a) => (n === note.id && a === aiId ? { noteId: note.id, title: from, text: item } : (o.itemFor?.(n, a) ?? null)),
      })
      // (its last line: when it was finished, shown under the title)
      stamped(body.slice(-1))
      getContent(doc).insert(0, [...head, ...body])
    })
    left.push(...attach.left)
    await refreshMeta(ctx, id)
    link = { id, title }
  }
  // which skills it followed or wrote (skillLog.ts): said under the to-do. A question isn't the end of it yet
  const titleOf = (id: string) => {
    const n = ctx.sync.noteMeta().get(id)
    return n && !n.trashedAt ? n.title : null
  }
  const noted = o.status === 'question' ? null : new SkillLog(ctx.store).take(aiId)
  const skills = noted && skillWords(noted, titleOf)
  // …and the ones it suggests, each on a line with its buttons (not one you decided on meanwhile, in Settings)
  const ideas = (noted?.ideas ?? []).flatMap((id) => ideaById(ctx.store, id) ?? [])
  const skillOr: MdCtx['noteFor'] = (t) => skills?.ids.get(t) ?? o.noteFor?.(t) ?? null
  let asked = false
  // only a finished to-do hands something over (a question already waits on the user)
  const said = o.needs?.replace(/\s+/g, ' ').trim().slice(0, 300)
  let needs = o.status === 'done' ? (said || needsYouIn(o.words)) : null
  await changeTask(ctx, note.id, aiId, (t) => {
    o.guard(t)
    asked = t.ask
    const now = Date.now()
    // an answer to your question about it: it's back with you to decide anyway
    if (asked) needs = null
    if (t.ask && o.status !== 'question') {
      // only a question about it (ASK_PREFIX): the answer goes under it, and it's back with the user, undecided
      setAiAttrs(t.el, { status: null, ask: null, at: null, lease: null, note: null, key: null, seen: null, needs: null, later: null, laterWhy: null, by: o.by })
    } else {
      setAiAttrs(t.el, { status: o.status, at: now, lease: null, note: null, by: o.by, key: o.key, needs: needs ?? null, later: null, laterWhy: null })
      if (o.status === 'done') t.el.setAttribute('checked', true as unknown as string)
    }
    const mark = asked && o.status !== 'question' ? (o.status === 'dropped' ? '🚫 Couldn’t answer:' : ANSWER_MARK) : o.status === 'done' ? '✅' : o.status === 'dropped' ? '🚫 Dropped:' : '❓'
    // stamped with who did it: the AI that really worked on it ("qwen3:8b – nodaro"), so every answer says so
    t.el.push(stamped(resultBlocks(`${mark} *${o.by}:* ${notContext(linkQuoted(o.words, o.noteFor))}`, link, o.itemFor, skillOr, skills?.words), now))
    // its own line (and not only when the AI said it apart): what's over to you can't hide in a long summary
    if (needs) t.el.push(stamped(resultBlocks(`${NEEDS_YOU_MARK} ${notContext(linkQuoted(needs, o.noteFor))}`, undefined, o.itemFor, o.noteFor), now))
    for (const idea of ideas) {
      const { words, title } = ideaLine(idea, titleOf)
      const line = stamped(resultBlocks(words, undefined, undefined, (x) => (x === title ? idea.replaces!.id : null)), now)
      line[0]?.setAttribute(SKILL_IDEA, idea.id)
      t.el.push(line)
    }
  })
  await refreshMeta(ctx, note.id)
  ctx.notifier?.aiTask(
    {
      title: asked && o.status === 'done' ? `${o.by} answered: ${item}` : needs ? `For you: ${item}` : o.status === 'done' ? `Done: ${item}` : o.status === 'dropped' ? `Dropped: ${item}` : `${o.by} has a question`,
      message: (o.status === 'question' ? `${item}: ${o.words}` : needs ? `${NEEDS_YOU_MARK} ${needs}` : o.words).slice(0, 400),
      link: `nodaro://open?note=${note.id}&item=${aiId}`,
      failed: false,
    },
    note.id,
    aiId,
  )
  return { item, link, asked, needs, left }
}

/**
 * Something more for the user on a finished to-do, found after it was written (its commit wasn't pushed, a pull
 * request to merge): added to what it already needs, as a 👉 For you: line of its own.
 */
export async function addNeedsYou(ctx: Pick<Ctx, 'sync'>, noteId: string, aiId: string, what: string): Promise<void> {
  const line = what.replace(/\s+/g, ' ').trim().slice(0, 300)
  if (!line) return
  await changeTask(ctx as Ctx, noteId, aiId, (t) => {
    if (t.status !== 'done') return
    // (something new: no longer saved for later)
    setAiAttrs(t.el, { later: null, laterWhy: null, needs: t.needs ? `${t.needs} · ${line}`.slice(0, 600) : line })
    t.el.push(stamped(resultBlocks(`${NEEDS_YOU_MARK} ${line}`)))
  }).catch(() => {})
}
