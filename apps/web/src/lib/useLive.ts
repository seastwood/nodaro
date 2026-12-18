import { useEffect, useRef } from 'react'

/**
 * Keeps something up to date by itself: calls `look` every `ms` while the
 * page is visible and `on`, and right away when it becomes visible again, the
 * window gets the focus back (coming back from another app or tab) or `on`
 * turns true after a while off. Nothing runs while it's hidden, and a look
 * never starts while the last one is still going.
 */
export function useLive(look: () => Promise<unknown> | void, ms: number, on = true) {
  const latest = useRef(look)
  latest.current = look
  const last = useRef(Date.now())
  useEffect(() => {
    if (!on) return
    let going = false
    const run = () => {
      if (going || document.visibilityState !== 'visible') return
      going = true
      last.current = Date.now()
      Promise.resolve()
        .then(() => latest.current())
        .catch(() => {})
        .finally(() => (going = false))
    }
    const t = setInterval(run, ms)
    // back to the app: look now, unless it just did
    const back = () => Date.now() - last.current > 1500 && run()
    // switched back on after longer than one wait (the workspace shown again)
    if (Date.now() - last.current > ms) run()
    document.addEventListener('visibilitychange', back)
    window.addEventListener('focus', back)
    return () => {
      clearInterval(t)
      document.removeEventListener('visibilitychange', back)
      window.removeEventListener('focus', back)
    }
  }, [ms, on])
}
