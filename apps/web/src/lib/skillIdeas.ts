import { api } from './api'

/** A skill an AI suggests, until you add it or not (the server's skillIdeas.ts). */
export interface SkillIdea {
  id: string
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
export const ideaText = (i: SkillIdea) => `${i.when}\n\n${i.steps}`
export const REPLACES = 'Adding it replaces what the skill says now. The old text stays in that note’s history.'
