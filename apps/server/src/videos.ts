import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import * as Y from 'yjs'
import {
  SCENE_SECONDS,
  WORKSPACE_DOC,
  addVersion,
  canvasPrint,
  chooseVersion,
  extractNote,
  folderRules,
  getContent,
  inkHash,
  layerStrokes,
  listFolders,
  listLayers,
  listNotes,
  newId,
  noteDocName,
  noteReadOnly,
  noteToMarkdown,
  readScene,
  readingOrder,
  sceneSeconds,
  sealedBy,
  setScene,
  videoOf,
  type SceneVersion,
  type VideoShape,
  type VideoSize,
} from '@nodaro/core'
import { unlockedFilter } from './access'
import { checkSpendLimit, describeError, recordSpend, spentThisMonth, type AgentConfig } from './agents'
import type { Ai } from './ai'
import { drawingPng, isAiImage } from './ai'
import { fitForAi } from './images'
import { JobCancelledError, jobSignal, reportAgent, reportProgress, type Job, type Jobs } from './jobs'
import { log } from './log'
import { MakeError, sentTo } from './pictureApi'
import type { Store } from './store'
import type { SyncEngine } from './sync'
import { MAX_VIDEO_PICTURES, cancelVideo, checkVideo, fetchClip, forgetVideo, notCharged, priceOf, pricesOf, startVideo, type VideoAnswer } from './videoApi'
import { joinClips } from './videoJoin'

/**
 * A video from notes
 * ==================
 *
 * In a folder read in order, each note is a scene (core/scene.ts). A scene is made from its note's
 * text and pictures, and from the notes it links to – a character, a place – so those look the same
 * in every scene. Each try is kept as a version in the note, and only the scene you ask for is made.
 * The chosen versions are then joined into one video (videoJoin.ts), kept beside the database: it can
 * always be made again.
 *
 * Paying: a scene costs money once Google has been asked for it. So
 *  - what's asked for is kept with the job before it's sent, and Google's id for it as soon as it's
 *    known: after a restart (or a pause) the job collects that clip, and never asks for a second one;
 *  - nothing is tried again by itself, not with another agent either;
 *  - the price is counted when it's sent, and taken off again if Google made nothing.
 *
 * Encrypted and locked notes are refused, also when a scene only links to one. A job holds ids and
 * prices, and nothing a note says but its title.
 */

/** linked notes that go along, at most, and how much of each text */
const MAX_LINKED = 8
const MAX_SCENE_TEXT = 12_000
const MAX_LINKED_TEXT = 3_000
/** Google takes a few minutes: longer than this and something is wrong */
const GIVE_UP_MS = 30 * 60_000

type Picture = { kind: 'image'; id: string } | { kind: 'drawing'; id: string; doc: Y.Doc }

/** What a scene is made from. */
interface Source {
  title: string
  text: string
  /** the text without what's added to it later by itself (recognised handwriting) */
  plain: string
  pictures: Picture[]
}

/** What was asked for, kept with its job. */
interface Sent {
  /** Google's id for it; null: it was being sent when the server stopped */
  id: string | null
  agent: string
  model: string
  at: number
  usd: number
  seconds: number
  shape: VideoShape
  size: VideoSize
  print: string
}

export interface SceneView {
  noteId: string
  /** why it can't be made (locked, encrypted, nothing in it…) */
  problem: string | null
  /** it can't be read here: nothing else about it is known */
  closed: boolean
  skip: boolean
  seconds: number
  versions: SceneVersion[]
  chosen: string | null
  /** the note, or what it refers to, changed since the chosen version was made */
  changed: boolean
  /** the notes it links to, which go along */
  uses: { id: string; title: string }[]
  /** linked notes that don't go along: there are too many */
  more: number
  /** pictures that go along, and ones that don't (too many, or not in a format that can be used) */
  pictures: number
  left: number
  /** the length its text speaks of, when that isn't the length set for it */
  said?: number
  /** the job making it now, or the last one that failed */
  job: { id: string; status: Job['status']; progress: string | null; error: string | null } | null
}

