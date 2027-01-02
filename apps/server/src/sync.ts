import crypto from 'node:crypto'
import { Hocuspocus } from '@hocuspocus/server'
import * as Y from 'yjs'
import {
  WORKSPACE_DOC,
  extractNote,
  getContent,
  getStrokes,
  getTranscripts,
  inkHash,
  transcriptSourceKey,
  noteDocName,
  noteIdFromDocName,
  readNote,
  getNotes,
  parseSpeakerNames,
  speakerNamesKey,
  sealedBy,
  isCanvas,
  bookCovers,
  sceneFiles,
} from '@nodaro/core'
import type { Config } from './config'
import type { Store } from './store'
import { Ai, renderDrawingPng } from './ai'
import { forgetNotesInChats } from './askHistory'
import { log } from './log'
import { maybeSnapshot } from './versions'
import type { Devices } from './devices'
import type { Jobs } from './jobs'
import type { MeaningIndex } from './semantic'
import { corrections } from './vocabulary'
import { learnVoice, recordingVoices, seenNames, setSeenNames } from './voices'
import { groupOfAttachment } from './attachments'
import { forgetOverview, needsOverview } from './overview'
import { forgetBookTexts, pruneBookTexts } from './bookText'
import { forgetIdeas } from './skillIdeas'

const DOC_NAME = /^(workspace|note:[a-z0-9]{8,64})$/

export function safeEqual(a: string, b: string): boolean {
  const ha = crypto.createHash('sha256').update(a).digest()
  const hb = crypto.createHash('sha256').update(b).digest()
  return crypto.timingSafeEqual(ha, hb) && a.length > 0
}

/**
 * The sync engine. Every device keeps a full local copy of every document and
 * exchanges Yjs updates with the server over a WebSocket whenever it is
 * online. The server merges updates (a CRDT merge never conflicts and never
 * drops edits), persists them to SQLite and relays them to other devices.
 */
export class SyncEngine {
  readonly hocuspocus: Hocuspocus
  private hwTimers = new Map<string, NodeJS.Timeout>()
  /** set by createApp: background work goes through the job queue */
  jobs!: Jobs
  /** set by createApp: search by meaning */
  meaning: MeaningIndex | null = null
  private embedTimers = new Map<string, NodeJS.Timeout>()
  /** told each time a note is saved (after edits settle) */
  /** told when a note is stored encrypted: what was kept readable about it goes */
  readonly onSealed: ((noteId: string) => void)[] = []
  readonly onStored: ((noteId: string, doc: Y.Doc) => void)[] = []
  /** told each time the folders, the notes list and settings are saved */
  readonly onWorkspaceStored: (() => void)[] = []
  /** when a document was last changed by an app (not by the server itself) */
  readonly changedByApp = new Map<string, number>()
  private overviewTimers = new Map<string, NodeJS.Timeout>()

  constructor(
    private config: Config,
    readonly store: Store,
    private ai: Ai,
    private devices?: Devices,
  ) {
    this.hocuspocus = new Hocuspocus({
      quiet: true,
      debounce: 1500,
      maxDebounce: 10_000,
      onAuthenticate: async ({ token, documentName }) => {
        // the public demo syncs nothing (http.ts refuses the socket too)
        if (config.demo) throw new Error('unauthorized')
        const caller = this.devices ? this.devices.check(token ?? '') : safeEqual(token ?? '', config.token) ? { kind: 'main' as const } : null
        if (!caller) throw new Error('unauthorized')
        if (!DOC_NAME.test(documentName)) throw new Error('invalid document name')
        // remembered with the connection, so revoking a device can disconnect it
        return { deviceId: caller.kind === 'device' ? caller.id : null }
      },
      onLoadDocument: async ({ documentName, document }) => {
        const state = store.loadDocument(documentName)
        if (state) Y.applyUpdate(document, state)
        return document
      },
      onChange: async ({ documentName, connection }) => {
        if (connection) this.changedByApp.set(documentName, Date.now())
      },
      onStoreDocument: async ({ documentName, document }) => {
        if (config.demo) return
        store.saveDocument(documentName, Y.encodeStateAsUpdate(document))
        this.afterStore(documentName, document)
      },
    })
  }

