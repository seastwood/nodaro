import { useSyncExternalStore } from 'react'
import { CARD_GOAL, getSettings } from '@nodaro/core'
import { workspaceDoc } from './workspace'

/**
 * How many flash cards to still remember when they come back (Settings › General › Flash cards): more means studying
 * them more often. Kept in the library's settings, so it's the same on every device.
 */
export const CARD_GOALS = [0.8, 0.85, 0.9, 0.95]
const KEY = 'cardGoal'

export function cardGoal(): number {
  const v = getSettings(workspaceDoc).get(KEY)
  return CARD_GOALS.find((g) => g === v) ?? CARD_GOAL
}
export const setCardGoal = (goal: number) => void getSettings(workspaceDoc).set(KEY, goal)

const watch = (changed: () => void) => {
  const settings = getSettings(workspaceDoc)
  settings.observe(changed)
  return () => settings.unobserve(changed)
}
export const useCardGoal = () => useSyncExternalStore(watch, cardGoal)
