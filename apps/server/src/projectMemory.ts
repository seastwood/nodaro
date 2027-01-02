import { WORKSPACE_DOC, folderRules, getContent, listFolders, noteDocName, noteReadOnly, noteToMarkdown, plainOf, type NoteData } from '@nodaro/core'
import * as Y from 'yjs'
import { markdownToNodes } from './importNotes'
import { addIdea, listIdeas, settleLine, type IdeaLinks, type SkillIdea } from './skillIdeas'
import { SkillError, cleanText, linksFrom, notingLinks, onlySteps, outsideCode, type LinkFinders } from './skillImport'
import { hashOf, type SkillLog } from './skillLog'
import type { Store } from './store'
import type { SyncEngine } from './sync'
import { snapshotNow } from './versions'

/**
 * A project's memory note
 * =======================
 *
 * Two parts. What's under the heading “Always true” (rules, traps, where things are) goes into every session, so it has
 * a size limit. The rest is a diary that only grows: a session isn't given it, and looks things up in it (read_note's
 * `find`). A note without that heading works as before: each session gets its newest entries (projects.ts).
 *
 * The first “Always true” and each later tidy-up are only suggested by an AI (suggest_memory), with the same box as a
 * suggested skill (skillIdeas.ts). Once you add it, that part is replaced, and the note as it was is in its history.
 * The diary is never touched.
 */

export const ALWAYS = 'Always true'
export const DIARY = 'Diary'
/** how much fits under “Always true” (about 1,000 tokens) */
export const ALWAYS_MAX = 4_000
/** a memory shorter than this fits in a session as it is */
const SPLIT_FROM = 6_000
/** a tidy-up is asked for at most this often, and only once this much was added to the note */
const TIDY_MS = 14 * 86_400_000
const TIDY_GROWN = 20_000
const TIDIED = 'memoryTidied'

const isHeading = (c: unknown): c is Y.XmlElement => c instanceof Y.XmlElement && c.nodeName === 'heading'
const levelOf = (h: Y.XmlElement) => Number(h.getAttribute('level')) || 1
const wordsOf = (c: unknown) => (c instanceof Y.XmlElement ? plainOf(c).trim() : '')
const isAlways = (c: unknown) => isHeading(c) && wordsOf(c).replace(/:$/, '').toLowerCase() === ALWAYS.toLowerCase()

/** Where “Always true” is: its heading, and the block after its last one. It ends at a heading as high, or where the diary begins. */
function alwaysAt(root: Y.XmlFragment): { heading: number; end: number } | null {
  const kids = root.toArray()
  const heading = kids.findIndex(isAlways)
  if (heading < 0) return null
  const level = levelOf(kids[heading] as Y.XmlElement)
  const after = kids.findIndex((c, i) => i > heading && isHeading(c) && (levelOf(c) <= level || /^(diary$|\d{4}-\d\d-\d\d)/i.test(wordsOf(c))))
  return { heading, end: after < 0 ? kids.length : after }
}

/** What's under “Always true”, as Markdown; null without that heading. */
export function alwaysText(doc: Y.Doc): string | null {
  const root = getContent(doc)
  const at = alwaysAt(root)
  if (!at) return null
  const part = new Y.Doc()
  getContent(part).insert(0, root.slice(at.heading + 1, at.end).map((c) => c.clone() as Y.XmlElement))
  const md = noteToMarkdown(part).trim()
  part.destroy()
  return md
}

/** The memory note of the project this key is for. */
export const memoryNoteOf = (store: Store, keyId: string): string | null =>
  (store.getSetting<{ keyId?: string | null; memoryNoteId?: string | null }[]>('projects') ?? []).find((p) => p.keyId === keyId)?.memoryNoteId ?? null
export const isMemoryNote = (store: Store, noteId: string): boolean =>
  (store.getSetting<{ memoryNoteId?: string | null }[]>('projects') ?? []).some((p) => p.memoryNoteId === noteId)