/** This scene is being made right now: a second request would be paid for too. */
export class SceneBusyError extends Error {}
/** It can't be made as things are, and why. */
export class SceneError extends Error {}

export class Videos {
  /** how often to ask whether a clip is ready */
  static pollMs = 5000
  private dir: string
  private hashes = new Map<string, string>()

  constructor(private ctx: { store: Store; sync: SyncEngine; ai: Ai; jobs: Jobs }) {
    this.dir = path.join(ctx.store.dataDir, 'videos')
  }

  register() {
    // (beside the other jobs: it's minutes of waiting for Google, and reading handwriting shouldn't wait for that)
    this.ctx.jobs.register('scene', (job) => this.make(job), { autoRetry: false, aside: true, noRedo: 'Make the scene again from its folder’s video, where you see what it costs.' })
    this.ctx.jobs.register('video', (job) => this.join(job), { autoRetry: false, aside: true })
    this.ctx.sync.onSealed.push((noteId) => this.forgetNote(noteId))
    this.sweep()
  }

  // --- what a scene is made from ----------------------------------------------

  private agent(): AgentConfig | null {
    return this.ctx.ai.agents.chain('video')[0] ?? null
  }

  /** Why the server may not use a note, or null. */
  private closed(noteId: string, doc: Y.Doc | null, open: (id: string) => boolean): string | null {
    const meta = this.ctx.sync.noteMeta().get(noteId)
    if ((doc && sealedBy(doc)) || meta?.sealedMeta) return 'encrypted'
    return open(noteId) ? null : 'locked'
  }