  /**
   * Cut off a device whose key was revoked: its sockets are dropped (one
   * socket carries all of a device's documents), so it reconnects, its key
   * is refused, and it shows that it's no longer allowed to sync.
   */
  disconnectDevice(deviceId: string) {
    for (const doc of this.hocuspocus.documents.values()) {
      for (const conn of [...doc.connections.keys()]) {
        if ((conn.context as { deviceId?: string } | undefined)?.deviceId !== deviceId) continue
        conn.close({ code: 4401, reason: 'unauthorized' } as CloseEvent)
        const ws = conn.webSocket as { terminate?: () => void; close?: (code?: number) => void }
        if (ws.terminate) ws.terminate()
        else ws.close?.(4401)
      }
    }
  }

  /** Read a document without opening a connection (memory first, then disk). */
  getDoc(name: string): Y.Doc | null {
    const live = this.hocuspocus.documents.get(name)
    if (live) return live
    const state = this.store.loadDocument(name)
    if (!state) return null
    const doc = new Y.Doc()
    Y.applyUpdate(doc, state)
    return doc
  }

  /** Apply a server-side change to a document; it syncs to every device. */
  async change(name: string, fn: (doc: Y.Doc) => void) {
    // an encrypted note: the server can't read it, and mustn't write readable text into it
    const now = this.getDoc(name)
    if (now && sealedBy(now)) throw new EncryptedNoteError()
    const conn = await this.hocuspocus.openDirectConnection(name, { server: true })
    try {
      await conn.transact(fn)
    } finally {
      await conn.disconnect()
    }
  }

  private afterStore(name: string, doc: Y.Doc) {
    if (name === WORKSPACE_DOC) {
      try {
        pruneBookTexts(this.store, this)
      } catch (err) {
        log.error('forgetting the text of deleted books', err)
      }
      for (const fn of this.onWorkspaceStored) {
        try {
          fn()
        } catch (err) {
          log.error('after saving the notes list', err)
        }
      }
    }
    const noteId = noteIdFromDocName(name)
    if (!noteId) return
    if (sealedBy(doc)) return this.forgetReadable(noteId, name)
    this.store.encryptedNotes.delete(noteId)
    for (const fn of this.onStored) {
      try {
        fn(noteId, doc)
      } catch (err) {
        log.error('after saving a note', name, err)
      }
    }
    try {
      maybeSnapshot(this.store, name, doc)
    } catch (err) {
      log.error('version snapshot failed', name, err)
    }
    try {
      this.indexNote(noteId, doc)
    } catch (err) {
      log.error('indexing failed', name, err)
    }
  }

  /**
   * A note that's now encrypted (see sealed.ts in core): nothing readable is kept about it – its
   * search entry, vectors, overview, the versions saved while it was readable, and what the AI made
   * of it (chats, job results) go. `answers` false: those last stay until the note is next saved.
   */
  private forgetReadable(noteId: string, name: string, answers = true) {
    try {
      this.store.indexNote(noteId, '', '', [])
      this.store.removeNoteFromIndex(noteId)
      this.meaning?.removeNote(noteId)
      forgetOverview(this.store, noteId)
      forgetBookTexts(this.store, noteId)
      forgetIdeas(this.store, noteId)
      if (answers) this.forgetAnswers([noteId])
      else if (!this.store.encryptedNotes.has(noteId)) this.store.encryptedNotes.set(noteId, Date.now())
      for (const fn of this.onSealed) fn(noteId)
      const old = this.store.listVersions(name).map((v) => v.id)
      if (old.length) {
        this.store.deleteVersions(old)
        log.info(`${name} is encrypted now: removed ${old.length} readable versions`)
      }
    } catch (err) {
      log.error('forgetting an encrypted note', name, err)
    }
  }

