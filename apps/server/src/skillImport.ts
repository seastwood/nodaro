import path from 'node:path'
import * as Y from 'yjs'
import { WORKSPACE_DOC, createFolder, createNote, encryptedFolderOf, extractNote, extractTasks, folderRules, getContent, listFolders, newId, noteDocName, type NoteData } from '@nodaro/core'
import { markdownToNodes } from './importNotes'
import { isSkillsName } from './mcpSkills'
import type { SyncEngine } from './sync'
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
function outsideCode(md: string, change: (s: string) => string): string {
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
  const write = (doc: Y.Doc) => {
    const title = new Y.XmlElement('heading')
    title.setAttribute('level', 1 as unknown as string)
    title.insert(0, [new Y.XmlText(skill.name)])
    getContent(doc).insert(0, [title, ...markdownToNodes(skill.text, { attach: () => null, noteFor: () => null, keepTags: true })])
  }
  // tried on its own first: however it's written, it may not add to-dos, or tell AI more than a skill does
  const trial = new Y.Doc()
  write(trial)
  if (extractTasks(trial).length || extractNote(trial).tags.some((t) => /^ai-(?:context|skill)$/.test(t)))
    throw new SkillError('This one can’t be added: it’s written so that it would put to-dos or AI tags in your notes.')
  trial.destroy()
  const id = newId()
  // (the text first: a note that shows up is never an empty one)
  await sync.change(noteDocName(id), write)
  await sync.change(WORKSPACE_DOC, (ws) => void createNote(ws, { id, title: skill.name, folderId: skillsFolder(ws) }))
  return id
}
