import { useEffect, useState } from 'react'
import { cleanLinkAddress, getSettings, linkAddress, setLinkAddress } from '@nodaro/core'
import { addressNow } from '../lib/copyNoteLink'
import { showToast } from '../lib/toast'
import { workspaceDoc } from '../lib/workspace'

/** Settings › Address for links: what copied links and the calendar feed start with (kept in the library, for every device). */
export function LinkAddressSection() {
  const [saved, setSaved] = useState(() => linkAddress(workspaceDoc))
  const [value, setValue] = useState(saved ?? '')
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    const map = getSettings(workspaceDoc)
    const changed = (e: { keysChanged: Set<unknown> }) => {
      if (!e.keysChanged.has('linkAddress')) return
      const now = linkAddress(workspaceDoc)
      setSaved(now)
      setValue(now ?? '')
    }
    map.observe(changed)
    return () => map.unobserve(changed)
  }, [])
  const save = () => {
    const address = cleanLinkAddress(value)
    if (value.trim() && !address) return setError('An address like https://notes.example.com')
    setError(null)
    setLinkAddress(workspaceDoc, address)
    setValue(address ?? '')
    showToast(address ? `New links start with ${address}` : 'New links start with the address in use')
  }
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        save()
      }}
    >
      <p className="hint">
        Links between your notes never depend on an address. This is for links you use outside Nodaro, such as in an email, and for your calendar feed: they work for as long as this address leads to your
        server. Choose a domain name you’ll keep; when your IP changes, point it to the new one.
      </p>
      <label>
        Links start with
        <input value={value} onChange={(e) => setValue(e.target.value)} placeholder={addressNow()} aria-label="Address for links" autoCapitalize="off" autoCorrect="off" spellCheck={false} inputMode="url" />
      </label>
      <div className="row">
        <button type="submit" disabled={value.trim() === (saved ?? '')}>
          Save
        </button>
      </div>
      {error && <p className="error-text">{error}</p>}
      <p className="hint">Leave it empty to use the address each device is on. Calendars you’ve already subscribed keep the address they were added with.</p>
    </form>
  )
}
