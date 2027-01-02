import { createHash } from 'node:crypto'
import type { Store } from './store'

/**
 * Which skills were used, and which an AI wrote
 * =============================================
 *
 * use_skill and save_skill (mcp.ts) and your own AI (yourAi.ts) say here which skill they read or wrote, and for which
 * to-do. So the ✅ line under a to-do names them (writeOutcome), and Settings › AI agents › Skills shows how often each
 * is used and which are an AI's. Only ids, times and the AI's name are kept, never a skill's text.
 */

const KEY = 'skillLog'
const AUTO = 'skillsAuto'
/** to-dos that never finish are forgotten after this long */
const KEEP_TASKS = 30 * 86_400_000
const MAX_TASKS = 200
const MAX_SKILLS = 500

export interface SkillUse {
  times: number
  last: number
  by: string
}
interface Log {
  /** by the skill's note id */
  uses: Record<string, SkillUse>
  /** the skills an AI wrote, and the text as it left it (to see whether you changed it since) */
  made: Record<string, { at: number; by: string; hash: string }>
  /** unfinished to-dos, by aiId (a to-do can move to another note) */
  tasks: Record<string, { at: number; used: string[]; wrote: string[]; ideas?: string[] }>
  /** when counting began: before that, "not used" says nothing */
  since?: number
}

const newest = <T>(all: Record<string, T>, at: (x: T) => number, max: number): Record<string, T> =>
  Object.fromEntries(
    Object.entries(all)
      .sort((a, b) => at(b[1]) - at(a[1]))
      .slice(0, max),
  )

/** (spaces don't count: the editor may set them differently from how it was written) */
export const hashOf = (text: string) => createHash('sha256').update(text.replace(/\s+/g, ' ').trim()).digest('hex').slice(0, 24)

export class SkillLog {
  constructor(private store: Store) {}

  private read(): Log {
    return { uses: {}, made: {}, tasks: {}, ...this.store.getSetting<Partial<Log>>(KEY) }
  }

  private write(l: Log) {
    const from = Date.now() - KEEP_TASKS
    l.tasks = newest(Object.fromEntries(Object.entries(l.tasks).filter(([, t]) => t.at > from)), (t) => t.at, MAX_TASKS)
    l.uses = newest(l.uses, (u) => u.last, MAX_SKILLS)
    l.made = newest(l.made, (m) => m.at, MAX_SKILLS)
    l.since ??= Date.now()
    this.store.setSetting(KEY, l)
  }

  private onTask(l: Log, aiId: string | null, list: 'used' | 'wrote' | 'ideas', skill: string): boolean {
    if (!aiId) return true
    const t = (l.tasks[aiId] ??= { at: 0, used: [], wrote: [] })
    t.at = Date.now()
    const all = (t[list] ??= [])
    if (all.includes(skill)) return false
    all.push(skill)
    return true
  }

  /** An AI read a skill to follow it. Reading it again for the same to-do isn't another use. */
  used(skill: string, by: string, aiId: string | null) {
    const l = this.read()
    if (this.onTask(l, aiId, 'used', skill)) l.uses[skill] = { times: (l.uses[skill]?.times ?? 0) + 1, last: Date.now(), by }
    this.write(l)
  }

  /** An AI wrote a skill, or a new version of its own; `text` is the whole note as Markdown. */
  wrote(skill: string, by: string, text: string, aiId: string | null) {
    const l = this.read()
    l.made[skill] = { at: Date.now(), by, hash: hashOf(text) }
    this.onTask(l, aiId, 'wrote', skill)
    this.write(l)
  }

  /** An AI suggested a skill (skillIdeas.ts) while it worked on this to-do: it's said there once that's finished. */
  suggested(idea: string, aiId: string) {
    const l = this.read()
    this.onTask(l, aiId, 'ideas', idea)
    this.write(l)
  }

  /** What was used, written and suggested for a to-do so far; forgotten with this, as it's finished (a follow-up starts afresh). */
  take(aiId: string): { used: string[]; wrote: string[]; ideas: string[] } {
    const l = this.read()
    const t = l.tasks[aiId]
    if (!t) return { used: [], wrote: [], ideas: [] }
    delete l.tasks[aiId]
    this.write(l)
    return { used: t.used, wrote: t.wrote, ideas: t.ideas ?? [] }
  }

  uses(): Record<string, SkillUse> {
    return this.read().uses
  }

  /** Counting begins (as the server starts). */
  begin() {
    const l = this.read()
    if (!l.since) this.write(l)
  }

  /** When it was last used, written or changed, as far as is known (never before counting began). */
  lastNeeded(n: { id: string; createdAt: number; updatedAt: number }): number {
    const l = this.read()
    return Math.max(l.since ?? Date.now(), l.uses[n.id]?.last ?? 0, l.made[n.id]?.at ?? 0, n.createdAt || 0, n.updatedAt || 0)
  }

  /** Who wrote it, if an AI did. */
  madeBy(skill: string): string | null {
    return this.read().made[skill]?.by ?? null
  }

  /** An AI's own skill that you haven't touched: only such a one may an AI replace. */
  untouched(skill: string, text: string): boolean {
    return this.read().made[skill]?.hash === hashOf(text)
  }

  /** May AI save skills by itself (Settings › AI agents › Skills)? If not, it suggests them. */
  get auto(): boolean {
    return this.store.getSetting<boolean>(AUTO) !== false
  }
  set auto(on: boolean) {
    this.store.setSetting(AUTO, on)
  }
}

/** " · used the skill [[X]] · wrote the skill [[Y]]" for the end of a ✅ line, and where those links go. */
export function skillWords(t: { used: string[]; wrote: string[] }, titleOf: (id: string) => string | null): { words: string; ids: Map<string, string> } {
  const ids = new Map<string, string>()
  const part = (verb: string, list: string[]) => {
    const names = list.flatMap((id) => {
      const title = titleOf(id)?.replace(/[[\]\n|#]/g, ' ').replace(/\s+/g, ' ').trim()
      if (!title) return []
      if (!ids.has(title)) ids.set(title, id)
      return [`[[${title}]]`]
    })
    return names.length ? ` · ${verb} the ${names.length > 1 ? 'skills' : 'skill'} ${names.join(', ')}` : ''
  }
  return { words: part('used', t.used.filter((id) => !t.wrote.includes(id))) + part('wrote', t.wrote), ids }
}
/** skillWords' words, to take them off a ✅ line again. */
export const SKILL_WORDS = /\s*· (?:used|wrote) the skills? .*$/s
