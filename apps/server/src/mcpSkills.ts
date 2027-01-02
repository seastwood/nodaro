import { WORKSPACE_DOC, effectiveFolderId, findTags, folderRules, listFolders, noteDocName, noteToMarkdown, type NoteData } from '@nodaro/core'
import type { SyncEngine } from './sync'
import { packageFolders, type ContextView } from './mcpContext'

/**
 * Skills: how-tos the AI loads only when it needs them
 * ====================================================
 *
 * A skill is a note with steps for a kind of work ("Release the iOS app",
 * "Write a result note the way I like"). Unlike #ai-context, which every
 * session reads in full, only a skill's name and its first line are sent as
 * an app connects; use_skill reads the whole note when the work matches. So
 * the user can keep many skills without each session paying for all of them.
 *
 * A note is a skill when it is
 *  - in a folder called “Skills” (or one inside it) that the app may see, or
 *  - tagged #ai-skill (in its title or first line, on a line of its own, or as the very
 *    last word: a note that only mentions the tag in a sentence isn't one), or
 *  - in a “Skills” folder at the top level: those are for every AI app, even
 *    one whose key sees only a project's folder (never a locked one, or one
 *    kept out of search).
 *
 * The first line after the title says when to use it ("Use when …"): that's
 * all an app sees until it asks for the rest.
 */

export const SKILL_TAG = 'ai-skill'
export const SKILLS_FOLDER = 'skills'
/** how much of the skills list goes in what an app is told as it connects (~500 tokens) */
const INDEX_CHARS = 2_000
const SUMMARY_CHARS = 160

export interface Skill {
  note: NoteData
  /** the first line after its title */
  summary: string
}

export const isSkillsName = (name: string | undefined) => (name ?? '').trim().toLowerCase() === SKILLS_FOLDER

/** Top-level “Skills” folders (and the folders inside them), shared with every app; locked and archived ones never. */
function sharedSkillFolders(sync: SyncEngine): Set<string> {
  const ws = sync.getDoc(WORKSPACE_DOC)
  const all = ws ? listFolders(ws).filter((f) => !f.trashedAt) : []
  const rules = folderRules(all)
  const hidden = (id: string) => Boolean(rules.get(id)?.lockedBy || rules.get(id)?.noSearch || rules.get(id)?.archivedBy)
  const out = new Set(all.filter((f) => !f.parentId && isSkillsName(f.name) && !hidden(f.id)).map((f) => f.id))
  let grew = true
  while (grew) {
    grew = false
    for (const f of all) if (f.parentId && out.has(f.parentId) && !out.has(f.id) && !hidden(f.id)) (out.add(f.id), (grew = true))
  }
  return out
}

/** Is this folder (one the app sees) a “Skills” folder or inside one. */
function inSkillsFolder(v: ContextView, folderId: string | null): boolean {
  const seen = new Set<string>()
  for (let id = folderId; id && v.folders.has(id) && !seen.has(id); id = v.folders.get(id)!.folder.parentId) {
    seen.add(id)
    if (isSkillsName(v.folders.get(id)!.folder.name)) return true
  }
  return false
}

const hasTag = (text: string) => findTags(text).some((t) => t.tag.toLowerCase() === SKILL_TAG)

