import path from 'node:path'
import * as Y from 'yjs'
import { WORKSPACE_DOC, createFolder, createNote, encryptedFolderOf, extractNote, extractTasks, folderRules, getContent, listFolders, newId, noteDocName, noteReadOnly, noteToMarkdown, updateNote, type NoteData } from '@nodaro/core'
import { markdownToNodes } from './importNotes'
import { SKILL_TAG, isSkillsName, type Skill } from './mcpSkills'
import { addIdea, settleLine, type IdeaLinks, type SkillIdea } from './skillIdeas'
import { hashOf, type SkillLog } from './skillLog'
import type { Store } from './store'
import type { SyncEngine } from './sync'
import { snapshotNow } from './versions'
import { fetchWithLimit } from './webImport'
import { readZip } from './zip'

/**
 * Skills from GitHub
 * ==================
 *
 * Many people share skills for Claude and other AIs as folders with a SKILL.md
 * (its name, when to use it, the steps). Here one becomes a skill of yours: a
 * note in the top-level “Skills” folder (mcpSkills.ts).
 *
 * A skill is something your AI will follow, written by a stranger. So:
 *  - you read it first, and what's added is exactly the text you were shown:
 *    it comes from the same copy of the repository, kept here meanwhile;
 *  - text you couldn't see (HTML comments, invisible characters) is taken out;
 *  - only SKILL.md comes along. Scripts and other files beside it are neither
 *    copied nor run: the note links to them, as they were in that commit;
 *  - nothing in it becomes a to-do of yours, or a tag that means something to AI.
 */

export class SkillError extends Error {}

const MAX_ZIP = 100 * 1024 * 1024
/** a longer SKILL.md isn't offered */
const MAX_SKILL = 200_000
/** how many are read, and how much text in all (a repository made to keep the server busy) */
const MAX_SKILLS = 1500
const MAX_TEXT = 20_000_000
const MAX_FILES = 40
/** how long a looked-up repository is kept, and how many */
const KEEP_MS = 60 * 60_000
const KEEP = 3

export interface FoundSkill {
  /** its folder in the repository ('' = the top) */
  path: string
  name: string
  /** when to use it */
  description: string
  /** how long the note will be, in characters */
  size: number
  /** the other files in its folder */
  files: string[]
  /** the note's text, as shown and as added */
  text: string
}
export interface SkillRepo {
  key: string
  repo: string
  commit: string
  skills: FoundSkill[]
  /** there were more, or some too long */
  left: number
}

