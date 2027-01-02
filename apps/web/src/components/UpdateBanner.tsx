import { useEffect, useState, type ReactNode } from 'react'
import { Download, RefreshCw, X } from 'lucide-react'
import { diskText, installUpdate, installable, runsText, short, startUpdateWatch, updates, useUpdates } from '../lib/serverUpdates'
import { safeLocalGet, safeLocalSet } from '../lib/store'
import { useSettings } from '../lib/settings'

const LATER = 'nodaro.updateLater'
/** the update whose "installs in a moment" line was closed: it stays hidden until a newer update waits */
const WAIT_HIDDEN = 'nodaro.updateWaitHidden'
/** when the low disk line was last closed: it comes back a day later if the disk is still low */
const DISK_HIDDEN = 'nodaro.diskWarningHidden'

/**
 * "Update ready – Install" (Settings › Updates: Ask me), "Updating the server…"
 * while it installs, what came of it, and "Reload" once the server runs a newer
 * version than this page.
 */
export function UpdateBanner() {
  const connected = useSettings((s) => Boolean(s.serverUrl && s.token))
  const { status: s, following, reloadFor } = useUpdates()
  const [later, setLater] = useState<string>(() => safeLocalGet(LATER, ''))
  const [waitHidden, setWaitHidden] = useState<string>(() => safeLocalGet(WAIT_HIDDEN, ''))
  const [failed, setFailed] = useState<string | null>(null)
  const [diskHidden, setDiskHidden] = useState<number>(() => safeLocalGet(DISK_HIDDEN, 0))
  const [seenResult, setSeenResult] = useState<number>(() => safeLocalGet('nodaro.updateResultSeen', 0))
  useEffect(() => {
    if (connected) startUpdateWatch()
  }, [connected])
  if (!connected || !s) return null

  const dismiss = (sha: string) => (setLater(sha), safeLocalSet(LATER, sha))
  const seen = (at: number) => (setSeenResult(at), safeLocalSet('nodaro.updateResultSeen', at))

  // closing the waiting line hides it for this update only (Settings › Updates still shows it)
  const waitKey = installable(s)?.sha ?? 'waiting'
  let text: string
  let buttons: ReactNode
  let close: (() => void) | null = null
  const diskLow = s.lowDisk && s.diskFreeMb != null && Date.now() - diskHidden > 86_400_000
  if (following) {
    text = following.action === 'install' ? 'Updating the server… it restarts, back in a minute or two.' : 'Going back to the version before…'
    buttons = <RefreshCw size={15} className="spin" />
  } else if (s.waitingFor?.length && waitHidden !== waitKey) {
    text = `Update ${short(installable(s)?.sha)} installs in a moment, once ${runsText(s.waitingFor)} ${s.waitingFor.length === 1 ? 'has' : 'have'} started up or saved finished work.`
    buttons = <RefreshCw size={15} className="spin" />
    close = () => (setWaitHidden(waitKey), safeLocalSet(WAIT_HIDDEN, waitKey))
  } else if (failed) {
    text = `Couldn’t update: ${failed}`
    close = () => setFailed(null)
  } else if (diskLow) {
    text = `⚠ ${diskText(s)}`
    close = () => {
      const now = Date.now()
      setDiskHidden(now)
      safeLocalSet(DISK_HIDDEN, now)
    }
  } else if (s.last && s.last.state !== 'done' && s.last.state !== 'installing' && s.last.at > seenResult && Date.now() - s.last.at < 3 * 86_400_000) {
    text = `⚠ ${s.last.message ?? 'The update didn’t work.'}`
    close = () => seen(s.last!.at)
  } else if (reloadFor) {
    text = `The server was updated to ${short(reloadFor)}.`
    buttons = (
      <button className="update-banner-go" onClick={() => location.reload()}>
        <RefreshCw size={14} /> Reload
      </button>
    )
    close = () => updates.set({ reloadFor: null })
  } else if (!s.waitingFor?.length && s.mode === 'ask' && s.ready && installable(s) && later !== installable(s)!.sha) {
    const t = installable(s)!
    text = `Update ready – ${t.behind} new change${t.behind === 1 ? '' : 's'} (${short(t.sha)}), passed CI.`
    const latest = t.sha
    buttons = (
      <button className="update-banner-go" onClick={() => installUpdate().catch((e: Error) => setFailed(e.message))}>
        <Download size={14} /> Install
      </button>
    )
    close = () => dismiss(latest)
  } else return null

  return (
    <div className="update-banner" role="status">
      <span className="update-banner-text">{text}</span>
      {buttons}
      {close && (
        <button onClick={close} aria-label="Later" title="Later">
          <X size={14} />
        </button>
      )}
    </div>
  )
}
