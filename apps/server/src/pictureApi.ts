import { DEFAULT_URLS, checkSpendLimit, fetchWithHints, recordSpend, trimSlash, type AgentConfig } from './agents'
import { hostOf } from './gpu'
import { isComplete, pictureMime } from './inlineImages'
import { jobSignal, timeoutSignal } from './jobs'
import { isPrivateHost } from './netGuard'

/**
 * Making pictures
 * ===============
 *
 * One function for every service: a description (and pictures to go by) in, a
 * picture out. It knows nothing of notes or jobs' results; pictures.ts puts
 * what it makes in a note.
 *
 * - Google Gemini ("Nano Banana"): the Interactions API, POST /interactions.
 * - OpenAI's image models, and servers that speak the same API:
 *   POST /images/generations, or /images/edits when there are pictures to go by.
 *
 * Every picture's price is added to its agent's spending this month, and an
 * agent that has reached its limit isn't asked.
 */

export type Shape = 'square' | 'landscape' | 'portrait' | 'wide'
/** each shape as Gemini (a ratio) and OpenAI (pixels: multiples of 16) take it */
const SHAPES: Record<Shape, { ratio: string; size: string }> = {
  square: { ratio: '1:1', size: '1024x1024' },
  landscape: { ratio: '3:2', size: '1536x1024' },
  portrait: { ratio: '2:3', size: '1024x1536' },
  wide: { ratio: '16:9', size: '1536x864' },
}
export const shapeOf = (v: unknown): Shape => (typeof v === 'string' && Object.hasOwn(SHAPES, v) ? (v as Shape) : 'square')

export interface PictureRequest {
  prompt: string
  shape: Shape
  /** pictures to change or go by */
  refs: { data: Buffer; mime: string }[]
}
export interface MadePicture {
  data: Buffer
  mime: string
  /** what it cost, about (US$) */
  usd: number
}

// --- prices -----------------------------------------------------------------

/** US$ per million tokens, and what one picture comes to when a reply doesn't say how many it took. */
interface Price {
  textIn: number
  imageIn: number
  imageOut: number
  textOut: number
  each: number
}
const price = (textIn: number, imageIn: number, imageOut: number, textOut: number, each: number): Price => ({ textIn, imageIn, imageOut, textOut, each })
/** The services' own prices, December 2026 (standard tier). */
const PRICES: [RegExp, Price][] = [
  [/^gemini-nano-banana-(3|2\.1)$/, price(1.5, 1.5, 30, 7.5, 0.034)],
  [/^gemini-3\.1-flash-lite-image$/, price(0.25, 0.25, 30, 1.5, 0.034)],
  [/^gemini-3\.1-flash-image$/, price(0.5, 0.5, 60, 3, 0.067)],
  [/^gemini-3-pro-image$/, price(2, 2, 120, 12, 0.134)],
  [/^gemini-2\.5-flash-image$/, price(0.3, 0.3, 30, 2.5, 0.039)],
  [/^gpt-image-2(\.[56]-(flare|sunburst))?(-\d{4}-\d\d-\d\d)?$/, price(5, 8, 30, 30, 0.05)],
]
/** A model not in the list counts as dearer than any that is: a limit then stops too soon, never too late. */
const UNKNOWN = price(5, 10, 150, 30, 0.3)
const FREE = price(0, 0, 0, 0, 0)

/** names of models only ever served by a paid service */
const PAID = /gpt|openai|dall-?e|gemini|google|nano-banana|imagen/i

async function priceFor(agent: AgentConfig): Promise<Price> {
  // (a proxy may put the service in front: "openai/gpt-image-2.6-flare")
  const model = agent.model.split('/').pop()!
  const known = PRICES.find(([re]) => re.test(model))
  if (known) return known[1]
  // your own image server (on your network, and not a paid service's model through a proxy there) costs nothing
  if (agent.kind === 'openai' && !PAID.test(agent.model) && (await isPrivateHost(new URL(agent.baseUrl).hostname))) return FREE
  return UNKNOWN
}
/** About what one picture costs with this agent (US$), to say before it's made. */
export const priceOfOne = async (agent: AgentConfig) => (await priceFor(agent)).each

interface Tokens {
  textIn: number
  imageIn: number
  imageOut: number
  textOut: number
}
const cost = (p: Price, t: Tokens | null) => (t && t.imageOut ? (t.textIn * p.textIn + t.imageIn * p.imageIn + t.imageOut * p.imageOut + t.textOut * p.textOut) / 1e6 : p.each)

