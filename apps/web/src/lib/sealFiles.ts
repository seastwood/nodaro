import type * as Y from 'yjs'
import { noteFileIds, replaceFileIds, type FileCopies } from '@nodaro/core'
import { copyFiles, discardCopies, dropReadable, filesHere, releaseCopies, sealAttachment, type NoCopy } from './attachments'
import { folderKey } from './folderKeys'

/** this module's own edits to a note (not the user's: no "edited" date, not sealed twice) */
export const SEALER = Symbol('seal-files')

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
  private running: Promise<void> | null = null
  private again = false
  private stopping = false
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
  run(): Promise<void> {
    if (this.running) this.again = true
    else
      this.running = this.round().finally(() => {
        this.running = null
        // (asked again just as it ended)
        if (this.again && !this.destroyed && !this.stopping) void this.run()
      })
    return this.running
  }

  private async round() {
    try {
      do {
        this.again = false
        for (const id of noteFileIds(this.doc)) {
          const key = folderKey(this.folder)
          if (!key || this.destroyed || this.stopping) return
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
    }
  }

  /** The same, trying again the ones that couldn't be before. */
  retry() {
    this.later.clear()
    return this.run()
  }

  /** Stop, once the file it's on is sealed and the note points at it. */
  async stop() {
    this.stopping = true
    await this.running
    this.destroy()
  }

  destroy() {
    // sealed already: the note must point at them (the readable copies are gone)
    if (!this.destroyed) this.swaps.flush()
    this.destroyed = true
    if (this.timer) clearTimeout(this.timer)
    this.doc.off('update', this.onUpdate)
  }
}

/**
 * The files of a note that changes place (out of its encrypted folder, or into another one): copies
 * for the new place are made first, while the note is still as it was; the note is then converted
 * and pointed at them in one step (`files`, for unsealNote and resealNote in core). A file that's
 * nowhere to be found, or under yet another locked folder's key, doesn't hold the note back
 * (see keyNeeds.ts for what happens to it).
 */
export class FileMove {
  private copies = new Map<string, string>()
  private made: string[] = []
  private wereReadable = new Set<string>()
  readonly failed = new Map<string, NoCopy>()
  private done = new Set<string>()

  constructor(private place: { folder: string; key: CryptoKey } | null) {}

  /** Copies of every file the note names, also ones added while it's at it. False: some can't be reached now. */
  async copy(doc: Y.Doc): Promise<boolean> {
    for (;;) {
      const ids = noteFileIds(doc).filter((id) => !this.done.has(id))
      if (!ids.length) return true
      const made = await copyFiles(ids, this.place)
      for (const [from, to] of made.copies) this.copies.set(from, to)
      this.made.push(...made.made)
      for (const id of made.wereReadable) this.wereReadable.add(id)
      if ([...made.failed.values()].includes('later')) return false
      for (const [id, why] of made.failed) this.failed.set(id, why)
      for (const id of ids) this.done.add(id)
    }
  }

  files: FileCopies = (ids) => (ids.every((id) => this.done.has(id)) ? this.copies : null)

  /** the ones neither here nor on the server */
  get missing(): string[] {
    return [...this.failed].filter(([, why]) => why === 'missing').map(([id]) => id)
  }

  /** The note points at the copies: they can go up, and readable files that are now sealed go. */
  async finish() {
    await releaseCopies(this.made)
    if (this.place) for (const id of this.wereReadable) await dropReadable(id, this.copies.get(id)!)
  }

  /** The note wasn't converted: the copies go again. */
  async cancel() {
    await discardCopies(this.made)
  }
}

/** Readable copies of a readable note's encrypted files (`which`: only these), while their keys are here. Returns what couldn't be opened, and why. */
export async function unsealFiles(doc: Y.Doc, which: (id: string) => boolean = () => true): Promise<Map<string, NoCopy>> {
  const { copies, made, failed } = await copyFiles(noteFileIds(doc).filter(which), null)
  replaceFileIds(doc, copies, SEALER)
  await releaseCopies(made)
  return failed
}

/**
 * Point a copy of a note (`doc`, not written anywhere yet) at files of its own for where it goes
 * (`to`; null: readable), before anything seals them: sealing a file deletes its readable original,
 * which the note it was copied from still uses – and which may be only on this device. `from`: the
 * encrypted folder that note is in, if any. Files already as they should be stay shared (sealed ones
 * are never deleted). Returns the copies made, for `releaseCopies` once the note is written, else
 * `discardCopies`.
 */
export async function ownFiles(doc: Y.Doc, from: string | null, to: { folder: string; key: CryptoKey } | null): Promise<string[]> {
  if (!from && !to) return []
  let ids = noteFileIds(doc)
  // Not on this device: the server has it, and keeps it while a readable note uses it. The new note's
  // FileSealer sees to those, so making it doesn't wait for downloads. (Out of another encrypted
  // folder they're needed now: its key may not be here later.)
  if (to && (!from || from === to.folder)) ids = await filesHere(ids)
  for (;;) {
    const { copies, made, failed } = await copyFiles(ids, to)
    const later = [...failed].filter(([, why]) => why === 'later').map(([id]) => id)
    if (!later.length) {
      replaceFileIds(doc, copies)
      return made
    }
    // can't be reached now (no copies were made): the others
    ids = ids.filter((id) => !later.includes(id))
  }
}
