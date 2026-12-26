import type { VideoShape, VideoSize } from '@nodaro/core'
import { DEFAULT_URLS, fetchWithHints, trimSlash, type AgentConfig } from './agents'
import { API_REVISION, MakeError, NEVER_SENT, failure, refusal, words, type Interaction } from './pictureApi'

/**
 * Making videos
 * =============
 *
 * Google's video model (Gemini Omni) through the same Interactions API as its pictures
 * (pictureApi.ts): a description and pictures to go by in, a clip of 3 to 15 seconds out. It knows
 * nothing of notes; videos.ts does.
 *
 * A clip takes minutes and is paid for once it's asked for. So it's asked for in the background:
 * the answer is an id at once, and the clip is collected with it later – also after a restart.
 */

export interface VideoRequest {
  prompt: string
  pictures: { data: Buffer; mime: string }[]
  seconds: number
  shape: VideoShape
  size: VideoSize
}

/** pictures to go by, at most (Google's limit for every length) */
export const MAX_VIDEO_PICTURES = 6
/** no clip of 15 seconds comes near this */
const MAX_CLIP = 500 * 1024 * 1024

// --- prices -----------------------------------------------------------------

/** US$ a second: Google's own prices, December 2026. */
const PRICES: [RegExp, Record<VideoSize, number>][] = [[/^gemini-omni-(1\.[12]-)?flash/, { '360p': 0.024, '720p': 0.07, '1080p': 0.105 }]]
/** A model not in the list counts as dear: a limit then stops too soon, never too late. */
const UNKNOWN: Record<VideoSize, number> = { '360p': 0.3, '720p': 0.5, '1080p': 0.75 }

/** What a second costs with this model, for each size (US$). */
export const pricesOf = (model: string): Record<VideoSize, number> => PRICES.find(([re]) => re.test(model))?.[1] ?? UNKNOWN
export const priceOf = (model: string, size: VideoSize, seconds: number) => Math.round(pricesOf(model)[size] * seconds * 1000) / 1000

// --- the service ------------------------------------------------------------

export interface VideoAnswer {
  id: string
  state: 'working' | 'done' | 'failed'
  /** why there's no clip */
  why: string
  clip: { data?: string; uri?: string } | null
}

/** Did it certainly cost nothing? (Google said no, or was never reached. A 5xx can come after it took the scene.) */
export const notCharged = (e: unknown) => (e instanceof MakeError && (e.status ?? 0) < 500) || NEVER_SENT.test((e as Error).message)

const urlOf = (agent: AgentConfig, path: string) => trimSlash(agent.baseUrl || DEFAULT_URLS.gemini) + path
const headers = (agent: AgentConfig) => ({ 'Content-Type': 'application/json', 'x-goog-api-key': agent.apiKey, 'Api-Revision': API_REVISION })

function answerOf(body: Interaction): VideoAnswer {
  const content = (body.steps ?? []).filter((s) => s.type === 'model_output').flatMap((s) => s.content ?? [])
  const clip = content.filter((c) => c.type === 'video' && (c.data || c.uri)).pop() ?? null
  const working = body.status === 'in_progress' || body.status === 'queued'
  const e = body.errors?.[0]
  return {
    id: String(body.id ?? ''),
    state: working ? 'working' : clip && body.status === 'completed' ? 'done' : 'failed',
    why:
      refusal('Google', e?.code ?? '', words(e?.message), 'scene') ||
      words(content.find((c) => c.type === 'text')?.text) ||
      (body.status && body.status !== 'completed' ? `it ended as “${words(body.status)}”` : 'it answered without a video'),
    clip,
  }
}

