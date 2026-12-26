import type { Store } from './store'
import { log } from './log'

/**
 * The server's clock, in your time zone
 * =====================================
 *
 * A server's own clock is often in UTC, while the times it writes in your notes (a plan's title, the day a
 * result note is filed under) are for you to read. So the app says which time zone your device is in, and the
 * server uses that for all its local times, also after a restart. The device used last counts. A TZ set for the
 * server itself (in its environment) is left as it is.
 */

const SETTING = 'timeZone'
/** the one set here: any other TZ is the server's own setting */
let ours: string | null = null

/** A name like "America/Chicago" that this server knows? (Not an offset like "+06:00": TZ reads those the other way round.) */
export function isTimeZone(zone: unknown): zone is string {
  if (typeof zone !== 'string' || zone.length > 64 || !/^[A-Za-z][\w+\-/]*$/.test(zone)) return false
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone })
    return true
  } catch {
    return false
  }
}

function use(zone: string) {
  if (process.env.TZ && process.env.TZ !== ours) return
  // (Node takes a new TZ at once, for every date from here on)
  process.env.TZ = ours = zone
}

/** As the server starts: the time zone it was told last. */
export function useSavedTimeZone(store: Store) {
  const zone = store.getSetting<string>(SETTING)
  if (isTimeZone(zone)) use(zone)
}

/** A device says where it is. */
export function setTimeZone(store: Store, zone: unknown) {
  if (!isTimeZone(zone) || zone === store.getSetting<string>(SETTING)) return
  store.setSetting(SETTING, zone)
  use(zone)
  log.info(`your time zone is ${zone}`)
}
