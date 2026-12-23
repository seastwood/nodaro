import { WORKSPACE_DOC, extractNote, getNotes, noteDocName, readNote, sealedBy, updateNote } from '@nodaro/core'
import type { Store } from './store'
import type { SyncEngine } from './sync'
import { log } from './log'

/** raise it when the rule for what a #tag is (findTags in core) gets stricter */
const RULE = 2
const KEY = 'tagRule'

/**
 * Each note's tags are saved in the workspace when the note changes, so tags an older rule found
 * (colour codes like #0d1524, tags inside code) would stay until each note is next edited. Those
 * the rule no longer finds are taken off, once. Notes themselves aren't changed, nor their time of
 * last edit; encrypted ones are skipped (the app tidies those as it opens them).
 */
export async function refreshTags(store: Store, sync: SyncEngine): Promise<number> {
  if ((store.getSetting<number>(KEY) ?? 0) >= RULE) return 0
  const notes = [...sync.noteMeta().values()]
  if (!notes.length) return 0
  const gone = new Map<string, Set<string>>()
  for (const n of notes) {
    if (!n.tags.length || n.sealedMeta) continue
    const doc = sync.getDoc(noteDocName(n.id))
    if (!doc || sealedBy(doc)) continue
    const now = new Set(extractNote(doc).tags)
    const old = n.tags.filter((t) => !now.has(t))
    if (old.length) gone.set(n.id, new Set(old))
    // a big library: let requests through in between
    await new Promise((r) => setImmediate(r))
  }
  if (gone.size)
    await sync.change(WORKSPACE_DOC, (ws) => {
      for (const [id, old] of gone) {
        const meta = getNotes(ws).get(id)
        if (meta) updateNote(ws, id, { tags: readNote(meta).tags.filter((t) => !old.has(t)) })
      }
    })
  store.setSetting(KEY, RULE)
  if (gone.size) log.info(`took tags that aren't tags off ${gone.size} note${gone.size === 1 ? '' : 's'}`)
  return gone.size
}
