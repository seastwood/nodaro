import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { VideoShape } from '@nodaro/core'
import { SAFE_INPUT } from './videoStills'

/**
 * Clips into one video
 * ====================
 *
 * With ffmpeg on the server. The clips can differ in size and frame rate, and some have no sound:
 * each is first made the same (bars at its sides rather than cut off, silence where there's no
 * sound), then they're put one after the other. It costs nothing, so it's simply done again after
 * a change.
 */

const TIMEOUT_MS = 10 * 60_000
const FPS = 24

function run(cmd: string, args: string[], signal?: AbortSignal): Promise<string> {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], timeout: TIMEOUT_MS, killSignal: 'SIGKILL', signal })
    let out = ''
    let err = ''
    p.stdout.on('data', (c: Buffer) => (out += c))
    p.stderr.on('data', (c: Buffer) => (err = (err + c).slice(-2000)))
    p.on('error', (e: NodeJS.ErrnoException) =>
      reject(e.code === 'ENOENT' ? new Error('Joining scenes needs ffmpeg on your Nodaro server. Install it there (on Ubuntu or Debian: sudo apt install ffmpeg), then join again.') : e),
    )
    p.on('close', (code) => (code === 0 ? resolve(out) : reject(new Error(`ffmpeg couldn’t join the scenes: ${err.trim().split('\n').pop() || (code === null ? 'it took too long' : `it ended with ${code}`)}`))))
  })
}

interface Clip {
  seconds: number
  short: number
  sound: boolean
}
async function look(file: string, signal?: AbortSignal): Promise<Clip> {
  const said = JSON.parse(await run('ffprobe', ['-v', 'error', ...SAFE_INPUT, '-show_entries', 'stream=codec_type,width,height:format=duration', '-of', 'json', file], signal)) as {
    streams?: { codec_type?: string; width?: number; height?: number }[]
    format?: { duration?: string }
  }
  const picture = said.streams?.find((s) => s.codec_type === 'video')
  const seconds = Number(said.format?.duration)
  if (!picture?.width || !picture.height || !(seconds > 0)) throw new Error('One of the scenes’ clips can’t be read: make that scene again, or choose another version.')
  return { seconds, short: Math.min(picture.width, picture.height), sound: Boolean(said.streams?.some((s) => s.codec_type === 'audio')) }
}

/** The clips, one after the other, as an MP4 at `to`. Returns its length in seconds. */
export async function joinClips(files: string[], to: string, shape: VideoShape, o: { signal?: AbortSignal; onClip?: (n: number) => void } = {}): Promise<number> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-join-'))
  try {
    const clips: Clip[] = []
    for (const f of files) clips.push(await look(f, o.signal))
    // as big as the biggest of them, up to 1080p
    const short = Math.min(1080, Math.max(240, ...clips.map((c) => c.short)))
    const even = (n: number) => Math.round(n / 2) * 2
    const [w, h] = shape === 'tall' ? [even(short), even((short * 16) / 9)] : [even((short * 16) / 9), even(short)]
    const parts: string[] = []
    for (const [i, f] of files.entries()) {
      o.onClip?.(i + 1)
      const part = path.join(dir, `${i}.mkv`)
      const { seconds, sound } = clips[i]
      await run(
        'ffmpeg',
        [
          ...['-nostdin', '-loglevel', 'error', '-y', ...SAFE_INPUT, '-i', f],
          ...(sound ? [] : ['-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo']),
          ...['-map', '0:v:0', '-map', sound ? '0:a:0' : '1:a:0'],
          ...['-vf', `scale=${w}:${h}:force_original_aspect_ratio=decrease,pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=${FPS},format=yuv420p`],
          // (sound that's shorter than the picture goes on as silence)
          ...['-af', 'aresample=48000,apad', '-ac', '2', '-t', seconds.toFixed(3)],
          ...['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-c:a', 'pcm_s16le', part],
        ],
        o.signal,
      )
      parts.push(part)
    }
    const list = path.join(dir, 'list.txt')
    fs.writeFileSync(list, parts.map((p) => `file '${p.replaceAll("'", "'\\''")}'\n`).join(''))
    const made = path.join(dir, 'video.mp4')
    await run('ffmpeg', ['-nostdin', '-loglevel', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', list, '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', made], o.signal)
    const { seconds } = await look(made, o.signal)
    // (whole or not at all: the last video stays until this one is there)
    fs.mkdirSync(path.dirname(to), { recursive: true })
    fs.copyFileSync(made, `${to}.tmp`)
    fs.renameSync(`${to}.tmp`, to)
    return seconds
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}
