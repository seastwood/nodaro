import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import * as Y from 'yjs'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { WORKSPACE_DOC, createFolder, createNote, getContent, getNotes, noteDocName, readScene, setOrdered, updateFolder, type SceneVersion } from '@nodaro/core'
import { Resvg } from '@resvg/resvg-js'
import { loadConfig } from '../src/config'
import { createApp, type App } from '../src/app'
import { spentThisMonth, validateAgent } from '../src/agents'
import { Videos, type SceneView } from '../src/videos'

const PNG = Buffer.from(new Resvg('<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8" fill="red"/></svg>').render().asPng())
const TOKEN = 'test-token-0123456789abcdef'
const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0
/** enough of an MP4 for everything but ffmpeg */
let CLIP = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom'), Buffer.alloc(200)])

/** a stand-in for Google */
let service: http.Server
let url: string
let asked: { method: string; path: string; body: string }[] = []
type Answer = { status?: number; body: unknown } | Buffer | null
let answer: (method: string, path: string, body: string) => Answer
const working = { body: { id: 'v1_job', status: 'in_progress' } }
const finished = (clip: Buffer = CLIP) => ({ body: { id: 'v1_job', status: 'completed', steps: [{ type: 'model_output', content: [{ type: 'video', mime_type: 'video/mp4', data: clip.toString('base64') }] }] } })
const posts = () => asked.filter((a) => a.method === 'POST' && a.path.endsWith('/interactions'))

let app: App
let base: string
let dir: string
let agentId: string
let folder = ''
let other = ''
const start = async () => {
  app = createApp(loadConfig({ NODARO_TOKEN: TOKEN, NODARO_DATA_DIR: dir, NODARO_AUTO_HANDWRITING: 'false' }), { backups: false })
  await new Promise<void>((r) => app.server.listen(0, '127.0.0.1', () => r()))
  base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`
}
const api = async (method: string, p: string, body?: unknown) => {
  const res = await fetch(base + p, { method, headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  return { status: res.status, body: await res.json() }
}
const para = (text: string, link?: string, title = 'Anna') => {
  const p = new Y.XmlElement('paragraph')
  p.insert(0, [new Y.XmlText(text)])
  if (link) {
    const l = new Y.XmlElement('noteLink')
    l.setAttribute('noteId', link)
    l.setAttribute('title', title)
    p.insert(1, [l])
  }
  return p
}
const picture = (id: string) => {
  app.store.putAttachment({ id, mime: 'image/png', name: 'x.png', size: PNG.length, created_at: 1 }, PNG, 'skipped')
  const el = new Y.XmlElement('image')
  el.setAttribute('attachmentId', id)
  return el
}
const note = async (title: string, inFolder: string, ...els: Y.XmlElement[]) => {
  let id = ''
  await app.sync.change(WORKSPACE_DOC, (ws) => void (id = createNote(ws, { title, folderId: inFolder })))
  await app.sync.change(noteDocName(id), (d) => getContent(d).insert(0, [para(title), ...els]))
  return id
}
const type = (id: string, text: string) => app.sync.change(noteDocName(id), (d) => getContent(d).insert(1, [para(text)]))
const scene = async (id: string): Promise<SceneView> => (await api('GET', `/api/videos/${folder}`)).body.scenes.find((s: SceneView) => s.noteId === id)
const ask = (id: string, more: object = {}) => api('POST', '/api/videos/make', { noteId: id, seconds: 10, shape: 'wide', size: '720p', usd: 0.7, ...more })
const make = async (id: string, more: object = {}) => {
  const r = await ask(id, more)
  expect(r.body).toHaveProperty('jobId')
  return app.jobs.wait(r.body.jobId)
}
const versions = (id: string): SceneVersion[] => readScene(app.sync.getDoc(noteDocName(id))!).versions
const clips = (id: string) =>
  getContent(app.sync.getDoc(noteDocName(id))!)
    .toArray()
    .filter((e): e is Y.XmlElement => e instanceof Y.XmlElement && e.nodeName === 'file')
    .map((e) => e.getAttribute('attachmentId'))
const usualPoll = Videos.pollMs
const until = async (ok: () => boolean) => {
  for (let i = 0; i < 200 && !ok(); i++) await new Promise((r) => setTimeout(r, 20))
  expect(ok()).toBe(true)
}

beforeAll(async () => {
  service = http.createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (c: Buffer) => chunks.push(c))
    req.on('end', () => {
      const body = Buffer.concat(chunks).toString()
      asked.push({ method: req.method!, path: req.url!, body })
      const a = req.method === 'DELETE' || req.url!.endsWith('/cancel') ? { body: {} } : answer(req.method!, req.url!, body)
      if (!a) return // never answers
      if (Buffer.isBuffer(a)) return void res.writeHead(200, { 'Content-Type': 'video/mp4' }).end(a)
      res.writeHead(a.status ?? 200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(a.body))
    })
  })
  await new Promise<void>((r) => service.listen(0, '127.0.0.1', () => r()))
  url = `http://127.0.0.1:${(service.address() as AddressInfo).port}/v1`
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-videos-'))
  await start()
  await app.sync.change(WORKSPACE_DOC, (ws) => {
    folder = createFolder(ws, { name: 'Film' })
    other = createFolder(ws, { name: 'People' })
    setOrdered(ws, folder, true)
    updateFolder(ws, folder, { video: {} })
  })
  const a = await api('POST', '/api/ai/agents', { kind: 'gemini', baseUrl: url, apiKey: 'g-key', model: 'gemini-omni-1.2-flash' })
  expect(a.body.agent).toMatchObject({ videos: true, pictures: false, vision: false, monthlyLimitUsd: 10 })
  expect(Object.entries(a.body.settings.routing).filter(([, ids]) => (ids as string[]).includes(a.body.agent.id)).map(([t]) => t)).toEqual(['video'])
  agentId = a.body.agent.id
})
afterAll(async () => {
  await app.close()
  service.closeAllConnections()
  service.close()
  fs.rmSync(dir, { recursive: true, force: true })
})
beforeEach(() => {
  asked = []
  Videos.pollMs = usualPoll
  answer = () => finished()
})

