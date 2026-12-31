import { useEffect, useMemo, useState } from 'react'
import { CheckCircle2, Loader2 } from 'lucide-react'
import { api } from '../lib/api'
import { mergeCopies, shelfOf } from '../lib/bookShelf'
import { apiUrl } from '../lib/settings'
import { useWorkspace } from '../lib/workspace'

interface KoreaderBook {
  id: string
  title: string
  author: string
  device: string
  /** null: KOReader only asked for its place */
  percentage: number | null
  at: number
  /** the key of the book in your notes */
  book: string | null
  /** what came of KOReader asking for its place last (not there: never asked, or an older server) */
  asked?: { at: number; outcome: string }
}
interface KoreaderView {
  on: boolean
  username: string
  /** the books can be downloaded too (not there: an older server) */
  catalog?: boolean
  books: KoreaderBook[]
}

const when = (at: number) => new Date(at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })
/** what KOReader got when it asked for a book's place */
const OUTCOMES: Record<string, string> = {
  sent: 'it got your place from Nodaro.',
  own: 'the e-reader’s own place was the latest.',
  unmatched: 'nothing was sent, because Nodaro didn’t know which book it is. Choose it above, then pull again in KOReader.',
  unread: 'nothing was sent, because you haven’t read this book in Nodaro yet.',
  format: 'nothing was sent. That only works for EPUB and CBZ books.',
  edition: 'nothing was sent, because the copy on the e-reader is laid out differently. Download the book from Nodaro’s catalog to have the same one.',
  percent: 'nothing was sent, because only a percentage is known, not the exact place.',
}

/** Settings › Sharing & backups › KOReader: reading progress with an e-reader (the server's koreader.ts). */
export function KoreaderSection() {
  const [view, setView] = useState<KoreaderView | null>(null)
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    // (a server that's older than the app doesn't have it)
    void api<KoreaderView>('GET', '/api/koreader').then(setView, () => {})
  }, [])
  // (without those in locked folders)
  const { notes } = useWorkspace()
  const mine = useMemo(() => {
    if (!view?.on) return []
    const all = mergeCopies(shelfOf(notes, () => undefined)).filter((b) => !b.sealed && b.copies.some((c) => c.key))
    return all.sort((a, b) => a.title.localeCompare(b.title))
  }, [view, notes])
  if (!view) return null

  const run = async (what: () => Promise<KoreaderView & { password?: string }>) => {
    setBusy(true)
    setError('')
    try {
      const v = await what()
      setView(v)
      if (v.password || !v.on) setPassword(v.password ?? '')
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const catalog = apiUrl('/koreader/opds')
  const setUp = () => run(() => api('POST', '/api/koreader'))
  return (
    <>
      <p className="hint">Read on in Nodaro where you stopped on a Kindle, Kobo or other e-reader with KOReader, and the other way round. The book has to be in your notes too.</p>
      {view.on && (
        <>
          <p>
            In KOReader, open a book, then the tools menu › <b>Progress sync</b>. Enter this address under <b>Custom sync server</b>, and the name and password under <b>Register / Login</b>, then tap <b>Login</b>. Then switch on <b>Automatically keep documents in sync</b>.
          </p>
          <label>
            Custom sync server
            <input readOnly value={apiUrl('/koreader')} onFocus={(e) => e.target.select()} />
          </label>
          <label>
            Name
            <input readOnly value={view.username} onFocus={(e) => e.target.select()} />
          </label>
          <label>
            Password
            <input readOnly value={password || '•••••••• (made earlier)'} onFocus={(e) => e.target.select()} />
            <span className="hint">{password ? 'Shown only now: enter it in KOReader before you close this.' : 'It can’t be shown again. If you need it, make a new one and log in again in KOReader.'}</span>
          </label>
        </>
      )}
      {view.on && view.catalog !== undefined && (
        <>
          <label className="check">
            <input type="checkbox" checked={view.catalog} disabled={busy} onChange={(e) => void run(() => api('PUT', '/api/koreader/catalog', { on: e.target.checked }))} /> Also download my books and newspapers there
          </label>
          <p className="hint">Whoever has the name and password above can then download the books in your notes, but not change anything. Books in locked and encrypted folders are left out.</p>
          {view.catalog && (
            <>
              <p>
                In KOReader’s file browser, open the search menu › <b>OPDS catalog</b>, then <b>Add catalog</b> in its menu, and enter this address with the same name and password. Books you download this way keep their place in both.
              </p>
              <label>
                Catalog address
                <input readOnly value={catalog} onFocus={(e) => e.target.select()} />
              </label>
              <label>
                Only newspapers
                <input readOnly value={`${catalog}/papers`} onFocus={(e) => e.target.select()} />
                <span className="hint">Add this one as a second catalog with <b>Sync catalog</b> ticked, and KOReader fetches the new ones when you sync.</span>
              </label>
            </>
          )}
        </>
      )}
      <div className="row">
        <button type="button" className={view.on ? '' : 'primary'} disabled={busy} onClick={() => void setUp()}>
          {busy && <Loader2 size={15} className="spin" />} {view.on ? 'New password' : 'Turn on'}
        </button>
        {view.on && (
          <button type="button" disabled={busy} onClick={() => void run(() => api('DELETE', '/api/koreader'))}>
            Turn off
          </button>
        )}
      </div>
      {error && (
        <p className="error-text" role="status">
          {error}
        </p>
      )}
      {view.on && !view.books.length && <p className="hint">KOReader hasn’t sent anything yet. Books you read there, or pull progress for, show up here.</p>}
      {view.books.length > 0 && <p className="hint">Books from KOReader. If one here isn’t matched with one in your notes, choose it:</p>}
      {view.books.map((b) => {
        const known = mine.find((m) => m.copies.some((c) => c.key === b.book))
        const about = b.percentage === null ? '' : `${Math.round(b.percentage * 100)}% on your ${b.device}, ${when(b.at)}. `
        const asked = b.asked && OUTCOMES[b.asked.outcome] && !(b.book && b.asked.outcome === 'unmatched') ? `KOReader asked for your place ${when(b.asked.at)}: ${OUTCOMES[b.asked.outcome]}` : ''
        return (
          <label key={b.id}>
            <span>
              {b.book && <CheckCircle2 size={13} aria-label="Matched" />} {b.title || known?.title || 'A book KOReader didn’t name'}
              {b.author ? ` · ${b.author}` : ''}
            </span>
            <select value={b.book ?? ''} disabled={busy} onChange={(e) => void run(() => api('PUT', '/api/koreader/book', { id: b.id, book: e.target.value || null }))}>
              <option value="">Not matched</option>
              {b.book && !known && <option value={b.book}>{b.title || 'A book in your notes'}</option>}
              {mine.map((m) => (
                <option key={m.id} value={known === m ? b.book! : (m.copies.find((c) => c.key && !c.sealed)?.key ?? '')}>
                  {m.title}
                  {m.author ? ` · ${m.author}` : ''}
                </option>
              ))}
            </select>
            <span className="hint">{about + (asked || (b.asked && b.book ? 'Now pull again in KOReader to go to your place.' : ''))}</span>
          </label>
        )
      })}
    </>
  )
}
