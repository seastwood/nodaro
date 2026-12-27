import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core'
import * as Y from 'yjs'
import { getContent, getNotes, newId, noteDocName, noteFileIds } from '@nodaro/core'
import { folderKey, folderKeys } from './folderKeys'
import { metaDb } from './db'
import { attachTo, type SealedPlace } from './newItem'
import { Store, safeLocalGet, safeLocalSet, useStore } from './store'
import { sync } from './sync'
import { microphoneInUse } from './speechAudio'
import { showToast } from './toast'
import { writeMeetingNotes } from './meeting'

/**
 * Recording audio
 * ===============
 *
 * In the iPhone / iPad app the recording is made natively (like Voice
 * Memos): it keeps going with the screen locked or in another app, and the
 * screen doesn't lock by itself while recording. In a browser, MediaRecorder
 * is used, with a screen wake lock; if the browser stops the microphone (the
 * page was hidden), what was recorded so far is saved, not lost.
 *
 * The recording belongs to the app, not the note on screen: you can open
 * other notes while it runs, and stopping it adds it to the note it started in.
 *
 * In an encrypted note it's sealed before it's kept or uploaded: the folder's key is held until
 * then, in case it locks meanwhile. If it has, the sealed recording waits on this device and goes
 * into its note when the folder is unlocked (see "waiting" below).
 */

interface AudioRecorderPlugin {
  start(): Promise<{ startedAt: number }>
  stop(): Promise<{ path: string; startedAt: number; endedAt: number; mime: string }>
  status(): Promise<{ recording: boolean; startedAt?: number }>
  remove(o: { path: string }): Promise<void>
  addListener(event: 'interrupted', fn: () => void): Promise<PluginListenerHandle>
}
const Native = registerPlugin<AudioRecorderPlugin>('AudioRecorder')
const native = () => Capacitor.isNativePlatform() && Capacitor.isPluginAvailable('AudioRecorder')

export interface Recording {
  noteId: string
  startedAt: number
  /** meeting mode: meeting notes are written when it stops */
  meeting?: boolean
  /** the encrypted folder its note was in when it started */
  sealedIn?: string
}
export const recorder = new Store<{ active: Recording | null; saving: boolean }>({ active: null, saving: false })
export const useRecording = () => useStore(recorder, (s) => s.active)
export const useRecorderSaving = () => useStore(recorder, (s) => s.saving)

/** The note's editor, when it's open: the recording goes in at the cursor there. */
type AudioAttrs = { attachmentId: string; name: string; startedAt: number; endedAt: number }
type Inserter = (attrs: AudioAttrs) => void
const inserters = new Map<string, Inserter>()
export function setRecordingTarget(noteId: string, insert: Inserter | null) {
  if (insert) inserters.set(noteId, insert)
  else inserters.delete(noteId)
}

/** The encrypted folder the running recording's note was in when it started, and its key (null: a readable note). */
let held: SealedPlace = null

/** Where a note's recording goes now; 'locked': into an encrypted folder whose key isn't here. */
function placeOf(noteId: string, had: SealedPlace, sealedIn?: string): SealedPlace | 'locked' {
  // (deleted meanwhile: still never readable)
  if (!getNotes(sync.workspace.doc).has(noteId)) return had ?? (sealedIn ? 'locked' : null)
  const mode = sync.modeFor(noteDocName(noteId))
  if (mode.kind === 'plain') return null
  const key = folderKey(mode.folder) ?? (had?.folder === mode.folder ? had.key : null)
  return key ? { folder: mode.folder, key } : 'locked'
}

/** The running native recording, kept across a reload of the app (it goes on by itself). */
const RUNNING = 'nodaro.recording'

// browser recording
let web: { r: MediaRecorder; stream: MediaStream; chunks: Blob[]; wake: WakeLockSentinel | null } | null = null

export class RecordingError extends Error {
  constructor(
    message: string,
    readonly code: 'denied' | 'unsupported' | 'insecure' | 'other',
  ) {
    super(message)
  }
}

