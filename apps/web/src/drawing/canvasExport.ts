import type * as Y from 'yjs'
import { DRAWING_WIDTH, frameTicks, canvasHeight, getFps, listFrames, type Frame, type Grid } from '@nodaro/core'
import { paintFrame, toPng } from './canvasPaint'
import { gifPixels } from './gifPixels'

/**
 * An animation as a file: a video, a GIF or a sprite sheet
 * ========================================================
 *
 * Made on this device, so it works offline and for encrypted notes. One frame is painted at a time, at
 * the size it's saved in: an iPad has little memory for more.
 */

/** the biggest picture every browser can make (Safari on an iPad: 16.7M pixels) */
const MAX_SHEET = 16_000_000
const MAX_SIDE = 8192
/** the most H.264 level 4 has room for, which every phone plays */
const MAX_VIDEO = 1920 * 1088

export interface Progress {
  /** 0–1 */
  (done: number): void
}
export class Stopped extends Error {}
export interface Size {
  width: number
  height: number
}

/** let the page breathe between two frames, and stop when asked */
async function pause(signal: AbortSignal) {
  await new Promise((r) => setTimeout(r))
  if (signal.aborted) throw new Stopped()
}

function board({ width, height }: Size, read = false) {
  const c = document.createElement('canvas')
  c.width = width
  c.height = height
  const ctx = c.getContext('2d', read ? { willReadFrequently: true } : undefined)
  if (!ctx) throw new Error('This device has no memory left for that. Try a smaller size.')
  return { c, ctx, free: () => void (c.width = c.height = 0) }
}

export const gifSize = (doc: Y.Doc, drawingId: string, width: number): Size => ({ width, height: Math.max(1, Math.round((width * canvasHeight(doc, drawingId)) / DRAWING_WIDTH)) })

/** The widths a sprite is offered in: its own, and whole times that, so every pixel is as big as the next. (Videos: even sides, and not tiny, which some players refuse.) */
export function spriteWidths({ w, h }: Grid, video: boolean): number[] {
  const longest = Math.max(w, h)
  const times = video ? [320, 640, 1080].map((n) => Math.floor(n / longest / 2) * 2) : [1, 2, 4, 8, 16, 32].filter((k) => k === 1 || k * longest <= 2048)
  return [...new Set(times.filter((k) => k > 0).map((k) => k * w))]
}

// --- video -------------------------------------------------------------------

/** Why no video can be made here; null: it can. */
export function noVideo(): string | null {
  if (typeof VideoEncoder !== 'undefined') return null
  return isSecureContext ? 'This browser can’t make videos. A GIF or a sprite sheet works.' : 'Making a video needs a secure connection: open Nodaro at its https address or in the app. A GIF or a sprite sheet works here too.'
}

/** Even sides (H.264 has no others), and no bigger than phones play. */
export function videoSize(height: number, width: number): Size {
  const k = Math.min(width / DRAWING_WIDTH, 1920 / height, Math.sqrt(MAX_VIDEO / (DRAWING_WIDTH * height)))
  const even = (n: number) => Math.max(2, Math.floor((n * k) / 2 + 0.001) * 2)
  return { width: even(DRAWING_WIDTH), height: even(height) }
}

async function videoConfig(size: Size, framerate: number): Promise<{ codec: 'avc' | 'vp9'; config: VideoEncoderConfig }> {
  const bitrate = Math.min(12_000_000, Math.max(2_000_000, size.width * size.height * framerate * 0.15))
  for (const codec of ['avc1.640028', 'avc1.4d0028', 'avc1.42e028', 'vp09.00.40.08']) {
    const config: VideoEncoderConfig = { codec, ...size, framerate, bitrate }
    const ok = await VideoEncoder.isConfigSupported(config).then((r) => r.supported, () => false)
    if (ok) return { codec: codec.startsWith('avc') ? 'avc' : 'vp9', config }
  }
  throw new Error('This browser can’t make a video of this size. Try a smaller one, or a GIF.')
}

