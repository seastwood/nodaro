import { DEFAULT_DATA_DIRS, SERVICE_FILES } from './legacyNames'
import fs from 'node:fs'
import crypto from 'node:crypto'
import path from 'node:path'
import { loadConfig } from './config'
import { createApp } from './app'
import { runBackup } from './backup'
import { decryptPath } from './offsite'
import { defaultNames, loadTls, setupHttps, suggestedAddress } from './tls'
import { VERSION } from './http'
import { log } from './log'
import { tesseractAvailable } from './printReader'
import { setupTerminal } from './terminalSetup'
import { copyData } from './copyData'

const HELP = `Nodaro server ${VERSION}

Usage: nodaro-server [command]

Commands:
  serve       Run the sync server (default)
  backup      Write a backup now (and its offsite copy) and exit
  decrypt     Decrypt an encrypted offsite backup: decrypt <file or folder>
              (the passphrase from NODARO_BACKUP_PASSPHRASE)
  reindex     Rebuild the search index and exit
  copy-data <folder>
              Copy the whole server (database, attachments, settings,
              certificates) to a folder – another disk, a NAS – ready to
              run there: safe while the server runs; run again to top it up
  gen-token   Print a new random access token
  https-setup Make a certificate so devices can use https:// (also on a
              WireGuard / private address): https-setup [address or name …]
              (by default every address of this machine)
  terminal-setup <user>
              Switch on the terminal and the workspace in the app,
              logging in as <user>; asks for its password. Offers to
              make the user, install the SSH server, tmux, git, gh and
              Claude Code, and restart Nodaro. Run with sudo.

Configuration is read from environment variables; see .env.example.
`

