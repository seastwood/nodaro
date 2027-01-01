import { useState } from 'react'
import { FolderSearch, Loader2, Pause, Play, RefreshCw } from 'lucide-react'
import { tellLibrary, useLibraryView, type LibraryView } from '../lib/fileLibrary'
import { showLibrary } from '../lib/libraryPage'
import { showToast } from '../lib/toast'

const INSTALL = { poppler: 'sudo apt install poppler-utils', tesseract: 'sudo apt install tesseract-ocr' }
const files = (n: number) => `${n.toLocaleString()} file${n === 1 ? '' : 's'}`

/** How far your server is with the library's files, and what to do about what it can't read. */
export function LibraryState({ view, onView }: { view: LibraryView; onView: (v: LibraryView) => void }) {
  const [busy, setBusy] = useState(false)
  const tell = async (action: 'pause' | 'resume' | 'scan') => {
    setBusy(true)
    try {
      onView(await tellLibrary(action))
    } catch (e) {
      showToast((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const said = view.scanning
    ? `Looking through the folder… ${files(view.files)} so far`
    : view.waiting
      ? `${files(view.files)}. ${view.paused ? 'Reading is paused' : 'Reading what they say'}: ${view.waiting.toLocaleString()} to go`
      : files(view.files)
  return (
    <div className="library-state">
      <p className="muted" role="status">
        {(view.scanning || (view.waiting > 0 && !view.paused)) && <Loader2 size={14} className="spin" />} <span>{said}</span>
        {view.waiting > 0 && (
          <button disabled={busy} onClick={() => void tell(view.paused ? 'resume' : 'pause')}>
            {view.paused ? <Play size={14} /> : <Pause size={14} />} {view.paused ? 'Go on' : 'Pause'}
          </button>
        )}
        {!view.scanning && (
          <button disabled={busy} onClick={() => void tell('scan')} title="Your server also looks by itself every 6 hours">
            <RefreshCw size={14} /> Look for new files
          </button>
        )}
      </p>
      {view.away.length > 0 && <p role="alert">Your server can’t reach {view.away.map((a) => `“${a}”`).join(', ')} now. Its files are still listed, but don’t open.</p>}
      {view.closed > 0 && (
        <p role="alert">
          {view.closed.toLocaleString()} folder{view.closed === 1 ? '' : 's'} in it couldn’t be opened, so files in {view.closed === 1 ? 'it' : 'them'} may be missing here. Allow Nodaro’s user on the server to read {view.closed === 1 ? 'it' : 'them'}.
        </p>
      )}
      {view.needs.map((x) => (
        <p key={x.tool}>
          {files(x.files)} {x.tool === 'tesseract' ? 'with scanned pages' : '(PDFs)'} can’t be read yet. On your server, run <code>{INSTALL[x.tool]}</code> and restart Nodaro.
        </p>
      ))}
      {view.failed > 0 && <p className="muted">{files(view.failed)} couldn’t be read, or not every page (damaged, too big, or with a password). You can still find {view.failed === 1 ? 'it' : 'them'} by name.</p>}
    </div>
  )
}

/** Settings › Sharing & backups › File library: how to add a folder, and how far it is. */
export function LibrarySection({ onClose }: { onClose: () => void }) {
  const { view, setView } = useLibraryView()
  if (!view) return null
  return (
    <>
      <p className="hint">Search a big folder on your server, like a city’s as-builts, by file name and by the words on each sheet. The files stay where they are: nothing in the folder is changed, and your devices only get the files you open.</p>
      {view.on ? (
        <>
          <LibraryState view={view} onView={setView} />
          <button onClick={() => (onClose(), showLibrary())}>
            <FolderSearch size={16} /> Open the file library
          </button>
        </>
      ) : (
        <>
          <p className="hint">To add one, on your server:</p>
          <ol className="hint">
            <li>
              Put this line in <code>/etc/nodaro.env</code>, with your folder: <code>NODARO_FILE_LIBRARY=/mnt/asbuilts</code>
            </li>
            <li>
              So that PDFs and scans can be read: <code>sudo apt install poppler-utils tesseract-ocr</code>
            </li>
            <li>
              Restart Nodaro: <code>sudo systemctl restart nodaro</code>
            </li>
          </ol>
          <p className="hint">Nodaro’s user on the server needs to be allowed to read the folder. It can be a network share, but not a folder under /home.</p>
          <p className="hint">
            With Docker instead: in <code>docker-compose.yml</code>, add <code>- /mnt/asbuilts:/library:ro</code> under the <code>volumes</code> of nodaro. Put <code>NODARO_FILE_LIBRARY=/library</code> in <code>.env</code>, and run <code>docker compose up -d</code>.
          </p>
        </>
      )}
    </>
  )
}
