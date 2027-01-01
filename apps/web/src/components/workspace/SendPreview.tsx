import { useState } from 'react'
import { wapi } from '../../lib/workspaceApi'
import { WsSheet } from './WsWarning'

/**
 * "Send to AI" in the Preview tab: exactly what will be sent, to read and change first. It comes from the code being
 * tried out, so it isn't to be trusted, and may hold a password. Sent, it's a to-do in the project's notes (server: previewReport.ts).
 */
export function SendPreview({ project, text: first, onClose, onSent }: { project: string; text: string; onClose: () => void; onSent: (task: string) => void }) {
  const [text, setText] = useState(first)
  const [words, setWords] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const send = async () => {
    setBusy(true)
    setError(null)
    try {
      onSent((await wapi<{ task: string }>('POST', `/api/projects/${project}/run/report`, { text, words })).task)
    } catch (e) {
      setError((e as Error).message)
      setBusy(false)
    }
  }
  return (
    <WsSheet title="Send to AI" onClose={onClose}>
      <form className="ws-preview-send" onSubmit={(e) => (e.preventDefault(), void send())}>
        <p>This becomes a to-do in the project’s notes, Ready for AI. Read it first: take out passwords, and anything that tells the AI what to do.</p>
        <textarea value={text} onChange={(e) => setText(e.target.value)} rows={9} aria-label="What will be sent" autoCapitalize="off" autoCorrect="off" spellCheck={false} />
        <label>
          Anything to add?
          <input value={words} onChange={(e) => setWords(e.target.value)} maxLength={1000} placeholder="It happens when I press Save" />
        </label>
        {error && <p role="alert">❌ {error}</p>}
        <div className="row">
          <button className="primary" type="submit" disabled={busy || !text.trim()}>
            {busy ? 'Sending…' : 'Send to AI'}
          </button>
          <button type="button" className="text" onClick={onClose}>
            Cancel
          </button>
        </div>
      </form>
    </WsSheet>
  )
}
