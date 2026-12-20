// The app's name, top left: "Nodar" with the gold node ring as the last "o" (the app icon's symbol).
// When the app opens it shows the whole name, then each letter turns into a gold node that flies into
// the ring, and the ring stays on its own ("Gather"). Tap the ring to see the name again.
import { useEffect, useId, useRef, useState } from 'react'
import { WORDMARK_LETTERS as LETTERS, WORDMARK_RING as RING, WORDMARK_SIZE as SIZE, WORDMARK_WIDTH } from './wordmarkData'

const HOLD = 1000 // ms with the whole name before it gathers
const RUN = 1400 // ms the gathering takes
const FS = 1.7 // the ring's size on its own

const cl = (v: number) => Math.max(0, Math.min(1, v))
const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2)
const lerp = (a: number, b: number, t: number) => a + (b - a) * t
const r2 = (n: number) => Math.round(n * 100) / 100

const START = { x: RING.cx, y: RING.cy }
const END = { x: (RING.R + RING.stem / 2) * FS + 2, y: -SIZE * 0.36 }
const OUTER = RING.R + RING.stem / 2
// the view: from the cap height (with room for the grown ring) down to just under the baseline
const TOP = END.y - OUTER * FS - 2
const BOTTOM = END.y + OUTER * FS + 2
const HEIGHT = BOTTOM - TOP
const RING_ONLY_W = END.x + OUTER * FS + 2

function Ring({ x, y, scale, rot, gold }: { x: number; y: number; scale: number; rot: number; gold: string }) {
  const nr = RING.stem * 0.68
  return (
    <g transform={`translate(${r2(x)} ${r2(y)}) scale(${r2(scale)}) rotate(${r2(rot)})`}>
      <circle r={RING.R} fill="none" stroke={gold} strokeWidth={RING.stem} />
      {[
        [0, -RING.R],
        [RING.R, 0],
        [0, RING.R],
        [-RING.R, 0],
      ].map(([cx, cy], i) => (
        <circle key={i} cx={cx} cy={cy} r={r2(nr)} fill={gold} className="wordmark-node" strokeWidth={r2(RING.stem * 0.34)} />
      ))}
    </g>
  )
}

/** one frame of the gathering, q from 0 (the whole name) to 1 (the ring alone) */
function Frame({ q, gold }: { q: number; gold: string }) {
  const t2 = ease(cl((q - 0.3) / 0.6))
  const rx = lerp(START.x, END.x, t2)
  const ry = lerp(START.y, END.y, t2)
  const pulse = Math.sin(Math.PI * cl((q - 0.82) / 0.18)) * 0.12
  return (
    <>
      {LETTERS.map((l, i) => {
        const a = cl((q - i * 0.04) / 0.3)
        const s = 1 - 0.8 * ease(a)
        const alpha = 1 - ease(a)
        const u = ease(cl((q - 0.25 - (LETTERS.length - 1 - i) * 0.04) / 0.5))
        const nx = lerp(l.cx, rx, u)
        const ny = lerp(l.cy, ry, u) - Math.sin(Math.PI * u) * 57
        const nr = RING.stem * 0.68 * Math.min(1, a * 3) * (1 - cl((u - 0.85) / 0.15))
        return (
          <g key={l.ch + i}>
            {alpha > 0.01 && (
              <path
                transform={`translate(${r2(l.cx)} ${r2(l.cy)}) scale(${r2(s)}) translate(${r2(l.x - l.cx)} ${r2(-l.cy)})`}
                d={l.d}
                fill="currentColor"
                opacity={r2(alpha)}
              />
            )}
            {a > 0 && nr > 0.1 && <circle cx={r2(nx)} cy={r2(ny)} r={r2(nr)} fill={gold} />}
          </g>
        )
      })}
      <Ring x={rx} y={ry} scale={lerp(1, FS, t2) + pulse} rot={-45 * t2} gold={gold} />
    </>
  )
}

/** start: the frame to begin at (0 = the whole name, 1 = the ring alone); for stills and previews */
export function Wordmark({ start = 0 }: { start?: number }) {
  const id = useId().replace(/:/g, '')
  const gold = `url(#${id}g)`
  const reduce = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
  const [q, setQ] = useState(start)
  const [run, setRun] = useState(0) // bumps to play it again
  const frame = useRef(0)

  useEffect(() => {
    if (reduce || (run === 0 && start >= 1)) return
    const t0 = performance.now() + (run === 0 ? HOLD : 0)
    const tick = (now: number) => {
      const v = cl((now - t0) / RUN)
      setQ(v)
      if (v < 1) frame.current = requestAnimationFrame(tick)
    }
    frame.current = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame.current)
  }, [run, reduce]) // start only sets the first frame

  const done = q >= 1
  const width = done ? RING_ONLY_W : WORDMARK_WIDTH + 2
  return (
    <svg
      className={`wordmark${done ? ' wordmark-done' : ''}`}
      viewBox={`-2 ${r2(TOP)} ${r2(width + 2)} ${r2(HEIGHT)}`}
      style={{ width: `${r2((width + 2) / SIZE)}em`, height: `${r2(HEIGHT / SIZE)}em` }}
      role="img"
      aria-label="Nodaro"
      onClick={() => {
        if (!done || reduce) return
        setQ(0)
        // show the name for a moment, then gather again
        setTimeout(() => setRun((n) => n + 1), HOLD)
      }}
    >
      <defs>
        <linearGradient id={`${id}g`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#efd595" />
          <stop offset="1" stopColor="#c3954a" />
        </linearGradient>
      </defs>
      <Frame q={q} gold={gold} />
    </svg>
  )
}
