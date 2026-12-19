import { Store, safeLocalGet, safeLocalSet, useStore } from './store'

/**
 * "Here's what your server can do" (components/ServerGuide)
 * =========================================================
 *
 * The guide sits in an empty note list until it's put away ("Hide this"); after
 * that it only comes back when asked for: ⌘K, the tips' last card, or
 * Settings › General › Help. Hidden per device, like the tips.
 */
const KEY = 'nodaro.guideHidden'

export const guideHidden = new Store<{ hidden: boolean }>({ hidden: safeLocalGet<boolean>(KEY, false) })
export const useGuideHidden = () => useStore(guideHidden, (s) => s.hidden)

export function hideGuide(hidden = true) {
  guideHidden.set({ hidden })
  safeLocalSet(KEY, hidden)
}

/** Open the guide as a window, from anywhere (App listens). */
export const openGuide = () => window.dispatchEvent(new Event('nodaro:guide'))
/** Show the first-run tips again, from anywhere (App listens). */
export const openTips = () => window.dispatchEvent(new Event('nodaro:tips'))