/** Is the tag there to say "this is a skill", and not just mentioned in what the note tells? */
function markedAsSkill(sync: SyncEngine, n: NoteData): boolean {
  if (hasTag(n.title)) return true
  const doc = sync.getDoc(noteDocName(n.id))
  if (!doc) return false
  const lines = noteToMarkdown(doc, { attachmentText: false })
    .split('\n')
    .map((l) => l.replace(/^\s*(?:#+\s+|[-*>]\s+(?:\[[ xX]\]\s+)?|\d+\.\s+)/, '').trim())
    .filter(Boolean)
  const tagged = lines.filter((l) => hasTag(l))
  // (not in its typed text: read from handwriting, where it was written to be a tag)
  if (!tagged.length) return true
  const first = lines[0]?.replace(/\\/g, '') === n.title.trim() ? lines.slice(0, 2) : lines.slice(0, 1)
  return first.some((l) => hasTag(l)) || tagged.some((l) => /^(?:#[\p{L}][\p{L}\p{N}_-]*\s*)+$/u.test(l)) || new RegExp(`\\s#${SKILL_TAG}$`, 'i').test(lines[lines.length - 1])
}

function summaryOf(sync: SyncEngine, n: NoteData): string {
  const doc = sync.getDoc(noteDocName(n.id))
  if (!doc) return ''
  const lines = noteToMarkdown(doc, { attachmentText: false })
    .split('\n')
    .map((l) =>
      l
        .replace(/^#+\s*|^[-*>]\s+|^\d+\.\s+/, '')
        .replace(new RegExp(`(^|\\s)#${SKILL_TAG}\\b`, 'gi'), '$1')
        .trim(),
    )
    .filter(Boolean)
  if (lines[0] === n.title.trim()) lines.shift()
  const s = lines[0] ?? ''
  return s.length > SUMMARY_CHARS ? s.slice(0, SUMMARY_CHARS - 1).trimEnd() + '…' : s
}

/** Every skill this app may use, by title. */
export function skillsFor(sync: SyncEngine, v: ContextView): Skill[] {
  const shared = sharedSkillFolders(sync)
  const foreign = packageFolders(sync)
  const out: Skill[] = []
  for (const n of v.meta.values()) {
    if (n.trashedAt || n.template || n.archivedAt) continue
    const f = effectiveFolderId(n, v.liveFolders)
    if (f && foreign.has(f)) continue
    const readable = v.canRead(n)
    const isSkill = (f !== null && shared.has(f)) || (readable && (inSkillsFolder(v, f) || (n.tags.includes(SKILL_TAG) && markedAsSkill(sync, n))))
    if (isSkill) out.push({ note: n, summary: '' })
  }
  out.sort((a, b) => a.note.title.localeCompare(b.note.title))
  for (const s of out) s.summary = summaryOf(sync, s.note)
  return out
}

const line = (s: Skill) => `- ${s.note.title || 'Untitled'} (id: ${s.note.id})${s.summary ? ` – ${s.summary}` : ''}`

/** The skills list for an app as it connects: names and first lines, up to INDEX_CHARS. */
export function skillsIndex(list: Skill[], max = INDEX_CHARS): string {
  const lines: string[] = []
  let used = 0
  for (const s of list) {
    const l = line(s)
    if (used + l.length > max) {
      lines.push(`…and ${list.length - lines.length} more (use_skill with no skill lists them all).`)
      break
    }
    lines.push(l)
    used += l.length + 1
  }
  return lines.join('\n')
}

/** The likeliest for this work first: those whose name or first line share words with it, then those used most. */
export function likeliest(list: Skill[], words: string[], uses: Record<string, { times: number }>): Skill[] {
  const parts = (s: string) => new Set(s.toLowerCase().split(/[^\p{L}\p{N}_]+/u))
  const score = new Map(
    list.map((s) => {
      const title = parts(s.note.title)
      const summary = parts(s.summary)
      return [s, words.reduce((n, w) => n + (title.has(w) ? 3 : summary.has(w) ? 1 : 0), 0)]
    }),
  )
  return [...list].sort((a, b) => score.get(b)! - score.get(a)! || (uses[b.note.id]?.times ?? 0) - (uses[a.note.id]?.times ?? 0) || a.note.title.localeCompare(b.note.title))
}

/** How many of them an app hears about as it connects (the rest it finds with use_skill). */
export function announced(list: Skill[], max = INDEX_CHARS): number {
  let used = 0
  const at = list.findIndex((s) => (used += line(s).length + 1) - 1 > max)
  return at < 0 ? list.length : at
}

/** A skill by id or title (exact, then a unique part of a title). */
export function findSkill(list: Skill[], ref: string): Skill | { many: Skill[] } | null {
  const s = ref.trim()
  const lower = s.toLowerCase()
  const byId = list.find((k) => k.note.id === s)
  if (byId) return byId
  const exact = list.filter((k) => k.note.title.trim().toLowerCase() === lower)
  if (exact.length) return exact[0]
  const part = list.filter((k) => k.note.title.toLowerCase().includes(lower))
  if (part.length === 1) return part[0]
  return part.length ? { many: part } : null
}

/** A skill's whole text as Markdown. */
export function skillText(sync: SyncEngine, n: NoteData): string {
  const doc = sync.getDoc(noteDocName(n.id))
  const md = doc ? noteToMarkdown(doc, { attachmentText: true }).trim() : ''
  return md.replace(new RegExp(`(^|\\s)#${SKILL_TAG}\\b`, 'gi'), '$1').trim()
}

export const linesOf = (list: Skill[]) => list.map(line).join('\n')
