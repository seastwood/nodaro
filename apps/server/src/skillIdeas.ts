import { SKILL_IDEA, SKILL_IDEA_MARK, WORKSPACE_DOC, encryptedFolderOf, findAiTasks, folderRules, listFolders, newId, noteDocName, noteReadOnly, plainOf } from '@nodaro/core'
import * as Y from 'yjs'
import { currentRef } from './itemLinks'
import type { Store } from './store'
import type { SyncEngine } from './sync'

/**
 * Skills an AI suggests
 * =====================
 *
 * An AI keeps what it worked out as a skill by itself (skillImport.ts saveSkill), unless you switched that off, or the
 * skill it would improve is one you wrote or changed. Then it's a suggestion: kept here, and not a note, so no AI
 * follows it. A 🧩 line under the to-do it came from (and Settings › AI agents › Skills) shows it with Add and No thanks.
 */

const KEY = 'skillIdeas'
/** how many may wait for your answer */
const MAX_IDEAS = 30

export interface SkillIdea {
  id: string
  at: number
  by: string
  /** not a skill: what “Always true” should say in the project's memory note, `replaces` (projectMemory.ts) */
  memory?: true
  name: string
  when: string
  steps: string
  /** what's better in this version, in the AI's words ('' = not said) */
  why: string
  /** the project's folder it's for (null: every AI app) */
  folder: string | null
  /** a new version of this skill, which said this (a hash) when it was suggested */
  replaces: { id: string; was: string } | null
  /** the to-do it came from ("noteId:aiId") */
  todo: string | null
  /** where its [[links]] go, as the AI app that wrote it could see (your own view would tell it more) */
  links: IdeaLinks
}
export interface IdeaLinks {
  notes: Record<string, string>
  items: Record<string, { noteId: string; title: string; text: string }>
}

const all = (store: Store): SkillIdea[] => store.getSetting<SkillIdea[]>(KEY) ?? []
export const ideaById = (store: Store, id: string): SkillIdea | null => all(store).find((i) => i.id === id) ?? null

/** Those you may see now: not one about a folder that's locked. One about an encrypted folder isn't even kept. */
export function listIdeas(store: Store, sync: SyncEngine): SkillIdea[] {
  const ws = sync.getDoc(WORKSPACE_DOC)
  const folders = ws ? listFolders(ws) : []
  const rules = folderRules(folders)
  const meta = sync.noteMeta()
  const foldersOf = (i: SkillIdea) => [i.folder, ...[i.replaces?.id, i.todo?.split(':')[0]].map((id) => (id && meta.get(id)?.folderId) || null)]
  const list = all(store)
  const kept = list.filter((i) => !foldersOf(i).some((folderId) => encryptedFolderOf({ folderId }, folders, rules)))
  if (kept.length < list.length) store.setSetting(KEY, kept)
  return kept.filter((i) => !foldersOf(i).some((id) => id && rules.get(id)?.lockedBy))
}

/** This note is encrypted now: what was suggested from it, or for it, goes. */
export function forgetIdeas(store: Store, noteId: string) {
  const list = all(store)
  const kept = list.filter((i) => i.replaces?.id !== noteId && !i.todo?.startsWith(`${noteId}:`))
  if (kept.length < list.length) store.setSetting(KEY, kept)
}

/**
 * Kept until you decide. The same skill suggested again takes the earlier one's place (`instead`), as another one with
 * an id of its own: what you add is always the text you were shown. Null: too many wait.
 */
export function addIdea(store: Store, o: Omit<SkillIdea, 'id' | 'at'>): { idea: SkillIdea; instead: SkillIdea | null } | null {
  const list = all(store)
  const instead = list.find((i) => i.folder === o.folder && i.replaces?.id === o.replaces?.id && i.name.toLowerCase() === o.name.toLowerCase()) ?? null
  if (!instead && list.length >= MAX_IDEAS) return null
  const idea: SkillIdea = { ...o, id: newId(), at: Date.now() }
  store.setSetting(KEY, [...list.filter((i) => i !== instead), idea])
  return { idea, instead }
}

/** Taken off the list (decided); null when it already was. */
export function takeIdea(store: Store, id: string): SkillIdea | null {
  const idea = ideaById(store, id)
  if (idea) store.setSetting(KEY, all(store).filter((i) => i.id !== id))
  return idea
}
/** Back on it: adding it didn't work. */
export const putBack = (store: Store, idea: SkillIdea) => store.setSetting(KEY, [...all(store).filter((i) => i.id !== idea.id), idea])

/** The 🧩 line's words (Markdown), and where its link goes. */
export function ideaLine(idea: SkillIdea, titleOf: (id: string) => string | null): { words: string; title: string | null } {
  const title = idea.replaces ? (titleOf(idea.replaces.id)?.replace(/[[\]\n|#]/g, ' ').replace(/\s+/g, ' ').trim() ?? null) : null
  // (plain words: what an AI wrote can't add a link or a tag here)
  const plain = (s: string) => s.replace(/([\\`*_[\]<>])/g, '\\$1').replace(/#/g, '#\u2060')
  if (idea.memory) return { words: `${SKILL_IDEA_MARK} Suggests what AI should always know in this project, for ${title ? `[[${title}]]` : 'its memory note'}${idea.why ? `: ${plain(idea.why)}` : ''}`, title }
  return title
    ? { words: `${SKILL_IDEA_MARK} Suggests a better version of your skill [[${title}]]${idea.why ? `: ${plain(idea.why)}` : ''}`, title }
    : { words: `${SKILL_IDEA_MARK} Suggests a skill: “${plain(idea.name)}”. ${plain(idea.when)}`, title: null }
}

/** The buttons under its to-do go, and the line says what became of it: added, not added, or `instead` a newer one came. */
export async function settleLine(sync: SyncEngine, idea: SkillIdea, became: { added: { id: string; title: string } | null } | 'newer'): Promise<void> {
  if (!idea.todo) return
  const { noteId, aiId } = currentRef(sync, idea.todo)
  const meta = sync.noteMeta().get(noteId)
  const ws = sync.getDoc(WORKSPACE_DOC)
  if (!meta || !ws || noteReadOnly(meta, folderRules(listFolders(ws))).readOnly) return
  const linesIn = (doc: Y.Doc | null) =>
    (doc ? findAiTasks(doc) : [])
      .filter((t) => t.id === aiId)
      .flatMap((t) => t.el.toArray())
      .filter((c): c is Y.XmlElement => c instanceof Y.XmlElement && c.getAttribute(SKILL_IDEA) === idea.id)
  if (!linesIn(sync.getDoc(noteDocName(noteId))).length) return
  const added = became === 'newer' ? null : became.added
  const fresh = added && !idea.replaces
  await sync.change(noteDocName(noteId), (doc) => {
    for (const p of linesIn(doc)) {
      p.removeAttribute(SKILL_IDEA)
      if (!plainOf(p).trim().startsWith(SKILL_IDEA_MARK)) continue
      const bits: (Y.XmlText | Y.XmlElement)[] = [new Y.XmlText(became === 'newer' ? ' · a newer suggestion took its place' : fresh ? ' · added as ' : added ? ' · added' : ' · not added')]
      if (fresh) {
        const link = new Y.XmlElement('noteLink')
        link.setAttribute('noteId', added.id)
        link.setAttribute('title', added.title)
        bits.push(link)
      }
      p.insert(p.length, bits)
    }
  })
}
