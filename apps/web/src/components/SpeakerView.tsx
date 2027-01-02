import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { AArrowDown, AArrowUp, ChevronLeft, ChevronRight, Eraser, MonitorOff, MousePointer2, PenLine, X } from 'lucide-react'
import type { SlideHtml } from '../lib/printNote'
import type { Point, PresentCommand, PresentState } from '../lib/speaker'
import { PresentSlide } from './PresentSlide'

const TEXT = 'nodaro.speakerText'

/** What only the one presenting sees: their notes, this slide and the next, and the time. */
export function SpeakerView({ state, send, leave }: { leave?: () => void; state: PresentState; send: (c: PresentCommand) => void }) {
  const { at, count, slide, next, tool, dark } = state
  const root = useRef<HTMLDivElement>(null)
  const notes = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState(() => Number(localStorage.getItem(TEXT)) || 22)
  const resize = (by: number) => {
    const to = Math.max(14, Math.min(48, size + by))
    setSize(to)
    localStorage.setItem(TEXT, String(to))
  }
  useEffect(() => root.current?.focus(), [])
  useEffect(() => void notes.current?.scrollTo(0, 0), [at])

  const drawing = useRef(false)
  const where = (e: React.PointerEvent): Point => {
    const r = e.currentTarget.getBoundingClientRect()
    return { x: Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)), y: Math.max(0, Math.min(1, (e.clientY - r.top) / r.height)) }
  }

  return (
    <div
      ref={root}
      tabIndex={-1}
      className={leave ? 'speaker phone-speaker' : 'speaker'}
      // (a press here isn't one on the slides, which this is inside of as far as React knows)
      onPointerDown={(e) => e.stopPropagation()}
      onPointerMove={(e) => e.stopPropagation()}
      onPointerUp={(e) => e.stopPropagation()}
      onPointerCancel={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation()
        // (or space and Enter would press that button again)
        if (e.detail) root.current?.focus()
      }}
    >
      <div className="speaker-top">
        <Clock started={state.started} />
        <span aria-live="polite">
          Slide {count ? at + 1 : 0} of {count}
        </span>
        {leave && <button onClick={leave}>Leave</button>}
        {!leave && !state.full && <p className="hint">Only you should see this window. Move the one with the slides to the other screen, click it and press F to fill that screen.</p>}
      </div>
      <div className="speaker-slides">
        <h2>On the screen</h2>
        {slide && (
          <div
            className={`speaker-screen${dark ? ' dark' : ''}`}
            style={{ aspectRatio: `${state.screen.w} / ${state.screen.h}`, cursor: tool ? 'crosshair' : 'pointer' }}
            onPointerDown={(e) => {
              if (tool === 'dot') send({ do: 'dot', at: where(e) })
              if (e.button || tool !== 'pen') return
              drawing.current = true
              e.currentTarget.setPointerCapture(e.pointerId)
              send({ do: 'draw', at: where(e), start: true })
            }}
            onPointerMove={(e) => {
              if (tool === 'dot') send({ do: 'dot', at: where(e) })
              else if (drawing.current) send({ do: 'draw', at: where(e) })
            }}
            onPointerUp={() => (drawing.current = false)}
            onPointerCancel={() => (drawing.current = false)}
            onPointerLeave={() => tool === 'dot' && send({ do: 'dot', at: null })}
            onClick={() => !tool && send({ do: 'go', to: at + 1 })}
          >
            <Small slide={slide} state={state} ink={state.ink} dot={tool === 'dot' ? state.dot : null} />
          </div>
        )}
        <div className="speaker-buttons" role="toolbar" aria-label="Presenting">
          <button onClick={() => send({ do: 'go', to: at - 1 })} disabled={at === 0} aria-label="Previous slide" title="Previous (←)">
            <ChevronLeft size={20} />
          </button>
          <button onClick={() => send({ do: 'go', to: at + 1 })} disabled={at >= count - 1} title="Next (→ or space)">
            Next <ChevronRight size={20} />
          </button>
          <button className={tool === 'dot' ? 'on' : ''} onClick={() => send({ do: 'tool', tool: tool === 'dot' ? null : 'dot' })} aria-pressed={tool === 'dot'} aria-label="Pointer" title="Red dot: move over the slide above (L)">
            <MousePointer2 size={18} />
          </button>
          <button className={tool === 'pen' ? 'on' : ''} onClick={() => send({ do: 'tool', tool: tool === 'pen' ? null : 'pen' })} aria-pressed={tool === 'pen'} aria-label="Draw" title="Draw on the slide above (D)">
            <PenLine size={18} />
          </button>
          {state.ink.length > 0 && (
            <button onClick={() => send({ do: 'wipe' })} aria-label="Wipe the drawing" title="Wipe the drawing (E)">
              <Eraser size={18} />
            </button>
          )}
          <button className={dark ? 'on' : ''} onClick={() => send({ do: 'dark', on: !dark })} aria-pressed={dark} aria-label="Dark screen" title="Dark screen (B)">
            <MonitorOff size={18} />
          </button>
          {leave && <Tilt send={send} tool={tool} />}
          <button onClick={() => send({ do: 'stop' })} title="Stop (Esc)">
            <X size={18} /> Stop
          </button>
        </div>
        <h2 className="next-title">{next ? 'Next' : 'This is the last slide'}</h2>
        {next && (
          <div className="speaker-screen next" style={{ aspectRatio: `${state.screen.w} / ${state.screen.h}` }}>
            <Small slide={next} state={state} ink={[]} dot={null} />
          </div>
        )}
      </div>
      <div className="speaker-notes">
        <div className="speaker-notes-head">
          <h2>Your notes</h2>
          <button onClick={() => resize(-2)} aria-label="Smaller text" title="Smaller text">
            <AArrowDown size={18} />
          </button>
          <button onClick={() => resize(2)} aria-label="Larger text" title="Larger text">
            <AArrowUp size={18} />
          </button>
        </div>
        {slide?.notes ? (
          // (made by lib/printNote, like the slides)
          <div ref={notes} className="speaker-notes-text rt-text" style={{ fontSize: size }} dangerouslySetInnerHTML={{ __html: slide.notes }} />
        ) : (
          <p className="hint">No notes for this slide. To add some, type / in the note and choose “speaker notes”.</p>
        )}
      </div>
    </div>
  )
}

