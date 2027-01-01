import { useEffect, useMemo, useState } from 'react'
import { folderArchived, descendantFolderIds, effectiveFolderId, folderRules, noteReadOnly, type NoteData } from '@nodaro/core'
import { isFeatureOn, useFeature } from './features'
import { cardTimesIn, cardTimesStore } from './search'
import { Store, safeLocalGet, safeLocalSet, useStore } from './store'
import { syncStatus } from './sync'
import { getWorkspace, onWorkspaceChange, unlockedFolders, useWorkspace, type WorkspaceSnapshot } from './workspace'

/**
 * How many flash cards are due, in all notes or one folder
 * ========================================================
 *
 * This part loads when the app starts. It counts from what the search index remembers of each note
 * (when its cards are due, lib/search.ts), without opening any. The session itself
 * (components/StudyAll.tsx, lib/studyCards.ts) reads the decks.
 *
 * Cards to repeat all count; of cards never studied, at most 20 a day (a big import would bury the
 * rest). How many you had today is kept on this device.
 */
export const studying = new Store<{ open: boolean; folderId: string | null; /** only the words you saved */ words: boolean }>({ open: false, folderId: null, words: false })
export const openStudy = (folderId: string | null = null, words = false) => studying.set({ open: true, folderId, words })
export const closeStudy = () => studying.set({ open: false, folderId: null, words: false })

export const NEW_A_DAY = 20

/** The notes whose cards can be studied: seen here now (not locked), and answers can be saved in them. */
export function studyNotes(ws: Pick<WorkspaceSnapshot, 'folders' | 'notes' | 'openNotes'>, folderId: string | null): NoteData[] {
  const rules = folderRules(ws.folders)
  const live = new Set(rules.keys())
  const inside = folderId ? descendantFolderIds(ws.folders, folderId) : null
  // (an archived folder studied on purpose: its own)
  return (folderArchived(folderId, rules) ? ws.openNotes : ws.notes).filter((n) => !n.trashedAt && !n.template && !noteReadOnly(n, rules).readOnly && (!inside || inside.has(effectiveFolderId(n, live) ?? '')))
}

const TODAY = 'nodaro.flashcards.today'
/** How many cards were studied for the first time today. */
export interface NewToday {
  day: string
  n: number
}
/** (a day starts at 4 am, as cards do) */
const dayOf = (now: number) => new Date(now - 4 * 3_600_000).toDateString()
const today = new Store<NewToday>(safeLocalGet<NewToday>(TODAY, { day: '', n: 0 }))
export function newToday(now = Date.now()): NewToday {
  const t = today.get()
  return t.day === dayOf(now) ? t : { day: dayOf(now), n: 0 }
}
export function countNew() {
  const t = newToday()
  today.set({ day: t.day, n: t.n + 1 })
  safeLocalSet(TODAY, today.get())
}
/** New cards still to come today. */
export const newLeft = (t: NewToday) => Math.max(0, NEW_A_DAY - t.n)

/** How many cards a session would have, from when the cards of each note are due (0: new). */
export function countDue(times: number[][], t: NewToday, now: number): { decks: boolean; due: number } {
  const all = times.flat()
  const fresh = all.filter((due) => !due).length
  return { decks: all.length > 0, due: all.filter((due) => due && due <= now).length + Math.min(fresh, newLeft(t)) }
}

/** Are there decks to study (in this folder, with its subfolders), and how many cards are due? */
export function useDueCards(folderId: string | null = null): { decks: boolean; due: number } {
  const on = useFeature('flashcards')
  const ws = useWorkspace()
  const index = useStore(cardTimesStore, (s) => s.n)
  const t = useStore(today, (s) => s)
  // cards come due as time passes: looked at again now and then, and on coming back to the app
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const look = () => !document.hidden && setNow(Date.now())
    const timer = setInterval(look, 5 * 60_000)
    document.addEventListener('visibilitychange', look)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', look)
    }
  }, [])
  return useMemo(
    () => (on ? countDue(studyNotes(ws, folderId).map((n) => cardTimesIn(n.id) ?? []), newToday(now), now) : { decks: false, due: 0 }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [on, ws.notes, ws.folders, index, t, now, folderId],
  )
}

/**
 * Notes are counted as they're opened, and with a server all of them are opened in the background
 * now and then. What isn't counted yet is gone through here: without a server or on a new device
 * every note (the count is kept, so only the first time), and encrypted notes each time their folder
 * is unlocked.
 */
export function startDeckCounts(): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined
  const tried = new Set<string>()
  const offLock = unlockedFolders.subscribe(() => tried.clear())
  const look = () => {
    if (!isFeatureOn('flashcards')) return
    // (it's going through them already)
    if (syncStatus.get().backgroundSyncing) return void (timer = setTimeout(look, 4000))
    const left = studyNotes(getWorkspace(), null).filter((n) => !tried.has(n.id) && !cardTimesIn(n.id))
    if (!left.length) return
    for (const n of left) tried.add(n.id)
    void import('./studyCards').then((m) => m.countNotes(left.map((n) => n.id))).catch(() => undefined)
  }
  const off = onWorkspaceChange(() => {
    clearTimeout(timer)
    timer = setTimeout(look, 4000)
  })
  return () => (clearTimeout(timer), off(), offLock())
}