export async function startRecording(noteId: string, opts: { meeting?: boolean } = {}): Promise<void> {
  if (recorder.get().active) return
  const place = placeOf(noteId, null)
  if (place === 'locked') throw new RecordingError('This note is in a locked folder. Unlock it first.', 'other')
  if (native()) {
    try {
      const { startedAt } = await Native.start()
      held = place
      const active: Recording = { noteId, startedAt, meeting: opts.meeting, sealedIn: place?.folder }
      safeLocalSet(RUNNING, active)
      recorder.set({ active })
    } catch (e) {
      const err = e as Error & { code?: string }
      throw new RecordingError(err.message, err.code === 'denied' ? 'denied' : 'other')
    }
    return
  }
  // Browsers only allow the microphone on secure (https) pages; on a plain
  // http address navigator.mediaDevices doesn't exist at all.
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined')
    throw new RecordingError('This browser can’t record audio.', window.isSecureContext ? 'unsupported' : 'insecure')
  let stream: MediaStream
  microphoneInUse(true)
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true })
  } catch (e) {
    microphoneInUse(false)
    const err = e as Error
    throw new RecordingError(err.name === 'NotAllowedError' ? 'Microphone access was denied.' : `Microphone unavailable: ${err.message}`, err.name === 'NotAllowedError' ? 'denied' : 'other')
  }
  const mime = ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm'].find((m) => MediaRecorder.isTypeSupported(m)) ?? ''
  const r = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined)
  const chunks: Blob[] = []
  r.ondataavailable = (e) => e.data.size && chunks.push(e.data)
  // the browser cut the microphone off (page hidden, device asleep): keep what we have
  const cutOff = () => {
    if (web?.r === r && r.state !== 'inactive') void stopRecording(true)
  }
  stream.getTracks().forEach((t) => t.addEventListener('ended', cutOff))
  r.onerror = cutOff
  // in pieces every second, so a cut-off recording still has its audio
  r.start(1000)
  let wake: WakeLockSentinel | null = null
  try {
    wake = (await navigator.wakeLock?.request('screen')) ?? null
  } catch {
    /* no wake lock: the screen may lock (then it's saved) */
  }
  web = { r, stream, chunks, wake }
  held = place
  recorder.set({ active: { noteId, startedAt: Date.now(), meeting: opts.meeting, sealedIn: place?.folder } })
}

/** Stop and add the recording to its note. `cutOff`: the device stopped it, not you. */
export async function stopRecording(cutOff = false): Promise<void> {
  const active = recorder.get().active
  if (!active) return
  recorder.set({ active: null, saving: true })
  const had = held
  held = null
  const rec: Waiting = { id: newId(), noteId: active.noteId, startedAt: active.startedAt, endedAt: Date.now(), mime: '' }
  let blob: Blob | null = null
  try {
    if (native()) {
      const res = await Native.stop()
      safeLocalSet(RUNNING, null)
      Object.assign(rec, { startedAt: res.startedAt, endedAt: res.endedAt, mime: res.mime, path: res.path })
      blob = await nativeFile(res.path, res.mime)
    } else {
      const w = web!
      web = null
      blob = await new Promise<Blob>((resolve) => {
        const done = () => resolve(new Blob(w.chunks, { type: w.r.mimeType.split(';')[0] || 'audio/webm' }))
        if (w.r.state === 'inactive') return done()
        w.r.addEventListener('stop', done, { once: true })
        w.r.stop()
      })
      w.stream.getTracks().forEach((t) => t.stop())
      microphoneInUse(false)
      void w.wake?.release().catch(() => {})
    }
    if (!blob.size) {
      blob = null
      delete rec.path
      throw new Error('Nothing was recorded.')
    }
    rec.mime = blob.type
    await sync.workspace.loaded // (stopped just as the app started: is its note encrypted?)
    const place = placeOf(active.noteId, had, active.sealedIn)
    if (place === 'locked') {
      // no key to seal it with (the app restarted while it ran)
      await hold(rec, blob)
      showToast('The folder is locked, so the recording is kept on this device. It goes into its note when you unlock the folder.', undefined, 9000)
      return
    }
    const attachmentId = (rec.attachmentId = await attachTo(place, blob, fileName(rec)))
    dropFile(rec)
    const how = await addToNote(rec, attachmentId, place)
    const mins = Math.max(1, Math.round((rec.endedAt - rec.startedAt) / 60_000))
    if (how === 'locked') {
      wait(rec)
      showToast('The folder is locked, so the recording is kept on this device, encrypted. It goes into its note when you unlock the folder.', undefined, 9000)
    } else if (active.meeting) void writeMeetingNotes(active.noteId, attachmentId, blob)
    else if (cutOff) showToast(`Recording stopped when the microphone was cut off – the first ${mins} min ${mins === 1 ? 'is' : 'are'} saved`)
    else if (how === 'end') showToast('Recording saved in its note')
  } catch (e) {
    // what there is of it stays on this device, to try again
    const kept = rec.attachmentId || (!blob && rec.path) ? (wait(rec), true) : blob ? await hold(rec, blob).then(() => true, () => false) : false
    showToast(`The recording couldn’t be ${kept ? 'added to its note yet, and is kept on this device' : 'saved'}: ${(e as Error).message}`, undefined, 9000)
  } finally {
    recorder.set({ saving: false })
  }
}