  /** `hidden`: notes whose titles, in links to them, aren't given away. */
  private read(doc: Y.Doc, hidden: (id: string) => boolean = () => false): Source {
    const clips = new Set(readScene(doc).versions.map((v) => v.file))
    const pictures: Picture[] = []
    const walk = (node: Y.XmlFragment | Y.XmlElement) => {
      for (const el of node.toArray()) {
        if (!(el instanceof Y.XmlElement)) continue
        const id = String(el.getAttribute(el.nodeName === 'drawing' ? 'drawingId' : 'attachmentId') ?? '')
        if (id && el.nodeName === 'image' && !clips.has(id)) pictures.push({ kind: 'image', id })
        if (id && el.nodeName === 'drawing') pictures.push({ kind: 'drawing', id, doc })
        walk(el)
      }
    }
    walk(getContent(doc))
    const write = (drawingText: boolean, hideLink?: (id: string) => boolean) =>
      noteToMarkdown(doc, { hideLink, imagePlaceholder: () => '', attachmentPlaceholder: () => '', drawingPlaceholder: () => '', drawingText })
        .replace(/<!--.*?-->/g, '')
        .replace(/[ \t]+\n/g, '\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim()
    const { title, links } = extractNote(doc)
    // (the title can be a link itself)
    return { title: (!links.some(hidden) && title) || 'Untitled', text: write(true, hidden), plain: write(false), pictures: [...new Map(pictures.map((p) => [p.id, p])).values()] }
  }

  /** The scene and the notes it links to; throws why it can't be made. */
  private gather(noteId: string, open = unlockedFilter(this.ctx.sync)): { doc: Y.Doc; scene: Source; linked: (Source & { id: string })[]; more: number; print: string } {
    const doc = this.ctx.sync.getDoc(noteDocName(noteId))
    const why = this.closed(noteId, doc, open)
    if (why) throw new SceneError(`This note is in ${why === 'encrypted' ? 'an encrypted' : 'a locked'} folder, so its scene can’t be made: that would send it to Google.`)
    if (!doc) throw new SceneError('Write what happens in this scene first.')
    const scene = this.read(doc)
    const meta = this.ctx.sync.noteMeta()
    const linked: (Source & { id: string })[] = []
    let more = 0
    const shutAway = (id: string) => meta.has(id) && this.closed(id, this.ctx.sync.getDoc(noteDocName(id)), open) !== null
    for (const id of extractNote(doc).links) {
      const m = meta.get(id)
      if (id === noteId || !m) continue
      const other = this.ctx.sync.getDoc(noteDocName(id))
      const shut = this.closed(id, other, open)
      if (shut) throw new SceneError(`It links to a note in ${shut === 'encrypted' ? 'an encrypted' : 'a locked'} folder, which can’t be sent to Google. Take that link out to make this scene.`)
      if (!other || m.trashedAt) continue
      if (linked.length < MAX_LINKED) linked.push({ id, ...this.read(other, shutAway) })
      else more++
    }
    const hash = crypto.createHash('sha256')
    for (const s of [scene, ...linked.sort((a, b) => (a.id < b.id ? -1 : 1))]) hash.update(JSON.stringify([s.plain, s.pictures.map((p) => this.pictureHash(p))]))
    return { doc, scene, linked, more, print: hash.digest('hex').slice(0, 32) }
  }

  /** What a picture looks like, in short: the same for a copy of it, another one when it's drawn on. */
  private pictureHash(p: Picture): string {
    if (p.kind === 'drawing') return [canvasPrint(p.doc), ...listLayers(p.doc, p.id).map((l) => inkHash(layerStrokes(p.doc, p.id, l.id).toArray()))].join('|')
    let h = this.hashes.get(p.id)
    if (!h) {
      // (not here yet: known by its id until it is)
      if (!this.ctx.store.hasBlob(p.id)) return p.id
      h = crypto.createHash('sha1').update(fs.readFileSync(this.ctx.store.blobPath(p.id))).digest('hex')
      this.hashes.set(p.id, h)
    }
    return h
  }

  private usable(p: Picture): boolean {
    if (p.kind === 'drawing') return listLayers(p.doc, p.id).some((l) => !l.hidden && layerStrokes(p.doc, p.id, l.id).length > 0)
    const mime = this.ctx.store.getAttachment(p.id)?.mime
    // (one that hasn't reached the server counts, and is waited for before anything is paid for)
    return !mime || (isAiImage(mime) && mime !== 'image/gif')
  }

  private pictureOf(p: Picture): { data: Buffer; mime: string } {
    if (p.kind === 'drawing') {
      const png = drawingPng(p.doc, p.id)
      if (!png) throw new SceneError('A drawing in it can’t be shown as a picture.')
      return { data: png, mime: 'image/png' }
    }
    const row = this.ctx.store.getAttachment(p.id)
    if (!row || !this.ctx.store.hasBlob(p.id)) throw new SceneError('A picture in it hasn’t reached the server yet: try again in a moment.')
    return fitForAi(fs.readFileSync(this.ctx.store.blobPath(p.id)), row.mime)
  }

  /** The pictures that go along: the scene's own first. */
  private pick(scene: Source, linked: Source[]) {
    const all = [scene, ...linked].flatMap((from) => from.pictures.map((p) => ({ from, p })))
    const good = all.filter((x) => this.usable(x.p))
    return { sent: good.slice(0, MAX_VIDEO_PICTURES), left: all.length - Math.min(good.length, MAX_VIDEO_PICTURES) }
  }

  /** What making a scene would send, to read first or to use somewhere else. Nothing is sent. */
  prompt(noteId: string): { prompt: string; pictures: number } {
    const { doc, scene, linked } = this.gather(noteId)
    const picked = this.pick(scene, linked).sent
    if (!scene.text && !picked.length) throw new SceneError('Write what happens in this scene first.')
    return { prompt: promptFor(scene, linked, picked.map((x) => x.from), readScene(doc).seconds), pictures: picked.length }
  }

  // --- making one ---------------------------------------------------------------

  /** Queue a scene. `usd`: the price that was shown – a higher one now is refused. Returns the job's id. */
  ask(noteId: string, o: { seconds: unknown; shape: unknown; size: unknown; usd: number }, device: string | null): string {
    const agent = this.agent()
    if (!agent) throw new SceneError('No AI agent makes videos yet: add one in Settings › AI agents.')
    if (this.active(noteId)) throw new SceneBusyError('This scene is being made already.')
    const seconds = sceneSeconds(o.seconds)
    const { shape, size } = videoOf({ ordered: true, video: { shape: o.shape as VideoShape, size: o.size as VideoSize } })!
    const { scene, linked } = this.gather(noteId)
    if (!scene.text && !this.pick(scene, linked).sent.length) throw new SceneError('Write what happens in this scene first.')
    this.checkPrice(agent, priceOf(agent.model, size, seconds), o.usd)
    return this.ctx.jobs.submit({ kind: 'scene', title: scene.title.slice(0, 60), noteId, input: { noteId, seconds, shape, size, usd: o.usd }, device }).id
  }

  private checkPrice(agent: AgentConfig, usd: number, shown: number) {
    if (!(shown >= usd - 0.005)) throw new SceneError(`This scene now costs about $${usd.toFixed(2)}, more than was shown. Look at the new price, then make it.`)
    try {
      checkSpendLimit(agent, usd)
    } catch (e) {
      throw new SceneError(`${agent.name}: ${(e as Error).message}`)
    }
  }

  private active(noteId: string): Job | null {
    return this.ctx.jobs.list(0).find((j) => j.kind === 'scene' && j.noteId === noteId) ?? null
  }

  private async make(job: Job) {
    const noteId = String(job.input.noteId ?? '')
    const { jobs } = this.ctx
    const signal = jobSignal()!
    let sent = (job.input.sent as Sent | undefined) ?? null
    let agent: AgentConfig
    let answer: VideoAnswer | null = null
    if (sent) {
      if (!sent.id) throw new Error('Nodaro stopped just as this scene was being sent to Google, so it may have been charged. Look at your usage at Google, then make the scene again if you want to.')
      const same = this.ctx.ai.agents.get(sent.agent)
      if (!same) throw new Error('The AI agent that was making this scene was removed, so its clip can’t be collected.')
      agent = same
      reportAgent(`${agent.name} (${sent.model})`)
    } else {
      const now = this.agent()
      if (!now) throw new Error('No AI agent makes videos: add one in Settings › AI agents.')
      agent = now
      if (!agent.apiKey) throw new Error(`${agent.name}: no API key`)
      reportAgent(`${agent.name} (${agent.model})`)
      const { seconds, shape, size } = job.input as unknown as Pick<Sent, 'seconds' | 'shape' | 'size'>
      if (!this.ctx.sync.noteMeta().has(noteId)) throw new Error('That note doesn’t exist any more.')
      const { scene, linked, print } = this.gather(noteId)
      const usd = priceOf(agent.model, size, seconds)
      this.checkPrice(agent, usd, Number(job.input.usd))
      const picked = this.pick(scene, linked).sent
      const request = { prompt: promptFor(scene, linked, picked.map((x) => x.from), seconds), pictures: picked.map((x) => this.pictureOf(x.p)), seconds, shape, size }
      reportProgress(`Sending it to ${sentTo(agent)}…`)
      sent = { id: null, agent: agent.id, model: agent.model, at: Date.now(), usd, seconds, shape, size, print }
      jobs.keep(job.id, { sent })
      recordSpend(agent.id, usd)
      try {
        answer = await startVideo(agent, request, signal)
      } catch (e) {
        if (notCharged(e)) recordSpend(agent.id, -usd)
        this.note(agent, e as Error)
        throw e
      }
      if (!answer.id && answer.state === 'working') throw new Error('Google took the scene but didn’t say how to collect it. It may have been charged: look at your usage at Google.')
      sent = { ...sent, id: answer.id || null }
      jobs.keep(job.id, { sent })
    }
    const id = sent.id
    let clip: Buffer | null = null
    try {
      answer = await this.collect(agent, sent, answer, signal)
      if (answer.state === 'done') clip = await this.fetch(agent, answer, signal)
      signal.throwIfAborted()
    } catch (e) {
      // stopped by you: Google is told (it may charge all the same, so it stays counted). Paused: collected later.
      if (id && signal.reason instanceof JobCancelledError && signal.reason.reason === 'cancel') void cancelVideo(agent, id)
      this.note(agent, e as Error)
      throw e
    }
    if (!clip) {
      recordSpend(agent.id, -sent.usd)
      if (id) void forgetVideo(agent, id)
      const e = new MakeError(answer.why)
      this.note(agent, e)
      throw e
    }
    const version: SceneVersion = { id: job.id, file: newId(), at: Date.now(), seconds: sent.seconds, shape: sent.shape, size: sent.size, usd: sent.usd, model: sent.model, print: sent.print }
    if (!this.ctx.sync.noteMeta().has(noteId)) throw new Error('The note was deleted while its scene was made.')
    // ('done': there's nothing to read in it for search)
    this.ctx.store.putAttachment({ id: version.file, mime: 'video/mp4', name: 'scene.mp4', size: clip.length, created_at: Date.now() }, clip, 'done')
    try {
      await this.ctx.sync.change(noteDocName(noteId), (d) => addVersion(d, version, clip.length))
    } catch (e) {
      // (encrypted meanwhile: no readable copy stays)
      this.ctx.store.deleteAttachment(version.file)
      throw e
    }
    if (id) void forgetVideo(agent, id)
    this.note(agent, null)
    log.info(`scene made by ${agent.name} (${sent.model}), about $${sent.usd.toFixed(2)}`)
    return { result: { noteId, attachmentId: version.file, usd: sent.usd }, agent: agent.name }
  }

  /** Wait until Google has made it. Asking costs nothing, so a connection that drops is simply tried again. */
  private async collect(agent: AgentConfig, sent: Sent, first: VideoAnswer | null, signal: AbortSignal): Promise<VideoAnswer> {
    let answer = first
    // (counted from here, not from when it was sent: the server may have been off for hours, and the clip is paid for)
    const since = Date.now()
    let downSince: number | null = null
    for (;;) {
      signal.throwIfAborted()
      if (answer && answer.state !== 'working') return answer
      if (answer) {
        if (Date.now() - since > GIVE_UP_MS) throw new Error('Google still hasn’t finished this scene after half an hour. It may have been charged: look at your usage at Google before making it again.')
        reportProgress(`${sentTo(agent)} is making it. This takes a few minutes…`)
        await wait(Videos.pollMs, signal)
      }
      try {
        answer = await checkVideo(agent, sent.id!)
        downSince = null
      } catch (e) {
        this.orGiveUp(e, (downSince ??= Date.now()))
        reportProgress('Google can’t be reached right now. Its clip is collected as soon as it can…')
        await wait(Videos.pollMs * 2, signal)
      }
    }
  }

  private async fetch(agent: AgentConfig, answer: VideoAnswer, signal: AbortSignal): Promise<Buffer> {
    reportProgress('Bringing the clip over…')
    const since = Date.now()
    for (let n = 1; ; n++) {
      signal.throwIfAborted()
      try {
        return await fetchClip(agent, answer.clip!)
      } catch (e) {
        // (a file can take a moment to be ready. It's paid for, so a connection that's down is waited for much longer)
        if (n >= 5 && (final(e) || Date.now() - since > GIVE_UP_MS)) throw new Error(`The scene was made, but its clip couldn’t be fetched: ${(e as Error).message}`)
        if (n >= 5) reportProgress('The clip is ready, but can’t be fetched right now. It’s tried again until it can…')
        await wait(n < 5 ? Videos.pollMs : Videos.pollMs * 2, signal)
      }
    }
  }

  /** A no that won't change (the key, a clip that's gone) ends it; anything else is asked again, for a while. */
  private orGiveUp(e: unknown, since: number) {
    if (e instanceof MakeError && e.status && final(e)) throw e
    if (Date.now() - since > GIVE_UP_MS) throw e
  }

  /** For the agent's line in Settings. */
  private note(agent: AgentConfig, e: Error | null) {
    if (e instanceof JobCancelledError) return
    this.ctx.ai.agents.recordProbe(agent.id, { ok: !e, message: e ? describeError(e) : '', models: [], warnings: [] })
  }

  // --- the folder's scenes ------------------------------------------------------

  private notesOf(folderId: string) {
    const ws = this.ctx.sync.getDoc(WORKSPACE_DOC)
    if (!ws) return { folder: null, notes: [] }
    const folders = listFolders(ws)
    const folder = folders.find((f) => f.id === folderId && !f.trashedAt) ?? null
    return { folder, notes: folder ? readingOrder(folders, listNotes(ws), folderId).flatMap((e) => (e.kind === 'note' ? [e.note] : [])) : [] }
  }

  private view(noteId: string, jobs: Job[], open: (id: string) => boolean): SceneView {
    const doc = this.ctx.sync.getDoc(noteDocName(noteId))
    const out: SceneView = { noteId, problem: null, closed: false, skip: false, seconds: sceneSeconds(undefined), versions: [], chosen: null, changed: false, uses: [], more: 0, pictures: 0, left: 0, job: null }
    if (this.closed(noteId, doc, open)) out.closed = true
    else if (doc) {
      const s = readScene(doc)
      Object.assign(out, { skip: s.skip, seconds: s.seconds, versions: s.versions, chosen: s.chosen?.id ?? null })
      const last = jobs.find((j) => j.kind === 'scene' && j.noteId === noteId)
      if (last && last.status !== 'done' && last.status !== 'cancelled') out.job = { id: last.id, status: last.status, progress: last.progress, error: last.error }
    }
    try {
      const { scene, linked, more, print } = this.gather(noteId, open)
      const { sent, left } = this.pick(scene, linked)
      const chosen = out.versions.find((v) => v.id === out.chosen)
      Object.assign(out, { uses: linked.map((l) => ({ id: l.id, title: l.title })), more, pictures: sent.length, left, changed: Boolean(chosen && chosen.print !== print) })
      const said = saidSeconds(scene.text)
      if (said && said !== out.seconds) out.said = said
      if (!scene.text && !sent.length) out.problem = 'Write what happens in this scene first.'
    } catch (e) {
      if (!(e instanceof SceneError)) throw e
      out.problem = e.message
    }
    return out
  }

  /** Every scene of a folder and how it is, who makes them and for how much, and the joined video. */
  scenes(folderId: string) {
    const { notes } = this.notesOf(folderId)
    const jobs = this.ctx.jobs.list()
    const open = unlockedFilter(this.ctx.sync)
    const agent = this.agent()
    const scenes = notes.map((n) => this.view(n.id, jobs, open))
    const made = this.joined(folderId)
    const joining = jobs.find((j) => j.kind === 'video' && j.input.folderId === folderId)
    return {
      agent: agent && {
        name: agent.name,
        model: agent.model,
        to: sentTo(agent),
        prices: pricesOf(agent.model),
        left: agent.monthlyLimitUsd ? Math.max(0, agent.monthlyLimitUsd - spentThisMonth(agent.id)) : null,
      },
      scenes,
      video: made && { at: made.at, seconds: made.seconds, size: made.size, changed: JSON.stringify(made.of) !== JSON.stringify(chosenOf(scenes)) },
      joining: joining && joining.status !== 'done' && joining.status !== 'cancelled' ? { id: joining.id, status: joining.status, progress: joining.progress, error: joining.error } : null,
    }
  }

  /** Change how a scene is made, or which of its versions is used. */
  async change(noteId: string, patch: { seconds?: number; skip?: boolean; choose?: string }) {
    const doc = this.ctx.sync.getDoc(noteDocName(noteId))
    if (this.closed(noteId, doc, unlockedFilter(this.ctx.sync))) throw new SceneError('This note is in a locked folder.')
    const v = patch.choose ? doc && readScene(doc).versions.find((x) => x.id === patch.choose) : null
    if (patch.choose && !v) throw new SceneError('That version isn’t there any more.')
    await this.ctx.sync.change(noteDocName(noteId), (d) => {
      setScene(d, patch)
      if (v) chooseVersion(d, v.id, this.ctx.store.getAttachment(v.file)?.size ?? 0)
    })
  }

  /** A note that can't be changed: its scene isn't either. */
  readOnly(noteId: string): boolean {
    const meta = this.ctx.sync.noteMeta().get(noteId)
    const ws = this.ctx.sync.getDoc(WORKSPACE_DOC)
    return Boolean(meta && ws && noteReadOnly(meta, folderRules(listFolders(ws))).readOnly)
  }

  // --- the whole video ------------------------------------------------------------

  askJoin(folderId: string, device: string | null): string {
    const { folder, notes } = this.notesOf(folderId)
    if (!folder) throw new SceneError('That folder doesn’t exist any more.')
    const open = unlockedFilter(this.ctx.sync)
    if (!chosenOf(notes.map((n) => this.view(n.id, [], open))).length) throw new SceneError('Make a scene first: there’s nothing to join yet.')
    return this.ctx.jobs.submit({ kind: 'video', title: folder.name, input: { folderId }, device, dedupeKey: `video:${folderId}` }).id
  }

  private async join(job: Job) {
    const folderId = String(job.input.folderId ?? '')
    const { folder, notes } = this.notesOf(folderId)
    if (!folder) throw new Error('That folder doesn’t exist any more.')
    const open = unlockedFilter(this.ctx.sync)
    const views = notes.map((n) => this.view(n.id, [], open))
    const of = chosenOf(views)
    if (!of.length) throw new Error('Make a scene first: there’s nothing to join yet.')
    const files = of.map(([noteId, version]) => views.find((v) => v.noteId === noteId)!.versions.find((v) => v.id === version)!.file)
    if (files.some((f) => !this.ctx.store.hasBlob(f))) throw new Error('One of the scenes’ clips isn’t on the server.')
    const to = this.fileOf(folderId)
    const next = `${to}.${job.id}`
    try {
      const seconds = await joinClips(
        files.map((f) => this.ctx.store.blobPath(f)),
        next,
        videoOf(folder)?.shape ?? 'wide',
        { signal: jobSignal(), onClip: (n) => reportProgress(`Joining scene ${n} of ${files.length}…`) },
      )
      // (a scene's note encrypted or locked meanwhile: its clip isn't kept in the video)
      const still = unlockedFilter(this.ctx.sync)
      if (of.some(([id]) => this.closed(id, this.ctx.sync.getDoc(noteDocName(id)), still))) throw new Error('A scene was locked while they were joined: join them again.')
      fs.renameSync(next, to)
      const made: Joined = { of, at: Date.now(), seconds: Math.round(seconds * 10) / 10, size: fs.statSync(to).size }
      fs.writeFileSync(`${to}.json`, JSON.stringify(made))
      return { result: { folderId, scenes: of.length, seconds: made.seconds } }
    } finally {
      fs.rmSync(next, { force: true })
    }
  }

  private fileOf(folderId: string): string {
    if (!/^[a-z0-9]{8,64}$/.test(folderId)) throw new Error('invalid folder id')
    return path.join(this.dir, `${folderId}.mp4`)
  }

  private joined(folderId: string): Joined | null {
    try {
      const file = this.fileOf(folderId)
      return fs.existsSync(file) ? (JSON.parse(fs.readFileSync(`${file}.json`, 'utf8')) as Joined) : null
    } catch {
      return null
    }
  }

  /** The joined video's file, unless a note it's from can't be shown (locked since). */
  file(folderId: string): string | null {
    const made = this.joined(folderId)
    if (!made) return null
    const open = unlockedFilter(this.ctx.sync)
    const meta = this.ctx.sync.noteMeta()
    // (a scene deleted since is still in it; one that's shut away isn't shown)
    return made.of.some(([id]) => meta.has(id) && this.closed(id, this.ctx.sync.getDoc(noteDocName(id)), open)) ? null : this.fileOf(folderId)
  }

  /** The joined videos kept here, by folder. */
  private kept(): string[] {
    try {
      return fs.readdirSync(this.dir).flatMap((f) => /^([a-z0-9]{8,64})\.mp4$/.exec(f)?.[1] ?? [])
    } catch {
      return [] // none yet
    }
  }
  private drop(folderId: string) {
    fs.rmSync(this.fileOf(folderId), { force: true })
    fs.rmSync(`${this.fileOf(folderId)}.json`, { force: true })
  }
  /** A note that's encrypted now: no readable video of it stays (it can be joined again without it). */
  private forgetNote(noteId: string) {
    for (const f of this.kept()) if (this.joined(f)?.of.some(([id]) => id === noteId)) this.drop(f)
  }
  /** Videos of folders that are gone for good, and ones left half made. */
  private sweep() {
    const ws = this.ctx.sync.getDoc(WORKSPACE_DOC)
    if (!ws) return
    const folders = new Set(listFolders(ws).map((f) => f.id))
    for (const f of this.kept()) if (!folders.has(f)) this.drop(f)
    for (const f of fs.existsSync(this.dir) ? fs.readdirSync(this.dir) : []) if (/\.mp4\.(?!json$)/.test(f)) fs.rmSync(path.join(this.dir, f), { force: true })
  }
}

/** What a joined video was made of: each scene's note and version, in order. */
interface Joined {
  of: [noteId: string, version: string][]
  at: number
  seconds: number
  size: number
}
const chosenOf = (scenes: SceneView[]): Joined['of'] => scenes.flatMap((s) => (!s.closed && !s.skip && s.chosen ? [[s.noteId, s.chosen] as [string, string]] : []))

/** A no from Google that won't change by waiting: not a dropped connection, or a service that's busy or down. */
const final = (e: unknown) => e instanceof MakeError && (e.status === undefined || (e.status < 500 && e.status !== 408 && e.status !== 429))

const wait = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason)
    const stop = () => (clearTimeout(t), reject(signal.reason))
    const t = setTimeout(() => (signal.removeEventListener('abort', stop), resolve()), ms)
    // (the server may stop meanwhile: the job goes on when it's back)
    t.unref()
    signal.addEventListener('abort', stop, { once: true })
  })

