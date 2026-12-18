import { Capacitor } from '@capacitor/core'
import type { Settings } from './settings'

/**
 * The three ways to keep your notes, from least to most set-up:
 * - device: on this device only (back up by hand: Export everything)
 * - icloud: the iPhone/iPad app backs them up to iCloud Drive by itself (tier 1, icloudBackup.ts; sync, tier 2, not built yet)
 * - server: your own Reconnotes server (sync, backups, sharing, AI, the Workspace)
 */
export type Tier = 'device' | 'icloud' | 'server'

export const TIERS: { id: Tier; name: string; short: string; gives: string[]; needs: string }[] = [
  {
    id: 'device',
    name: 'This device only',
    short: 'On this device',
    gives: ['Notes, folders, handwriting, trackers and flash cards, all offline', 'Backups by hand: Export everything, saved where you like'],
    needs: 'Nothing to set up',
  },
  {
    id: 'icloud',
    name: 'iCloud',
    short: 'iCloud',
    gives: ['A daily backup to iCloud Drive by itself, and Restore from iCloud on a new device', 'Sync between your iPhone, iPad and Mac through iCloud (coming soon)'],
    needs: 'The iPhone/iPad app and your Apple account',
  },
  {
    id: 'server',
    name: 'Your own server',
    short: 'Server',
    gives: ['Sync between all your devices, browsers included', 'Automatic backups and offsite copies', 'Sharing, AI features, search inside files, the Workspace'],
    needs: 'A computer that stays on, at home or a small cloud server',
  },
]

/** The iCloud tier is offered in the iPhone/iPad app only. */
export const icloudPossible = () => Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'ios'

/** Which tier this device is on: a server wins; else iCloud once its daily backup is on (in the iOS app). */
export function currentTier(s: Pick<Settings, 'serverUrl' | 'token' | 'icloudBackup'>): Tier {
  if (s.serverUrl && s.token) return 'server'
  return s.icloudBackup && icloudPossible() ? 'icloud' : 'device'
}
