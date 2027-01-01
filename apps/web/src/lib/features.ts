import { Box, Brush, CalendarCheck, ChefHat, Clapperboard, FolderCode, Layers, MessagesSquare, TrendingUp, Users, type LucideIcon } from 'lucide-react'
import { getSettings } from '@nodaro/core'
import { Store, safeLocalGet, safeLocalSet, useStore } from './store'
import { sync } from './sync'
import { workspaceDoc } from './workspace'

/**
 * Features you can turn off (Settings › General › Features)
 * =========================================================
 *
 * An off feature leaves the sidebar, menus, toolbar and ⌘K window. Notes that
 * already use it still show it (a 3D model in a note is still drawn), so turning
 * one off never hides anything you wrote.
 *
 * The choice belongs to the person, not the device: it's kept in the library's
 * settings (`featuresOff` in the workspace doc), so it follows you to every
 * device that syncs with your server. A copy in localStorage gives the first
 * paint the right menus before the library has loaded.
 */
export type Feature = 'daily' | 'meetings' | 'chat' | 'model3d' | 'pictures' | 'video' | 'recipes' | 'flashcards' | 'trackers' | 'workspace'

export const FEATURES: { id: Feature; label: string; icon: LucideIcon; blurb: string }[] = [
  { id: 'chat', label: 'Ask chat', icon: MessagesSquare, blurb: 'Questions answered from your notes, a folder or a note, and the list of chats.' },
  { id: 'daily', label: 'Daily notes', icon: CalendarCheck, blurb: '“Today”: one note per day, with the to-dos due that day at its top.' },
  { id: 'meetings', label: 'Meetings', icon: Users, blurb: '“New meeting”: who’s there, the agenda, then it records and writes the minutes.' },
  { id: 'recipes', label: 'Recipes', icon: ChefHat, blurb: 'Recipe from photos, and a recipe note’s tools: scale it, the shopping list, cook mode.' },
  { id: 'model3d', label: '3D models', icon: Box, blurb: 'Describe an object and your AI designs it (for 3D printing).' },
  { id: 'pictures', label: 'Make pictures', icon: Brush, blurb: 'Describe a picture in a note and Google Gemini or OpenAI makes it.' },
  { id: 'video', label: 'Videos from notes', icon: Clapperboard, blurb: '“Make a video” in the ⋯ menu of a folder read in order: each note is a scene, made by Google Gemini.' },
  { id: 'flashcards', label: 'Flash cards and quizzes', icon: Layers, blurb: 'Decks of cards to study in a note, and quizzes that are graded.' },
  { id: 'trackers', label: 'Trackers', icon: TrendingUp, blurb: 'Log workouts, habits or anything else, with a graph.' },
  { id: 'workspace', label: 'Workspace & terminal', icon: FolderCode, blurb: 'Your projects’ code, terminals, git and automations, and the server’s terminal.' },
]

const KEY = 'nodaro.featuresOff'
const OLD_HIDE_WORKSPACE = 'nodaro.hideWorkspace'
const known = new Set<string>(FEATURES.map((f) => f.id))
const clean = (v: unknown): Feature[] => (Array.isArray(v) ? (v.filter((x) => typeof x === 'string' && known.has(x)) as Feature[]) : [])

function firstGuess(): Feature[] {
  const off = clean(safeLocalGet<string[]>(KEY, []))
  // before features: the workspace's setup checklist could hide its sidebar row
  try {
    if (localStorage.getItem(OLD_HIDE_WORKSPACE) === '1' && !off.includes('workspace')) off.push('workspace')
  } catch {
    /* private mode */
  }
  return off
}

export const featuresOff = new Store<{ off: Feature[] }>({ off: firstGuess() })

const synced = () => getSettings(workspaceDoc).get('featuresOff')
function fromLibrary() {
  const v = synced()
  if (v === undefined) return
  const off = clean(v)
  if (off.join() !== featuresOff.get().off.join()) featuresOff.set({ off })
  safeLocalSet(KEY, off)
}
getSettings(workspaceDoc).observe((e) => {
  if (e.keysChanged.has('featuresOff')) fromLibrary()
})
void sync.workspace.loaded.then(() => {
  // a choice made on this device before features were kept in the library (the old workspace hide): keep it there
  if (synced() === undefined && featuresOff.get().off.length) getSettings(workspaceDoc).set('featuresOff', featuresOff.get().off)
  try {
    localStorage.removeItem(OLD_HIDE_WORKSPACE)
  } catch {
    /* private mode */
  }
  fromLibrary()
})

export const isFeatureOn = (f: Feature) => !featuresOff.get().off.includes(f)
export const useFeature = (f: Feature) => useStore(featuresOff, (s) => !s.off.includes(f))

export function setFeature(f: Feature, on: boolean) {
  const now = featuresOff.get().off
  const off = on ? now.filter((x) => x !== f) : now.includes(f) ? now : [...now, f]
  featuresOff.set({ off })
  safeLocalSet(KEY, off)
  getSettings(workspaceDoc).set('featuresOff', off)
}