/** A slide laid out as large as it is on the screen, then made small: lines break in the same places. */
function Small({ slide, state: { screen }, ink, dot }: { slide: SlideHtml; state: PresentState; ink: Point[][]; dot: Point | null }) {
  const ref = useRef<HTMLDivElement>(null)
  const [scale, setScale] = useState(0)
  useLayoutEffect(() => {
    const box = ref.current?.parentElement
    if (!box) return
    const on = () => setScale(box.clientWidth / screen.w)
    on()
    const watch = new (box.ownerDocument.defaultView ?? window).ResizeObserver(on)
    watch.observe(box)
    return () => watch.disconnect()
  }, [screen.w])
  return (
    <div ref={ref} inert className="speaker-scaled" style={{ width: screen.w, height: screen.h, transform: `scale(${scale})`, '--screen-w': `${screen.w / 100}px`, '--screen-h': `${screen.h / 100}px` } as CSSProperties}>
      <PresentSlide slide={slide} ink={ink} dot={dot} tall={screen.h > screen.w} />
    </div>
  )
}

/** The time of day, and how long it's been going. */
function Clock({ started }: { started: number }) {
  const [now, setNow] = useState(Date.now)
  const [from, setFrom] = useState(started)
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 500)
    return () => clearInterval(t)
  }, [])
  const s = Math.max(0, Math.floor((now - from) / 1000))
  const two = (n: number) => String(n).padStart(2, '0')
  return (
    <>
      <strong aria-label="Time so far">
        {s >= 3600 ? `${Math.floor(s / 3600)}:${two(Math.floor(s / 60) % 60)}` : Math.floor(s / 60)}:{two(s % 60)}
      </strong>
      <button className="link" onClick={() => setFrom(Date.now())}>
        Start the time again
      </button>
      <span>{new Date(now).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</span>
    </>
  )
}

function Tilt({ send, tool }: { send: (c: PresentCommand) => void; tool: PresentState['tool'] }) {
  const [enabled, enable] = useState(false)
  const [hint, setHint] = useState('')
  const origin = useRef<Point | null>(null)
  useEffect(() => {
    if (tool !== 'dot') enable(false)
  }, [tool])
  const stop = () => {
    enable(false)
    send({ do: 'dot', at: null })
  }
  const start = async () => {
    try {
      if (!window.isSecureContext || !window.DeviceOrientationEvent) throw new Error()
      const sensor = DeviceOrientationEvent as typeof DeviceOrientationEvent & { requestPermission?: () => Promise<string> }
      if (sensor.requestPermission && await sensor.requestPermission() !== 'granted') throw new Error()
      origin.current = null
      setHint('')
      send({ do: 'tool', tool: 'dot' })
      enable(true)
    } catch {
      setHint('Tilt needs HTTPS and motion access. Drag on the slide with Pointer instead.')
    }
  }
  useEffect(() => {
    if (!enabled || tool !== 'dot') return
    let last = 0
    const timer = setTimeout(() => {
      enable(false)
      setHint('No motion detected. Drag on the slide instead.')
    }, 3000)
    const move = ({ beta, gamma }: DeviceOrientationEvent) => {
      if (beta == null || gamma == null || Date.now() - last < 32) return
      clearTimeout(timer)
      last = Date.now()
      origin.current ??= { x: gamma, y: beta }
      const angle = (window.screen.orientation?.angle ?? window.orientation ?? 0) * Math.PI / 180
      const x = gamma - origin.current.x
      const y = beta - origin.current.y
      const scale = (v: number) => Math.max(0, Math.min(1, 0.5 + v / 50))
      send({ do: 'dot', at: { x: scale(x * Math.cos(angle) + y * Math.sin(angle)), y: scale(y * Math.cos(angle) - x * Math.sin(angle)) } })
    }
    window.addEventListener('deviceorientation', move)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('deviceorientation', move)
    }
  }, [enabled, tool, send])
  return <>
    <button aria-pressed={enabled} onClick={() => enabled ? stop() : void start()}>Tilt</button>
    {enabled && <button onClick={() => { origin.current = null; send({ do: 'tool', tool: 'dot' }) }}>Re-centre</button>}
    {hint && <span role="status">{hint}</span>}
  </>
}
