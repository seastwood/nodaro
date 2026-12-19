import type * as Y from 'yjs'
import { noteFileIds, replaceFileId } from '@nodaro/core'
import { sealAttachment, unsealAttachment } from './attachments'
import { folderKey } from './folderKeys'

/** this module's own edits to a note (not the user's: no "edited" date, not sealed twice) */
const SEALER = Symbol('seal-files')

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

  constructor(
    private doc: Y.Doc,
    private folder: string,
  ) {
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
          const nid = await sealAttachment(id, this.folder, key).catch(() => null)
          if (this.destroyed) return
          if (!nid) {
            this.later.add(id)
            continue
          }
          this.ok.add(nid)
          if (nid !== id) replaceFileId(this.doc, id, nid, SEALER)
        }
      } while (this.again)
    } finally {
      this.running = false
    }
  }

  destroy() {
    this.destroyed = true
    if (this.timer) clearTimeout(this.timer)
    this.doc.off('update', this.onUpdate)
  }
}

/** A note just made readable (moved out of an encrypted folder): its sealed files too, while the key is here. */
export async function unsealFiles(doc: Y.Doc) {
  for (const id of noteFileIds(doc)) {
    const nid = await unsealAttachment(id).catch(() => null)
    if (nid && nid !== id) replaceFileId(doc, id, nid, SEALER)
  }
}