const recordingName = (r: { startedAt: number }) => `Recording ${new Date(r.startedAt).toLocaleString()}`
const fileName = (r: { startedAt: number; mime: string }) => `${recordingName(r)}.${r.mime.includes('mp4') ? 'm4a' : 'webm'}`

async function nativeFile(path: string, mime: string): Promise<Blob> {
  const res = await fetch(Capacitor.convertFileSrc(path))
  if (!res.ok) throw new Error('its file can’t be read')
  return new Blob([await res.blob()], { type: mime })
}

/** An encrypted note's editor is on its real content (not one still on screen from before its folder was locked or unlocked). */
function opensHere(noteId: string): boolean {
  const { handle, close } = sync.open(noteDocName(noteId))
  close()
  return Boolean(handle.sealed && !handle.retired)
}

/** Put a kept recording in its note: at the cursor when the note is open, else at its end. 'locked': not now. */
async function addToNote(r: Waiting, attachmentId: string, place: SealedPlace): Promise<'cursor' | 'end' | 'locked'> {
  const attrs: AudioAttrs = { attachmentId, name: recordingName(r), startedAt: r.startedAt, endedAt: r.endedAt }
  const insert = inserters.get(r.noteId)
  if (insert && (!place || opensHere(r.noteId))) {
    insert(attrs)
    return 'cursor'
  }
  return (await appendToNote(r.noteId, attrs)) ? 'end' : 'locked'
}

/** The note isn't open: put the recording at its end. False: its folder is locked (it would be lost). */
async function appendToNote(noteId: string, attrs: AudioAttrs): Promise<boolean> {
  const { handle, close } = sync.open(noteDocName(noteId))
  let keep = 0
  try {
    await handle.loaded
    // (let go of at once: held on to, the editor would get this empty copy when the folder is unlocked)
    if (handle.mode.kind === 'sealed' && !handle.sealed) return false
    if (noteFileIds(handle.doc).includes(attrs.attachmentId)) return true
    handle.doc.transact(() => {
      const a = new Y.XmlElement('audio')
      for (const [k, v] of Object.entries(attrs)) a.setAttribute(k, v as string)
      getContent(handle.doc).push([a, new Y.XmlElement('paragraph')])
    })
    keep = 3000
    return true
  } finally {
    // give the change a moment to be saved and sent
    if (keep) setTimeout(close, keep)
    else close()
  }
}

// --- recordings waiting for their folder to be unlocked -------------------------

/**
 * One that couldn't go into its note yet: sealed and kept already (`attachmentId`), or still to
 * seal (`held`: in this device's file store, never uploaded; `path`: still the iPhone's file).
 */
interface Waiting {
  id: string
  noteId: string
  startedAt: number
  endedAt: number
  mime: string
  attachmentId?: string
  held?: boolean
  path?: string
}
const WAITING = 'nodaro.recordingsWaiting'
const waiting = () => safeLocalGet<Waiting[]>(WAITING, [])
const done = (id: string) => safeLocalSet(WAITING, waiting().filter((w) => w.id !== id))
const heldId = (w: Waiting) => `recording:${w.id}`

