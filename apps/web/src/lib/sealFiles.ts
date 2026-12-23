import type * as Y from 'yjs'
import { noteFileIds, replaceFileIds } from '@nodaro/core'
import { sealAttachment, unsealAttachment } from './attachments'
import { folderKey } from './folderKeys'

/** this module's own edits to a note (not the user's: no "edited" date, not sealed twice) */
const SEALER = Symbol('seal-files')

/** new copies are pointed at together, at most this many or this long after the first (a deck can have hundreds of pictures) */
const BATCH = 25
const BATCH_MS = 500

/** Collects a note's files' new ids and points the note at them, some at a time. */
class Swaps {
  private ids = new Map<string, string>()
  private since = 0

  constructor(private doc: Y.Doc) {}

  add(from: string, to: string) {
    if (from === to) return
    if (!this.ids.size) this.since = Date.now()
    this.ids.set(from, to)
    if (this.ids.size >= BATCH) this.flush()
  }

  /** the ones waiting for long enough (before starting on another file, which may take a while) */
  flushOld() {
    if (this.ids.size && Date.now() - this.since >= BATCH_MS) this.flush()
  }

  flush() {
    const ids = this.ids
    this.ids = new Map()
    replaceFileIds(this.doc, ids, SEALER)
  }
}

/**
 * Keeps an open encrypted note's photos, files and recordings sealed under its
 * folder's key: a readable one it points at (just added, or from before the
 * note or folder was encrypted) is sealed under a new id and the note is
 * pointed at that copy – which the note's own sealing then carries.
 */
export class FileSealer {
  /** sealed under this folder's key already */
  private ok = new Set<string>()
  /** couldn't be sealed now (not here and offline, or under a locked folder's key): next time */
  private later = new Set<string>()
  private running = false
  private again = false
  private timer: ReturnType<typeof setTimeout> | null = null
  private destroyed = false
  private swaps: Swaps

  constructor(
    private doc: Y.Doc,
    private folder: string,
  ) {
    this.swaps = new Swaps(doc)
    doc.on('update', this.onUpdate)
    void this.run()
  }

  private onUpdate = (_u: Uint8Array, origin: unknown) => {
    if (origin === SEALER || this.destroyed) return
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => void this.run(), 200)
  }

  /** every file the note points at, sealed (resolves when this round is done) */
  async run() {
    if (this.running) {
      this.again = true
      return
    }
    this.running = true
    try {
      do {
        this.again = false
        for (const id of noteFileIds(this.doc)) {
          const key = folderKey(this.folder)
          if (!key || this.destroyed) return
          if (this.ok.has(id) || this.later.has(id)) continue
          this.swaps.flushOld()
          const nid = await sealAttachment(id, this.folder, key).catch(() => null)
          if (this.destroyed) return
          if (!nid) {
            this.later.add(id)
            continue
          }
          this.ok.add(nid)
          this.swaps.add(id, nid)
        }
        this.swaps.flush()
      } while (this.again)
    } finally {
      if (!this.destroyed) this.swaps.flush()
      this.running = false
    }
  }

  destroy() {
    // sealed already: the note must point at them (the readable copies are gone)
    if (!this.destroyed) this.swaps.flush()
    this.destroyed = true
    if (this.timer) clearTimeout(this.timer)
    this.doc.off('update', this.onUpdate)
  }
}

/** A note just made readable (moved out of an encrypted folder): its sealed files too, while the key is here. */
export async function unsealFiles(doc: Y.Doc) {
  const swaps = new Swaps(doc)
  for (const id of noteFileIds(doc)) {
    swaps.flushOld()
    const nid = await unsealAttachment(id).catch(() => null)
    if (nid) swaps.add(id, nid)
  }
  swaps.flush()
}
