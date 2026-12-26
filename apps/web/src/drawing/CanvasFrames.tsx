import { useEffect, useRef, useState, type Ref } from 'react'
import type * as Y from 'yjs'
import { ArrowLeft, ArrowRight, CopyPlus, Ghost, Minus, Pause, Play, Plus, Trash2 } from 'lucide-react'
import {
  DRAWING_WIDTH,
  MAX_HOLD,
  addFrame,
  deleteFrame,
  getCanvasData,
  getGrid,
  canvasHeight,
  getFps,
  inkPlace,
  listLayers,
  moveFrame,
  setCanvasData,
  updateFrame,
  type Frame,
} from '@nodaro/core'
import { backgroundBehind } from '../lib/contrast'
import { watchCanvas } from './CanvasPicture'
import { paintLayers } from './canvasPaint'

const RATES = [1, 2, 4, 6, 8, 10, 12, 15, 24, 25, 30]
const THUMB = 46

/** An animation's frames in a row, the first one first. Tap one to draw on it; drag it (mouse or Pencil) or use the arrows to move it. */
export function CanvasFrames({
  ref,
  doc,
  drawingId,
  frames,
  frame,
  editable,
  playing,
  onion,
  change,
  onPick,
  onPlay,
  onOnion,
}: {
  ref: Ref<HTMLDivElement>
  doc: Y.Doc
  drawingId: string
  frames: Frame[]
  /** the one on screen */
  frame: string
  editable: boolean
  playing: boolean
  onion: boolean
  /** makes a change that can be undone by itself */
  change: (run: () => void) => void
  onPick: (id: string) => void
  onPlay: () => void
  onOnion: (on: boolean) => void
}) {
  const row = useRef<HTMLDivElement>(null)
  const at = frames.findIndex((f) => f.id === frame)
  const now = frames[at]
  const fps = getFps(doc, drawingId)
  const stamps = useStamps(doc, drawingId)
  const several = frames.length > 1

  useEffect(() => {
    row.current?.querySelector(`[data-frame="${CSS.escape(frame)}"]`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [frame, frames.length])

  const add = (copy: boolean) => {
    let id = ''
    change(() => (id = addFrame(doc, drawingId, frame, copy)))
    onPick(id)
  }
  const remove = () => {
    let show = frame
    change(() => (show = deleteFrame(doc, drawingId, frame)))
    onPick(show)
  }
  const hold = (by: number) => change(() => updateFrame(doc, drawingId, frame, { hold: now.hold + by }))

  // --- dragging a frame to another place (a finger scrolls the row instead)
  const drag = useRef<{ id: string; pointer: number; x: number; to: number | null } | null>(null)
  const dragged = useRef(false)
  const [drop, setDrop] = useState<{ id: string; to: number } | null>(null)
  const others = drop && frames.filter((f) => f.id !== drop.id)
  const onDown = (e: React.PointerEvent, id: string) => {
    dragged.current = false
    if (editable && several && !playing && e.pointerType !== 'touch' && e.button === 0) drag.current = { id, pointer: e.pointerId, x: e.clientX, to: null }
  }
  const onMove = (e: React.PointerEvent) => {
    const d = drag.current
    if (!d || e.pointerId !== d.pointer) return
    // (let go outside the row)
    if (!e.buttons) return void ((drag.current = null), setDrop(null))
    if (d.to === null) {
      if (Math.abs(e.clientX - d.x) < 6) return
      row.current!.setPointerCapture(e.pointerId)
    }
    const rest = [...row.current!.querySelectorAll<HTMLElement>('[data-frame]')].filter((el) => el.dataset.frame !== d.id)
    d.to = rest.filter((el) => el.getBoundingClientRect().left + el.offsetWidth / 2 < e.clientX).length
    dragged.current = true
    setDrop({ id: d.id, to: d.to })
  }
  const onUp = (e: React.PointerEvent) => {
    const d = drag.current
    if (!d || e.pointerId !== d.pointer) return
    drag.current = null
    setDrop(null)
    if (d.to === null || e.type !== 'pointerup') return
    const to = d.to
    if (frames.findIndex((f) => f.id === d.id) !== to) change(() => moveFrame(doc, drawingId, d.id, to))
    onPick(d.id)
  }

  return (
    <div ref={ref} className={`canvas-frames${editable ? '' : ' only'}${playing ? ' playing-row' : ''}`} role="group" aria-label="Frames">
      <div className="canvas-frames-bar">
        <button className="icon" onClick={onPlay} disabled={!several} aria-label={playing ? 'Pause' : 'Play'} title={playing ? 'Pause (Enter)' : 'Play (Enter)'}>
          {playing ? <Pause size={19} /> : <Play size={19} />}
        </button>
        {editable ? (
          <select value={fps} onChange={(e) => change(() => setCanvasData(doc, drawingId, { fps: Number(e.target.value) }))} aria-label="Frames per second" title="How fast it plays">
            {[...new Set([...RATES, fps])].sort((a, b) => a - b).map((n) => (
              <option key={n} value={n}>
                {n} fps
              </option>
            ))}
          </select>
        ) : (
          <span className="canvas-frame-count">{fps} fps</span>
        )}
        <span className="canvas-frame-count">
          {at + 1} of {frames.length}
        </span>
        {editable && (
          <>
            <button className={`icon${onion ? ' on' : ''}`} onClick={() => onOnion(!onion)} aria-label="Onion skin" aria-pressed={onion} title="Onion skin: see the frame before (red) and after (blue) faintly">
              <Ghost size={18} />
            </button>
            <span className="canvas-hold" role="group" aria-label="How long this frame shows" title="How long this frame shows, in frames">
              <button className="icon" onClick={() => hold(-1)} disabled={playing || now.hold <= 1} aria-label="Hold shorter">
                <Minus size={16} />
              </button>
              <span>×{now.hold}</span>
              <button className="icon" onClick={() => hold(1)} disabled={playing || now.hold >= MAX_HOLD} aria-label="Hold longer">
                <Plus size={16} />
              </button>
            </span>
            <button className="icon" onClick={() => change(() => moveFrame(doc, drawingId, frame, at - 1))} disabled={playing || at === 0} aria-label="Move frame earlier" title="Move earlier">
              <ArrowLeft size={17} />
            </button>
            <button className="icon" onClick={() => change(() => moveFrame(doc, drawingId, frame, at + 1))} disabled={playing || at === frames.length - 1} aria-label="Move frame later" title="Move later">
              <ArrowRight size={17} />
            </button>
            <button className="icon danger" onClick={remove} disabled={playing || !several} aria-label="Delete frame" title="Delete this frame">
              <Trash2 size={17} />
            </button>
          </>
        )}
      </div>
      <div className="canvas-frames-row">
        <div ref={row} className="canvas-frames-list" onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}>
          {frames.map((f, i) => {
            const place = others ? others.indexOf(f) : -1
            const mark = !drop || place < 0 ? '' : place === drop.to ? ' drop-before' : place === others!.length - 1 && drop.to === others!.length ? ' drop-after' : ''
            return (
              <button
                key={f.id}
                data-frame={f.id}
                className={`canvas-thumb${f.id === frame ? ' on' : ''}${mark}`}
                aria-label={`Frame ${i + 1}${f.hold > 1 ? `, held ×${f.hold}` : ''}`}
                aria-pressed={f.id === frame}
                onPointerDown={(e) => onDown(e, f.id)}
                onClick={() => !dragged.current && onPick(f.id)}
              >
                <Thumb doc={doc} drawingId={drawingId} frame={f.id} stamp={`${stamps.all}:${stamps.of.get(f.id) ?? 0}`} />
                <span>
                  {i + 1}
                  {f.hold > 1 && <b> ×{f.hold}</b>}
                </span>
              </button>
            )
          })}
        </div>
        {editable && (
          <div className="canvas-frames-add">
            <button disabled={playing} onClick={() => add(false)} aria-label="Add frame" title="New empty frame after this one">
              <Plus size={18} /> Add
            </button>
            <button disabled={playing} onClick={() => add(true)} aria-label="Copy frame" title="New frame after this one, with the same drawing">
              <CopyPlus size={16} /> Copy
            </button>
          </div>
        )}
      </div>
    </div>
  )
}

/** Goes up when a frame's small picture is out of date: `of` its own ink, `all` anything that shows in every frame. */
function useStamps(doc: Y.Doc, drawingId: string) {
  const [stamps, setStamps] = useState({ all: 0, of: new Map<string, number>() })
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null
    let all = false
    const dirty = new Set<string>()
    const later = () => {
      timer ??= setTimeout(() => {
        timer = null
        const [every, these] = [all, [...dirty]]
        all = false
        dirty.clear()
        setStamps((was) => {
          const of = new Map(was.of)
          for (const id of these) of.set(id, (of.get(id) ?? 0) + 1)
          return { all: was.all + (every ? 1 : 0), of }
        })
      }, 200)
    }
    const stop = watchCanvas(doc, drawingId, (types) => {
      const still = new Set(listLayers(doc, drawingId).filter((l) => l.still).map((l) => l.id))
      for (const t of types) {
        const place = inkPlace(doc, drawingId, t)
        if (place && !still.has(place.layer)) dirty.add(place.frame)
        else all = true
      }
      later()
    })
    const mo = new MutationObserver(() => ((all = true), later()))
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-palette', 'style', 'class'] })
    return () => (stop(), mo.disconnect(), timer && clearTimeout(timer), undefined)
  }, [doc, drawingId])
  return stamps
}

