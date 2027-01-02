import type { Store } from './store'

/**
 * Pause all AI to-dos
 * ===================
 *
 * One switch over every to-do handed to AI, by an automation or by your own AI: while it's on, none of them starts,
 * except those you let through ("Run during the pause"), so an urgent one can go ahead of the rest. A run that's
 * going finishes. The to-dos stay Ready for AI, so resuming is just switching it off. (A pause point, `aiPause`
 * on one to-do, is another thing: one queue stops there.)
 */

export interface PauseAll {
  since: number
  /** the ids (aiId: kept when a to-do moves to another note) of those that may start all the same */
  through: string[]
}

const SETTING = 'ai.pausedAll'

export const pauseAllOf = (store: Store): PauseAll | null => store.getSetting<PauseAll | null>(SETTING) ?? null

export function setPauseAll(store: Store, on: boolean): void {
  if (!on) store.setSetting(SETTING, null)
  else if (!pauseAllOf(store)) store.setSetting(SETTING, { since: Date.now(), through: [] } satisfies PauseAll)
}

export function setLetThrough(store: Store, aiId: string, on: boolean): void {
  const p = pauseAllOf(store)
  if (!p) return
  const through = p.through.filter((x) => x !== aiId)
  store.setSetting(SETTING, { ...p, through: on ? [...through, aiId] : through } satisfies PauseAll)
}

/** Is this to-do kept from starting by "Pause all"? */
export function heldByPauseAll(store: Store, aiId: string): boolean {
  const p = pauseAllOf(store)
  return Boolean(p && !p.through.includes(aiId))
}