type Tidied = Record<string, { at: number; size: number }>

/** Is it time to ask an AI for a first “Always true”, or for a tidy-up? (`size`: the whole note's, as Markdown) */
export function memoryDue(store: Store, sync: SyncEngine, noteId: string, size: number, always: string | null, now = Date.now()): { first: boolean; from: number } | null {
  const last = store.getSetting<Tidied>(TIDIED)?.[noteId]
  if (last && now - last.at < TIDY_MS) return null
  const first = !always
  const due = last ? size - last.size > TIDY_GROWN : first ? size > SPLIT_FROM : size > TIDY_GROWN
  if (!due && !(always && always.length > ALWAYS_MAX)) return null
  if (listIdeas(store, sync).some((i) => i.memory && i.replaces?.id === noteId)) return null
  // (what's above the diary may have changed since, by at most its limit)
  return { first, from: Math.max(0, (last?.size ?? 0) - ALWAYS_MAX) }
}

/** What a session is told about the memory when it has an “Always true”: that part, and how to look in the diary. */
export function alwaysSection(always: string, noteId: string, room: number): string {
  const diary = `### ${DIARY}\n\nDated entries of what was done and why, not shown here. When your work touches something, look it up there first: read_note("${noteId}", find: "a word or two").`
  const max = Math.min(ALWAYS_MAX, Math.max(500, room - diary.length - ALWAYS.length - 8))
  const cut = '\n…(cut off here: read_note has the rest)'
  const text = always.length > max ? always.slice(0, max - cut.length).trimEnd() + cut : always
  return `### ${ALWAYS}\n\n${text}\n\n${diary}`
}

export const ALWAYS_RULE = ` Something every session must know (a rule, a trap, where a thing is) goes under “${ALWAYS}” instead (append_to_note with under: "${ALWAYS}"), in a line or two: that part holds ${ALWAYS_MAX} characters.`

/** Asks the session to suggest a first “Always true”, or a tidy-up. */
export function dueWords(due: { first: boolean; from: number }, noteId: string): string {
  const what = `Before complete_task, suggest_memory with your text for “${ALWAYS}” (at most ${ALWAYS_MAX} characters): the rules, traps and places any work here needs, not what was done. The user reads it and adds it or not; change nothing in the note for this yourself.`
  return due.first
    ? `One thing more with your to-do: this memory has no “${ALWAYS}” part yet, so sessions only see its newest entries. Read the whole note once (read_note "${noteId}", images: false; when it says there's more, go on with from). ${what}`
    : `One thing more with your to-do: “${ALWAYS}” is due for a tidy-up. Look at the diary's newer entries (read_note "${noteId}", images: false${due.from ? `, from: ${due.from}` : ''}) for what belongs in it, and at what in it is no longer true or can be shorter. ${what}`
}

interface Ctx {
  store: Store
  sync: SyncEngine
  log: SkillLog
}

