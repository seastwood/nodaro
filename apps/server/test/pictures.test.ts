import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import * as Y from 'yjs'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { WORKSPACE_DOC, createNote, getContent, noteDocName, noteToMarkdown } from '@nodaro/core'
import { Resvg } from '@resvg/resvg-js'
import { loadConfig } from '../src/config'
import { createApp, type App } from '../src/app'
import { spentThisMonth, validateAgent } from '../src/agents'
import { makePicture, shapeOf } from '../src/pictureApi'

const PNG = Buffer.from(new Resvg('<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8" fill="red"/></svg>').render().asPng())
const TOKEN = 'test-token-0123456789abcdef'
const NOTE = 'notepictures0001'

/** a stand-in for Google and OpenAI: what was asked, and the answer to give */
let service: http.Server
let url: string
let asked: { path: string; headers: http.IncomingHttpHeaders; body: string }[] = []
let answer: (path: string) => { status?: number; body: unknown } | null
const gemini = (extra: object = {}) => ({
  body: {
    status: 'completed',
    steps: [{ type: 'thought' }, { type: 'model_output', content: [{ type: 'image', mime_type: 'image/png', data: PNG.toString('base64') }] }],
    usage: { total_input_tokens: 100, total_output_tokens: 1120, output_tokens_by_modality: [{ modality: 'image', tokens: 1120 }], total_thought_tokens: 200 },
    ...extra,
  },
})
const openai = { body: { data: [{ b64_json: PNG.toString('base64') }], usage: { input_tokens: 60, input_tokens_details: { image_tokens: 10, text_tokens: 50 }, output_tokens: 1449 } } }

