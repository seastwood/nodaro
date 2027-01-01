import { useRef, useState } from 'react'
import { useLive } from '../../lib/useLive'

/** Keep retrying a failed startup request while the workspace is open.
 * The caller displays the latest error and removes this on success. */
export function WorkspaceError({ message, retry, auto = true }: { message: string; retry: () => Promise<void>; auto?: boolean }) {
  const pending = useRef(false)
  const [busy, setBusy] = useState(false)
  const run = async () => {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    try {
      await retry()
    } finally {
      pending.current = false
      setBusy(false)
    }
  }
  useLive(run, 10_000, auto)
  return (
    <p className="ws-empty">
      ❌ {message}{' '}
      <button disabled={busy} onClick={() => void run()}>{busy ? 'Trying…' : 'Try again'}</button>
    </p>
  )
}