/** One frame, small. Painted only when it's in sight. */
function Thumb({ doc, drawingId, frame, stamp }: { doc: Y.Doc; drawingId: string; frame: string; stamp: string }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const [seen, setSeen] = useState(false)
  const height = canvasHeight(doc, drawingId)
  const bg = getCanvasData(doc, drawingId).bg
  const grid = getGrid(doc, drawingId)
  const width = Math.min(92, Math.max(26, Math.round((THUMB * DRAWING_WIDTH) / height)))
  useEffect(() => {
    const c = ref.current!
    const io = new IntersectionObserver((e) => setSeen(e[e.length - 1].isIntersecting), { rootMargin: '100px' })
    io.observe(c)
    return () => {
      io.disconnect()
      c.width = c.height = 0
    }
  }, [])
  useEffect(() => {
    const c = ref.current!
    if (!seen) return
    const k = Math.min(width / DRAWING_WIDTH, THUMB / height) * 2
    c.width = width * 2
    c.height = THUMB * 2
    const ctx = c.getContext('2d')
    if (!ctx) return
    ctx.setTransform(k, 0, 0, k, (c.width - DRAWING_WIDTH * k) / 2, (c.height - height * k) / 2)
    paintLayers(ctx, doc, drawingId, listLayers(doc, drawingId), bg ? null : backgroundBehind(c), undefined, frame)
  }, [doc, drawingId, frame, stamp, seen, width, height, bg])
  return <canvas ref={ref} style={{ width, height: THUMB, background: bg ?? (grid ? '#ffffff' : undefined) }} />
}