const short = (s: string, max: number) => (s.length > max ? `${s.slice(0, max)}…` : s)

/** The line AI signs its writing with says nothing about the scene. */
const unsigned = (text: string) => text.replace(/^\*Written by [^*\n]{1,80}\*$/gm, '').replace(/\n{3,}/g, '\n\n').trim()

/** The longest "… seconds" a scene's text speaks of (its shots are shorter than the whole; "about …" is one of those), if a scene can be that long. */
function saidSeconds(text: string): number | null {
  const most = Math.max(0, ...[...text.matchAll(/(?<![\d.,]|about )\b(\d{1,3})[ -]seconds?\b/gi)].map((m) => Number(m[1])))
  return most >= SCENE_SECONDS.min && most <= SCENE_SECONDS.max ? most : null
}

/** What Google is asked for. `from`: whose picture each one is, in the order they're sent. */
export function promptFor(scene: Pick<Source, 'text' | 'title'>, linked: Pick<Source, 'text' | 'title'>[], from: Pick<Source, 'title'>[], seconds: number): string {
  const parts = [
    `Make one scene of a longer video, ${seconds} seconds long: only what's described under THE SCENE. Show no captions, titles or other writing unless the scene asks for them.`,
    `THE SCENE\n${short(unsigned(scene.text) || 'Bring the picture to life.', MAX_SCENE_TEXT)}`,
  ]
  if (linked.length)
    parts.push(
      `WHO AND WHAT IS IN IT\nThese describe characters, places and things the scene names. They look the same in every scene, so keep to these descriptions and their pictures.\n\n${linked.map((l) => short(unsigned(l.text) || l.title, MAX_LINKED_TEXT)).join('\n\n---\n\n')}`,
    )
  if (from.length) parts.push(`THE PICTURES\n${from.map((f, i) => `Picture ${i + 1}: ${f === scene ? 'for the scene itself' : `what “${f.title}” looks like`}`).join('\n')}`)
  return parts.join('\n\n')
}
