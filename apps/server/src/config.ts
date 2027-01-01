import path from 'node:path'

/**
 * Server configuration, read from environment variables (see .env.example).
 */
export type AiProvider = 'anthropic' | 'ollama' | 'none'

export interface Config {
  port: number
  /** HTTPS port, served when there's a certificate (see tls.ts) */
  httpsPort: number
  sharePort: number
  shareUrl: string | null
  /** previews of projects, on an address of their own (previewServer.ts); used only with the terminal on */
  previewPort: number
  previewUrl: string | null
  /** your own certificate and key (PEM files); otherwise <data>/tls/server.crt from `https-setup` */
  tlsCert: string | null
  tlsKey: string | null
  host: string
  dataDir: string
  /** shared secret every device must present */
  token: string
  /** directory containing the built web app, served at / (optional) */
  webDir: string | null
  anthropicApiKey: string | null
  /** which AI backend handles each task */
  handwritingProvider: AiProvider
  imageProvider: AiProvider
  compileProvider: AiProvider
  ollamaUrl: string | null
  /** vision/OCR model used for handwriting and images */
  ollamaModel: string
  /** text model used to compile documents (defaults to ollamaModel) */
  ollamaTextModel: string
  /** replace the built-in handwriting prompt for Ollama OCR models */
  ollamaHandwritingPrompt: string | null
  ollamaTimeoutMs: number
  aiModel: string
  aiEffort: 'low' | 'medium' | 'high' | 'xhigh' | 'max'
  /** automatically recognise handwriting in drawings so it is searchable */
  autoHandwriting: boolean
  /** wait this long after the last stroke before recognising a drawing */
  handwritingDebounceMs: number
  /** automatically extract text from images (OCR + description) */
  autoImageText: boolean
  /** OpenAI-compatible speech-to-text endpoint, e.g. a local whisper server */
  transcribeUrl: string | null
  transcribeModel: string
  transcribeApiKey: string | null
  backupDir: string
  backupIntervalHours: number
  backupKeep: number
  /** compare this server's version with GitHub when asked (Settings, AI apps) */
  updateCheck: boolean
  /** optional: lets the update check read CI of a private GitHub repo (autoUpdate.ts) */
  githubToken: string | null
  /** a terminal on the server in the app (terminal.ts): off unless switched on here */
  terminal: boolean
  /** the user it logs in as, over SSH to this machine */
  terminalUser: string | null
  terminalHost: string
  terminalPort: number
  maxUploadBytes: number
  /** folders of files to search and open in the app, read where they are (fileLibrary.ts) */
  fileLibrary: string[]
  /** how many of their files are read at once */
  fileLibraryReaders: number
  /** the public demo (demo.ts): serves only the web app; everything else is refused and switched off */
  demo: boolean
}

