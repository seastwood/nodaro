import { useEffect, useRef, useState } from 'react'
import * as Y from 'yjs'
import { BookOpen, Copy, Loader2, MessageCircleQuestion, Move, TextSelect, Type } from 'lucide-react'
import { getStrokes, getTranscripts, inkHash, inkSpotAt, transcriptLines, transcriptSourceKey, type Rect, type Stroke } from '@nodaro/core'
import { Popover } from '../components/Popover'
import { copyText } from '../editor/nodeCommon'
import { askNotesAbout } from '../lib/askChat'
import { recognizeDrawingOnDevice, useDeviceOcr } from '../lib/deviceOcr'
import { isFeatureOn } from '../lib/features'
import { canLookUp, lookUp } from '../lib/lookUp'
import { isSyncConfigured } from '../lib/settings'
import { sync } from '../lib/sync'
import { showToast } from '../lib/toast'

/** Writing held with a finger (or right-clicked). */
export interface HeldInk {
  /** where, in drawing units, and how near ink had to be */
  x: number
  y: number
  slack: number
  /** the whole line instead of the word */
  line: boolean
  strokes: Stroke[]
}

/**
 * The text of a drawing as last read, unless the ink has changed since. (Text read before
 * readings were marked with their ink has no mark: taken as it is, the menu shows what it says.)
 */
export function currentTranscript(doc: Y.Doc, drawingId: string): string | null {
  const tr = getTranscripts(doc)
  const mark = tr.get(transcriptSourceKey(drawingId))
  const hash = inkHash(getStrokes(doc, drawingId).toArray())
  return !mark || mark.endsWith(`:${hash}`) ? (tr.get(drawingId) ?? null) : null
}

/** What the held writing says: from the drawing's text, or read here on the device. */
function useHeldText(doc: Y.Doc, drawingId: string, held: HeldInk): { text: string | null; reading: boolean } {
  const [state, setState] = useState<{ text: string | null; reading: boolean }>({ text: null, reading: true })
  useEffect(() => {
    let gone = false
    let run = 0
    const read = () => {
      const mine = ++run
      const transcript = currentTranscript(doc, drawingId)
      const spot = transcript ? inkSpotAt(getStrokes(doc, drawingId).toArray(), transcript, held.x, held.y, held.slack) : null
      const known = spot && (held.line ? spot.lineText : spot.wordText)
      // (an unmarked reading may be of older ink: read it here if this device can)
      const sure = spot?.exact && getTranscripts(doc).has(transcriptSourceKey(drawingId))
      if ((known && sure) || !useDeviceOcr()) return setState({ text: known || null, reading: false })
      setState({ text: null, reading: true })
      recognizeDrawingOnDevice(held.strokes)
        .then((t) => transcriptLines(t).join(' '))
        .catch(() => '')
        .then((t) => !gone && mine === run && setState({ text: t || known || null, reading: false }))
    }
    read()
    // the server may finish reading it while the menu is open
    const tr = getTranscripts(doc)
    const onChange = (e: Y.YMapEvent<string>) => {
      if (e.keysChanged.has(drawingId) || e.keysChanged.has(transcriptSourceKey(drawingId))) read()
    }
    tr.observe(onChange)
    return () => {
      gone = true
      tr.unobserve(onChange)
    }
  }, [doc, drawingId, held])
  return state
}

/** Without the comma or quotes around it, to look up or ask about. */
const bare = (s: string) => s.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '') || s

async function copyHeld(text: string) {
  await copyText(text)
  showToast(`Copied “${text.length > 40 ? `${text.slice(0, 40)}…` : text}”`, undefined, 2500)
}

/** The menu on held handwriting. Choosing anything but "Select line" closes it. */
export function InkHoldMenu({
  doc,
  drawingId,
  held,
  box,
  onLine,
  onMove,
  onConvert,
  onClose,
}: {
  doc: Y.Doc
  drawingId: string
  held: HeldInk
  /** the selection, in CSS px from the drawing's top left */
  box: Rect
  /** null: the whole line is selected already */
  onLine: (() => void) | null
  /** null: not here (a read-only note) */
  onMove: (() => void) | null
  onConvert: (() => void) | null
  onClose: () => void
}) {
  const anchor = useRef<HTMLDivElement>(null)
  const { text, reading } = useHeldText(doc, drawingId, held)
  // an encrypted folder's writing never goes to the server, and the chat opens under the picture viewer
  const [canAsk, setCanAsk] = useState(false)
  useEffect(() => {
    setCanAsk(isFeatureOn('chat') && isSyncConfigured() && !sync.isEncrypted(doc) && !anchor.current?.closest('.viewer-stage'))
  }, [doc])
  return (
    <>
      <div ref={anchor} className="ink-held" style={{ left: box.x, top: box.y, width: box.w, height: box.h }} aria-hidden="true" />
      {/* (placed again when the line is selected) */}
      <Popover key={held.line ? 'line' : 'word'} anchorRef={anchor} onClose={onClose} className="ink-hold-menu">
        <div className="menu-label" aria-live="polite">
          {reading ? (
            <>
              <Loader2 size={13} className="spin" /> Reading…
            </>
          ) : text ? (
            `“${text}”`
          ) : (
            'This writing hasn’t been read yet'
          )}
        </div>
        <button disabled={!text} onClick={() => text && void copyHeld(text)}>
          <Copy size={16} /> Copy text
        </button>
        {canLookUp() && (
          <button disabled={!text} onClick={() => text && void lookUp(bare(text), anchor.current!.getBoundingClientRect()).catch(() => showToast('Couldn’t open the dictionary'))}>
            <BookOpen size={16} /> Look up
          </button>
        )}
        {canAsk && (
          <button disabled={!text} onClick={() => text && askNotesAbout(bare(text))}>
            <MessageCircleQuestion size={16} /> Ask my notes
          </button>
        )}
        {onLine && (
          <button data-keep-open onClick={onLine}>
            <TextSelect size={16} /> Select line
          </button>
        )}
        {onMove && (
          <button onClick={onMove}>
            <Move size={16} /> Move
          </button>
        )}
        {onConvert && (
          <button onClick={onConvert}>
            <Type size={16} /> Convert to text
          </button>
        )}
      </Popover>
    </>
  )
}
