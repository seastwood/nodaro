import * as Y from 'yjs'
import type { FolderData } from './schema'

/**
 * Scenes: a video made from notes
 * ===============================
 *
 * In a folder that's read in order (order.ts) and has `video` on, each note is a scene. What's been
 * made of it is kept in the note's own document, in the map `scene`: every version ("v:<id>"), the
 * chosen one, how long the next one should be, and whether the note is left out of the video. The
 * chosen version's clip is also in the note as an ordinary video file, which apps from before this
 * can show too.
 *
 * The versions' files are the note's files (noteFileIds in sealed.ts): they're sealed with it.
 */

export const SCENE_FIELD = 'scene'
const VERSION = 'v:'

/** how long a scene can be, in seconds, and how long it is unless you say */
export const SCENE_SECONDS = { min: 3, max: 15, usual: 10 } as const

export const VIDEO_SHAPES = ['wide', 'tall'] as const
export type VideoShape = (typeof VIDEO_SHAPES)[number]
export const VIDEO_SIZES = ['360p', '720p', '1080p'] as const
export type VideoSize = (typeof VIDEO_SIZES)[number]

/** A folder's video: the same shape and size for all its scenes. `off`: switched off, its choices kept. */
export interface FolderVideo {
  shape?: VideoShape
  size?: VideoSize
  off?: boolean
}

export interface SceneVersion {
  id: string
  /** the clip (an attachment) */
  file: string
  at: number
  seconds: number
  shape: VideoShape
  size: VideoSize
  /** what it cost, about (US$) */
  usd: number
  /** the model that made it */
  model: string
  /** what it was made from, as a fingerprint: another one now means the note or its references changed */
  print: string
}

export interface SceneData {
  /** oldest first */
  versions: SceneVersion[]
  /** the one that goes in the video */
  chosen: SceneVersion | null
  seconds: number
  /** this note isn't a scene (notes about the story, a character…) */
  skip: boolean
}

export const videoOf = (f: Pick<FolderData, 'video' | 'ordered'>): { shape: VideoShape; size: VideoSize } | null =>
  f.ordered && f.video && !f.video.off ? { shape: f.video.shape === 'tall' ? 'tall' : 'wide', size: VIDEO_SIZES.find((s) => s === f.video!.size) ?? '720p' } : null

export const sceneSeconds = (v: unknown): number => {
  const n = Math.round(Number(v))
  return Number.isFinite(n) && n > 0 ? Math.min(SCENE_SECONDS.max, Math.max(SCENE_SECONDS.min, n)) : SCENE_SECONDS.usual
}

const mapOf = (doc: Y.Doc) => doc.getMap<unknown>(SCENE_FIELD)
const isVersion = (v: unknown): v is SceneVersion => Boolean(v) && typeof v === 'object' && typeof (v as SceneVersion).id === 'string' && typeof (v as SceneVersion).file === 'string'

export function readScene(doc: Y.Doc): SceneData {
  if (!doc.share.has(SCENE_FIELD)) return { versions: [], chosen: null, seconds: SCENE_SECONDS.usual, skip: false }
  const m = mapOf(doc)
  const versions: SceneVersion[] = []
  m.forEach((v, k) => k.startsWith(VERSION) && isVersion(v) && versions.push(v))
  versions.sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1))
  return { versions, chosen: versions.find((v) => v.id === m.get('chosen')) ?? versions.at(-1) ?? null, seconds: sceneSeconds(m.get('seconds')), skip: m.get('skip') === true }
}

export function setScene(doc: Y.Doc, patch: { seconds?: number; skip?: boolean }) {
  doc.transact(() => {
    if (patch.seconds !== undefined) mapOf(doc).set('seconds', sceneSeconds(patch.seconds))
    if (patch.skip !== undefined) mapOf(doc).set('skip', patch.skip)
  })
}

/** Where the scene's clip is in the note: a video file that's one of its versions. */
function clipIn(parent: Y.XmlFragment | Y.XmlElement, files: ReadonlySet<string>): Y.XmlElement | null {
  for (const el of parent.toArray()) {
    if (!(el instanceof Y.XmlElement)) continue
    if (el.nodeName === 'file' && files.has(String(el.getAttribute('attachmentId') ?? ''))) return el
    const inner = clipIn(el, files)
    if (inner) return inner
  }
  return null
}

/** Use this version: the note's clip becomes it (put at the end of the note when there's none). false: no such version. */
export function chooseVersion(doc: Y.Doc, id: string, size = 0): boolean {
  const { versions } = readScene(doc)
  const v = versions.find((x) => x.id === id)
  if (!v) return false
  doc.transact(() => {
    mapOf(doc).set('chosen', id)
    const content = doc.getXmlFragment('content')
    let clip = clipIn(content, new Set(versions.map((x) => x.file)))
    if (!clip) {
      clip = new Y.XmlElement('file')
      content.insert(content.length, [clip, new Y.XmlElement('paragraph')])
    }
    clip.setAttribute('attachmentId', v.file)
    clip.setAttribute('name', `Scene, version ${versions.indexOf(v) + 1}.mp4`)
    clip.setAttribute('mime', 'video/mp4')
    // (numbers, as the editor keeps them)
    ;(clip as unknown as Y.XmlElement<{ size: number }>).setAttribute('size', size)
  })
  return true
}

/** A new version, and the one that's used from now on. */
export function addVersion(doc: Y.Doc, v: SceneVersion, size = 0) {
  doc.transact(() => {
    mapOf(doc).set(VERSION + v.id, v)
    chooseVersion(doc, v.id, size)
  })
}

/** The clips of all of a scene's versions. */
export const sceneFiles = (doc: Y.Doc): string[] => readScene(doc).versions.map((v) => v.file)

/** Point the versions at other copies of their clips. */
export function swapSceneFiles(doc: Y.Doc, swap: (id: string) => string) {
  for (const v of readScene(doc).versions) {
    const file = swap(v.file)
    if (file !== v.file) mapOf(doc).set(VERSION + v.id, { ...v, file })
  }
}
