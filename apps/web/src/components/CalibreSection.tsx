import { useEffect, useState } from 'react'
import { CheckCircle2, Loader2 } from 'lucide-react'
import { api } from '../lib/api'
import { heardCalibre, loadCalibre, type CalibreView } from '../lib/calibre'

/** Settings › Sharing & backups › Calibre library: its address and login, kept on your server. */
export function CalibreSection() {
  const [saved, setSaved] = useState<CalibreView | null>(null)
  const [url, setUrl] = useState('')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null)

  const show = (v: CalibreView) => {
    setSaved(v)
    setUrl(v.url)
    setUsername('')
    setPassword('')
  }
  useEffect(() => {
    void loadCalibre().then(show, () => {})
  }, [])
  if (!saved) return null

  const run = async (what: () => Promise<CalibreView>, done: string) => {
    setBusy(true)
    setResult(null)
    try {
      show(heardCalibre(await what()))
      setResult({ ok: true, text: done })
    } catch (e) {
      setResult({ ok: false, text: (e as Error).message })
    } finally {
      setBusy(false)
    }
  }
  const save = (noLogin = false) =>
    run(() => api<CalibreView>('PUT', '/api/calibre', { url, username, password, noLogin }), 'Connected. Import now has a Calibre tab, to browse your library and take books from it.')
  const keep = saved.hasLogin ? '•••••••• (saved – type to replace)' : ''

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        if (!busy && url.trim()) void save()
      }}
    >
      <p className="hint">Browse the books on your Calibre server in Import, and read them here. It works with Calibre’s content server and with Calibre-Web.</p>
      <label>
        Address
        <input value={url} inputMode="url" placeholder="https://books.example.com/opds" autoComplete="off" autoCapitalize="off" autoCorrect="off" spellCheck={false} onChange={(e) => setUrl(e.target.value)} />
        <span className="hint">The address of its catalogue, which usually ends in /opds.</span>
      </label>
      <label>
        Name
        <input value={username} placeholder={keep} autoComplete="off" autoCapitalize="off" autoCorrect="off" spellCheck={false} onChange={(e) => setUsername(e.target.value)} />
      </label>
      <label>
        Password
        <input type="password" value={password} placeholder={keep} autoComplete="new-password" onChange={(e) => setPassword(e.target.value)} />
        <span className="hint">Kept on your Nodaro server and sent only to this address. Leave both empty if it doesn’t ask for a login.</span>
      </label>
      <div className="row">
        <button type="submit" className="primary" disabled={busy || !url.trim()}>
          {busy && <Loader2 size={15} className="spin" />} {saved.url ? 'Check and save' : 'Connect'}
        </button>
        {saved.hasLogin && (
          <button type="button" disabled={busy} onClick={() => void save(true)}>
            Use without a login
          </button>
        )}
        {saved.url && (
          <button type="button" disabled={busy} onClick={() => void run(() => api<CalibreView>('DELETE', '/api/calibre'), 'Disconnected. The books you imported stay in your notes.')}>
            Disconnect
          </button>
        )}
      </div>
      {result ? (
        <p className={result.ok ? 'status' : 'error-text'} role="status">
          {result.text}
        </p>
      ) : (
        saved.url && (
          <p className="hint">
            <CheckCircle2 size={13} /> Connected{saved.hasLogin ? ', with a login' : ''}.
          </p>
        )
      )}
    </form>
  )
}