/** An AI's text for “Always true”: kept as a suggestion until you decide. */
export async function suggestMemory(ctx: Ctx, a: { note: NoteData; text: string; why: string; by: string; todo: { noteId: string; aiId: string } | null; links: LinkFinders }): Promise<SkillIdea> {
  const steps = cleanText(a.text).trim()
  if (!steps) throw new SkillError(`Give the whole text for “${ALWAYS}”.`)
  if (steps.length > ALWAYS_MAX) throw new SkillError(`That’s ${steps.length} characters; “${ALWAYS}” holds ${ALWAYS_MAX}. Keep what every session needs: the rest is in the diary.`)
  const doc = ctx.sync.getDoc(noteDocName(a.note.id))
  if (!doc) throw new SkillError('The memory note couldn’t be opened.')
  const to: IdeaLinks = { notes: {}, items: {} }
  const nodes = () => blocks(steps, notingLinks(a.links, to))
  if (!onlySteps((d) => getContent(d).insert(0, nodes()))) throw new SkillError('It can’t hold to-dos or the tags #ai-context and #ai-skill. Leave them out.')
  const trial = new Y.Doc()
  getContent(trial).insert(0, [headingOf(ALWAYS), ...nodes()])
  const whole = alwaysAt(getContent(trial))!.end === getContent(trial).length
  trial.destroy()
  if (!whole) throw new SkillError(`Give only what goes under “${ALWAYS}”: no dated headings, and no “${DIARY}”.`)
  const made = addIdea(ctx.store, {
    memory: true,
    name: a.note.title.trim() || 'Memory',
    when: '',
    steps,
    why: cleanText(a.why).replace(/\s+/g, ' ').trim().slice(0, 300),
    by: a.by,
    folder: a.note.folderId ?? null,
    replaces: { id: a.note.id, was: hashOf(alwaysText(doc) ?? '') },
    todo: a.todo ? `${a.todo.noteId}:${a.todo.aiId}` : null,
    links: to,
  })
  if (!made) throw new SkillError('The user has many suggestions waiting already. Leave this one out.')
  ctx.store.setSetting(TIDIED, { ...ctx.store.getSetting<Tidied>(TIDIED), [a.note.id]: { at: Date.now(), size: noteToMarkdown(doc).trim().length } })
  if (a.todo) ctx.log.suggested(made.idea.id, a.todo.aiId)
  if (made.instead) await settleLine(ctx.sync, made.instead, 'newer')
  return made.idea
}