  /** The chats and job results made from notes that are encrypted now. */
  private forgetAnswers(ids: string[]) {
    const now = Date.now()
    for (const id of ids) if (!this.store.encryptedNotes.has(id)) this.store.encryptedNotes.set(id, now)
    const notes = new Set(ids)
    forgetNotesInChats(this.store, notes, this.jobs?.forgetNotes(notes))
  }

  /**
   * When the server starts: which notes are encrypted already, so nothing new is kept about them. What was
   * kept before stays until the note is next saved: deleting it can't be undone.
   */
  markEncrypted() {
    const now = Date.now()
    for (const m of this.noteMeta().values()) if (m.sealedMeta && !this.store.encryptedNotes.has(m.id)) this.store.encryptedNotes.set(m.id, now)
  }

  indexNote(noteId: string, doc: Y.Doc, answers = true) {
    if (sealedBy(doc)) return this.forgetReadable(noteId, noteDocName(noteId), answers)
    const ex = extractNote(doc)
    // (a book taken out of the note: its text goes too)
    forgetBookTexts(this.store, noteId, ex.attachments)
    const attTexts = this.store.attachmentTexts(ex.attachments)
    const full = extractNote(doc, attTexts)
    // (every version of its scene, and its books' covers, are files of this note)
    this.store.indexNote(noteId, full.title, full.text, [...new Set([...full.attachments, ...sceneFiles(doc), ...bookCovers(doc)])])

    // Copy extracted attachment text into the note itself so it syncs to every
    // device and offline search can find it too.
    const transcripts = getTranscripts(doc)
    const missing = Object.entries(attTexts).filter(([id, t]) => transcripts.get(`att:${id}`) !== t)
    // and who transcribed a recording (Whisper, or Apple on the phone): shown with its transcript
    const byAll = this.store.getSetting<Record<string, string>>('transcribedBy') ?? {}
    const by = Object.keys(attTexts).filter((id) => byAll[id] && transcripts.get(`by:att:${id}`) !== byAll[id])
    // …and when each word is said (to follow along as it plays); none: cleared
    const times = Object.keys(attTexts)
      .map((id) => [id, this.store.getSetting<string | null>(`wordTimes:${id}`) ?? null] as const)
      .filter(([id, t]) => (transcripts.get(`timing:att:${id}`) ?? null) !== t)
    // …and who spoke when (the speaker-label service)
    const voices = Object.keys(attTexts)
      .map((id) => [id, this.store.getSetting<string | null>(`speakers:${id}`) ?? null] as const)
      .filter(([id, v]) => (transcripts.get(`speakers:att:${id}`) ?? null) !== v)
    if (missing.length || by.length || times.length || voices.length) {
      void this.change(noteDocName(noteId), (d) => {
        const tr = getTranscripts(d)
        for (const [id, t] of missing) tr.set(`att:${id}`, t)
        for (const id of by) tr.set(`by:att:${id}`, byAll[id])
        for (const [id, t] of times) t ? tr.set(`timing:att:${id}`, t) : tr.delete(`timing:att:${id}`)
        for (const [id, v] of voices) v ? tr.set(`speakers:att:${id}`, v) : tr.delete(`speakers:att:${id}`)
      }).catch((err) => log.error('could not write attachment text', err))
    }

    if (this.ai.autoHandwriting) {
      for (const drawingId of ex.drawings) this.maybeScheduleHandwriting(noteId, drawingId, doc)
    }
    this.scheduleEmbedding(noteId)
    this.scheduleOverview(noteId)
    this.learnFromCorrections(noteId, doc)
    this.learnVoices(ex.attachments, doc)
  }

