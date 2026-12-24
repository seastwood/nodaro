import { useEffect, useRef, useState } from 'react'
import * as Y from 'yjs'
import { BookOpen, Copy, Loader2, MessageCircleQuestion, Move, TextSelect, Type, WholeWord } from 'lucide-react'
import {
  boxesOfWords,
  getStrokes,
  getTranscripts,
  inkHash,
  inkWords,
  linesAround,
  rangeOfStrokes,
  sentenceAround,
  strokesOfWords,
  textOfWords,
  transcriptLines,
  transcriptSourceKey,
  type InkWord,
  type Rect,
  type Stroke,
  type WordRange,
} from '@nodaro/core'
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
  /** all the drawing's words, and which of them are selected (null: a sketch, not writing) */
  words: InkWord[]
  range: WordRange | null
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

interface HeldText {
  text: string | null
  reading: boolean
  /** what else could be selected: the whole sentence, the whole line (null: that's selected, or not known) */
  sentence: WordRange | null
  line: WordRange | null
  words: InkWord[]
}

const same = (a: WordRange, b: WordRange) => a[0] === b[0] && a[1] === b[1]

/** What the held writing says: from the drawing's text, or read here on the device. */
function useHeldText(doc: Y.Doc, drawingId: string, held: HeldInk, choosing: boolean, onPick: (words: InkWord[], range: WordRange) => void): HeldText {
  const [state, setState] = useState<HeldText>({ text: null, reading: true, sentence: null, line: null, words: [] })
  const pick = useRef(onPick)
  pick.current = onPick
  useEffect(() => {
    if (choosing) return // still being selected: read once that's done
    let gone = false
    let run = 0
    const read = () => {
      const mine = ++run
      const words = inkWords(getStrokes(doc, drawingId).toArray(), currentTranscript(doc, drawingId))
      const range = held.range && rangeOfStrokes(words, held.strokes)
      if (!range) return setState({ text: null, reading: false, sentence: null, line: null, words })
      // read since it was selected, and its words turn out to be longer: select them whole
      if (strokesOfWords(words, range).length !== held.strokes.length) return pick.current(words, range)
      const known = textOfWords(words, range)
      const sentence = sentenceAround(words, range)
      const line = linesAround(words, range)
      const more = {
        words,
        line: same(line, range) ? null : line,
        // (where a sentence ends is known from its text)
        sentence: !known || same(sentence, range) || same(sentence, line) ? null : sentence,
      }
      const on = words.slice(range[0], range[1] + 1)
      // (an unmarked reading may be of older ink: read it here if this device can)
      const sure = on.every((w) => w.exact) && getTranscripts(doc).has(transcriptSourceKey(drawingId))
      if ((known && sure) || !useDeviceOcr()) return setState({ ...more, text: known, reading: false })
      setState({ ...more, text: null, reading: true })
      const runsOn = on.every((w, i) => i === 0 || w.line === on[i - 1].line || w.runsOn)
      recognizeDrawingOnDevice(held.strokes)
        .then((t) => transcriptLines(t).join(runsOn ? ' ' : '\n'))
        .catch(() => '')
        .then((t) => !gone && mine === run && setState({ ...more, text: t || known, reading: false }))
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
  }, [doc, drawingId, held, choosing])
  return state
}

/** Without the comma or quotes around it, to look up or ask about. */
const bare = (s: string) => s.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '') || s

async function copyHeld(text: string) {
  await copyText(text)
  showToast(`Copied “${text.length > 40 ? `${text.slice(0, 40)}…` : text}”`, undefined, 2500)
}

/** Room around the selection for the knobs at its ends (CSS px), so the menu doesn't cover them. */
const KNOB_ROOM = 16
/** The mark reaches a little past the ink (CSS px). */
const MARK_PAD = 3
/** The dictionary knows words and short phrases, not sentences. */
const LOOK_UP_WORDS = 3