const bool = (v: string | undefined, dflt: boolean) => (v === undefined || v === '' ? dflt : /^(1|true|yes|on)$/i.test(v))

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const dataDir = path.resolve(env.NODARO_DATA_DIR ?? './data')
  const token = env.NODARO_TOKEN ?? ''
  const anthropicApiKey = env.ANTHROPIC_API_KEY || null
  const ollamaUrl = env.NODARO_OLLAMA_URL || null
  const fallbackProvider: AiProvider = anthropicApiKey ? 'anthropic' : ollamaUrl ? 'ollama' : 'none'
  const provider = (v: string | undefined): AiProvider =>
    v === 'anthropic' || v === 'ollama' || v === 'none' ? v : ((env.NODARO_AI_PROVIDER as AiProvider) || fallbackProvider)
  const ollamaModel = env.NODARO_OLLAMA_MODEL ?? 'HSR-DeepThink/strike-ocr:latest'
  const handwritingProvider = provider(env.NODARO_HANDWRITING_PROVIDER)
  const imageProvider = provider(env.NODARO_IMAGE_PROVIDER)
  const aiOn = (p: AiProvider) => (p === 'anthropic' && Boolean(anthropicApiKey)) || (p === 'ollama' && Boolean(ollamaUrl))
  const config: Config = {
    port: Number(env.NODARO_PORT ?? env.PORT ?? 8787),
    httpsPort: Number(env.NODARO_HTTPS_PORT ?? 8443),
    /** the port that serves shared notes and folders, and nothing else (0: none) – see shareServer.ts */
    sharePort: Number(env.NODARO_SHARE_PORT ?? 8790),
    /** the address share links are given with (e.g. https://notes-sydney.example.com); else this server's, on the share port */
    shareUrl: env.NODARO_SHARE_URL ? env.NODARO_SHARE_URL.replace(/\/+$/, '') : null,
    /** the port previews of projects are on, and nothing else (0: none) – see previewServer.ts */
    previewPort: Number(env.NODARO_PREVIEW_PORT ?? 8791),
    /** the address previews are opened at (e.g. https://preview.example.com); else this server's, on the preview port */
    previewUrl: env.NODARO_PREVIEW_URL ? env.NODARO_PREVIEW_URL.replace(/\/+$/, '') : null,
    tlsCert: env.NODARO_TLS_CERT ? path.resolve(env.NODARO_TLS_CERT) : null,
    tlsKey: env.NODARO_TLS_KEY ? path.resolve(env.NODARO_TLS_KEY) : null,
    host: env.NODARO_HOST ?? '0.0.0.0',
    dataDir,
    token,
    webDir: env.NODARO_WEB_DIR ? path.resolve(env.NODARO_WEB_DIR) : null,
    anthropicApiKey,
    handwritingProvider,
    imageProvider,
    compileProvider: provider(env.NODARO_COMPILE_PROVIDER),
    ollamaUrl,
    ollamaModel,
    ollamaTextModel: env.NODARO_OLLAMA_TEXT_MODEL || ollamaModel,
    ollamaHandwritingPrompt: env.NODARO_OLLAMA_HANDWRITING_PROMPT || null,
    ollamaTimeoutMs: Number(env.NODARO_OLLAMA_TIMEOUT_MS ?? 300_000),
    aiModel: env.NODARO_AI_MODEL ?? 'claude-opus-5-5',
    aiEffort: (env.NODARO_AI_EFFORT as Config['aiEffort']) ?? 'medium',
    autoHandwriting: bool(env.NODARO_AUTO_HANDWRITING, aiOn(handwritingProvider)),
    handwritingDebounceMs: Number(env.NODARO_HANDWRITING_DEBOUNCE_MS ?? 90_000),
    autoImageText: bool(env.NODARO_AUTO_IMAGE_TEXT, aiOn(imageProvider)),
    transcribeUrl: env.NODARO_TRANSCRIBE_URL || null,
    transcribeModel: env.NODARO_TRANSCRIBE_MODEL ?? 'whisper-1',
    transcribeApiKey: env.NODARO_TRANSCRIBE_API_KEY || null,
    backupDir: path.resolve(env.NODARO_BACKUP_DIR || path.join(dataDir, 'backups')),
    backupIntervalHours: Number(env.NODARO_BACKUP_INTERVAL_HOURS ?? 24),
    backupKeep: Number(env.NODARO_BACKUP_KEEP ?? 14),
    updateCheck: bool(env.NODARO_UPDATE_CHECK, true),
    githubToken: env.NODARO_GITHUB_TOKEN || null,
    terminal: bool(env.NODARO_TERMINAL, false),
    terminalUser: env.NODARO_TERMINAL_USER || null,
    terminalHost: env.NODARO_TERMINAL_HOST || '127.0.0.1',
    terminalPort: Number(env.NODARO_TERMINAL_PORT ?? 22),
    maxUploadBytes: Number(env.NODARO_MAX_UPLOAD_MB ?? 200) * 1024 * 1024,
    fileLibrary: (env.NODARO_FILE_LIBRARY ?? '').split('|').map((s) => s.trim()).filter(Boolean),
    fileLibraryReaders: Math.min(16, Math.max(1, Math.floor(Number(env.NODARO_FILE_LIBRARY_READERS)) || 1)),
    demo: bool(env.NODARO_DEMO, false),
  }
  // the public demo: nothing that saves, runs or reaches out is switched on, whatever else the env says
  if (config.demo)
    Object.assign(config, {
      sharePort: 0,
      previewPort: 0,
      anthropicApiKey: null,
      ollamaUrl: null,
      transcribeUrl: null,
      handwritingProvider: 'none',
      imageProvider: 'none',
      compileProvider: 'none',
      autoHandwriting: false,
      autoImageText: false,
      terminal: false,
      maxUploadBytes: 0,
      fileLibrary: [],
    } satisfies Partial<Config>)
  return config
}
