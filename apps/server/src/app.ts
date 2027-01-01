import type http from 'node:http'
import { usePromptStore } from './prompts'
import type https from 'node:https'
import type { Config } from './config'
import { Store } from './store'
import { SyncEngine } from './sync'
import { Ai } from './ai'
import { AgentRegistry } from './agents'
import { createHttpServer } from './http'
import { createShareServer } from './shareServer'
import { createPreviewServer } from './previewServer'
import { loadTls } from './tls'
import type net from 'node:net'
import { resumePendingAttachments } from './attachments'
import { scheduleBackups } from './backup'
import { startDigestSchedule } from './digest'
import { startPaperSchedule } from './newspaper'
import { GUIDES_FOLDER, seedSetupGuides } from './setupGuides'
import { log } from './log'
import { binOldPlans } from './aiPlans'
import { binOldResults } from './aiTaskWrite'
import { refreshTags } from './refreshTags'
import { markBooks } from './markBooks'
import { Devices } from './devices'
import { Jobs } from './jobs'
import { JOB_KINDS, registerJobHandlers } from './jobHandlers'
import { YourAi } from './yourAi'
import { TodoSorter } from './sortTodos'
import { FileLibrary } from './fileLibrary'
import { Notifier } from './notify'
import { MeaningIndex } from './semantic'
import { Samples } from './bench'
import { Apns } from './apns'
import { useSavedTimeZone } from './timeZone'

export interface App {
  config: Config
  store: Store
  sync: SyncEngine
  ai: Ai
  devices: Devices
  jobs: Jobs
  server: http.Server
  /** HTTPS, when there's a certificate */
  secure: https.Server | null
  /** the share port's server: shared notes and folders only (shareServer.ts) */
  shareServer: http.Server
  /** the preview port's server: projects run in the Workspace, and nothing else (previewServer.ts) */
  previewServer: net.Server
  /** before close: let Automation runs that are starting or wrapping up get through it, for at most this long */
  settle(ms: number): Promise<void>
  close(): Promise<void>
}

export function createApp(config: Config, opts: { backups?: boolean; guides?: boolean } = {}): App {
  if (!config.token || config.token.length < 16) {
    throw new Error('NODARO_TOKEN must be set to a secret of at least 16 characters (try: nodaro-server gen-token)')
  }
  const store = new Store(config.dataDir)
  useSavedTimeZone(store)
  const ai = new Ai(new AgentRegistry(store, config), config, store)
  // the prompts you changed (Settings › Prompts)
  usePromptStore(store)
  const devices = new Devices(store, config.token)
  const sync = new SyncEngine(config, store, ai, devices)
  const jobs = new Jobs(store)
  sync.jobs = jobs
  sync.meaning = new MeaningIndex(store, ai.agents)
  const samples = new Samples(store)
  registerJobHandlers(config, store, sync, ai, jobs, samples)
  const notifier = new Notifier(store, new Apns(store))
  jobs.onFinish = (job) => notifier.jobFinished(job, JOB_KINDS[job.kind] ?? 'Job')
  // your AI takes the to-dos marked for it, and work from AI apps
  const yourAi = new YourAi(store, sync, ai, jobs, notifier)
  // a big folder of files, searched and opened where it is
  const library = new FileLibrary(config.dataDir, config.fileLibrary, store, config.fileLibraryReaders)
  const { server, secure, closeSockets, shares, previews, settle } = createHttpServer(config, store, sync, ai, devices, jobs, notifier, samples, yourAi, library)
  const shareServer = createShareServer({ store, sync, shares })
  const previewServer = createPreviewServer(previews, loadTls(config))
  sync.markEncrypted()
  jobs.start()
  resumePendingAttachments(config, store, ai, sync)
  sync.embedMissing()
  sync.overviewMissing()
  // result notes from before day binders: into them, once
  void binOldResults({ store, sync }).catch((err) => log.warn(`old AI results not put in binders: ${(err as Error).message}`))
  void binOldPlans({ store, sync }).catch((err) => log.warn(`old AI plans not put in binders: ${(err as Error).message}`))
  // tags saved by an older rule (colour codes, tags in code): worked out again, once
  void refreshTags(store, sync).catch((err) => log.warn(`saved tags not refreshed: ${(err as Error).message}`))
  // books imported before notes said they're one: marked, once
  void markBooks(store, sync).catch((err) => log.warn(`books not marked: ${(err as Error).message}`))
  // the notes that keep their AI to-dos sorted
  const sorter = new TodoSorter(sync)
  // (only the running server reads it, not a command like backup)
  if (opts.backups !== false) library.start()
  const stopBackups = opts.backups === false ? () => {} : scheduleBackups(config, store, sync)
  const stopDigest = startDigestSchedule(store, jobs)
  const stopPaper = startPaperSchedule(store, jobs)
  // the setup guides, as notes in a "Nodaro Setup" folder (each added once)
  if (opts.guides)
    void seedSetupGuides(config, store, ai, sync)
      .then((ids) => ids.length && log.info(`added ${ids.length} setup guide${ids.length === 1 ? '' : 's'} to the “${GUIDES_FOLDER}” folder`))
      .catch((err) => log.warn(`setup guides not added: ${(err as Error).message}`))
  return {
    config,
    store,
    sync,
    ai,
    devices,
    jobs,
    server,
    secure,
    shareServer,
    previewServer,
    settle: (ms) => {
      // what was typed last is saved first, in case the wait is cut off
      sync.hocuspocus.flushPendingStores()
      return settle(ms)
    },
    async close() {
      stopBackups()
      stopDigest()
      stopPaper()
      sorter.stop()
      await library.stop()
      await sync.destroy()
      const closed = new Promise<void>((resolve) => server.close(() => resolve()))
      secure?.close()
      shareServer.close()
      shareServer.closeAllConnections()
      previewServer.close()
      closeSockets()
      await closed
      store.close()
    },
  }
}