let app: App
let base: string
let dir: string
const api = async (method: string, p: string, body?: unknown) => {
  const res = await fetch(base + p, { method, headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  return { status: res.status, body: await res.json() }
}
const addBlock = (pictureId: string) =>
  app.sync.change(noteDocName(NOTE), (d) => {
    const el = new Y.XmlElement('picture')
    el.setAttribute('pictureId', pictureId)
    getContent(d).push([el])
  })
const blocks = () =>
  getContent(app.sync.getDoc(noteDocName(NOTE))!)
    .toArray()
    .filter((e): e is Y.XmlElement => e instanceof Y.XmlElement)
const make = async (pictureId: string, more: object = {}) => {
  const r = await api('POST', '/api/pictures/make', { noteId: NOTE, pictureId, request: 'a red fox in snow', ...more })
  expect(r.status).toBe(202)
  return app.jobs.wait(r.body.jobId)
}

beforeAll(async () => {
  service = http.createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (c: Buffer) => chunks.push(c))
    req.on('end', () => {
      asked.push({ path: req.url!, headers: req.headers, body: Buffer.concat(chunks).toString('latin1') })
      const a = answer(req.url!)
      if (!a) return // never answers
      res.writeHead(a.status ?? 200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(a.body))
    })
  })
  await new Promise<void>((r) => service.listen(0, '127.0.0.1', () => r()))
  url = `http://127.0.0.1:${(service.address() as AddressInfo).port}/v1`
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-pictures-'))
  app = createApp(loadConfig({ NODARO_TOKEN: TOKEN, NODARO_DATA_DIR: dir, NODARO_AUTO_HANDWRITING: 'false' }), { backups: false })
  await new Promise<void>((r) => app.server.listen(0, '127.0.0.1', () => r()))
  base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`
  await app.sync.change(WORKSPACE_DOC, (ws) => void createNote(ws, { id: NOTE, title: 'Fox' }))
  await app.sync.change(noteDocName(NOTE), (d) => getContent(d).insert(0, [new Y.XmlElement('paragraph')]))
})
afterAll(async () => {
  await app.close()
  service.closeAllConnections()
  service.close()
  fs.rmSync(dir, { recursive: true, force: true })
})
beforeEach(() => {
  asked = []
  answer = () => gemini()
})

describe('agents that make pictures', () => {
  it('are kept out of every other task, and start with a monthly limit', async () => {
    const g = await api('POST', '/api/ai/agents', { kind: 'gemini', baseUrl: url, apiKey: 'g-key' })
    expect(g.body.agent).toMatchObject({ kind: 'gemini', model: 'gemini-nano-banana-3', pictures: true, vision: false, monthlyLimitUsd: 10 })
    const { routing } = g.body.settings
    expect(Object.entries(routing).filter(([, ids]) => (ids as string[]).includes(g.body.agent.id)).map(([t]) => t)).toEqual(['picture'])
    // even when put in a text task's list by hand
    await api('PUT', '/api/ai/settings', { routing: { ...routing, ask: [g.body.agent.id] } })
    expect(app.ai.agents.available('ask')).toBe(false)
    expect(app.ai.agents.writers()).toEqual([])
    await api('PUT', '/api/ai/settings', { routing })
  })

  it('tells OpenAI image models from chat models, and leaves other servers alone', () => {
    const of = (o: object) => validateAgent({ kind: 'openai', baseUrl: url, ...o })
    expect(of({ model: 'gpt-image-2.6-sunburst' }).pictures).toBe(true)
    expect(of({ model: 'qwen3' }).pictures).toBe(false)
    // (picked under the ordinary type in Settings, which says it's not for pictures)
    expect(of({ model: 'gpt-image-2.6-flare', pictures: false }).pictures).toBe(true)
    expect(of({ model: 'my-flux', pictures: true }).pictures).toBe(true)
    expect(validateAgent({ kind: 'ollama', model: 'llava', pictures: true }).pictures).toBe(false)
  })

  it('an agent turned into one leaves the text lists', async () => {
    const a = await api('POST', '/api/ai/agents', { kind: 'openai', baseUrl: url, model: 'qwen3' })
    const id = a.body.agent.id
    expect(a.body.settings.routing.compile).toContain(id)
    expect(a.body.settings.routing.picture).not.toContain(id)
    const b = await api('PUT', `/api/ai/agents/${id}`, { model: 'gpt-image-2.6-flare', pictures: true })
    expect(b.body.settings.routing.compile).not.toContain(id)
    expect(b.body.settings.routing.picture).toContain(id)
    expect(b.body.agent.monthlyLimitUsd).toBe(10)
    await api('DELETE', `/api/ai/agents/${id}`)
  })
})

describe('the picture services', () => {
  const G = () => validateAgent({ id: 'pricegemini00001', kind: 'gemini', baseUrl: url, apiKey: 'g-key' })
  const O = (o: object = {}) => validateAgent({ id: 'priceopenai00001', kind: 'openai', baseUrl: url, apiKey: 'o-key', model: 'gpt-image-2.6-sunburst', ...o })
  const ask = { prompt: 'a fox', shape: 'wide' as const, refs: [] }

  it('asks Gemini, without leaving a copy there, and counts what it cost', async () => {
    const r = await makePicture(G(), { ...ask, refs: [{ data: PNG, mime: 'image/png' }] })
    expect(r).toMatchObject({ mime: 'image/png' })
    expect(r.usd).toBeCloseTo((100 * 1.5 + 1120 * 30 + 200 * 7.5) / 1e6, 6)
    expect(spentThisMonth('pricegemini00001')).toBeCloseTo(r.usd, 6)
    expect(asked[0].path).toBe('/v1/interactions')
    expect(asked[0].headers['x-goog-api-key']).toBe('g-key')
    const body = JSON.parse(asked[0].body)
    expect(body).toMatchObject({ model: 'gemini-nano-banana-3', store: false, response_format: { type: 'image', aspect_ratio: '16:9' } })
    expect(body.input.map((i: { type: string }) => i.type)).toEqual(['text', 'image'])
  })

  it('asks OpenAI: a new picture, or an edit when there are pictures to go by', async () => {
    answer = () => openai
    const r = await makePicture(O(), ask)
    expect(r.usd).toBeCloseTo((50 * 5 + 10 * 8 + 1449 * 30) / 1e6, 6)
    expect(asked[0].path).toBe('/v1/images/generations')
    expect(JSON.parse(asked[0].body)).toMatchObject({ prompt: 'a fox', size: '1536x864', quality: 'medium', output_compression: 90 })
    await makePicture(O(), { ...ask, refs: [{ data: PNG, mime: 'image/png' }] })
    expect(asked[1].path).toBe('/v1/images/edits')
    expect(asked[1].headers['content-type']).toMatch(/^multipart\/form-data/)
    expect(asked[1].body).toContain('name="image[]"')
  })

  it('counts an unknown model as dear, and your own server as free', async () => {
    const none = gemini({ usage: undefined })
    answer = () => none
    expect((await makePicture({ ...G(), model: 'gemini-nano-banana-9' }, ask)).usd).toBeGreaterThan(0.13)
    answer = () => openai
    expect((await makePicture(O({ model: 'my-flux', pictures: true }), ask)).usd).toBe(0)
    // a paid model through a proxy at home
    expect((await makePicture(O({ model: 'openai/gpt-image-2.6-flare', pictures: true }), ask)).usd).toBeGreaterThan(0.04)
  })

  it('stops at the monthly limit, before asking', async () => {
    const a = { ...G(), id: 'limitedagent0001', monthlyLimitUsd: 0.01 }
    await makePicture(a, ask)
    await expect(makePicture(a, ask)).rejects.toThrow(/monthly spending limit \(\$0\.01\)/)
    expect(asked).toHaveLength(1)
  })

  it('counts a picture it gave up waiting for: the service charges for it', async () => {
    answer = () => null
    const a = { ...G(), id: 'slowagent0000001', timeoutSec: 0.2 }
    await expect(makePicture(a, ask)).rejects.toThrow(/timed out/)
    expect(spentThisMonth('slowagent0000001')).toBeGreaterThan(0)
  })

  it('counts one cut off after it was sent, but not one that never got there', async () => {
    answer = () => {
      service.closeAllConnections()
      return null
    }
    await expect(makePicture({ ...G(), id: 'cutoffagent00001' }, ask)).rejects.toThrow()
    expect(spentThisMonth('cutoffagent00001')).toBeGreaterThan(0)
    // a port with nothing listening
    const tmp = http.createServer()
    await new Promise<void>((r) => tmp.listen(0, '127.0.0.1', () => r()))
    const { port } = tmp.address() as AddressInfo
    await new Promise((r) => tmp.close(r))
    await expect(makePicture({ ...G(), id: 'deadagent0000001', baseUrl: `http://127.0.0.1:${port}/v1` }, ask)).rejects.toThrow(/connection refused/)
    expect(spentThisMonth('deadagent0000001')).toBe(0)
  })

  it('says plainly why there is no picture', async () => {
    answer = () => ({ body: { status: 'incomplete', errors: [{ code: 'image_safety', message: 'x' }] } })
    await expect(makePicture(G(), ask)).rejects.toThrow(/Google won’t make this picture/)
    answer = () => ({ status: 400, body: { error: { code: 'moderation_blocked', message: 'x' } } })
    await expect(makePicture(O(), ask)).rejects.toThrow(/won’t make this picture/)
    answer = () => ({ status: 401, body: { error: { code: 'authentication', message: 'bad key' } } })
    await expect(makePicture(G(), ask)).rejects.toThrow('Google rejected the API key')
    answer = () => gemini({ steps: [{ type: 'model_output', content: [{ type: 'image', data: Buffer.from('not a picture').toString('base64') }] }] })
    await expect(makePicture(G(), ask)).rejects.toThrow(/can’t be read/)
  })

  it('takes only the shapes there are', () => {
    expect(shapeOf('portrait')).toBe('portrait')
    expect(shapeOf('constructor')).toBe('square')
  })
})