describe('making a scene', () => {
  it('sends the note, its pictures and the notes it links to, and keeps every version', async () => {
    const anna = await note('Anna, red hair and a green coat', other, picture('picanna000000001'))
    const id = await note('Anna walks into the snow', folder, para('She looks for ', anna), picture('picscene00000001'))
    expect(await scene(id)).toMatchObject({ problem: null, versions: [], pictures: 2, left: 0, uses: [{ id: anna }] })
    const before = spentThisMonth(agentId)
    expect((await make(id, { shape: 'tall' })).status).toBe('done')
    const sent = JSON.parse(posts()[0].body)
    expect(sent).toMatchObject({ background: true, store: true, model: 'gemini-omni-1.2-flash', response_format: { type: 'video', aspect_ratio: '9:16', resolution: '720p', duration: '10s' } })
    expect(sent.input.map((i: { type: string }) => i.type)).toEqual(['image', 'image', 'text'])
    expect(sent.input[2].text).toMatch(/THE SCENE\nAnna walks into the snow[\s\S]*green coat[\s\S]*Picture 1: for the scene itself\nPicture 2: what “Anna, red hair/)
    expect(spentThisMonth(agentId) - before).toBeCloseTo(0.7)
    // Google needn't keep it
    await until(() => asked.some((a) => a.method === 'DELETE'))

    let now = await scene(id)
    expect(now).toMatchObject({ changed: false, chosen: now.versions[0].id })
    expect(clips(id)).toEqual([now.versions[0].file])

    // the note, or a note it links to, changes: it says so
    await type(id, 'It is night.')
    expect((await scene(id)).changed).toBe(true)
    expect((await make(id)).status).toBe('done')
    expect((await scene(id)).changed).toBe(false)
    await type(anna, 'She is tall.')
    expect((await scene(id)).changed).toBe(true)

    // both versions are there, and either can be used: one clip in the note
    now = await scene(id)
    expect(now.versions).toHaveLength(2)
    expect(clips(id)).toEqual([now.versions[1].file])
    expect((await api('POST', '/api/videos/scene', { noteId: id, choose: now.versions[0].id })).status).toBe(200)
    expect(clips(id)).toEqual([now.versions[0].file])
    // a version that isn't used is still a file of the note
    await until(() => app.store.notesReferencing(now.versions[1].file).includes(id))
  })

  it('shows what would be sent without sending it, leaves AI’s signature out, and notices another length', async () => {
    const anna = await note('Bo', other, para('*Written by Claude Opus – Film*'))
    const id = await note('Bo waves', folder, para('Two shots, 8 seconds in all, about 3 seconds each.', anna, 'Bo'))
    await type(id, '*Written by Claude Opus – Film*')
    const shown = await api('GET', `/api/videos/prompt/${id}`)
    expect(shown.status).toBe(200)
    expect(shown.body.prompt).toContain('8 seconds in all')
    expect(shown.body.prompt).toContain('10 seconds long')
    expect(shown.body.prompt).not.toContain('Written by')
    expect(shown.body.pictures).toBe(0)
    expect(asked).toEqual([])
    expect(await scene(id)).toMatchObject({ seconds: 10, said: 8 })
    await api('POST', '/api/videos/scene', { noteId: id, seconds: 8 })
    expect((await scene(id)).said).toBeUndefined()
    const shots = await note('Bo sits', folder, para('First about 5 seconds, then 2.5 seconds.'))
    expect((await scene(shots)).said).toBeUndefined()
    expect((await api('GET', '/api/videos/prompt/nosuchnote000000')).status).toBe(404)
  })

  it('works without the background when the model can’t, and fetches a clip that’s only an address', async () => {
    const id = await note('A quiet harbour', folder)
    answer = (method, p, body) => {
      if (method === 'POST') return JSON.parse(body).background ? { status: 400, body: { error: { message: 'background is not supported for this model' } } } : { body: { id: 'v1_job', status: 'completed', steps: [{ type: 'model_output', content: [{ type: 'video', uri: `${url}/files/abc:download?alt=media` }] }] } }
      return CLIP
    }
    expect((await make(id)).status).toBe('done')
    expect(posts()).toHaveLength(2)
    expect(app.store.getAttachment(versions(id)[0].file)!.size).toBe(CLIP.length)
  })

  it('waits for a finished clip while Google can’t be reached, but not when it says no', async () => {
    const id = await note('A long night', folder)
    Videos.pollMs = 10
    let tries = 0
    const byAddress = { body: { id: 'v1_job', status: 'completed', steps: [{ type: 'model_output', content: [{ type: 'video', uri: `${url}/files/abc:download?alt=media` }] }] } }
    answer = (method) => (method === 'POST' ? byAddress : ++tries <= 8 ? { status: 503, body: {} } : CLIP)
    expect((await make(id)).status).toBe('done')
    expect(tries).toBe(9)
    tries = 0
    answer = (method) => (method === 'POST' ? byAddress : (tries++, { status: 403, body: { error: { message: 'no' } } }))
    expect(await make(id)).toMatchObject({ status: 'failed', error: expect.stringMatching(/couldn’t be fetched/) })
    expect(tries).toBe(5)
    expect(posts()).toHaveLength(2)
  })

  it('counts nothing, and doesn’t ask again, when Google makes nothing', async () => {
    const id = await note('Something forbidden', folder)
    const before = spentThisMonth(agentId)
    answer = () => ({ body: { id: 'v1_job', status: 'failed', errors: [{ code: 'safety', message: 'no' }] } })
    expect(await make(id)).toMatchObject({ status: 'failed', error: expect.stringMatching(/won’t make this scene/), retryAt: null })
    answer = () => ({ status: 429, body: { error: { message: 'quota' } } })
    expect(await make(id)).toMatchObject({ status: 'failed', retryAt: null })
    expect(posts()).toHaveLength(2)
    expect(spentThisMonth(agentId)).toBeCloseTo(before)
    expect((await scene(id)).job).toMatchObject({ status: 'failed' })
  })

  it('counts it when the connection drops while it’s sent', async () => {
    const id = await note('A storm', folder)
    const before = spentThisMonth(agentId)
    answer = () => (service.closeAllConnections(), null)
    expect(await make(id)).toMatchObject({ status: 'failed', retryAt: null })
    expect(posts()).toHaveLength(1)
    expect(spentThisMonth(agentId) - before).toBeCloseTo(0.7)
  })

  it('refuses a price that went up, a second request, and a run past the limit', async () => {
    const id = await note('A long road', folder)
    expect((await ask(id, { usd: 0.3 })).status).toBe(409)
    expect((await ask(id, { usd: undefined })).status).toBe(409)
    let ready = false
    answer = (m) => (m === 'POST' || !ready ? working : finished())
    const { body } = await ask(id)
    expect((await ask(id)).body.error).toMatch(/already/)
    // neither the jobs list nor the general way to ask for jobs makes one without its price
    expect((await api('POST', '/api/jobs', { kind: 'scene', noteId: id })).status).toBe(400)
    ready = true
    app.jobs.cancel(body.jobId)
    await app.jobs.wait(body.jobId)
    expect((await api('POST', `/api/jobs/${body.jobId}/redo`, {})).status).toBe(400)
    await api('PUT', `/api/ai/agents/${agentId}`, { monthlyLimitUsd: spentThisMonth(agentId) + 0.5 })
    const no = await ask(id)
    expect(no.status).toBe(409)
    expect(no.body.error).toMatch(/costs about \$0\.70, and only \$0\.50/)
    await api('PUT', `/api/ai/agents/${agentId}`, { monthlyLimitUsd: 0 })
  })

  it('collects the same clip after a restart, and never asks for a second one', async () => {
    const id = await note('The last train', folder)
    answer = () => working
    const { body } = await ask(id)
    await until(() => Boolean((app.jobs.get(body.jobId)?.input.sent as { id?: string } | undefined)?.id))
    const spent = spentThisMonth(agentId)
    // stopped in the middle: the job is still "running" in the database
    app.jobs.pause(body.jobId)
    await until(() => app.jobs.get(body.jobId)?.status === 'paused')
    app.store.db.prepare("UPDATE jobs SET status = 'running' WHERE id = ?").run(body.jobId)
    await app.close()
    answer = () => finished()
    await start()
    expect((await app.jobs.wait(body.jobId)).status).toBe('done')
    expect(posts()).toHaveLength(1)
    expect(versions(id)).toHaveLength(1)
    expect(spentThisMonth(agentId)).toBeCloseTo(spent)

    // stopped before Google's answer came: it may be paid for, so it isn't sent again
    const j = app.jobs.submit({ kind: 'scene', title: 'x', noteId: id, input: { noteId: id, seconds: 10, shape: 'wide', size: '720p', usd: 0.7, sent: { id: null, agent: agentId, at: Date.now(), usd: 0.7 } } })
    expect(await app.jobs.wait(j.id)).toMatchObject({ status: 'failed', error: expect.stringMatching(/may have been charged/) })
    expect(posts()).toHaveLength(1)
  })

  it('still collects a clip long after it was sent, when Google can’t be reached at first', async () => {
    const id = await note('Hours later', folder)
    Videos.pollMs = 10
    let tries = 0
    answer = () => (++tries <= 3 ? { status: 503, body: {} } : tries === 4 ? working : finished())
    const j = app.jobs.submit({ kind: 'scene', title: 'x', noteId: id, input: { noteId: id, sent: { id: 'v1_job', agent: agentId, model: 'gemini-omni-1.2-flash', at: Date.now() - 5 * 3600_000, usd: 0.7, seconds: 10, shape: 'wide', size: '720p', print: 'x' } } })
    expect((await app.jobs.wait(j.id)).status).toBe('done')
    expect(posts()).toHaveLength(0)
    expect(versions(id)).toHaveLength(1)
  })

  it('doesn’t hold up other jobs', async () => {
    const id = await note('Slow', folder)
    answer = () => working
    const { body } = await ask(id)
    await app.jobs.run({ kind: 'clean', title: 'quick' }, async () => 1)
    expect(app.jobs.get(body.jobId)!.status).toBe('running')
    app.jobs.cancel(body.jobId)
    await until(() => asked.some((a) => a.path.endsWith('/v1_job/cancel')))
  })

  it('refuses locked and encrypted notes, also when a scene only links to one', async () => {
    let shut = ''
    await app.sync.change(WORKSPACE_DOC, (ws) => {
      shut = createFolder(ws, { name: 'Private' })
      updateFolder(ws, shut, { lock: { salt: 'a', hash: 'b', iter: 1 } })
    })
    const secret = await note('Secret', shut)
    const id = await note('A scene', folder, para('with ', secret))
    expect((await scene(id)).problem).toMatch(/links to a note in a locked folder/)
    expect((await ask(id)).status).toBe(409)
    expect((await ask(secret)).status).toBe(409)
    await app.sync.change(WORKSPACE_DOC, (ws) => void getNotes(ws).get(secret)!.set('sealedMeta', { v: 1 }))
    expect((await ask(id)).body.error).toMatch(/an encrypted folder/)
    // also as the last of many links, and in the trash
    const cast: string[] = []
    for (let n = 0; n < 9; n++) cast.push(await note(`Extra ${n}`, other))
    const crowd = await note('A crowd', folder, ...cast.map((c) => para('and ', c)))
    expect(await scene(crowd)).toMatchObject({ problem: null, more: 1 })
    await app.sync.change(noteDocName(crowd), (d) => getContent(d).push([para('and ', secret)]))
    await app.sync.change(WORKSPACE_DOC, (ws) => void getNotes(ws).get(secret)!.set('trashedAt', 1))
    expect((await ask(crowd)).body.error).toMatch(/an encrypted folder/)
    expect(asked).toHaveLength(0)
    // a linked note's own link to it: its title isn't sent
    const friend = await note('Bob, tall', other, para('brother of ', secret, 'Secret'))
    const meet = await note('They meet', folder, para('with ', friend))
    expect((await make(meet)).status).toBe('done')
    const text = JSON.parse(posts()[0].body).input.at(-1).text
    expect(text).toContain('brother of [[private note]]')
    expect(text).not.toContain('Secret')
    await app.sync.change(WORKSPACE_DOC, (ws) => [id, crowd, meet].forEach((x) => getNotes(ws).get(x)!.set('trashedAt', 1)))
  })
})

