import fs from 'node:fs'
import * as Y from 'yjs'
import { getContent, newId, noteDocName, sealedBy } from '@nodaro/core'
import type { Ai } from './ai'
import { isAiImage } from './ai'
import { fitForAi } from './images'
import { pictureExt } from './inlineImages'
import type { Job, Jobs } from './jobs'
import { JobCancelledError, jobSignal, reportProgress, withExtra } from './jobs'
import { log } from './log'
import { makePicture, priceOfOne, sentTo, shapeOf, type MadePicture, type Shape } from './pictureApi'
import type { Store } from './store'
import { EncryptedNoteError, type SyncEngine } from './sync'
import type { YourAi } from './yourAi'

/**
 * Pictures made in notes
 * ======================
 *
 * Describe a picture and an image model draws it (pictureApi.ts), with the
 * agents under "Making pictures" in Settings › AI agents. While it's made, the
 * note holds a `picture` block: the description, how it's going, and what went
 * wrong if it did. Then the block becomes an ordinary picture, saved in the
 * note as an attachment, with the description as its alt text.
 *
 * Redone from the jobs list ("make it night"), the picture in the note is
 * replaced by the new one.
 */

export const PICTURE_NODE = 'picture'
/** pictures to go by, at most */
export const MAX_PICTURE_REFS = 4
const MAX_REQUEST = 4000

const idsOf = (v: unknown): string[] => (Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === 'string' && /^[a-z0-9]{8,64}$/.test(x)))].slice(0, MAX_PICTURE_REFS) : [])

function find(parent: Y.XmlFragment | Y.XmlElement, test: (e: Y.XmlElement) => boolean): { parent: Y.XmlFragment | Y.XmlElement; index: number; el: Y.XmlElement } | null {
  const kids = parent.toArray()
  for (let index = 0; index < kids.length; index++) {
    const el = kids[index]
    if (!(el instanceof Y.XmlElement)) continue
    if (test(el)) return { parent, index, el }
    const inner = find(el, test)
    if (inner) return inner
  }
  return null
}
export const findPicture = (doc: Y.Doc, pictureId: string) => find(getContent(doc), (e) => e.nodeName === PICTURE_NODE && e.getAttribute('pictureId') === pictureId)
const findImage = (doc: Y.Doc, attachmentId: string) => find(getContent(doc), (e) => e.nodeName === 'image' && e.getAttribute('attachmentId') === attachmentId)

/** This picture is being made right now: a second request would be paid for too. */
export class PictureBusyError extends Error {}

export class Pictures {
  constructor(private ctx: { store: Store; sync: SyncEngine; ai: Ai; jobs: Jobs; yourAi?: YourAi }) {}

  register() {
    // a connection that drops may drop after the service took the request (and charges for it): you decide whether to try again
    this.ctx.jobs.register('picture', (job) => this.run(job), { autoRetry: false })
  }

  /** Who makes pictures, first to last: where a description goes, and about what one costs (US$). */
  async makers(): Promise<{ name: string; model: string; to: string; usd: number }[]> {
    return Promise.all(this.ctx.ai.agents.chain('picture').map(async (a) => ({ name: a.name, model: a.model, to: sentTo(a), usd: await priceOfOne(a) })))
  }

  private async run(job: Job) {
    const noteId = String(job.input.noteId ?? '')
    const pictureId = String(job.input.pictureId ?? '')
    const request = String(job.input.request ?? '').trim().slice(0, MAX_REQUEST)
    if (!request) throw new Error('Say what the picture should show.')
    if (!this.ctx.sync.noteMeta().has(noteId)) throw new Error('That note doesn’t exist any more.')
    // a redo: the picture its job made before is replaced
    const replace = typeof job.input.replace === 'string' ? job.input.replace : null
    const old = replace ? String(this.ctx.jobs.get(replace)?.result?.attachmentId ?? '') : ''
    // looked for before anything is paid for
    const doc = this.ctx.sync.getDoc(noteDocName(noteId))
    if (!doc || !(findPicture(doc, pictureId) || (old && findImage(doc, old)))) throw new Error('The picture’s place isn’t in the note any more.')
    await this.set(noteId, pictureId, { status: 'working', error: '', job: job.id })
    try {
      // "make it night", said of the picture there: that picture goes along, to be changed
      const change = old && !findPicture(doc, pictureId) ? (job.prompt?.trim() ?? '') : ''
      const refs = this.refs([...(change ? [old] : []), ...idsOf(job.input.refs)].slice(0, MAX_PICTURE_REFS))
      const prompt = change ? `Change the ${refs.length > 1 ? 'first ' : ''}picture as follows, and keep the rest of it as it is: ${change}\n\n(It was made from this description: ${request})` : withExtra(request)
      const go = () =>
        this.ctx.ai.agents.run('picture', (_, agent) => {
          reportProgress(`Making the picture with ${agent.name}…`)
          return makePicture(agent, { prompt, shape: shapeOf(job.input.shape), refs })
        })
      // asked by an AI app: only with the agents apps may use
      const { result, agent } = typeof job.input.keyId === 'string' && this.ctx.yourAi ? await this.ctx.yourAi.asApp(go) : await go()
      if (jobSignal()?.aborted) throw new JobCancelledError('cancel')
      const attachmentId = this.keep(result)
      let placed = false
      await this.ctx.sync.change(noteDocName(noteId), (d) => {
        const alt = request.replace(/\s+/g, ' ').slice(0, 300)
        const block = findPicture(d, pictureId)
        if (block) {
          const image = new Y.XmlElement('image')
          image.setAttribute('attachmentId', attachmentId)
          image.setAttribute('alt', alt)
          block.parent.delete(block.index, 1)
          block.parent.insert(block.index, [image])
          placed = true
          return
        }
        const before = old ? findImage(d, old) : null
        if (!before) return
        before.el.setAttribute('attachmentId', attachmentId)
        before.el.setAttribute('alt', alt)
        placed = true
      })
      if (!placed) throw new Error('The picture’s place was taken out of the note while it was made.')
      if (replace) this.ctx.jobs.markReplaced(replace, job.id)
      log.info(`picture made by ${agent.name} (${agent.model}), about $${result.usd.toFixed(3)}`)
      return { result: { noteId, attachmentId, usd: Math.round(result.usd * 1000) / 1000 }, agent: agent.name }
    } catch (e) {
      // cancelled or paused: back to being described (a paused job sets it working again when it resumes)
      const stopped = e instanceof JobCancelledError || jobSignal()?.aborted
      await this.set(noteId, pictureId, { status: stopped ? '' : 'error', error: stopped ? '' : (e as Error).message.slice(0, 1000) }).catch(() => {})
      throw e
    }
  }