describe('pictures in a note', () => {
  it('turns the block into the picture, where it was', async () => {
    await addBlock('picture000000001')
    await app.sync.change(noteDocName(NOTE), (d) => getContent(d).push([new Y.XmlElement('paragraph')]))
    const before = blocks().length
    const job = await make('picture000000001', { shape: 'portrait' })
    expect(job.status).toBe('done')
    const now = blocks()
    expect(now).toHaveLength(before)
    const image = now[before - 2]
    expect(image.nodeName).toBe('image')
    expect(image.getAttribute('alt')).toBe('a red fox in snow')
    expect(app.store.hasBlob(image.getAttribute('attachmentId')!)).toBe(true)
    expect(JSON.parse(asked[0].body).response_format.aspect_ratio).toBe('2:3')

    // redone with instructions: the picture is replaced
    const again = await api('POST', `/api/jobs/${job.id}/redo`, { prompt: 'make it night' })
    const done = await app.jobs.wait(again.body.job.id)
    expect(done.status).toBe('done')
    expect(asked[1].body).toContain('make it night')
    // the picture there goes along, to be changed
    expect(JSON.parse(asked[1].body).input.map((i: { type: string }) => i.type)).toEqual(['text', 'image'])
    expect(blocks()).toHaveLength(before)
    expect(blocks()[before - 2].getAttribute('attachmentId')).toBe(done.result!.attachmentId)
    expect(done.result!.attachmentId).not.toBe(job.result!.attachmentId)
  })

  it('keeps the description and says what went wrong', async () => {
    await addBlock('picture000000002')
    answer = () => ({ body: { status: 'failed', errors: [{ code: 'no_image', message: 'No image came out' }] } })
    const job = await make('picture000000002')
    expect(job.status).toBe('failed')
    const el = blocks().at(-1)!
    expect(el.getAttribute('status')).toBe('error')
    expect(el.getAttribute('error')).toContain('No image came out')
    expect(noteToMarkdown(app.sync.getDoc(noteDocName(NOTE))!)).toContain('Picture to make: a red fox in snow')
    // asked again: made this time
    answer = () => gemini()
    expect((await make('picture000000002')).status).toBe('done')
  })

  it('isn’t tried again by itself when the connection drops', async () => {
    await addBlock('picture000000004')
    answer = () => {
      service.closeAllConnections()
      return null
    }
    const job = await make('picture000000004')
    expect(job).toMatchObject({ status: 'failed', retryAt: null })
    expect(asked).toHaveLength(1)
    // an AI edit of the note sees a marker for the block, which becomes the block again
    expect(noteToMarkdown(app.sync.getDoc(noteDocName(NOTE))!, { attachmentPlaceholder: (kind, id) => `⟦${kind}:${id}⟧` })).toContain('⟦picture:picture000000004⟧')
  })

  it('pays for nothing when the block is gone or no agent makes pictures', async () => {
    expect((await make('picturegone00001')).status).toBe('failed')
    expect(asked).toHaveLength(0)
    const { body } = await api('GET', '/api/ai/agents')
    await api('PUT', '/api/ai/settings', { routing: { ...body.settings.routing, picture: [] } })
    expect((await api('GET', '/api/pictures/makers')).body.makers).toEqual([])
    expect((await api('POST', '/api/pictures/make', { noteId: NOTE, pictureId: 'picture000000003', request: 'x' })).status).toBe(409)
    await api('PUT', '/api/ai/settings', { routing: body.settings.routing })
    expect((await api('GET', '/api/pictures/makers')).body.makers).toMatchObject([{ to: 'Google', usd: 0.034 }])
  })
})

