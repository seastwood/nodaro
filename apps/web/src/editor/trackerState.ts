// Trackers (tracker.tsx): the workspace's trackers for React, and what the tracker's pieces share.
import { useEffect, useState, useSyncExternalStore } from 'react'
import { dayKey, getTrackers, readTracker, sessions, trackerDone, trackerSets, type GraphHow, type Session, type TrackerData, type TrackerField } from '@nodaro/core'
import { workspaceDoc } from '../lib/workspace'

// --- the workspace's trackers, for React ---------------------------------------

let version = 0
const listeners = new Set<() => void>()
getTrackers(workspaceDoc).observeDeep(() => {
  version++
  listeners.forEach((l) => l())
})
export function useTrackersVersion() {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => version,
  )
}

export interface Live {
  t: TrackerData
  all: Session[]
  lastT: number
}
export function readLive(id: string): Live | null {
  const m = getTrackers(workspaceDoc).get(id)
  if (!m) return null
  const sets = trackerSets(workspaceDoc, id)
  return { t: readTracker(m), all: sessions(sets, trackerDone(workspaceDoc, id)), lastT: sets.reduce((a, s) => Math.max(a, s.t), 0) }
}

/** The day, kept current (a note left open overnight starts a new session in the morning). */
export function useToday() {
  const [today, setToday] = useState(() => dayKey(Date.now()))
  useEffect(() => {
    const check = () => setToday(dayKey(Date.now()))
    const t = setInterval(check, 60_000)
    document.addEventListener('visibilitychange', check)
    return () => (clearInterval(t), document.removeEventListener('visibilitychange', check))
  }, [])
  return today
}

export const numeric = (f: TrackerField) => f.kind === 'number' || f.kind === 'time'
export const HOW_LABEL: Record<GraphHow, string> = { top: 'Best', total: 'Total', avg: 'Average' }

export interface NoteTools {
  up: () => void
  down: () => void
  /** an empty line above or below it, with the cursor there */
  line: (side: 'above' | 'below') => void
  /** another tracker above or below it */
  add: (side: 'above' | 'below') => void
  copy: (() => void) | null
  cut: (() => void) | null
  remove: () => void
  /** in a table: to just below it (null: not in one) */
  outOfTable: (() => void) | null
}

// open or not, per tracker on this device for this visit (so a note re-rendering doesn't fold it)
export const openState = new Map<string, boolean>()

/** how many rows a long list draws at a time */
export const PAGE = 25
export const nearEnd = (el: HTMLElement) => el.scrollTop + el.clientHeight >= el.scrollHeight - 80
