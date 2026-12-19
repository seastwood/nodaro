import { safeLocalGet, safeLocalSet } from './store'

/** whether this device has seen the first-run tour (apart from Tour.tsx, so the tour itself loads only when shown) */
const KEY = 'nodaro.tourSeen'

/** Show the tour on a device's first start (not to automated test browsers). */
export function shouldShowTour(): boolean {
  return !safeLocalGet<boolean>(KEY, false) && !navigator.webdriver
}
export function markTourSeen() {
  safeLocalSet(KEY, true)
}