async function main() {
  const cmd = process.argv[2] ?? 'serve'
  if (cmd === '--help' || cmd === '-h' || cmd === 'help') return void console.log(HELP)
  if (cmd === 'gen-token') return void console.log(crypto.randomBytes(24).toString('base64url'))

  if (cmd === 'decrypt') {
    const target = process.argv[3]
    const pass = process.env.NODARO_BACKUP_PASSPHRASE
    if (!target || !pass) {
      console.error('Usage: NODARO_BACKUP_PASSPHRASE=… nodaro-server decrypt <file.enc or folder>')
      process.exit(1)
    }
    return void console.log(`${decryptPath(target, pass)} file(s) decrypted`)
  }

  if (cmd === 'terminal-setup') {
    const user = process.argv[3]
    if (!user) throw new Error('Usage: sudo nodaro-server terminal-setup <user>   (the user the terminal logs in as)')
    const config = loadConfig({ ...process.env, NODARO_DATA_DIR: process.env.NODARO_DATA_DIR || serviceDataDir() })
    return setupTerminal({ dataDir: config.dataDir, user, password: process.env.NODARO_TERMINAL_PASSWORD, host: config.terminalHost, port: config.terminalPort, httpsPort: config.httpsPort, https: !!loadTls(config) })
  }

  if (cmd === 'https-setup') {
    // the server's own data folder, so the certificate lands where the server looks (no variable to type)
    const config = loadConfig({ ...process.env, NODARO_DATA_DIR: process.env.NODARO_DATA_DIR || serviceDataDir() })
    const r = setupHttps(config, process.argv.length > 3 ? process.argv.slice(3) : defaultNames())
    const ip = suggestedAddress(r.names)
    console.log(`Certificate made for: ${r.names.join(', ')} (valid 825 days)
Saved in ${path.dirname(r.cert)}
${r.newCa ? 'A new private certificate authority was made' : 'Signed by your existing private certificate authority'}: ${r.ca}

Next:
1. Restart the server (sudo systemctl restart nodaro). It serves https on port ${config.httpsPort}.
2. On each device, install the authority once – open http://${ip}:${config.port}/ca.crt
   iPhone / iPad: Allow → Settings › General › VPN & Device Management ›
   Nodaro private CA › Install, then Settings › General › About ›
   Certificate Trust Settings › turn on “Nodaro private CA”.
   Mac: open it in Keychain Access, double-click it › Trust › Always Trust.
3. In Nodaro › Settings, change the server address to https://${ip}:${config.httpsPort}
${r.newCa ? '' : '\nDevices that already trust the authority need nothing new.'}`)
    return
  }

  if (cmd === 'copy-data') {
    const target = process.argv[3]
    if (!target) throw new Error('Usage: nodaro-server copy-data <folder>   (e.g. /mnt/nas/nodaro-data)')
    const config = loadConfig({ ...process.env, NODARO_DATA_DIR: process.env.NODARO_DATA_DIR || serviceDataDir() })
    const r = await copyData(config.dataDir, target, { backupDir: config.backupDir })
    console.log(`Copied ${config.dataDir} → ${r.dir}: ${r.files} file(s), ${(r.bytes / 1e6).toFixed(1)} MB${r.skipped ? ` (${r.skipped} already there)` : ''}.
To run from it: set NODARO_DATA_DIR=${r.dir} (or copy it to the new machine's data folder) and start the server.`)
    return
  }

  const config = loadConfig()
  const app = createApp(config, { backups: cmd === 'serve', guides: cmd === 'serve' })

  if (cmd === 'backup') {
    const dir = await runBackup(config, app.store, app.sync, { waitOffsite: true })
    console.log(dir)
    return app.close()
  }
  if (cmd === 'reindex') {
    app.sync.reindexAll()
    console.log('search index rebuilt')
    return app.close()
  }
  if (cmd !== 'serve') {
    console.error(HELP)
    process.exit(1)
  }

  if (app.secure) {
    app.secure.listen(config.httpsPort, config.host, () => log.info(`HTTPS on https://${config.host}:${config.httpsPort} (certificate: ${loadTls(config)?.file})`))
    app.secure.on('error', (err) => log.error(`HTTPS couldn't start on port ${config.httpsPort}: ${err.message}`))
  }
  // shared notes and folders – and nothing else – on a port of their own (the one to open up for the people you share with)
  if (config.sharePort) {
    app.shareServer.listen(config.sharePort, config.host, () => log.info(`share links on http://${config.host}:${config.sharePort} (shared notes and folders only)`))
    app.shareServer.on('error', (err) => log.error(`The share port ${config.sharePort} couldn't start: ${err.message} (set NODARO_SHARE_PORT to another port, or 0 for none)`))
  }
  // previews of projects run in the workspace, on a port of their own (only where there's a workspace)
  if (config.previewPort && config.terminal) {
    app.previewServer.listen(config.previewPort, config.host, () => log.info(`previews on port ${config.previewPort} (projects run in the workspace)`))
    app.previewServer.on('error', (err) => log.error(`The preview port ${config.previewPort} couldn't start: ${err.message} (set NODARO_PREVIEW_PORT to another port, or 0 for none)`))
  }
  app.server.listen(config.port, config.host, () => {
    log.info(`Nodaro server ${VERSION} listening on http://${config.host}:${config.port}`)
    log.info(`data: ${config.dataDir}  backups: ${config.backupDir}`)
    log.info(
      `AI agents: ${app.ai.enabled ? app.ai.describe() : 'none yet – add them in the app under Settings › AI agents'}`,
    )
    void tesseractAvailable().then((ok) =>
      log.info(ok ? 'Tesseract found: photos of printed pages from a browser are read with it' : 'Tesseract not found – photos of printed pages from a browser are read by the AI (sudo apt install tesseract-ocr to read them exactly)'),
    )
  })

  let hurry: (() => void) | null = null
  const shutdown = async () => {
    // asked twice (Ctrl+C again): don't wait for runs
    if (hurry) return hurry()
    const hurried = new Promise<void>((r) => (hurry = r))
    log.info('shutting down')
    // (systemd waits 90 seconds before it kills)
    await Promise.race([app.settle(45_000), hurried])
    await app.close()
    process.exit(0)
  }
  process.on('SIGINT', shutdown)
  process.on('SIGTERM', shutdown)
}

/** NODARO_DATA_DIR as the installed service sets it (systemd unit or env file), else /var/lib/nodaro (or the old /var/lib/reconnotes) when it exists. */
function serviceDataDir(): string | undefined {
  for (const f of SERVICE_FILES) {
    try {
      const m = /^\s*(?:Environment=)?["']?(?:NODARO|RECON)_DATA_DIR=([^\s"']+)/m.exec(fs.readFileSync(f, 'utf8'))
      if (m) return m[1]
    } catch {
      /* not installed that way */
    }
  }
  return DEFAULT_DATA_DIRS.find((d) => fs.existsSync(d))
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err)
  process.exit(1)
})
