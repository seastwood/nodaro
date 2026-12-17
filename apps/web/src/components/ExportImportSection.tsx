import { useRef, useState } from 'react'
import { Download, Upload } from 'lucide-react'
import { apiUrl, authHeaders, isSyncConfigured } from '../lib/settings'
import { exportAllLocal } from '../lib/exportLocal'
import { saveBlob } from '../lib/files'
import { IMPORT_KINDS, importFiles, importSummary } from '../lib/importFiles'

/**
 * Settings › Your notes: export everything as Markdown (with pictures, files
 * and drawings) – readable in any app – and import Markdown back.
 */
const LAST_EXPORT = 'reconnotes.lastExport'
function lastExport(): string {
  const t = Number(localStorage.getItem(LAST_EXPORT) || 0)
  if (!t) return 'You haven’t exported from this device yet.'
  const days = Math.floor((Date.now() - t) / 86_400_000)
  return `Last exported ${days === 0 ? 'today' : days === 1 ? 'yesterday' : `${days} days ago`}.`
}

export function ExportImportSection() {
  const input = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState<'export' | 'import' | null>(null)
  const [message, setMessage] = useState<string | null>(null)

  const exportAll = async () => {
    setBusy('export')
    setMessage(null)
    const done = '✅ Exported. The zip has a Markdown file for every note, in its folders, with pictures, files and drawings.'
    // from this device: with no server, or when it can't be reached (the notes here are all there is to save)
    const local = async (why: string) => {
      const day = new Date().toISOString().slice(0, 10)
      const r = await exportAllLocal((n, total) => setMessage(`Exporting ${n} of ${total} notes…`))
      await saveBlob(r.zip, `Reconnotes ${day}.zip`)
      localStorage.setItem(LAST_EXPORT, String(Date.now()))
      setMessage(`${done}${why}${r.missing ? `\n⚠ ${r.missing} picture${r.missing > 1 ? 's or files weren’t' : ' or file wasn’t'} on this device, so ${r.missing > 1 ? 'they’re' : 'it’s'} not in it.` : ''}`)
    }
    try {
      if (!isSyncConfigured()) await local('')
      else {
        let res: Response | null = null
        try {
          res = await fetch(apiUrl('/api/export'), { headers: authHeaders() })
        } catch {
          res = null
        }
        if (!res) await local('\nThe server couldn’t be reached, so it was made from the notes on this device.')
        else {
          if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? `Server error ${res.status}`)
          const name = /filename="([^"]+)"/.exec(res.headers.get('content-disposition') ?? '')?.[1] ?? 'Reconnotes.zip'
          await saveBlob(await res.blob(), name)
          setMessage(done)
        }
      }
    } catch (e) {
      setMessage(`❌ ${(e as Error).message}`)
    } finally {
      setBusy(null)
    }
  }

  const importAll = async (files: File[]) => {
    if (!files.length) return
    setBusy('import')
    setMessage(null)
    const r = await importFiles(files)
    setBusy(null)
    setMessage(importSummary(r))
  }

  return (
    <div>
      <p className="hint">
        Your notes are never locked in. Export everything as Markdown files in their folders – they open in any notes or text app. Import
        Markdown or a zip of it (from Reconnotes, Obsidian, Bear, Notion…) – folders, pictures, checklists and [[links]] come along – or documents
        ({IMPORT_KINDS}): each becomes a note you can edit, with its headings, lists, tables and pictures. Anything else is kept as a file.
      </p>
      {!isSyncConfigured() && (
        <p className="hint">
          <strong>No server is connected, so your notes are only on this device.</strong> Export everything now and then and save the zip to
          iCloud Drive (or any cloud drive) from the share sheet. To restore, or to move your notes to another device, import that zip there:
          everything comes back as it was (trackers, flash cards and handwriting too), and importing it twice doesn’t make copies. If you
          set up a server later, import it once you’ve connected.{' '}
          <strong>{lastExport()}</strong>
        </p>
      )}
      <div className="row">
        <button onClick={() => void exportAll()} disabled={busy !== null}>
          <Download size={15} /> {busy === 'export' ? 'Exporting…' : 'Export everything'}
        </button>
        <button onClick={() => input.current?.click()} disabled={busy !== null}>
          <Upload size={15} /> {busy === 'import' ? 'Importing…' : 'Import notes or documents…'}
        </button>
        <input
          ref={input}
          type="file"
          hidden
          multiple
          onChange={(e) => {
            void importAll([...(e.target.files ?? [])])
            e.target.value = ''
          }}
        />
      </div>
      {message && <p className="status" style={{ whiteSpace: 'pre-line' }}>{message}</p>}
    </div>
  )
}
