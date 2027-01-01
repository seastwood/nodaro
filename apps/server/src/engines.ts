import { trimSlash, lmStudioModels, maker, EMBED_MODEL, SPEECH_MODEL, type AgentConfig, type ServerModel } from './agents'
import type { Engine, RunUsage } from './automations'

/**
 * Other providers for automations
 * ===============================
 *
 * Claude Code can work on any server that speaks Anthropic's Messages API (`/v1/messages`): Ollama, and also
 * OpenRouter, DeepSeek, LM Studio (0.4.1 or newer) and vLLM. Those four are "OpenAI-compatible" agents in Settings › AI
 * agents. Not every such server has that API, and not every model there can call tools, so a model is tried once
 * (one small request with a tool) before an automation may use it.
 */

/** Claude Code's instructions and tools alone are some 20k tokens: with less room than this it can't work. */
export const MIN_CONTEXT = 32_000
const CHECK_MS = 120_000
/** a server's list is read again after this (a model can be loaded again with less room) */
const FACTS_FOR = 5 * 60_000

const hostOf = (url: string) => {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^\[|\]$/g, '')
  } catch {
    return ''
  }
}
/** An address that means "this computer". */
export const isLoopback = (url: string) => /^(localhost|127(\.\d+){3}|::1|0\.0\.0\.0)$/.test(hostOf(url))
/** Somebody else's server on the internet: what's sent there leaves your network, and usually costs money. */
export function isPublic(url: string): boolean {
  const h = hostOf(url)
  if (!h || isLoopback(url)) return false
  if (h.includes(':')) return !/^f[cde]/.test(h)
  if (/^\d+(\.\d+){3}$/.test(h)) return !/^(10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/.test(h)
  return h.includes('.') && !/\.(local|lan|home|internal|localdomain|home\.arpa|ts\.net)$/.test(h)
}
export const isOpenRouter = (url: string) => /(^|\.)openrouter\.ai$/.test(hostOf(url))

const isDeepSeek = (url: string) => hostOf(url) === 'api.deepseek.com'

/** The address without /v1 (Claude Code adds it), as the terminal's user reaches it: a Docker-only name means this machine. */
const apiRoot = (url: string) => {
  const root = trimSlash(url).replace(/\/v1$/, '')
  // (DeepSeek has Claude Code's API beside its OpenAI one, at an address of its own)
  return isDeepSeek(root) ? `${new URL(root).origin}/anthropic` : root
}
const outsideDocker = (url: string) => url.replace(/\/\/(host\.docker\.internal|gateway\.docker\.internal)(?=[:/]|$)/, '//127.0.0.1')

/** Your AI agents an automation can run on: Ollama's, OpenAI-compatible ones that write text (OpenAI and Google themselves don't have Claude Code's API), and Claude API keys. */
export function enginesOf(agents: AgentConfig[]): Engine[] {
  return agents
    .filter((a) => a.enabled && a.model)
    .filter((a) => a.kind === 'ollama' || (a.kind === 'anthropic' && a.apiKey) || (a.kind === 'openai' && !maker(a) && !SPEECH_MODEL.test(a.model) && !EMBED_MODEL.test(a.model) && !/(^|\.)(openai|googleapis)\.com$/.test(hostOf(a.baseUrl))))
    .map((a) => {
      const apiUrl = apiRoot(a.baseUrl)
      const e: Engine = { id: a.id, name: a.name, model: a.model, apiUrl, baseUrl: outsideDocker(apiUrl) }
      if (a.kind === 'anthropic') return { ...e, kind: 'anthropic', key: a.apiKey, paid: true, limitUsd: a.monthlyLimitUsd ?? 0 }
      return a.kind === 'ollama' ? e : { ...e, kind: 'openai', key: a.apiKey, paid: isPublic(a.baseUrl) }
    })
}

export interface EngineCheck {
  ok: boolean
  message: string
  context?: number
}

/** What an engine's server says about its models, and whether one can do an automation's work. */
export class EngineChecks {
  private lists = new Map<string, { at: number; models: Map<string, ServerModel> }>()
  /** models that passed: not asked again (a request can cost money) until the server's address or key changes */
  private passed = new Set<string>()
  constructor(private f: typeof fetch = fetch) {}

  private id = (e: Engine, model: string) => JSON.stringify([e.apiUrl, e.key ?? '', model])
  private headers = (e: Engine): Record<string, string> => (e.key ? { Authorization: `Bearer ${e.key}` } : {})

  /** The server's list of models (kept a few minutes); empty when it can't be read. */
  private async models(e: Engine): Promise<Map<string, ServerModel>> {
    const k = this.id(e, '')
    const have = this.lists.get(k)
    if (have && Date.now() - have.at < FACTS_FOR) return have.models
    try {
      const api = e.apiUrl ?? e.baseUrl
      const r = await this.f(isDeepSeek(api) ? `${new URL(api).origin}/models` : `${api}/v1/models`, { headers: this.headers(e), signal: AbortSignal.timeout(10_000) })
      if (!r.ok) return new Map()
      const body = (await r.json()) as { data?: ServerModel[] }
      const models = new Map((body.data ?? []).map((m) => [m.id, m]))
      this.lists.set(k, { at: Date.now(), models })
      return models
    } catch {
      return new Map()
    }
  }

  /** How many tokens fit in a model, where its server says. */
  async context(e: Engine, model: string): Promise<number | null> {
    const m = (await this.models(e)).get(model)
    const n = Number(m?.context_length ?? m?.max_model_len ?? m?.context_window ?? 0)
    if (n > 0) return n
    // (one that isn't loaded yet says only what it could have, not what it will)
    const lm = isOpenRouter(e.baseUrl) ? undefined : (await lmStudioModels(e.apiUrl ?? e.baseUrl, e.key, this.f)).get(model)
    return lm?.loaded && lm.context ? lm.context : null
  }

  /** What a run cost, by OpenRouter's prices. Null: not known (Claude Code's own figure is for Claude's prices). */
  async cost(e: Engine, model: string, u: Pick<RunUsage, 'input' | 'output' | 'cacheRead' | 'cacheWrite'>): Promise<number | null> {
    if (!isOpenRouter(e.baseUrl)) return null
    const p = (await this.models(e)).get(model)?.pricing
    const price = (v: unknown) => (v === undefined || v === null || v === '' ? NaN : Number(v))
    const [input, output] = [price(p?.prompt), price(p?.completion)]
    if (!(input >= 0 && output >= 0)) return null
    // (no price of its own for the cache: as other input)
    const or = (v: number) => (v >= 0 ? v : input)
    return u.input * input + u.output * output + u.cacheRead * or(price(p?.input_cache_read)) + u.cacheWrite * or(price(p?.input_cache_write))
  }

  /** Can Claude Code work on this model? One small request with a tool, as Claude Code would send it. */
  async check(e: Engine, model: string): Promise<EngineCheck> {
    const k = this.id(e, model)
    const no = (message: string): EngineCheck => ({ ok: false, message })
    const listed = (await this.models(e)).get(model)
    if (Array.isArray(listed?.supported_parameters) && !listed.supported_parameters.includes('tools')) return no(`${model} can’t call tools, so it can’t work on to-dos.`)
    if (listed?.owned_by === 'vllm' && model.includes('/')) return no(`Claude Code can’t use a vLLM model with “/” in its name: start vLLM with --served-model-name and a short name.`)
    const cramped = (n: number | null) => (n !== null && n < MIN_CONTEXT ? no(`${model} has room for ${Math.round(n / 1000)}k tokens, and Claude Code needs at least ${MIN_CONTEXT / 1000}k. Give it more on its server.`) : null)
    let context = await this.context(e, model)
    const tight = cramped(context)
    if (tight) return tight
    const fine = (): EngineCheck => ({ ok: true, message: 'It calls tools.', ...(context ? { context } : {}) })
    if (this.passed.has(k)) return fine()
    let r: Response
    let text: string
    try {
      r = await this.f(`${e.apiUrl ?? e.baseUrl}/v1/messages`, {
        method: 'POST',
        headers: { ...this.headers(e), 'Content-Type': 'application/json', 'anthropic-version': '2023-06-01' },
        // (room to think first, for models that do)
        body: JSON.stringify({
          model,
          max_tokens: 2048,
          messages: [{ role: 'user', content: 'Call the tool report_ready now, with ready set to true. Say nothing else.' }],
          tools: [{ name: 'report_ready', description: 'Reports that you are ready.', input_schema: { type: 'object', properties: { ready: { type: 'boolean' } }, required: ['ready'] } }],
        }),
        signal: AbortSignal.timeout(CHECK_MS),
      })
      text = await r.text()
    } catch (err) {
      return no((err as Error).name === 'TimeoutError' ? `${e.name} didn’t answer within ${CHECK_MS / 60_000} minutes.` : `${e.name} can’t be reached: is it running?`)
    }
    let body: { content?: unknown; error?: { message?: unknown } | string } | null = null
    try {
      body = JSON.parse(text)
    } catch {
      /* a web page, say */
    }
    const said = String((typeof body?.error === 'object' ? body.error?.message : body?.error) ?? '').replace(/\s+/g, ' ').slice(0, 200)
    if (r.status === 401 || r.status === 403) return no(`${e.name} refused the API key${said ? `: ${said}` : ''}. Check it in Settings › AI agents.`)
    if (r.status === 402) return no(`${e.name} needs credit first${said ? `: ${said}` : ''}.`)
    if ((r.status === 404 || r.status === 405) && !said) return no(`${e.name} doesn’t offer the API Claude Code uses (/v1/messages). LM Studio has it from 0.4.1, vLLM in recent versions.`)
    if (!r.ok) return no(`${e.name} answered ${r.status}${said ? `: ${said}` : ''}.${/tool.?choice|tool-call-parser/i.test(said) ? ' On vLLM, switch on --enable-auto-tool-choice with the right --tool-call-parser.' : ''}`)
    if (!Array.isArray(body?.content)) return no(`${e.name} doesn’t offer the API Claude Code uses (/v1/messages). LM Studio has it from 0.4.1, vLLM in recent versions.`)
    if (!body.content.some((c: { type?: unknown } | null) => c?.type === 'tool_use')) return no(`${model} answered in words when it was asked to call a tool, so it can’t work on to-dos. Choose another model.`)
    // (LM Studio loaded it just now, and says only then how much fits)
    context ??= await this.context(e, model)
    const small = cramped(context)
    if (small) return small
    this.passed.add(k)
    return fine()
  }
}

/** A run's closing "✗ …" line says its provider wants money first (OpenRouter's 402, or a key at its own limit). */
export function outOfCredit(output: string): boolean {
  const closing = [...output.matchAll(/^([✓✗]) (.*)$/gm)].at(-1)
  return closing?.[1] === '✗' && /API Error: 402\b|\bcredit balance is too low\b|\binsufficient credits?\b|requires more credits|key (?:total |daily |weekly |monthly )?limit exceeded/i.test(closing[2])
}