describe('make_picture for AI apps', () => {
  const rpc = async (token: string, method: string, params: object = {}) => {
    const res = await fetch(`${base}/mcp`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })
    const text = await res.text()
    return JSON.parse(text.startsWith('{') ? text : text.split('\n').find((l) => l.startsWith('data:'))!.slice(5)).result
  }
  const key = async (o: object) => (await api('POST', '/api/agent-keys', { name: 'Claude', all: true, folders: [], tasks: true, askAi: false, aiTasks: false, aiWork: true, write: true, ...o })).body.token as string
  const call = (token: string, args: object) => rpc(token, 'tools/call', { name: 'make_picture', arguments: { note: NOTE, describe: 'a barn', ...args } })

  it('needs leave to write and to give work, and follows “own network only”', async () => {
    const names = async (t: string) => (await rpc(t, 'tools/list')).tools.map((x: { name: string }) => x.name)
    const no = await key({ aiWork: false })
    expect(await names(no)).not.toContain('make_picture')
    expect(await call(no, {})).toBeUndefined() // (an error: no such tool for it)
    const t = await key({})
    expect(await names(t)).toContain('make_picture')
    // Gemini is never on your own network (the setting is on unless you change it)
    const refused = await call(t, {})
    expect(refused.isError).toBe(true)
    expect(refused.content[0].text).toMatch(/only agents on their own network, and Google Gemini isn’t/)
    expect(asked).toHaveLength(0)

    await api('PUT', '/api/ai-apps/settings', { ownOnly: false })
    const foreign = await call(t, { pictures: ['someotherpicture1'] })
    expect(foreign.isError).toBe(true)
    const r = await call(t, {})
    expect(r.content[0].text).toMatch(/Made the picture \(attachment:[a-z0-9]+\)/)
    expect(r.content[1].type).toBe('image')
    // the app's hourly allowance counts them
    await api('PUT', '/api/ai-apps/settings', { perHour: 1 })
    expect((await call(t, {})).content[0].text).toMatch(/used its 1 requests/)
  })
})
