import { Capacitor, registerPlugin } from '@capacitor/core'
import { settings } from './settings'
import { showToast } from './toast'

/**
 * Moving the iPhone / iPad app to HTTPS by itself
 * ===============================================
 *
 * Notes sync over plain http://…:8787, but the workspace (terminal, projects)
 * only opens over HTTPS, whose certificate comes from the server's own private
 * authority (/ca.crt). Installing that as a profile and switching on full
 * trust for it in iOS Settings is fiddly, so the app does it itself:
 *
 * 1. /api/health says which port serves HTTPS and whether its certificate is
 *    from the private CA;
 * 2. the app fetches /ca.crt and hands it to the native ServerTrust plugin
 *    (SceneDelegate.swift), which trusts it for this one host, in this app only;
 * 3. if https://<same host>:<port> answers, Settings › Sync switches to it.
 *
 * It runs on start and whenever the address is changed to an http:// one.
 * When anything doesn't work out (no HTTPS on the server, the certificate
 * doesn't name this address, …) nothing changes: the app stays on http, and
 * the workspace's Setup list still explains the manual way.
 */

interface ServerTrustPlugin {
  trust(o: { host: string; pem: string }): Promise<void>
  forget(o: { host: string }): Promise<void>
}
const Native = registerPlugin<ServerTrustPlugin>('ServerTrust')
export const canUpgradeHere = () => Capacitor.isNativePlatform() && Capacitor.isPluginAvailable('ServerTrust')

interface HttpsInfo {
  port: number
  privateCa: boolean
}

const timeout = (ms: number) => AbortSignal.timeout(ms)

/** The https:// address this http:// server can be reached at, after trusting its CA here; null if none works. */
export async function httpsAddressFor(httpUrl: string): Promise<string | null> {
  const base = httpUrl.replace(/\/$/, '')
  if (!/^http:\/\//i.test(base)) return null
  const health = (await (await fetch(`${base}/api/health`, { signal: timeout(8000) })).json()) as { https?: HttpsInfo | null }
  const info = health.https
  if (!info?.port) return null
  const u = new URL(base)
  if (info.privateCa) {
    const res = await fetch(`${base}/ca.crt`, { signal: timeout(8000) })
    if (!res.ok) return null
    const pem = await res.text()
    if (!pem.includes('BEGIN CERTIFICATE')) return null
    await Native.trust({ host: u.hostname, pem })
  }
  const secure = `https://${u.hostname}:${info.port}${u.pathname.replace(/\/$/, '')}`
  const probe = await fetch(`${secure}/api/health`, { signal: timeout(8000) }).catch(() => null)
  return probe?.ok ? secure : null
}

let running = false
/** If this device talks to its server over http, move it to https when that works. True if it moved. */
export async function upgradeToHttps(opts: { quiet?: boolean } = {}): Promise<boolean> {
  const s = settings.get()
  if (running || !canUpgradeHere() || !s.token || !/^http:\/\//i.test(s.serverUrl)) return false
  running = true
  try {
    const secure = await httpsAddressFor(s.serverUrl)
    // the address may have been changed meanwhile
    if (!secure || settings.get().serverUrl !== s.serverUrl) {
      if (!opts.quiet) showToast('This server doesn’t offer HTTPS this device can use yet')
      return false
    }
    settings.set({ serverUrl: secure })
    showToast('Connected securely (HTTPS): the workspace can open now')
    return true
  } catch {
    if (!opts.quiet) showToast('Couldn’t switch to HTTPS: is the server reachable?')
    return false
  } finally {
    running = false
  }
}

let started = false
/** On start, and whenever the server address changes to an http:// one. */
export function startSecureConnect() {
  if (started || !canUpgradeHere()) return
  started = true
  let last = settings.get().serverUrl
  setTimeout(() => void upgradeToHttps({ quiet: true }), 3000)
  settings.subscribe(() => {
    const now = settings.get().serverUrl
    if (now === last) return
    last = now
    if (/^http:\/\//i.test(now)) setTimeout(() => void upgradeToHttps({ quiet: true }), 1000)
  })
}
