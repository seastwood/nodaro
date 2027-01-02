import { api } from './api'

/** A skill an AI suggests, until you add it or not (the server's skillIdeas.ts). */
export interface SkillIdea {
  id: string
  /** not a skill: what “Always true” in this project's memory note (`replaces`) should say */
  memory?: boolean
  name: string
  when: string
  steps: string
  why: string
  by: string
  at: number
  /** a better version of this skill of yours */
  replaces: { id: string; title: string } | null
}

export const readIdea = (id: string) => api<SkillIdea>('GET', `/api/skills/ideas/${id}`)
export const decideIdea = (id: string, add: boolean) => api<{ noteId: string | null }>('POST', `/api/skills/ideas/${id}`, { add })
/** All of what would be added. */
export const ideaText = (i: SkillIdea) => (i.memory ? i.steps : `${i.when}\n\n${i.steps}`)
export const replacesWords = (i: SkillIdea) =>
  i.memory
    ? 'Adding it replaces what’s under “Always true” in the project’s memory note, which AI gets in every session. The diary stays as it is, and the old text stays in the note’s history.'
    : 'Adding it replaces what the skill says now. The old text stays in that note’s history.'