/** Google's Interactions API, as it was then */
export const API_REVISION = '2026-05-20'

// --- the services -----------------------------------------------------------

/** The service said no, or gave no picture (or video: videoApi.ts): `said` is its own words. */
export class MakeError extends Error {
  constructor(
    message: string,
    /** the service's answer (HTTP), when it was one */
    readonly status?: number,
  ) {
    super(message)
  }
}

/** what a service's reply came to: a picture (base64) or why not, and the tokens it says it took */
interface Reply {
  picture: string | null
  why: string
  tokens: Tokens | null
}

export const words = (s: unknown) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, 300)
/** never got there, so nothing to pay: refused, no such host, no connection (explainNetworkError in agents.ts) */
export const NEVER_SENT = /^(connection refused|can't find the host|can't reach|connection to .* timed out|TLS\/certificate problem)/
const REFUSED = /safety|prohibited|blocklist|spii|recitation|content_blocked|moderation/i
export const refusal = (who: string, code: string, message: string, what = 'picture') => (REFUSED.test(code) ? `${who} won’t make this ${what} (its content rules). Try describing it differently.` : message || code || '')

/** An error answer (4xx, 5xx) in words: what the service says is wrong. */
export async function failure(who: string, res: Response, what = 'picture'): Promise<MakeError> {
  const text = await res.text()
  let code = ''
  let message = words(text)
  try {
    const e = (JSON.parse(text) as { error?: { code?: unknown; type?: unknown; message?: unknown } | string }).error
    if (typeof e === 'string') message = words(e)
    else if (e) {
      code = String(e.code ?? e.type ?? '')
      message = words(e.message)
    }
  } catch {
    /* not JSON */
  }
  if (REFUSED.test(code)) return new MakeError(refusal(who, code, message, what), res.status)
  if (res.status === 401 || /api key not valid|incorrect api key/i.test(message)) return new MakeError(`${who} rejected the API key`, res.status)
  if (res.status === 429) return new MakeError(`${who} is refusing more requests for now (no billing on the key’s account, or too many at once)${message ? `: ${message}` : ''}`, res.status)
  return new MakeError(`${who} answered ${res.status}${message ? `: ${message}` : ''}`, res.status)
}

export interface Interaction {
  id?: string
  status?: string
  steps?: { type?: string; content?: { type?: string; text?: string; data?: string; uri?: string }[] }[]
  errors?: { code?: string; message?: string }[]
  usage?: {
    total_input_tokens?: number
    input_tokens_by_modality?: { modality?: string; tokens?: number }[]
    total_output_tokens?: number
    output_tokens_by_modality?: { modality?: string; tokens?: number }[]
    total_thought_tokens?: number
  }
}

async function askGemini(agent: AgentConfig, r: PictureRequest, signal: AbortSignal): Promise<Reply> {
  const res = await fetchWithHints(trimSlash(agent.baseUrl || DEFAULT_URLS.gemini) + '/interactions', {
    method: 'POST',
    signal,
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': agent.apiKey, 'Api-Revision': API_REVISION },
    body: JSON.stringify({
      model: agent.model,
      input: [{ type: 'text', text: r.prompt }, ...r.refs.map((p) => ({ type: 'image', mime_type: p.mime, data: p.data.toString('base64') }))],
      response_format: { type: 'image', mime_type: 'image/jpeg', aspect_ratio: SHAPES[r.shape].ratio, image_size: '1K' },
      // Google keeps what's sent for up to 55 days unless told not to
      store: false,
    }),
  })
  if (!res.ok) throw await failure('Google', res)
  const body = (await res.json()) as Interaction
  const content = (body.steps ?? []).filter((s) => s.type === 'model_output').flatMap((s) => s.content ?? [])
  // (it may draw drafts first: the last one is the picture)
  const picture = content.filter((c) => c.type === 'image' && c.data).pop()?.data ?? null
  const u = body.usage
  const of = (list: { modality?: string; tokens?: number }[] | undefined, m: string) => (list ?? []).filter((x) => x.modality === m).reduce((n, x) => n + (x.tokens ?? 0), 0)
  const imageIn = of(u?.input_tokens_by_modality, 'image')
  const textOut = of(u?.output_tokens_by_modality, 'text')
  const e = body.errors?.[0]
  return {
    picture,
    why: refusal('Google', e?.code ?? '', words(e?.message)) || words(content.find((c) => c.type === 'text')?.text) || (body.status && body.status !== 'completed' ? `it ended as “${body.status}”` : ''),
    tokens: u ? { imageIn, textIn: Math.max(0, (u.total_input_tokens ?? 0) - imageIn), textOut: textOut + (u.total_thought_tokens ?? 0), imageOut: Math.max(0, (u.total_output_tokens ?? 0) - textOut) } : null,
  }
}