/** Held handwriting: its words marked, a knob at each end to select more, and its menu. Choosing anything but "Select …" closes it. */
export function InkHoldMenu({
  doc,
  drawingId,
  held,
  bounds,
  scale,
  choosing,
  onPick,
  onGrab,
  onDrag,
  onDrop,
  onMove,
  onConvert,
  onClose,
}: {
  doc: Y.Doc
  drawingId: string
  held: HeldInk
  /** the selection, in drawing units */
  bounds: Rect
  /** CSS px per drawing unit */
  scale: number
  /** a finger is still selecting: no menu yet */
  choosing: boolean
  onPick: (words: InkWord[], range: WordRange) => void
  /** an end of the selection is dragged */
  onGrab: (e: React.PointerEvent, end: 'start' | 'end') => void
  onDrag: (e: React.PointerEvent) => void
  onDrop: (e: React.PointerEvent) => void
  /** null: not here (a read-only note) */
  onMove: (() => void) | null
  onConvert: (() => void) | null
  onClose: () => void
}) {
  const anchor = useRef<HTMLDivElement>(null)
  const { text, reading, sentence, line, words } = useHeldText(doc, drawingId, held, choosing, onPick)
  // an encrypted folder's writing never goes to the server, and the chat opens under the picture viewer
  const [canAsk, setCanAsk] = useState(false)
  useEffect(() => {
    setCanAsk(isFeatureOn('chat') && isSyncConfigured() && !sync.isEncrypted(doc) && !anchor.current?.closest('.viewer-stage'))
  }, [doc])
  const left = bounds.x * scale - KNOB_ROOM
  const top = bounds.y * scale - KNOB_ROOM
  const marks = (held.range ? boxesOfWords(held.words, held.range) : []).map((b) => ({
    left: b.x * scale - left - MARK_PAD,
    top: b.y * scale - top - MARK_PAD,
    width: b.w * scale + 2 * MARK_PAD,
    height: b.h * scale + 2 * MARK_PAD,
  }))
  const first = marks[0]
  const last = marks[marks.length - 1]
  const knob = (end: 'start' | 'end') => ({
    className: `ink-knob ${end}`,
    onPointerDown: (e: React.PointerEvent) => {
      e.preventDefault()
      e.stopPropagation()
      onGrab(e, end)
    },
    onPointerMove: onDrag,
    onPointerUp: onDrop,
    onPointerCancel: onDrop,
  })
  return (
    <>
      <div
        ref={anchor}
        className="ink-held"
        style={{ left, top, width: bounds.w * scale + 2 * KNOB_ROOM, height: bounds.h * scale + 2 * KNOB_ROOM }}
        aria-hidden="true"
      >
        {marks.map((m, i) => (
          <div key={i} className="ink-held-mark" style={m} />
        ))}
        {first && <div {...knob('start')} style={{ left: first.left, top: first.top, height: first.height }} />}
        {last && <div {...knob('end')} style={{ left: last.left + last.width, top: last.top, height: last.height }} />}
      </div>
      {/* (placed again when more is selected) */}
      {!choosing && (
        <Popover key={held.range?.join('-') ?? 'sketch'} anchorRef={anchor} onClose={onClose} className="ink-hold-menu">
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
          {canLookUp() && (text ?? '').split(/\s+/).length <= LOOK_UP_WORDS && (
            <button disabled={!text} onClick={() => text && void lookUp(bare(text), anchor.current!.getBoundingClientRect()).catch(() => showToast('Couldn’t open the dictionary'))}>
              <BookOpen size={16} /> Look up
            </button>
          )}
          {canAsk && (
            <button disabled={!text} onClick={() => text && askNotesAbout(bare(text.replace(/\s+/g, ' ')))}>
              <MessageCircleQuestion size={16} /> Ask my notes
            </button>
          )}
          {sentence && (
            <button data-keep-open onClick={() => onPick(words, sentence)}>
              <WholeWord size={16} /> Select sentence
            </button>
          )}
          {line && (
            <button data-keep-open onClick={() => onPick(words, line)}>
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
      )}
    </>
  )
}
