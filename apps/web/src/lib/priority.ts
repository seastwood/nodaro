/**
 * The one look of a priority, wherever it shows: an AI to-do's card (plain DOM, drawn by the editor), Tasks › AI,
 * the Workspace's Jobs and the menus. A shape of its own for each as well as a colour (theme.css --pri-*), so
 * they can be told apart without seeing the colours.
 */
export type PriorityLevel = 'force' | 'high' | 'normal' | 'low'

export const PRIORITIES: { level: PriorityLevel; value: 'force' | 'high' | 'low' | null; name: string; hint: string }[] = [
  { level: 'force', value: 'force', name: 'Force', hint: 'Ahead of everything, and started right away' },
  { level: 'high', value: 'high', name: 'High', hint: 'Before the normal ones' },
  { level: 'normal', value: null, name: 'Normal', hint: 'In its turn' },
  { level: 'low', value: 'low', name: 'Low', hint: 'After all the others' },
]

export const levelOf = (p: unknown): PriorityLevel => (p === 'force' || p === 'high' || p === 'low' ? p : 'normal')
export const priorityName = (p: unknown) => PRIORITIES.find((x) => x.level === levelOf(p))!.name

const SHAPE: Record<PriorityLevel, string> = {
  // a filled octagon, two chevrons up
  force: '<path class="fill" d="M5 .8h6L15.2 5v6L11 15.2H5L.8 11V5z"/><path class="on" d="m4.8 7.6 3.2-3 3.2 3M4.8 11.4l3.2-3 3.2 3"/>',
  // a filled circle, one chevron up
  high: '<circle class="fill" cx="8" cy="8" r="7.2"/><path class="on" d="m4.8 9.4 3.2-3.2 3.2 3.2"/>',
  // a ring with a dot
  normal: '<circle class="ring" cx="8" cy="8" r="6.4"/><circle class="fill" cx="8" cy="8" r="2"/>',
  // a ring, one chevron down
  low: '<circle class="ring" cx="8" cy="8" r="6.4"/><path class="ring" d="m5.2 6.8 2.8 2.8 2.8-2.8"/>',
}

/** The symbol as markup. */
export const prioritySvg = (level: PriorityLevel, size = 16) =>
  `<svg class="pri-mark ${level}" xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 16 16" fill="none" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${SHAPE[level]}</svg>`