async function askOpenAi(agent: AgentConfig, r: PictureRequest, signal: AbortSignal): Promise<Reply> {
  // OpenAI's own models take a quality and a file type; other servers may not know them
  const own = /^gpt-image/i.test(agent.model)
  const fields: Record<string, string> = {
    model: agent.model,
    prompt: r.prompt,
    size: SHAPES[r.shape].size,
    ...(own ? { quality: 'medium', output_format: 'jpeg', output_compression: '90' } : { response_format: 'b64_json' }),
  }
  const auth: Record<string, string> = agent.apiKey ? { Authorization: `Bearer ${agent.apiKey}` } : {}
  let init: RequestInit
  if (r.refs.length) {
    const form = new FormData()
    for (const [k, v] of Object.entries(fields)) form.append(k, v)
    r.refs.forEach((p, i) => form.append('image[]', new Blob([new Uint8Array(p.data)], { type: p.mime }), `picture-${i + 1}.${p.mime.split('/')[1]}`))
    init = { headers: auth, body: form }
  } else {
    const { output_compression, ...rest } = fields
    init = { headers: { ...auth, 'Content-Type': 'application/json' }, body: JSON.stringify({ ...rest, ...(output_compression ? { output_compression: Number(output_compression) } : {}) }) }
  }
  const who = /(^|\.)openai\.com$/i.test(new URL(agent.baseUrl).hostname) ? 'OpenAI' : agent.name
  const res = await fetchWithHints(`${trimSlash(agent.baseUrl)}/images/${r.refs.length ? 'edits' : 'generations'}`, { method: 'POST', signal, ...init })
  if (!res.ok) throw await failure(who, res)
  const body = (await res.json()) as { data?: { b64_json?: string }[]; usage?: { input_tokens?: number; input_tokens_details?: { image_tokens?: number }; output_tokens?: number; output_tokens_details?: { text_tokens?: number } } }
  const u = body.usage
  const imageIn = u?.input_tokens_details?.image_tokens ?? 0
  const textOut = u?.output_tokens_details?.text_tokens ?? 0
  return {
    picture: body.data?.[0]?.b64_json ?? null,
    why: '',
    tokens: u ? { imageIn, textIn: Math.max(0, (u.input_tokens ?? 0) - imageIn), textOut, imageOut: Math.max(0, (u.output_tokens ?? 0) - textOut) } : null,
  }
}

/** Make one picture with this agent; what it cost is added to the agent's spending. */
export async function makePicture(agent: AgentConfig, r: PictureRequest): Promise<MadePicture> {
  if (!agent.model) throw new MakeError('no model chosen')
  if (agent.kind === 'gemini' && !agent.apiKey) throw new MakeError('no API key')
  checkSpendLimit(agent)
  const p = await priceFor(agent)
  const signal = timeoutSignal(agent.timeoutSec * 1000)
  let reply: Reply
  try {
    reply = await (agent.kind === 'gemini' ? askGemini : askOpenAi)(agent, r, signal)
  } catch (e) {
    // given up on (cancelled, too slow) or cut off while the service worked on it: it's most likely charged all the same
    if (signal.aborted || !(e instanceof MakeError || NEVER_SENT.test((e as Error).message))) recordSpend(agent.id, p.each)
    if (jobSignal()?.aborted) throw jobSignal()!.reason
    throw e
  }
  const usd = reply.picture || reply.tokens?.imageOut ? cost(p, reply.tokens) : 0
  recordSpend(agent.id, usd)
  if (!reply.picture) throw new MakeError(reply.why || 'it answered without a picture')
  const data = Buffer.from(reply.picture, 'base64')
  const mime = pictureMime(data)
  if (!mime || !isComplete(mime, data)) throw new MakeError('it sent a picture that can’t be read')
  return { data, mime, usd }
}

/** Who a description goes to, in a word people know: "Google", "OpenAI", or the server's address. */
export const sentTo = (a: AgentConfig) => (a.kind === 'gemini' ? 'Google' : /(^|\.)openai\.com$/i.test(new URL(a.baseUrl).hostname) ? 'OpenAI' : hostOf(a.baseUrl))