let retry: ReturnType<typeof setTimeout> | null = null
const trySoon = () => void (retry ??= setTimeout(() => ((retry = null), void addWaitingRecordings()), 2000))
function wait(w: Waiting) {
  safeLocalSet(WAITING, [...waiting().filter((x) => x.id !== w.id), w])
}

/** Keep one that can't be sealed yet on this device (marked uploaded, so it never goes up as it is). */
async function hold(w: Waiting, blob: Blob) {
  try {
    await (await metaDb()).put('blobs', { id: heldId(w), blob, name: '', uploaded: true, created: Date.now() })
  } catch (e) {
    if (!w.path) throw e
    return wait(w) // the iPhone's file is still there
  }
  const { path: _path, ...rest } = w
  wait({ ...rest, held: true })
  dropFile(w)
}
/** Its readable file on the iPhone isn't needed any more. */
function dropFile(w: Waiting) {
  if (w.path) void Native.remove({ path: w.path }).catch(() => {})
  delete w.path
}

let adding = false
let addAgain = false
/** Put the waiting recordings whose folder is unlocked now in their notes. One that fails keeps waiting. */
export async function addWaitingRecordings() {
  if (adding) return void (addAgain = true)
  adding = true
  try {
    do {
      addAgain = false
      await sync.workspace.loaded
      const db = await metaDb()
      for (const was of waiting()) {
        const w = { ...was }
        try {
          if (!getNotes(sync.workspace.doc).has(w.noteId)) {
            done(w.id) // its note was deleted for good
            dropFile(w)
            if (w.held) await db.delete('blobs', heldId(w))
            continue
          }
          const place = placeOf(w.noteId, null)
          if (place === 'locked') continue
          if (!w.attachmentId) {
            const blob = w.held ? (await db.get('blobs', heldId(w)))?.blob : await nativeFile(w.path!, w.mime)
            if (!blob) throw new Error('its file is missing')
            w.attachmentId = await attachTo(place, blob, fileName(w))
            dropFile(w)
            wait(w)
          }
          if (w.held) {
            await db.delete('blobs', heldId(w))
            delete w.held
            wait(w)
          }
          if ((await addToNote(w, w.attachmentId, place)) === 'locked') {
            trySoon() // unlocked, but its note is still opening again (or changing folders)
            continue
          }
          done(w.id)
          showToast('The recording that was waiting is in its note now')
        } catch (e) {
          console.warn('could not add a waiting recording', e)
        }
      }
    } while (addAgain)
  } finally {
    adding = false
  }
}
folderKeys.subscribe(() => {
  if (folderKeys.get().keys.size && waiting().length) void addWaitingRecordings()
})

/** At start, and when the notes change (a note moved out of its encrypted folder on another device): what can go in now. */
function watchWaiting() {
  const check = () => waiting().some((w) => placeOf(w.noteId, null) !== 'locked') && trySoon()
  void sync.workspace.loaded.then(() => {
    check()
    let t: ReturnType<typeof setTimeout> | null = null
    sync.workspace.doc.on('update', () => {
      if (!t) t = setTimeout(() => ((t = null), check()), 10_000)
    })
  })
}

/** At start: what was waiting; and if the app was reloaded mid-recording, pick the native recording back up. */
export function resumeRecording(noteId: string | null) {
  watchWaiting()
  if (!native()) return
  void Native.status().then((s) => {
    if (!s.recording || !s.startedAt || recorder.get().active) return
    // the note it was started in (not the one that happens to be open now)
    const was = safeLocalGet<Recording | null>(RUNNING, null)
    if (was && Math.abs(was.startedAt - s.startedAt) < 1000) recorder.set({ active: was })
    else if (noteId) recorder.set({ active: { noteId, startedAt: s.startedAt } })
  })
  void Native.addListener('interrupted', () => {
    if (recorder.get().active) void stopRecording(true)
  })
}
