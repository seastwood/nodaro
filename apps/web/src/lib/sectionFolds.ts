import { encryptedFolderOf, folderRules, getNotes, listFolders, readNote } from '@nodaro/core'
import { safeLocalGet, safeLocalSet } from './store'
import { workspaceDoc } from './workspace'

/**
 * Which sections of each note are folded (editor/sectionFold.ts), on this device; the most recent 300 notes.
 * A section is known by its heading's size and a short number made from its words, never the words. For a note
 * in an encrypted folder not even that is written down: its folds are remembered until the app closes.
 */
const KEY = 'nodaro.sections'
const MAX = 300

let folds: Map<string, string[]> | null = null
function load(): Map<string, string[]> {
  if (folds) return folds
  const raw = safeLocalGet<unknown>(KEY, [])
  const ok = (e: unknown): e is [string, string[]] => Array.isArray(e) && typeof e[0] === 'string' && Array.isArray(e[1]) && e[1].every((k) => typeof k === 'string')
  folds = new Map(Array.isArray(raw) ? raw.filter(ok) : [])
  // a note encrypted since (here or on another device): what was written down about it goes
  let timer: ReturnType<typeof setTimeout> | undefined
  workspaceDoc.on('update', () => {
    clearTimeout(timer)
    timer = setTimeout(() => {
      const kept = safeLocalGet<unknown>(KEY, [])
      if (Array.isArray(kept) && kept.length && secret(kept.filter(ok).map(([id]) => id)).size) save()
    }, 1000)
  })
  return folds
}

/** Which of these notes are encrypted, or about to be (moved into an encrypted folder). */
function secret(ids: string[]): Set<string> {
  const folders = listFolders(workspaceDoc)
  const rules = folderRules(folders)
  return new Set(
    ids.filter((id) => {
      const m = getNotes(workspaceDoc).get(id)
      const note = m && readNote(m)
      return note && (note.sealedMeta || encryptedFolderOf(note, folders, rules))
    }),
  )
}

function save() {
  const all = load()
  const hide = secret([...all.keys()])
  safeLocalSet(KEY, [...all].filter(([id]) => !hide.has(id)).slice(-MAX))
}

export const foldedSections = (noteId: string): string[] => load().get(noteId) ?? []

export function rememberFolds(noteId: string, keys: string[]) {
  const all = load()
  all.delete(noteId)
  if (keys.length) all.set(noteId, keys)
  save()
}