/** "owner/repo", or an address on github.com (also of a folder or file in it). */
export function githubPlace(input: string): { owner: string; repo: string; ref: string; path: string } {
  const s = input.trim().replace(/^(?:https?:\/\/)?(?:www\.)?github\.com\//i, '').replace(/[?#].*$/, '').replace(/\/+$/, '')
  const [owner = '', name = '', kind, ref, ...rest] = s.split('/')
  const repo = name.replace(/\.git$/, '')
  const ok = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/.test(owner) && /^[\w.-]{1,100}$/.test(repo) && !/^\.+$/.test(repo)
  if (!ok || (kind !== undefined && !/^(?:tree|blob)$/.test(kind))) throw new SkillError('Enter the address of a GitHub repository, like github.com/anthropics/skills.')
  if (ref !== undefined && (!/^[\w.-]{1,100}$/.test(ref) || /^\.+$/.test(ref))) throw new SkillError('That branch can’t be read from the address. Use the repository’s own address.')
  let within = rest.join('/')
  try {
    within = decodeURIComponent(within)
  } catch {
    /* as it is */
  }
  return { owner, repo, ref: ref ?? 'HEAD', path: within.replace(/(^|\/)SKILL\.md$/i, '') }
}

/** Characters nobody sees, which could tell an AI something you didn't read. */
const INVISIBLE = /[\u00AD\u2800\u034F\u061C\u115F\u1160\u17B4\u17B5\u180B-\u180F\u200B-\u200F\u202A-\u202E\u2060-\u206F\u3164\uFE00-\uFE0F\uFEFF\uFFA0\uFFF0-\uFFFB\u{1D173}-\u{1D17A}\u{E0000}-\u{E0FFF}]/gu

/** The name and description at the top of a SKILL.md, and the rest. */
export function readSkillFile(raw: string): { name: string; description: string; body: string } {
  const text = raw.replace(/\r\n?/g, '\n').replace(INVISIBLE, '')
  const m = /^\s*---[ \t]*\n([\s\S]*?)\n---[ \t]*(?:\n|$)/.exec(text)
  if (!m) return { name: '', description: '', body: text.trim() }
  const lines = m[1].split('\n')
  /** a field of plain YAML: on its line, in quotes, or in the indented lines under it */
  const field = (name: string) => {
    const at = lines.findIndex((l) => l.startsWith(`${name}:`))
    if (at < 0) return ''
    const parts = [lines[at].slice(name.length + 1).trim().replace(/^[>|][+-]?\d?$/, '')]
    for (let i = at + 1; i < lines.length && (/^\s+\S/.test(lines[i]) || !lines[i].trim()); i++) parts.push(lines[i].trim())
    const v = parts.filter(Boolean).join(' ')
    if (/^"[\s\S]*"$/.test(v)) return v.slice(1, -1).replace(/\\(["\\])/g, '$1').replace(/\\n/g, ' ').trim()
    if (/^'[\s\S]*'$/.test(v)) return v.slice(1, -1).replace(/''/g, "'").trim()
    return v
  }
  return { name: field('name'), description: field('description'), body: text.slice(m[0].length).trim() }
}

/** Change Markdown, but not what's in its code blocks and `code`. */
export function outsideCode(md: string, change: (s: string) => string): string {
  const code = /^[ \t]*(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:^[ \t]*\1[`~]*[ \t]*$|(?![\s\S]))|(?<!`)(`+)(?!`)[^\n]*?[^`\n]\2(?!`)/gm
  let out = ''
  let last = 0
  for (const m of md.matchAll(code)) {
    out += change(md.slice(last, m.index)) + m[0]
    last = m.index + m[0].length
  }
  return out + change(md.slice(last))
}

const encodePath = (p: string) => p.split('/').map(encodeURIComponent).join('/')

/** The note's text (Markdown, without its title) for a skill. */
function skillMarkdown(s: { description: string; body: string; path: string; files: string[] }, at: { repo: string; commit: string }): string {
  const link = (p: string) => `https://github.com/${at.repo}/blob/${at.commit}/${encodePath(p)}`
  /** where a link in it goes: its own files are on GitHub */
  const target = (to: string) => {
    if (/^(?:https?:|mailto:|#)/i.test(to)) return to
    if (/^[a-z][a-z0-9+.-]*:/i.test(to) || to.startsWith('//')) return '#'
    const [name, hash] = to.split('#')
    let file = name
    try {
      file = decodeURIComponent(name)
    } catch {
      /* as it is */
    }
    const full = path.posix.normalize(path.posix.join(file.startsWith('/') ? '' : s.path, file)).replace(/^\/+/, '')
    return full.startsWith('..') ? '#' : `${link(full)}${hash ? `#${hash}` : ''}`
  }
  const clean = (md: string) =>
    outsideCode(md, (t) =>
      t
        .replace(/<!--[\s\S]*?(?:-->|$)/g, '')
        // a checklist in it is steps, not to-dos of yours
        .replace(/^([ \t]*(?:>[ \t]*|[-*+][ \t]+|\d{1,9}[.)][ \t]+)+)\[[ xX]\][ \t]+/gm, '$1☐ ')
        .replace(/\]\(<([^<>\n]+)>/g, (_, to: string) => `](${target(to.replace(/ /g, '%20'))}`)
        .replace(/\]\(((?:[^()<\s]|\([^()\s]*\))+)((?:[ \t]+"[^"\n]*")?)\)/g, (_, to: string, title: string) => `](${target(to)}${title})`)
        .replace(/^( {0,3}\[[^\]\n]+\]:[ \t]*)<?([^\s<>]+)>?/gm, (_, label: string, to: string) => label + target(to)),
    )
  const files = s.files.slice(0, MAX_FILES).map((f) => `- [${f.replace(/([\\[\]<>*_`])/g, '\\$1')}](${link(path.posix.join(s.path, f))})`)
  const more = s.files.length - files.length
  return [
    clean(s.description),
    clean(s.body).trim(),
    ...(files.length
      ? [`## Files that came with it\n\nThese aren’t in the notes, and the user hasn’t checked them: ask before running one.\n\n${files.join('\n')}${more > 0 ? `\n- and ${more} more` : ''}`]
      : []),
    `From [${at.repo}](${link(path.posix.join(s.path, 'SKILL.md'))}).`,
  ]
    .filter(Boolean)
    .join('\n\n')
    .replace(/#+(?=ai-(?:context|skill))/gi, '')
}

/** Every skill in a repository's zip, as GitHub makes it. */
export function skillsInZip(zip: Buffer, place: { owner: string; repo: string; path: string }): SkillRepo {
  const repo = `${place.owner}/${place.repo}`
  // GitHub writes the commit in the zip's comment
  const commit = /[0-9a-f]{40}$/.exec(zip.subarray(-40).toString('latin1'))?.[0]
  if (!commit) throw new SkillError('GitHub’s answer couldn’t be read. Try again later.')
  const entries = readZip(zip)
    .filter((e) => !e.name.endsWith('/'))
    .map((e) => ({ e, name: e.name.slice(e.name.indexOf('/') + 1) }))
  const inside = (p: string, dir: string) => !dir || p === dir || p.startsWith(`${dir}/`)
  const dirs = entries.filter((x) => /(^|\/)SKILL\.md$/i.test(x.name) && inside(x.name, place.path)).map((x) => ({ ...x, dir: x.name.replace(/\/?SKILL\.md$/i, '') }))
  // the same skill is often there again, for other apps (.cursor/…) or translated (docs/ja/…): the one nearest the top counts
  const rank = (d: string) => (/(^|\/)\./.test(d) ? 1000 : 0) + (/^docs\//.test(d) ? 500 : 0) + d.split('/').length
  dirs.sort((a, b) => rank(a.dir) - rank(b.dir) || a.dir.localeCompare(b.dir))
  const isSkillDir = new Set(dirs.map((d) => d.dir))
  /** the files of each skill's folder (those in a skill within it are that one's) */
  const filesOf = new Map<string, string[]>()
  for (const { name } of entries) {
    for (let d = path.posix.dirname(name); ; d = path.posix.dirname(d)) {
      const dir = d === '.' ? '' : d
      if (isSkillDir.has(dir)) {
        // (a skill at the very top: the whole repository isn't "its files")
        const own = dir ? name.slice(dir.length + 1) : name
        if (!/^SKILL\.md$/i.test(own) && dir) {
          const list = filesOf.get(dir)
          if (list) list.push(own)
          else filesOf.set(dir, [own])
        }
        break
      }
      if (!dir) break
    }
  }
  const seen = new Set<string>()
  const skills: FoundSkill[] = []
  let left = 0
  let read = 0
  let size = 0
  for (const { e, dir } of dirs) {
    if (e.size > MAX_SKILL || read >= MAX_SKILLS || size > MAX_TEXT) {
      left++
      continue
    }
    let file: ReturnType<typeof readSkillFile>
    try {
      const raw = e.data(MAX_SKILL).toString('utf8')
      read++
      size += raw.length
      file = readSkillFile(raw)
    } catch {
      left++
      continue
    }
    const name = (file.name || path.posix.basename(dir) || place.repo).replace(/\s+/g, ' ').replace(/#+(?=ai-)/gi, '').slice(0, 100)
    if (!file.body || seen.has(name.toLowerCase())) continue
    seen.add(name.toLowerCase())
    const files = (filesOf.get(dir) ?? []).map((f) => f.replace(INVISIBLE, '')).sort()
    const text = skillMarkdown({ description: file.description, body: file.body, path: dir, files }, { repo, commit })
    skills.push({ path: dir, name, description: file.description, size: text.length, files, text })
  }
  skills.sort((a, b) => a.name.localeCompare(b.name))
  return { key: `${repo}@${commit}:${place.path}`, repo, commit, skills, left }
}

const kept = new Map<string, { at: number; found: SkillRepo }>()
function keep(found: SkillRepo) {
  kept.delete(found.key)
  kept.set(found.key, { at: Date.now(), found })
  for (const [k, v] of kept) if (kept.size > KEEP || Date.now() - v.at > KEEP_MS) kept.delete(k)
}

/** What skills are there, at this address on GitHub? */
export async function lookForSkills(address: string, fetchZip = async (url: string) => (await fetchWithLimit(url, 'application/zip', MAX_ZIP, 90_000)).data): Promise<SkillRepo> {
  const place = githubPlace(address)
  let zip: Buffer
  try {
    zip = await fetchZip(`https://codeload.github.com/${place.owner}/${place.repo}/zip/${place.ref}`)
  } catch (e) {
    const why = (e as Error).message
    throw new SkillError(/^404/.test(why) ? `There’s no public repository ${place.owner}/${place.repo} on GitHub${place.ref === 'HEAD' ? '' : ` with a branch ${place.ref}`}.` : `It couldn’t be read from GitHub: ${why}`)
  }
  const found = skillsInZip(zip, place)
  if (!found.skills.length) throw new SkillError('There are no skills there (folders with a SKILL.md).')
  keep(found)
  return found
}

/** One skill of a repository that was looked up: what was shown, and what's added. */
export function foundSkill(key: string, at: string): { repo: SkillRepo; skill: FoundSkill } {
  const repo = kept.get(key)?.found
  const skill = repo?.skills.find((s) => s.path === at)
  if (!repo || !skill) throw new SkillError('That was a while ago: look the address up again.')
  return { repo, skill }
}

/** The top-level “Skills” folder every AI app gets its skills from; made when there's none it can be. */
function skillsFolder(ws: Y.Doc): string {
  const all = listFolders(ws)
  const rules = folderRules(all)
  const ok = all.find((f) => {
    const r = rules.get(f.id)
    return !f.parentId && !f.trashedAt && isSkillsName(f.name) && !r?.lockedBy && !r?.noSearch && !r?.archivedBy && !r?.fromPackage && !encryptedFolderOf({ folderId: f.id }, all, rules)
  })
  return ok?.id ?? createFolder(ws, { name: 'Skills' })
}

/** Add a skill, as it was shown: a note in the “Skills” folder. */
export async function addSkill(sync: SyncEngine, key: string, at: string, have: NoteData[]): Promise<string> {
  const { skill } = foundSkill(key, at)
  if (have.some((n) => n.title.trim().toLowerCase() === skill.name.toLowerCase())) throw new SkillError(`You have a skill called “${skill.name}” already. Rename or delete that note first.`)
  const write = writerOf(skill.name, skill.text)
  if (!onlySteps(write)) throw new SkillError('This one can’t be added: it’s written so that it would put to-dos or AI tags in your notes.')
  return newSkill(sync, skill.name, write, skillsFolder)
}

const writerOf = (name: string, text: string, links: Partial<Parameters<typeof markdownToNodes>[1]> = {}) => (doc: Y.Doc) => {
  const title = new Y.XmlElement('heading')
  title.setAttribute('level', 1 as unknown as string)
  title.insert(0, [new Y.XmlText(name)])
  const root = getContent(doc)
  if (root.length) root.delete(0, root.length)
  root.insert(0, [title, ...markdownToNodes(text, { attach: () => null, noteFor: () => null, keepTags: true, ...links })])
}

/** Tried on its own first: however it's written, a skill may not add to-dos, or tell AI more than a skill does. */
export function onlySteps(write: (doc: Y.Doc) => void): boolean {
  const trial = new Y.Doc()
  write(trial)
  const ok = !extractTasks(trial).length && !extractNote(trial).tags.some((t) => /^ai-(?:context|skill)$/i.test(t))
  trial.destroy()
  return ok
}

async function newSkill(sync: SyncEngine, title: string, write: (doc: Y.Doc) => void, folder: (ws: Y.Doc) => string): Promise<string> {
  const id = newId()
  // (the text first: a note that shows up is never an empty one)
  await sync.change(noteDocName(id), write)
  await sync.change(WORKSPACE_DOC, (ws) => void createNote(ws, { id, title, folderId: folder(ws) }))
  return id
}

// ---- skills an AI writes itself (mcp.ts save_skill) ---------------------------------------------------------

export type LinkFinders = Partial<Parameters<typeof markdownToNodes>[1]>

/** An AI's text with nothing in it that you wouldn't see, and no to-dos. */
export const cleanText = (s: string) => outsideCode(s.replace(INVISIBLE, ''), (t) => t.replace(/<!--[\s\S]*?(?:-->|$)/g, '').replace(/^([ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]+)\[[ xX]\][ \t]+/gm, '$1'))

/** Finds links as the AI app sees them, and keeps in `to` where they go (for a suggestion). */
export const notingLinks = (links: LinkFinders | undefined, to: IdeaLinks): LinkFinders => ({
  noteFor: (t) => {
    const id = links?.noteFor?.(t) ?? null
    if (id) to.notes[t] = id
    return id
  },
  itemFor: (n, i) => {
    const item = links?.itemFor?.(n, i) ?? null
    if (item) to.items[`${n}:${i}`] = { noteId: item.noteId, title: item.title, text: item.text }
    return item
  },
})
/** …and back: only those links. */
export const linksFrom = (idea: SkillIdea): LinkFinders => ({
  noteFor: (t) => (Object.hasOwn(idea.links.notes, t) ? idea.links.notes[t] : null),
  itemFor: (n, i) => (Object.hasOwn(idea.links.items, `${n}:${i}`) ? idea.links.items[`${n}:${i}`] : null),
})

const MAX_STEPS = 12_000
const MAX_WHEN = 300

/**
 * Where an AI's skill goes: the “Skills” folder in a project's folder, or the top-level one for an AI app that sees
 * everything. Null: there's none yet. One that it may not write in (read only, locked, in the archive) is a no, and not
 * a reason to make a second one beside it.
 */
function skillsFolderIn(ws: Y.Doc | null, parentId: string | null): string | null {
  const all = ws ? listFolders(ws).filter((f) => !f.trashedAt) : []
  const rules = folderRules(all)
  const usable = (id: string) => {
    const r = rules.get(id)
    return Boolean(r && !r.lockedBy && !r.noSearch && !r.archivedBy && !r.fromPackage && !r.readOnlyBy)
  }
  const no = new SkillError('Skills can’t be saved here: the folder is read only, locked or put away.')
  const parent = parentId ? all.find((f) => f.id === parentId) : null
  if (parentId && (!parent || !usable(parentId))) throw no
  if (parent && isSkillsName(parent.name)) return parent.id
  const there = all.filter((f) => (f.parentId ?? null) === parentId && isSkillsName(f.name))
  const ok = there.find((f) => usable(f.id))
  if (!ok && there.length) throw no
  return ok?.id ?? null
}

interface SkillCtx {
  store: Store
  sync: SyncEngine
  log: SkillLog
}
const textOf = (sync: SyncEngine, id: string) => {
  const doc = sync.getDoc(noteDocName(id))
  return doc ? noteToMarkdown(doc) : ''
}
const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()

/**
 * An AI keeps how it did a kind of work, for the next time. It becomes a note like any skill; one with the same name is
 * replaced only when it's in the same place, an AI wrote it and you haven't changed it since, and then its old text is
 * in its version history. Where it may not do that by itself (you switched that off, or the skill is yours), it's only
 * a suggestion, which you add or not (skillIdeas.ts).
 */
export async function saveSkill(
  ctx: SkillCtx,
  a: {
    name: string
    when: string
    steps: string
    /** what's better in this version, in a line (for a suggestion) */
    why?: string
    by: string
    /** the to-do it learned this from */
    aiId: string | null
    /** …and the note that's in */
    noteId?: string | null
    /** where a new one goes */
    folder: string | null
    /** the skills it can see */
    have: Skill[]
    /** may it change this note by itself? */
    mayChange: (n: NoteData) => boolean
    links?: Parameters<typeof writerOf>[2]
  },
): Promise<{ id: string; title: string; replaced: boolean; /** not saved: `id` is the suggestion's */ suggested?: boolean }> {
  const clean = cleanText
  const line = (s: string) => clean(s).replace(/\s+/g, ' ').trim()
  const name = line(a.name).slice(0, 80).trim()
  const when = line(a.when)
  const steps = clean(a.steps).trim()
  if (!name || !when || !steps) throw new SkillError('Give the skill a name, when to use it, and its steps.')
  if (when.length > MAX_WHEN) throw new SkillError(`Say when to use it in one line of at most ${MAX_WHEN} characters.`)
  if (steps.length > MAX_STEPS) throw new SkillError(`Keep the steps under ${MAX_STEPS} characters: only what the next one needs.`)
  // where its links go, kept for a suggestion: as this app sees them, and nothing more
  const to: IdeaLinks = { notes: {}, items: {} }
  const write = writerOf(name, `${when}\n\n${steps}\n\n*Written by ${a.by}*`, notingLinks(a.links, to))
  if (!onlySteps(write)) throw new SkillError('A skill can’t hold to-dos or the tags #ai-context and #ai-skill. Leave them out.')
  const ws = ctx.sync.getDoc(WORKSPACE_DOC)
  const old = a.have.find((s) => sameName(s.note.title, name))?.note
  const suggest = async () => {
    const made = addIdea(ctx.store, {
      name: old?.title.trim() || name,
      when,
      steps,
      why: line(a.why ?? '').slice(0, MAX_WHEN),
      by: a.by,
      folder: a.folder,
      replaces: old ? { id: old.id, was: hashOf(textOf(ctx.sync, old.id)) } : null,
      todo: a.aiId && a.noteId ? `${a.noteId}:${a.aiId}` : null,
      links: to,
    })
    if (!made) throw new SkillError('The user has many suggested skills waiting already. Leave this one out.')
    const { idea, instead } = made
    if (a.aiId) ctx.log.suggested(idea.id, a.aiId)
    if (instead) await settleLine(ctx.sync, instead, 'newer')
    return { id: idea.id, title: idea.name, replaced: Boolean(old), suggested: true }
  }
  let id: string
  if (old) {
    const folders = ws ? listFolders(ws) : []
    if (noteReadOnly(old, folderRules(folders)).readOnly) throw new SkillError(`There is a skill “${old.title}” (id: ${old.id}) already, and it’s read only. Use that one, or choose another name.`)
    // by itself only its own: not one that's yours now, another project's, or one for every project
    const inside = (id: string | null | undefined, home: string, seen = new Set<string>()): boolean => Boolean(id && !seen.has(id) && (id === home || inside(folders.find((f) => f.id === id)?.parentId, home, seen.add(id))))
    let home: string | null = null
    try {
      home = skillsFolderIn(ws, a.folder)
    } catch {
      /* not a place of its own */
    }
    if (!ctx.log.auto || !a.mayChange(old) || !home || !inside(old.folderId, home) || !ctx.log.untouched(old.id, textOf(ctx.sync, old.id))) return suggest()
    id = old.id
    await replaceSkill(ctx, old, name, write, a.by)
  } else {
    // (said now, also when it's only suggested)
    const home = skillsFolderIn(ws, a.folder)
    if (!ctx.log.auto) return suggest()
    id = await newSkill(ctx.sync, name, write, (w) => home ?? createFolder(w, { name: 'Skills', parentId: a.folder }))
  }
  ctx.log.wrote(id, a.by, textOf(ctx.sync, id), a.aiId)
  return { id, title: name, replaced: Boolean(old) }
}

/** A new text for a skill; the one it had is in its version history. */
async function replaceSkill(ctx: Pick<SkillCtx, 'store' | 'sync'>, old: NoteData, title: string, write: (doc: Y.Doc) => void, by: string) {
  const before = ctx.sync.getDoc(noteDocName(old.id))
  if (before) snapshotNow(ctx.store, noteDocName(old.id), before, `Before ${by} changed it`)
  await ctx.sync.change(noteDocName(old.id), write)
  await ctx.sync.change(WORKSPACE_DOC, (ws) => updateNote(ws, old.id, { title }))
}

/** You tapped Add: what was suggested becomes a skill, or the new text of the one it's for. */
export async function acceptIdea(ctx: SkillCtx, idea: SkillIdea, have: Skill[]): Promise<{ id: string; title: string }> {
  const body = `${idea.when}\n\n${idea.steps}\n\n*Written by ${idea.by}*`
  const links = linksFrom(idea)
  const ws = ctx.sync.getDoc(WORKSPACE_DOC)
  if (!idea.replaces) {
    const home = skillsFolderIn(ws, idea.folder)
    // (another project may have one with this name)
    if (have.some((s) => s.note.folderId === home && sameName(s.note.title, idea.name))) throw new SkillError(`You have a skill called “${idea.name}” there already. Rename or delete that note first.`)
    const id = await newSkill(ctx.sync, idea.name, writerOf(idea.name, body, links), (w) => home ?? createFolder(w, { name: 'Skills', parentId: idea.folder }))
    ctx.log.wrote(id, idea.by, textOf(ctx.sync, id), null)
    return { id, title: idea.name }
  }
  const old = have.find((s) => s.note.id === idea.replaces!.id)?.note
  if (!old) throw new SkillError('The skill this is for isn’t there any more.')
  if (noteReadOnly(old, folderRules(ws ? listFolders(ws) : [])).readOnly) throw new SkillError(`“${old.title}” is read only.`)
  const was = textOf(ctx.sync, old.id)
  if (hashOf(was) !== idea.replaces.was) throw new SkillError('That skill was changed after this was suggested, so adding it would undo that.')
  // one you wrote or changed stays yours: an AI still has to ask next time
  const itsOwn = ctx.log.untouched(old.id, was)
  // (a skill by its tag, outside a Skills folder, keeps the tag: else it would stop being one)
  const text = old.tags.includes(SKILL_TAG) ? `${body}\n\n#${SKILL_TAG}` : body
  await replaceSkill(ctx, old, old.title, writerOf(old.title, text, links), idea.by)
  if (itsOwn) ctx.log.wrote(old.id, idea.by, textOf(ctx.sync, old.id), null)
  return { id: old.id, title: old.title }
}