  /**
   * A voice you named (or renamed) in a recording: what it sounds like is kept under that name, so
   * the same person is named straight away in the next recording (see voices.ts).
   */
  private learnVoices(attachments: string[], doc: Y.Doc) {
    const transcripts = getTranscripts(doc)
    for (const id of attachments) {
      if (!recordingVoices(this.store, id)) continue
      const names = parseSpeakerNames(transcripts.get(speakerNamesKey(id)) ?? null)
      const seen = seenNames(this.store, id)
      const speakers = new Set([...Object.keys(names), ...Object.keys(seen)].map(Number))
      let changed = false
      for (const sp of speakers) {
        const now = names[sp] ?? ''
        if (now === (seen[sp] ?? '')) continue
        changed = true
        if (learnVoice(this.store, id, sp, now, groupOfAttachment(this.store, this, id)) && now) log.info(`learned a voice: ${now}`)
      }
      if (changed) setSeenNames(this.store, id, Object.fromEntries(Object.entries(names).map(([k, v]) => [String(k), v])))
    }
  }

  /**
   * Text an AI job wrote into the note that you have since corrected: each
   * misread word you fixed ("Leutenant" → "Lieutenant") is remembered, so the
   * AI gets it right next time (see vocabulary.ts).
   */
  private learnFromCorrections(noteId: string, doc: Y.Doc) {
    const vocab = this.ai.vocabulary
    if (!vocab || !this.jobs) return
    const byJob = new Map<string, string[]>()
    for (const el of getContent(doc).toArray()) {
      if (!(el instanceof Y.XmlElement)) continue
      const job = el.getAttribute('job') as string | undefined
      if (job) byJob.set(job, [...(byJob.get(job) ?? []), plainText(el)])
    }
    for (const [jobId, parts] of byJob) {
      const job = this.jobs.get(jobId)
      const before = typeof job?.result?.text === 'string' ? job.result.text : ''
      if (!job || job.status !== 'done' || !/^convert-|^transcribe$/.test(job.kind) || !before || before.endsWith('…')) continue
      const now = parts.join('\n')
      const key = crypto.createHash('sha1').update(now).digest('hex')
      if (job.result?.learned === key) continue
      for (const c of corrections(before, now)) {
        vocab.learn(c.from, c.to)
        log.info(`learned a correction: "${c.from}" → "${c.to}"`)
      }
      this.jobs.setResult(jobId, { ...job.result, learned: key })
    }
  }

  /** Update the note's search-by-meaning vectors once it has been quiet for a moment. */
  scheduleEmbedding(noteId: string, delayMs = 20_000) {
    if (!this.meaning?.available || !this.jobs) return
    clearTimeout(this.embedTimers.get(noteId))
    const t = setTimeout(() => {
      this.embedTimers.delete(noteId)
      const title = this.noteMeta().get(noteId)?.title || 'Untitled'
      this.jobs.submit({ kind: 'embed', title, noteId, input: { noteId }, origin: 'auto', dedupeKey: `embed:${noteId}` })
    }, delayMs)
    t.unref?.()
    this.embedTimers.set(noteId, t)
  }

  /**
   * A long note's overview for Ask (see overview.ts), once the note has been quiet a while – it takes
   * the GPU a minute, so not while it's being written. Background work: behind anything you ask for.
   */
  scheduleOverview(noteId: string, delayMs = 10 * 60_000) {
    if (!this.jobs || !(this.ai.agents.available('ask') || this.ai.agents.available('compile'))) return
    clearTimeout(this.overviewTimers.get(noteId))
    const t = setTimeout(() => {
      this.overviewTimers.delete(noteId)
      if (!this.jobs || !needsOverview(this.store, this, noteId)) return
      const title = this.noteMeta().get(noteId)?.title || 'Untitled'
      this.jobs.submit({ kind: 'overview', title, noteId, input: { noteId }, origin: 'auto', dedupeKey: `overview:${noteId}` })
    }, delayMs)
    t.unref?.()
    this.overviewTimers.set(noteId, t)
  }

