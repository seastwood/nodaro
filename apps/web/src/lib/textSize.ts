import { settings } from './settings'
import { showToast } from './toast'

/** How large a note's text is, in percent (Settings › General, ⌘K, or a controller's zoom buttons). */
export const TEXT_SIZES = [80, 90, 100, 110, 125, 150, 175, 200]

export function stepTextSize(by: 1 | -1) {
  const now = settings.get().textSize ?? 100
  const next = by === 1 ? TEXT_SIZES.find((s) => s > now) : [...TEXT_SIZES].reverse().find((s) => s < now)
  if (next) settings.set({ textSize: next === 100 ? undefined : next })
  showToast(`Text size ${next ?? now}%`)
}