export async function makeVideo(doc: Y.Doc, drawingId: string, opts: { width: number; times: number }, progress: Progress, signal: AbortSignal): Promise<Blob> {
  const { ArrayBufferTarget, Muxer } = await import('mp4-muxer')
  const fps = getFps(doc, drawingId)
  const size = videoSize(canvasHeight(doc, drawingId), opts.width)
  const { codec, config } = await videoConfig(size, fps)
  const frames = listFrames(doc, drawingId)
  const total = frameTicks(frames) * opts.times
  const target = new ArrayBufferTarget()
  const muxer = new Muxer({ target, video: { codec, ...size, frameRate: fps }, fastStart: 'in-memory' })
  let failed: Error | null = null
  const encoder = new VideoEncoder({ output: (chunk, meta) => muxer.addVideoChunk(chunk, meta), error: (e) => (failed = e) })
  const { c, ctx, free } = board(size)
  try {
    encoder.configure(config)
    let tick = 0
    for (let round = 0; round < opts.times; round++) {
      for (const f of frames) {
        paintFrame(ctx, doc, drawingId, { frame: f.id })
        // (a held frame is written again for each tick: some players stumble over uneven ones)
        for (let i = 0; i < f.hold; i++, tick++) {
          const at = Math.round((tick * 1e6) / fps)
          const picture = new VideoFrame(c, { timestamp: at, duration: Math.round(((tick + 1) * 1e6) / fps) - at })
          encoder.encode(picture, { keyFrame: tick % (fps * 2) === 0 })
          picture.close()
          do await pause(signal)
          while (encoder.encodeQueueSize > 4 && !failed)
          if (failed) throw failed
          progress((tick + 1) / total)
        }
      }
    }
    await encoder.flush()
    if (failed) throw failed
    muxer.finalize()
    return new Blob([target.buffer], { type: 'video/mp4' })
  } finally {
    if (encoder.state !== 'closed') encoder.close()
    free()
  }
}

// --- GIF ---------------------------------------------------------------------

/** How long each frame shows (ms): a GIF counts in hundredths of a second, so what's rounded off one is added to the next. */
export function gifDelays(frames: Pick<Frame, 'hold'>[], fps: number): number[] {
  let tick = 0
  let done = 0
  return frames.map((f) => {
    tick += f.hold
    const until = Math.round((tick * 100) / fps)
    const delay = Math.max(2, until - done)
    done += delay
    return delay * 10
  })
}

export async function makeGif(doc: Y.Doc, drawingId: string, opts: { width: number; clear: boolean }, progress: Progress, signal: AbortSignal): Promise<Blob> {
  const { GIFEncoder } = await import('gifenc')
  const frames = listFrames(doc, drawingId)
  const delays = gifDelays(frames, getFps(doc, drawingId))
  const size = gifSize(doc, drawingId, opts.width)
  const gif = GIFEncoder()
  const { ctx, free } = board(size, true)
  try {
    for (let i = 0; i < frames.length; i++) {
      paintFrame(ctx, doc, drawingId, { frame: frames[i].id, clear: opts.clear })
      const { index, palette, clearIndex } = await gifPixels(ctx.getImageData(0, 0, size.width, size.height).data)
      gif.writeFrame(index, size.width, size.height, {
        palette,
        delay: delays[i],
        repeat: 0,
        // (see-through: each frame is taken away before the next)
        ...(opts.clear ? { transparent: clearIndex >= 0, transparentIndex: Math.max(0, clearIndex), dispose: 2 } : {}),
      })
      progress((i + 1) / frames.length)
      await pause(signal)
    }
    gif.finish()
    return new Blob([gif.bytes() as Uint8Array<ArrayBuffer>], { type: 'image/gif' })
  } finally {
    free()
  }
}

// --- sprite sheet ------------------------------------------------------------

export interface Sheet {
  cell: Size
  columns: number
  rows: number
}
/** How the frames are laid out, left to right, then down. null: too big for a picture. */
export function sheetLayout(count: number, cell: Size, oneRow: boolean): Sheet | null {
  // (about as wide as it is tall)
  const columns = oneRow ? count : Math.min(count, Math.max(1, Math.round(Math.sqrt((count * cell.height) / cell.width)) || 1))
  const rows = Math.ceil(count / columns)
  const [w, h] = [columns * cell.width, rows * cell.height]
  return w > MAX_SIDE || h > MAX_SIDE || w * h > MAX_SHEET ? null : { cell, columns, rows }
}

export async function makeSheet(doc: Y.Doc, drawingId: string, opts: { width: number; clear: boolean; oneRow: boolean }, progress: Progress, signal: AbortSignal): Promise<Blob> {
  const frames = listFrames(doc, drawingId)
  const sheet = sheetLayout(frames.length, gifSize(doc, drawingId, opts.width), opts.oneRow)
  if (!sheet) throw new Error('That’s too big for one picture. Choose a smaller size.')
  const { cell, columns, rows } = sheet
  const all = board({ width: columns * cell.width, height: rows * cell.height })
  const one = board(cell)
  try {
    for (let i = 0; i < frames.length; i++) {
      paintFrame(one.ctx, doc, drawingId, { frame: frames[i].id, clear: opts.clear })
      all.ctx.drawImage(one.c, (i % columns) * cell.width, Math.floor(i / columns) * cell.height)
      progress((i + 1) / frames.length)
      await pause(signal)
    }
    const blob = await toPng(all.c)
    if (!blob) throw new Error('This device has no memory left for that. Try a smaller size.')
    return blob
  } finally {
    one.free()
    all.free()
  }
}
