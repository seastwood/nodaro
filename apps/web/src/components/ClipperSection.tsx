import { useEffect, useRef, useState } from 'react'
import { Bookmark, Copy, Download, Loader2 } from 'lucide-react'
import { api } from '../lib/api'
import { useSettings } from '../lib/settings'
import { bookmarklet, clipperZip, detectBrowser, download, type BrowserKind } from '../lib/clipper'

type Choice = 'chrome' | 'firefox' | 'safari' | 'phone'

const CHOICES: { id: Choice; label: string }[] = [
  { id: 'chrome', label: 'Chrome · Edge · Brave' },
  { id: 'firefox', label: 'Firefox' },
  { id: 'safari', label: 'Safari' },
  { id: 'phone', label: 'Phone · tablet' },
]

function choiceFor(b: BrowserKind): Choice {
  if (b === 'firefox') return 'firefox'
  if (b === 'safari') return 'safari'
  if (b === 'ios' || b === 'android') return 'phone'
  return 'chrome'
}

/**
 * Settings › Browser clipper: add the clipper extension in a few clicks. The
 * download comes already connected (its own device key inside), and a
 * bookmark covers the browsers where an extension is hard to add.
 */
export function ClipperSection() {
  const serverUrl = useSettings((s) => s.serverUrl)
  const browser = detectBrowser()
  const [choice, setChoice] = useState<Choice>(() => choiceFor(browser))
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [copied, setCopied] = useState<string | null>(null)
  const mark = useRef<HTMLAnchorElement>(null)
  const code = bookmarklet(serverUrl)

  // React won't put a javascript: address in href itself
  useEffect(() => {
    mark.current?.setAttribute('href', code)
  }, [code, choice])

  const copy = async (label: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text)
    } catch {
      prompt('Copy this:', text)
    }
    setCopied(label)
    setTimeout(() => setCopied(null), 1500)
  }

  const get = async () => {
    setBusy(true)
    setMessage(null)
    try {
      const name = `${choice === 'firefox' ? 'Firefox' : browser === 'edge' ? 'Edge' : 'Chrome'} clipper`
      const { token } = await api<{ token: string }>('POST', '/api/devices', { name })
      download('nodaro-clipper.zip', await clipperZip(serverUrl, token))
      setDone(name)
    } catch (e) {
      setMessage(`❌ ${(e as Error).message}`)
    } finally {
      setBusy(false)
    }
  }

  const downloadButton = (
    <div className="row">
      <button className="primary" onClick={() => void get()} disabled={busy}>
        {busy ? <Loader2 size={15} className="spin" /> : <Download size={15} />} Download the clipper
      </button>
    </div>
  )
  const downloaded = done && (
    <p className="hint">
      ✅ Downloaded, already connected to this server. It shows as “{done}” under Devices, where you can switch it off.
    </p>
  )

  const bookmark = (
    <div className="clipper-bookmark">
      <p className="hint">
        <strong>The bookmark</strong> works in any browser, nothing to install. On a page, tap it and Nodaro opens <em>Import a page</em> with that page. The server fetches
        the page itself, so use the extension for pages you have to sign in to.
      </p>
      {choice !== 'phone' && (
        <div className="row">
          <a ref={mark} className="clipper-mark" draggable onClick={(e) => e.preventDefault()} title="Drag me to your bookmarks bar">
            <Bookmark size={15} /> Save to Nodaro
          </a>
          <span className="muted">← drag this to your bookmarks bar</span>
        </div>
      )}
      {choice === 'phone' && (
        <ol className="clipper-steps">
          <li>
            <div className="row">
              <button onClick={() => void copy('mark', code)}>
                <Copy size={15} /> {copied === 'mark' ? 'Copied' : 'Copy the bookmark'}
              </button>
            </div>
          </li>
          <li>Bookmark any page (Share › Add Bookmark on iPhone and iPad; ☆ in Chrome on Android). Name it “Save to Nodaro”.</li>
          <li>Edit that bookmark and replace its address with what you copied.</li>
          <li>
            To use it: on iPhone and iPad, open Bookmarks and tap it. On Android, type “Save to Nodaro” in the address bar and pick the bookmark.
          </li>
        </ol>
      )}
      {choice !== 'phone' && (
        <button className="text" onClick={() => void copy('mark', code)}>
          <Copy size={14} /> {copied === 'mark' ? 'Copied' : 'Or copy it'}
        </button>
      )}
    </div>
  )

  return (
    <div className="clipper-setup">
      <p className="hint">Save the page you’re on, or the part you’ve selected, as a note: one click on the clipper’s button, right-click, or Alt+Shift+S.</p>
      <div className="segmented clipper-choice" role="tablist">
        {CHOICES.map((c) => (
          <button key={c.id} role="tab" aria-selected={choice === c.id} className={choice === c.id ? 'on' : ''} onClick={() => setChoice(c.id)}>
            {c.label}
          </button>
        ))}
      </div>

      {choice === 'chrome' && (
        <>
          <ol className="clipper-steps">
            <li>
              {downloadButton}
              {downloaded}
            </li>
            <li>Open the downloaded file, so it unzips into a folder called “nodaro-clipper”.</li>
            <li>
              Open your browser’s extensions page (a page can’t open it for you, so paste it in the address bar):{' '}
              <button className="text" onClick={() => void copy('ext', browser === 'edge' ? 'edge://extensions' : 'chrome://extensions')}>
                <Copy size={14} /> {copied === 'ext' ? 'Copied' : browser === 'edge' ? 'edge://extensions' : 'chrome://extensions'}
              </button>
            </li>
            <li>
              Switch on <strong>Developer mode</strong>, click <strong>Load unpacked</strong> and choose the “nodaro-clipper” folder.
            </li>
            <li>Pin it: the puzzle-piece button › pin Nodaro Clipper. That’s it: it’s already connected.</li>
          </ol>
          <p className="hint">Keep the folder: the browser runs the clipper from it.</p>
        </>
      )}

      {choice === 'firefox' && (
        <>
          <p className="hint">Firefox only keeps add-ons that Mozilla has signed. Until the clipper is on Firefox Add-ons, the bookmark below is the easy way. To try the extension now:</p>
          <ol className="clipper-steps">
            <li>
              {downloadButton}
              {downloaded}
            </li>
            <li>Open the downloaded file, so it unzips.</li>
            <li>
              Paste this in the address bar:{' '}
              <button className="text" onClick={() => void copy('ext', 'about:debugging#/runtime/this-firefox')}>
                <Copy size={14} /> {copied === 'ext' ? 'Copied' : 'about:debugging#/runtime/this-firefox'}
              </button>
            </li>
            <li>
              Click <strong>Load Temporary Add-on…</strong> and choose <strong>manifest.json</strong> in the unzipped folder. Firefox removes it when it quits.
            </li>
          </ol>
        </>
      )}

      {choice === 'safari' && (
        <p className="hint">
          Safari extensions have to come inside an app, so the bookmark is the easy way here. (To build the extension for Safari yourself you need a Mac with Xcode: see “Browser
          clipper” in the server’s setup guides.)
        </p>
      )}

      {choice === 'phone' && <p className="hint">Phone browsers don’t take this kind of extension, but the bookmark works.</p>}

      {bookmark}
      {message && <p className="status">{message}</p>}
    </div>
  )
}