/** Ask for a clip. From here on it may be charged, unless this throws something `notCharged`. `signal`: only stops a wait for the clip itself. */
export async function startVideo(agent: AgentConfig, r: VideoRequest, signal?: AbortSignal): Promise<VideoAnswer> {
  const ask = (background: boolean) => {
    const wait = AbortSignal.timeout(background ? 120_000 : Math.max(agent.timeoutSec, 600) * 1000)
    return fetchWithHints(urlOf(agent, '/interactions'), {
      method: 'POST',
      headers: headers(agent),
      signal: background || !signal ? wait : AbortSignal.any([wait, signal]),
      body: JSON.stringify({
        model: agent.model,
        input: [...r.pictures.map((p) => ({ type: 'image', mime_type: p.mime, data: p.data.toString('base64') })), { type: 'text', text: r.prompt }],
        response_format: { type: 'video', aspect_ratio: r.shape === 'tall' ? '9:16' : '16:9', resolution: r.size, duration: `${r.seconds}s`, delivery: 'uri' },
        // (kept by Google until it's collected: forgetVideo)
        store: true,
        ...(background ? { background: true } : {}),
      }),
    })
  }
  let res = await ask(true)
  if (!res.ok) {
    const no = await failure('Google', res, 'scene')
    // its documentation doesn't say that this model can work in the background: if it can't, nothing was made yet
    if (res.status !== 400 || !/background/i.test(no.message)) throw no
    res = await ask(false)
    if (!res.ok) throw await failure('Google', res, 'scene')
  }
  return answerOf((await res.json()) as Interaction)
}

/** How a clip asked for is getting on. */
export async function checkVideo(agent: AgentConfig, id: string): Promise<VideoAnswer> {
  const res = await fetchWithHints(urlOf(agent, `/interactions/${encodeURIComponent(id)}`), { headers: headers(agent), signal: AbortSignal.timeout(120_000) })
  if (!res.ok) throw await failure('Google', res, 'scene')
  return answerOf((await res.json()) as Interaction)
}

/** The finished clip. */
export async function fetchClip(agent: AgentConfig, clip: { data?: string; uri?: string }): Promise<Buffer> {
  const data = clip.data ? Buffer.from(clip.data, 'base64') : await download(agent, clip.uri!)
  // an MP4 says so in its first bytes
  if (data.length < 100 || data.toString('latin1', 4, 8) !== 'ftyp') throw new MakeError('Google sent a video that can’t be read')
  return data
}

async function download(agent: AgentConfig, uri: string): Promise<Buffer> {
  const home = new URL(urlOf(agent, '/')).origin
  let at = new URL(uri, home)
  for (let hop = 0; hop < 4; hop++) {
    const own = at.origin === home
    if (!own && at.protocol !== 'https:') break
    // (the key goes to Google's API only, not to wherever it sends us on to)
    const res = await fetchWithHints(at.href, { headers: own ? { 'x-goog-api-key': agent.apiKey } : {}, redirect: 'manual', signal: AbortSignal.timeout(300_000) })
    const next = res.status >= 300 && res.status < 400 ? res.headers.get('location') : null
    if (next) {
      at = new URL(next, at)
      continue
    }
    if (!res.ok) throw await failure('Google', res, 'scene')
    if (Number(res.headers.get('content-length')) > MAX_CLIP) throw new MakeError('Google sent a video that’s too big')
    return Buffer.from(await res.arrayBuffer())
  }
  throw new MakeError('Google’s address for the video can’t be used')
}

const quietly = (agent: AgentConfig, path: string, method: string) =>
  fetch(urlOf(agent, path), { method, headers: headers(agent), signal: AbortSignal.timeout(30_000) }).then(
    () => undefined,
    () => undefined,
  )
/** Stop making it (Google may charge for it all the same). */
export const cancelVideo = (agent: AgentConfig, id: string) => quietly(agent, `/interactions/${encodeURIComponent(id)}/cancel`, 'POST')
/** It's collected (or failed): Google needn't keep it, or what was sent for it. */
export const forgetVideo = (agent: AgentConfig, id: string) => quietly(agent, `/interactions/${encodeURIComponent(id)}`, 'DELETE')
