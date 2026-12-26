import { spawn } from 'node:child_process'
import { log } from './log'

/**
 * Stills from a video in a note
 * =============================
 *
 * AI apps look at pictures, not videos: a screen recording under a to-do is shown to them as a few
 * stills, spread over its length. Made with ffmpeg when they're asked for (the last few are kept in
 * memory); without ffmpeg there are none, and the video is only named.
 */

export const isVideo = (mime: string, name = '') => mime.startsWith('video/') || ((!mime || mime === 'application/octet-stream') && /\.(mp4|m4v|mov|webm)$/i.test(name))

/** Only real video files: a playlist posing as one could make ffmpeg read other files on the server. */
export const SAFE_INPUT = ['-protocol_whitelist', 'file', '-format_whitelist', 'mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,avi,mpeg,mpegts']
const TIMEOUT_MS = 15_000
const KEEP = 8
const made = new Map<string, Promise<Buffer[]>>()

function run(cmd: string, args: string[], until: number): Promise<Buffer | null> {
  const left = Math.min(TIMEOUT_MS, until - Date.now())
  if (left <= 0) return Promise.resolve(null)
  return new Promise((resolve) => {
    const p = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'ignore'], timeout: left, killSignal: 'SIGKILL' })
    const out: Buffer[] = []
    p.stdout.on('data', (c: Buffer) => out.push(c))
    p.on('error', () => resolve(null))
    p.on('close', (code) => resolve(code === 0 ? Buffer.concat(out) : null))
  })
}

/** Where in a video of this length (seconds; 0: not known) to take its stills. */
export function stillTimes(seconds: number, count: number): number[] {
  if (!(seconds > 0)) return [0, 2, 5, 10].slice(0, count)
  // the middle of each equal part: the very first and last pictures often say little
  return Array.from({ length: count }, (_, i) => Math.round(((i + 0.5) / count) * seconds * 100) / 100)
}

/** Up to `count` stills (JPEG) from the video file at `file`, in order; [] when they can't be made. `until`: when to stop, with the ones made by then. */
export function videoStills(id: string, file: string, count = 4, until = Date.now() + 4 * TIMEOUT_MS): Promise<Buffer[]> {
  const key = `${id}:${count}`
  const had = made.get(key)
  if (had) return had
  const work = (async () => {
    const probe = await run('ffprobe', ['-v', 'error', ...SAFE_INPUT, '-show_entries', 'format=duration', '-of', 'csv=p=0', file], until)
    if (!probe) return []
    const out: Buffer[] = []
    for (const t of stillTimes(Number(probe.toString().trim()) || 0, count)) {
      const pic = await run('ffmpeg', ['-nostdin', '-loglevel', 'error', ...SAFE_INPUT, '-ss', String(t), '-i', file, '-frames:v', '1', '-vf', "scale='min(1024,iw)':-2", '-f', 'mjpeg', 'pipe:1'], until)
      if (pic?.length) out.push(pic)
    }
    return out
  })()
  made.set(key, work)
  if (made.size > KEEP) made.delete(made.keys().next().value!)
  void work.then((pics) => {
    // out of time, or no ffmpeg yet: tried again next time
    if (!pics.length || Date.now() >= until) made.delete(key)
    if (!pics.length) log.warn(`no stills from video ${id}: ffmpeg is missing, or can't read it`)
  })
  return work
}