  /** Queue an overview for every long note without one (first start with them, or after an upgrade). */
  overviewMissing(): number {
    const meta = this.noteMeta()
    const ids = [...meta.values()].filter((m) => !m.trashedAt && !m.template).map((m) => m.id)
    const missing = ids.filter((id) => needsOverview(this.store, this, id))
    for (const id of missing) this.scheduleOverview(id, 30_000)
    return missing.length
  }

  /** Queue vectors for every note that doesn't have them yet (first setup, or a new embedding model). */
  embedMissing(): number {
    if (!this.meaning?.available) return 0
    // notes in the library (not in the bin, not gone for good)
    const meta = this.noteMeta()
    const ids = this.store
      .listDocuments('note:')
      .map((n) => noteIdFromDocName(n)!)
      .filter((id) => id && meta.has(id) && !meta.get(id)!.trashedAt)
    const missing = this.meaning.notesNeedingVectors(ids)
    for (const id of missing) this.scheduleEmbedding(id, 0)
    return missing.length
  }

  reindexNotesFor(attachmentId: string) {
    for (const noteId of this.store.notesReferencing(attachmentId)) {
      const doc = this.getDoc(noteDocName(noteId))
      if (doc) this.indexNote(noteId, doc)
    }
  }

  /**
   * Re-index every note (e.g. after an upgrade, an import or restoring a backup). The chats and job
   * results of notes encrypted long ago aren't deleted by it: nobody touched those notes.
   */
  reindexAll() {
    for (const name of this.store.listDocuments('note:')) {
      const doc = this.getDoc(name)
      if (doc) this.indexNote(noteIdFromDocName(name)!, doc, false)
    }
  }

  // --- Automatic handwriting recognition ----------------------------------

  /**
   * The server read exactly this ink, but its text isn't marked so (read before readings were
   * marked, or still carrying a device's mark for older ink): mark it, so devices know it's current.
   */
  private markReading(noteId: string, drawingId: string, doc: Y.Doc, ink: string) {
    const key = transcriptSourceKey(drawingId)
    const current = (d: Y.Doc) => {
      const mark = getTranscripts(d).get(key)
      return !getTranscripts(d).has(drawingId) || mark === `server:${ink}` || mark === `device:${ink}`
    }
    if (current(doc)) return
    this.change(noteDocName(noteId), (d) => {
      // (unless it was written on, or read again, in the meantime)
      if (!current(d) && inkHash(getStrokes(d, drawingId).toArray()) === ink) getTranscripts(d).set(key, `server:${ink}`)
    }).catch((err) => log.error('could not mark a handwriting reading', err))
  }

  private maybeScheduleHandwriting(noteId: string, drawingId: string, doc: Y.Doc) {
    if (isCanvas(doc, drawingId)) {
      // artwork, not writing (it may have become one just after its first strokes)
      clearTimeout(this.hwTimers.get(`${noteId}/${drawingId}`))
      this.hwTimers.delete(`${noteId}/${drawingId}`)
      return
    }
    const strokes = getStrokes(doc, drawingId).toArray()
    const hash = strokesHash(strokes)
    if (this.store.drawingHash(noteId, drawingId) === hash) {
      this.markReading(noteId, drawingId, doc, inkHash(strokes))
      return
    }
    // An iPad already recognised exactly these strokes with Apple's
    // on-device recognizer (usually better than server models): keep it.
    if (getTranscripts(doc).get(transcriptSourceKey(drawingId)) === `device:${inkHash(strokes)}`) return
    const key = `${noteId}/${drawingId}`
    clearTimeout(this.hwTimers.get(key))
    // Wait until the writer has paused so we don't recognise half a sentence.
    this.hwTimers.set(
      key,
      setTimeout(() => {
        this.hwTimers.delete(key)
        const title = this.noteMeta().get(noteId)?.title || 'Untitled'
        this.jobs.submit({ kind: 'recognise', title, noteId, input: { noteId, drawingId }, origin: 'auto', dedupeKey: `recognise:${key}` })
      }, this.config.handwritingDebounceMs),
    )
  }