/** (a heading in it may not end the part it's in) */
function blocks(md: string, links: LinkFinders, under = 2): (Y.XmlElement | Y.XmlText)[] {
  const lower = outsideCode(md, (t) => t.replace(/^(#{1,6})(?=\s)/gm, (h) => '#'.repeat(Math.min(6, Math.max(under + 1, h.length)))))
  return markdownToNodes(lower, { attach: () => null, noteFor: () => null, keepTags: true, ...links })
}

const headingOf = (text: string, level = 2) => {
  const h = new Y.XmlElement('heading')
  h.setAttribute('level', level as unknown as string)
  h.insert(0, [new Y.XmlText(text)])
  return h
}

/** You tapped Add: this is what “Always true” says now. */
export async function acceptMemory(ctx: Pick<Ctx, 'store' | 'sync'>, idea: SkillIdea): Promise<{ id: string; title: string }> {
  const id = idea.replaces!.id
  const note = ctx.sync.noteMeta().get(id)
  const doc = note && !note.trashedAt ? ctx.sync.getDoc(noteDocName(id)) : null
  if (!note || !doc) throw new SkillError('The memory note isn’t there any more.')
  const ws = ctx.sync.getDoc(WORKSPACE_DOC)
  if (noteReadOnly(note, folderRules(ws ? listFolders(ws) : [])).readOnly) throw new SkillError(`“${note.title}” is read only.`)
  if (hashOf(alwaysText(doc) ?? '') !== idea.replaces!.was) throw new SkillError(`“${ALWAYS}” was changed after this was suggested, so adding it would undo that.`)
  snapshotNow(ctx.store, noteDocName(id), doc, `Before “${ALWAYS}” was changed`)
  await ctx.sync.change(noteDocName(id), (d) => {
    const root = getContent(d)
    const at = alwaysAt(root)
    if (at) {
      const level = levelOf(root.get(at.heading) as Y.XmlElement)
      if (at.end > at.heading + 1) root.delete(at.heading + 1, at.end - at.heading - 1)
      root.insert(at.heading + 1, blocks(idea.steps, linksFrom(idea), level))
      return
    }
    // above the diary: after the title and the line that says what the note is
    const kids = root.toArray()
    let to = kids.length && wordsOf(kids[0]) === note.title.trim() ? 1 : 0
    if (to && kids[to] instanceof Y.XmlElement && (kids[to] as Y.XmlElement).nodeName === 'paragraph' && !/^\d{4}-\d\d-\d\d/.test(wordsOf(kids[to]))) to++
    const next = kids[to]
    root.insert(to, [headingOf(ALWAYS), ...blocks(idea.steps, linksFrom(idea)), ...(isHeading(next) && levelOf(next) <= 2 ? [] : [headingOf(DIARY)])])
  })
  return { id, title: note.title }
}

/**
 * An AI adds to a memory note (append_to_note): “Always true” has its limit and is only begun by you, and the diary's
 * entries don't end up in it. `at`: where it goes, when that's settled here.
 */
export function checkMemoryAdd(doc: Y.Doc, under: string, md: string): { diaryFirst: boolean; at?: number } {
  let begins = false
  outsideCode(md, (t) => ((begins ||= new RegExp(`^[ \\t>]*(?:#{1,6}[ \\t]+)?[*_]*${ALWAYS}[*_]*:?[*_]*[ \\t]*#*[ \\t]*$`, 'im').test(t)), t))
  if (begins) throw new SkillError(`The user decides what “${ALWAYS}” says: suggest it with suggest_memory${alwaysText(doc) === null ? '' : `, or add a line to it with under: "${ALWAYS}"`}.`)
  const root = getContent(doc)
  const part = alwaysAt(root)
  if (!part) return { diaryFirst: false }
  const plain = (s: string) => s.replace(/^#+\s*/, '').trim().toLowerCase()
  const itself = plain(under).replace(/:$/, '') === ALWAYS.toLowerCase()
  const named = root.toArray().findIndex((c) => isHeading(c) && plain(wordsOf(c)) === plain(under))
  const into = itself || (under !== '' && named > part.heading && named < part.end)
  const size = alwaysText(doc)!.length
  if (into && size + md.length > ALWAYS_MAX)
    throw new SkillError(`“${ALWAYS}” has room for ${Math.max(0, ALWAYS_MAX - size)} more characters (of ${ALWAYS_MAX}), as every session gets it. Add this to the diary (without under), or suggest a shorter whole with suggest_memory.`)
  return { diaryFirst: !under && part.end === root.length, ...(itself ? { at: part.end } : {}) }
}
export const diaryHeading = () => headingOf(DIARY)

/** read_note's `find`: the entries of a long note with these words, the last ones when they're too many. */
export function findEntries(md: string, find: string, max = 12_000): string {
  const words = find.toLowerCase().split(/\s+/).filter(Boolean)
  const entries: { heading: string; text: string }[] = []
  let heading = ''
  let fence = false
  let blank = true
  for (const line of md.split('\n')) {
    const isHead = !fence && /^#{1,6} /.test(line)
    if (isHead) heading = line
    if (isHead || (!fence && (/^(?:[-*+]|\d+[.)]) /.test(line) || (blank && /^\S/.test(line)))) || !entries.length) entries.push({ heading: isHead ? '' : heading, text: line })
    else entries[entries.length - 1].text += `\n${line}`
    if (/^\s*(```|~~~)/.test(line)) fence = !fence
    blank = !line.trim()
  }
  const scored = entries.map((e) => ({ e, n: words.filter((w) => `${e.heading}\n${e.text}`.toLowerCase().includes(w)).length }))
  const best = Math.max(0, ...scored.map((s) => s.n))
  if (!best) return `Nothing in this note has “${find}”. Try another word, or search_notes.`
  const found = scored.filter((s) => s.n === best).map((s) => s.e)
  const shown: string[] = []
  let size = 0
  for (const e of [...found].reverse()) {
    const text = `${e.heading ? `${e.heading}\n` : ''}${e.text.trimEnd()}`
    if (shown.length && size + text.length > max) break
    shown.unshift(text.length > max ? `${text.slice(0, max)}…` : text)
    size += text.length
  }
  return `${found.length} part${found.length === 1 ? '' : 's'} of this note with ${best < words.length ? 'some of the words' : 'the words'} “${find}”${shown.length < found.length ? `, the last ${shown.length} shown` : ''}:\n\n${shown.join('\n\n')}`
}
