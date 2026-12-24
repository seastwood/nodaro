import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { isVideo, stillTimes, videoStills } from '../src/videoStills'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-stills-'))
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }))
const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0

describe('stills from a video', () => {
  it('spreads them over its length', () => {
    expect(stillTimes(8, 4)).toEqual([1, 3, 5, 7])
    expect(stillTimes(0, 2)).toEqual([0, 2])
  })
  it('knows a video by its type, or its name when the type is missing', () => {
    expect(isVideo('video/quicktime')).toBe(true)
    expect(isVideo('', 'IMG_1.MOV')).toBe(true)
    expect(isVideo('application/pdf', 'a.mp4')).toBe(false)
  })
  it.skipIf(!hasFfmpeg)('takes them in order, and none from a file that isn’t a video', async () => {
    const clip = path.join(dir, 'clip')
    const r = spawnSync('ffmpeg', ['-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=size=320x240:rate=10:duration=4', '-pix_fmt', 'yuv420p', '-f', 'mp4', clip])
    expect(r.status).toBe(0)
    const pics = await videoStills('clip', clip, 4)
    expect(pics).toHaveLength(4)
    for (const p of pics) expect(p.subarray(0, 2).toString('hex')).toBe('ffd8')
    // a playlist naming another file isn't followed
    const list = path.join(dir, 'list')
    fs.writeFileSync(list, `#EXTM3U\n#EXT-X-TARGETDURATION:4\n#EXTINF:4,\n${clip}\n#EXT-X-ENDLIST\n`)
    expect(await videoStills('list', list, 2)).toEqual([])
  })
})