describe('agents that make videos', () => {
  it('are told from picture agents by their model', () => {
    expect(validateAgent({ kind: 'gemini', model: 'gemini-nano-banana-3' })).toMatchObject({ pictures: true, videos: false })
    expect(validateAgent({ kind: 'gemini', model: 'gemini-omni-1.2-flash', pictures: true })).toMatchObject({ pictures: false, videos: true })
    expect(validateAgent({ kind: 'openai', model: 'gemini-omni-1.2-flash' }).videos).toBe(false)
  })
})

describe.skipIf(!hasFfmpeg)('joining them', () => {
  const real = (name: string, args: string[]) => {
    const f = path.join(dir, name)
    expect(spawnSync('ffmpeg', ['-loglevel', 'error', '-y', ...args, '-pix_fmt', 'yuv420p', f]).status).toBe(0)
    return fs.readFileSync(f)
  }
  const probe = (f: string) => JSON.parse(spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type,width,height:format=duration', '-of', 'json', f]).stdout.toString())

  it('puts clips of another size, or without sound, one after the other', async () => {
    await app.sync.change(WORKSPACE_DOC, (ws) => {
      folder = createFolder(ws, { name: 'Short film' })
      setOrdered(ws, folder, true)
      updateFolder(ws, folder, { video: { shape: 'wide' } })
    })
    const one = await note('One', folder)
    const two = await note('Two', folder)
    const about = await note('Ideas for the film', folder)
    expect((await api('POST', '/api/videos/join', { folderId: folder })).status).toBe(409)
    CLIP = real('a.mp4', ['-f', 'lavfi', '-i', 'testsrc=size=640x360:rate=24:duration=2', '-f', 'lavfi', '-i', 'sine=duration=1'])
    expect((await make(one)).status).toBe('done')
    CLIP = real('b.mp4', ['-f', 'lavfi', '-i', 'testsrc=size=360x640:rate=30:duration=1'])
    expect((await make(two)).status).toBe('done')
    await api('POST', '/api/videos/scene', { noteId: about, skip: true, seconds: 99 })
    expect(await scene(about)).toMatchObject({ skip: true, seconds: 15 })

    const j = await api('POST', '/api/videos/join', { folderId: folder })
    expect(await app.jobs.wait(j.body.jobId)).toMatchObject({ status: 'done', error: null, result: { scenes: 2 } })
    let { video } = (await api('GET', `/api/videos/${folder}`)).body
    expect(video).toMatchObject({ changed: false })
    const res = await fetch(`${base}/api/videos/${folder}/file`, { headers: { Authorization: `Bearer ${TOKEN}` } })
    const out = path.join(dir, 'out.mp4')
    fs.writeFileSync(out, Buffer.from(await res.arrayBuffer()))
    const p = probe(out)
    expect(p.streams.find((s: { codec_type: string }) => s.codec_type === 'video')).toMatchObject({ width: 640, height: 360 })
    expect(p.streams.some((s: { codec_type: string }) => s.codec_type === 'audio')).toBe(true)
    expect(Math.abs(Number(p.format.duration) - 3)).toBeLessThan(0.2)

    // another version chosen, or a scene made again: the video is behind
    await make(one)
    ;({ video } = (await api('GET', `/api/videos/${folder}`)).body)
    expect(video.changed).toBe(true)

    // a scene that's locked now: the video with it isn't shown
    await app.sync.change(WORKSPACE_DOC, (ws) => updateFolder(ws, folder, { lock: { salt: 'a', hash: 'b', iter: 1 } }))
    expect((await api('GET', `/api/videos/${folder}/file`)).status).toBe(404)
    // …and a note that's encrypted takes it off the server
    app.sync.onSealed.forEach((fn) => fn(two))
    expect(fs.readdirSync(path.join(dir, 'videos'))).toEqual([])
  })
})