  /** Recognise handwriting in a drawing and store it as the drawing's transcript. */
  async recogniseDrawing(
    noteId: string,
    drawingId: string,
    opts: { requireText?: boolean; strokeIds?: string[] } = {},
  ): Promise<{ text: string; agent: string | null; raw?: string; byLine?: boolean }> {
    const doc = this.getDoc(noteDocName(noteId))
    if (!doc) throw new Error('note not found')
    // became a canvas while it waited to be read
    if (!opts.requireText && isCanvas(doc, drawingId)) return { text: '', agent: null }
    const only = opts.strokeIds?.length ? new Set(opts.strokeIds) : null
    const strokes = getStrokes(doc, drawingId)
      .toArray()
      .filter((s) => !only || only.has(s.id))
    if (only && !strokes.length) throw new Error('The selected writing has changed – select it again.')
    const hash = strokesHash(strokes)
    if (!renderDrawingPng(strokes) && opts.requireText) throw new EmptyDrawingError()
    // An explicit "Convert to text" also gets the clean-up pass; background
    // recognition (for search) doesn't need it.
    const { text, agent, raw, byLine } = await this.ai.transcribeDrawing(strokes, { requireText: opts.requireText, format: opts.requireText })
    // part of a drawing (a lasso selection): not the drawing's transcript
    if (only) return { text, agent, raw, byLine }
    this.store.setDrawingHash(noteId, drawingId, hash)
    await this.change(noteDocName(noteId), (d) => {
      const tr = getTranscripts(d)
      if (text) tr.set(drawingId, text)
      else tr.delete(drawingId)
      // which ink this text is of, so a device can tell when it's out of date (a device's own reading keeps its mark)
      const ink = inkHash(strokes)
      if (tr.get(transcriptSourceKey(drawingId)) !== `device:${ink}`) tr.set(transcriptSourceKey(drawingId), `server:${ink}`)
    })
    log.info(`recognised handwriting in ${noteId}/${drawingId} (${text.length} chars)`)
    return { text, agent, raw, byLine }
  }

  /** Live (non-trashed) note metadata, used to filter search results. */
  noteMeta() {
    const ws = this.getDoc(WORKSPACE_DOC)
    const out = new Map<string, ReturnType<typeof readNote>>()
    if (ws) getNotes(ws).forEach((m, id) => out.set(id, readNote(m)))
    return out
  }

  async destroy() {
    for (const t of this.hwTimers.values()) clearTimeout(t)
    for (const t of this.embedTimers.values()) clearTimeout(t)
    this.hocuspocus.flushPendingStores()
    this.hocuspocus.closeConnections()
  }
}

/** The text of a block, without formatting. */
function plainText(el: Y.XmlElement | Y.XmlText): string {
  if (el instanceof Y.XmlText) return (el.toDelta() as { insert: unknown }[]).map((d) => (typeof d.insert === 'string' ? d.insert : '')).join('')
  return el
    .toArray()
    .map((c) => (c instanceof Y.XmlElement || c instanceof Y.XmlText ? plainText(c) : ''))
    .join(el.nodeName === 'paragraph' || el.nodeName === 'heading' ? '' : '\n')
}

export class EncryptedNoteError extends Error {
  constructor() {
    super('This note is in an encrypted folder: the server can’t read or change it. Open it on a device where the folder is unlocked.')
  }
}

export class EmptyDrawingError extends Error {
  constructor() {
    super('This drawing has no ink on the server yet. Wait a moment for it to sync and try again.')
  }
}

export function strokesHash(strokes: { id: string }[]): string {
  return crypto
    .createHash('sha1')
    .update(strokes.map((s) => s.id).join(','))
    .digest('hex')
}