  private refs(ids: string[]) {
    return ids.map((id) => {
      const row = this.ctx.store.getAttachment(id)
      if (!row || !this.ctx.store.hasBlob(id)) throw new Error('A picture to go by hasn’t reached the server yet: try again in a moment.')
      if (!isAiImage(row.mime) || row.mime === 'image/gif') throw new Error('A picture to go by is in a format that can’t be used: try a PNG or JPEG.')
      return fitForAi(fs.readFileSync(this.ctx.store.blobPath(id)), row.mime)
    })
  }

  private keep(p: MadePicture): string {
    const id = newId()
    this.ctx.store.putAttachment({ id, mime: p.mime, name: `picture.${pictureExt(p.mime)}`, size: p.data.length, created_at: Date.now() }, p.data, 'skipped')
    return id
  }

  private set(noteId: string, pictureId: string, attrs: Record<string, string>) {
    return this.ctx.sync.change(noteDocName(noteId), (doc) => {
      const block = findPicture(doc, pictureId)
      if (block) for (const [k, v] of Object.entries(attrs)) block.el.setAttribute(k, v)
    })
  }

  /** Make the picture a block in the note describes. Returns the job's id. */
  async make(noteId: string, pictureId: string, o: { request: string; shape?: unknown; refs?: unknown }, origin: { device?: string | null; keyId?: string } = {}): Promise<string> {
    const doc = this.ctx.sync.getDoc(noteDocName(noteId))
    if (doc && sealedBy(doc)) throw new EncryptedNoteError()
    // asked again while the last one still waits its turn: this one instead of it, never both
    for (const j of this.ctx.jobs.list(0)) {
      if (j.kind !== 'picture' || j.input.pictureId !== pictureId || j.input.noteId !== noteId) continue
      if (j.status === 'running') throw new PictureBusyError('This picture is being made already.')
      this.ctx.jobs.cancel(j.id)
    }
    const request = o.request.trim().slice(0, MAX_REQUEST)
    const shape: Shape = shapeOf(o.shape)
    const refs = idsOf(o.refs)
    const job = this.ctx.jobs.submit({
      kind: 'picture',
      title: request.replace(/\s+/g, ' ').slice(0, 60),
      noteId,
      input: { noteId, pictureId, request, shape, ...(refs.length ? { refs } : {}), ...(origin.keyId ? { keyId: origin.keyId } : {}) },
      device: origin.device ?? null,
    })
    await this.set(noteId, pictureId, { job: job.id, asked: request, shape })
    return job.id
  }

  /** A new picture at the end of a note (an AI app asked for it). */
  async add(noteId: string, o: { request: string; shape?: unknown; refs?: unknown }, origin: { device?: string | null; keyId?: string } = {}): Promise<{ pictureId: string; jobId: string }> {
    const pictureId = newId()
    await this.ctx.sync.change(noteDocName(noteId), (doc) => {
      const el = new Y.XmlElement(PICTURE_NODE)
      for (const [k, v] of Object.entries({ pictureId, asked: o.request.trim().slice(0, MAX_REQUEST), shape: shapeOf(o.shape), status: 'working', job: '', error: '' })) el.setAttribute(k, v)
      const content = getContent(doc)
      content.insert(content.length, [el, new Y.XmlElement('paragraph')])
    })
    return { pictureId, jobId: await this.make(noteId, pictureId, o, origin) }
  }
}
