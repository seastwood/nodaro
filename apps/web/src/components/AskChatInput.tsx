// The Ask chat (AskChat.tsx): the box to type in, and Copy for an answer.
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ArrowUp, Check, Copy } from 'lucide-react'
import { marked } from '../lib/markdown'
import { askChat } from '../lib/askChat'
import { useStore } from '../lib/store'
import type { TurnToSave } from '../lib/askToNote'

/** The box at the bottom: grows with what's typed; sends on Return (Shift-Return for a new line). */
export function ChatInput({
  placeholder,
  busyText = 'Answering…',
  disabled,
  autoFocus,
  error,
  onSend,
}: {
  placeholder: string
  /** shown while it's disabled */
  busyText?: string
  disabled: boolean
  autoFocus: boolean
  error: string | null
  onSend: (q: string) => Promise<void>
}) {
  const [draft, setDraft] = useState('')
  const box = useRef<HTMLTextAreaElement>(null)
  // a question put here from elsewhere (lib/askChat askWithDraft), after anything typed already
  const given = useStore(askChat, (s) => s.draft)
  useEffect(() => {
    if (!given || askChat.get().draft !== given) return
    askChat.set({ draft: null })
    setDraft((d) => (d.trim() ? `${d.trimEnd()}\n${given}` : given))
    box.current?.focus()
  }, [given])
  const liftedAt = useRef(0)
  const sending = useRef(false)
  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 140)}px`
  }, [draft])
  const send = () => {
    const q = draft.trim()
    if (!q || disabled || sending.current) return
    sending.current = true
    // the keyboard away, so the answer has the room
    box.current?.blur()
    onSend(q)
      .then(() => setDraft(''))
      .catch(() => {})
      .finally(() => (sending.current = false))
  }
  return (
    <form
      className="ask-chat-input"
      onSubmit={(e) => {
        e.preventDefault()
        send()
      }}
    >
      {error && <p className="error-text">{error}</p>}
      <div className="ask-chat-input-row">
        <textarea
          ref={box}
          rows={1}
          autoFocus={autoFocus}
          value={draft}
          placeholder={disabled ? busyText : placeholder}
          enterKeyHint="send"
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault()
              send()
            }
          }}
        />
        <button
          type="submit"
          className="icon"
          disabled={!draft.trim() || disabled}
          aria-label="Send"
          // iOS can drop the tap that also puts the keyboard away: act when the finger lifts
          onPointerUp={(e) => {
            if (e.pointerType === 'mouse') return
            e.preventDefault()
            liftedAt.current = Date.now()
            send()
          }}
          onClick={(e) => {
            if (Date.now() - liftedAt.current < 800) e.preventDefault()
          }}
        >
          <ArrowUp size={18} />
        </button>
      </div>
    </form>
  )
}

/** An answer to paste anywhere: its text (citations kept) and the notes they point to, formatted and plain. */
function answerToCopy(t: TurnToSave): { text: string; html: string } {
  const cited = new Set([...t.answer.matchAll(/\[(\d+)\]/g)].map((m) => Number(m[1])))
  const sources = t.sources.filter((x) => cited.has(x.n)).map((x) => `[${x.n}] ${x.title}${x.section ? ` › ${x.section}` : ''}`)
  // plain: without Markdown's marks for bold and headings
  const plain = t.answer.trim().replace(/\*\*(.+?)\*\*/g, '$1').replace(/__(.+?)__/g, '$1').replace(/^#{1,6}\s+/gm, '')
  const text = [plain, ...(sources.length ? ['', 'Sources:', ...sources] : [])].join('\n')
  const html = marked.parse([t.answer.trim(), ...(sources.length ? ['', '**Sources**', '', ...sources.map((x) => `- ${x}`)] : [])].join('\n'), { async: false }) as string
  return { text, html }
}

/** "Copy" beside "Save as note": a tick for a moment once it's copied. */
export function CopyAnswerButton({ turn }: { turn: TurnToSave }) {
  const [copied, setCopied] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  const copy = async () => {
    const { text, html } = answerToCopy(turn)
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'text/plain': new Blob([text], { type: 'text/plain' }), 'text/html': new Blob([html], { type: 'text/html' }) })])
    } catch {
      try {
        await navigator.clipboard.writeText(text)
      } catch {
        return
      }
    }
    setCopied(true)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setCopied(false), 1500)
  }
  return (
    <button className="text ask-save" onClick={() => void copy()} title="Copy this answer (with its sources) to paste anywhere">
      {copied ? <Check size={14} /> : <Copy size={14} />} {copied ? 'Copied' : 'Copy'}
    </button>
  )
}
