import { useEffect, useState, type RefObject } from 'react'
import { RootClass } from '../lib/rootClass'
import { ChevronDown, Eraser, Highlighter, Lasso, PenLine, Pencil, Redo2, Trash2, Undo2, X, Brush, Copy, Scissors, ClipboardPaste, CopyPlus, Type, Square, Circle, Triangle, Minus, MoveUpRight, Shapes } from 'lucide-react'
import { useInkClipboard } from './inkClipboard'
import { SHADE, type DrawnShape, type Tool } from '@nodaro/core'
import { PenArt } from './PenArt'
import {
  HIGHLIGHT_PALETTE,
  INK_TOOLS,
  PALETTE,
  SIZES,
  inkUi,
  selectTool,
  setColor,
  setSize,
  toolState,
  useInkUi,
  useTools,
  type DrawTool,
} from './toolState'
import { useUndoManager, useUndoState } from '../editor/undo'
import { settings, useSettings } from '../lib/settings'

export const TOOL_ICONS: Record<DrawTool, typeof PenLine> = {
  pen: PenLine,
  pencil: Pencil,
  marker: Brush,
  highlighter: Highlighter,
  eraser: Eraser,
  lasso: Lasso,
  shape: Shapes,
}

export const SHAPES: { kind: DrawnShape; label: string; icon: typeof Square }[] = [
  { kind: 'rectangle', label: 'Rectangle', icon: Square },
  { kind: 'ellipse', label: 'Circle / oval', icon: Circle },
  { kind: 'triangle', label: 'Triangle', icon: Triangle },
  { kind: 'line', label: 'Line', icon: Minus },
  { kind: 'arrow', label: 'Arrow', icon: MoveUpRight },
]

/** The shapes tool's shapes: pick one, then drag to draw it (Shift keeps it square / straight). */
export function ShapeRow() {
  const shape = useTools((s) => s.shape ?? 'rectangle')
  return (
    <div className="ink-shapes">
      {SHAPES.map(({ kind, label, icon: Icon }) => (
        <button key={kind} className={`ink-tool${shape === kind ? ' on' : ''}`} onClick={() => toolState.set({ shape: kind })} aria-label={label} title={`${label} – drag to draw it`}>
          <Icon size={18} />
        </button>
      ))}
    </div>
  )
}

export const TOOL_LABELS: Record<DrawTool, string> = {
  pen: 'Pen',
  pencil: 'Pencil',
  marker: 'Marker',
  highlighter: 'Highlighter',
  eraser: 'Eraser',
  lasso: 'Lasso select',
  shape: 'Shapes – pick one, then drag',
}

/** The tools; `drawn` shows them as pens standing in a tray (the Pencil palette) instead of icons. */
export function ToolButtons({ drawn = false }: { drawn?: boolean }) {
  const tool = useTools((s) => s.tool)
  const colors = useTools((s) => s.colors)
  const eraserMode = useTools((s) => s.eraserMode)
  const shape = useTools((s) => s.shape)
  return (
    <div className="ink-tools">
      {(['pen', 'pencil', 'marker', 'highlighter', 'shape', 'eraser', 'lasso'] as DrawTool[]).map((t) => {
        const Icon = t === 'shape' ? (SHAPES.find((x) => x.kind === (shape ?? 'rectangle'))?.icon ?? Shapes) : TOOL_ICONS[t]
        const color = INK_TOOLS.includes(t as Tool) ? colors[t as Tool] : undefined
        return (
          <button
            key={t}
            className={`ink-tool${tool === t ? ' on' : ''}`}
            title={t === 'eraser' ? `Eraser (${eraserMode === 'object' ? 'whole strokes' : 'pixels'}) – tap again to switch` : TOOL_LABELS[t]}
            aria-label={TOOL_LABELS[t]}
            aria-pressed={tool === t}
            onClick={() => {
              if (t === 'eraser' && tool === 'eraser')
                toolState.set({ eraserMode: eraserMode === 'object' ? 'pixel' : 'object' })
              else selectTool(t)
            }}
          >
            {drawn && t !== 'shape' ? (
              <PenArt tool={t} color={color} />
            ) : (
              <Icon size={drawn ? 22 : 20} color={color && color !== '#000000' ? color : undefined} />
            )}
            {!drawn && t === 'eraser' && tool === 'eraser' && <span className="badge">{eraserMode === 'object' ? 'obj' : 'px'}</span>}
          </button>
        )
      })}
    </div>
  )
}

export function ColorRow() {
  const tool = useTools((s) => s.tool)
  const colors = useTools((s) => s.colors)
  const recent = useTools((s) => s.recentColors)
  const inkTool: Tool = INK_TOOLS.includes(tool as Tool) ? (tool as Tool) : 'pen'
  const palette = inkTool === 'highlighter' ? HIGHLIGHT_PALETTE : PALETTE
  const current = colors[inkTool]
  const extra = recent.filter((c) => !palette.includes(c)).slice(0, 2)
  return (
    <div className="ink-colors">
      {[...palette, ...extra].map((c) => (
        <button
          key={c}
          className={`swatch${current === c ? ' on' : ''}`}
          style={{ background: c }}
          aria-label={`Colour ${c}`}
          onClick={() => setColor(c)}
        />
      ))}
      <label className="swatch custom" title="Custom colour">
        <input type="color" value={current} onChange={(e) => setColor(e.target.value)} />
      </label>
    </div>
  )
}

export function SizeRow() {
  const tool = useTools((s) => s.tool)
  const sizes = useTools((s) => s.sizes)
  const inkTool: Tool = INK_TOOLS.includes(tool as Tool) ? (tool as Tool) : 'pen'
  return (
    <div className="ink-sizes">
      {SIZES.map((s) => (
        <button key={s} className={`size${sizes[inkTool] === s ? ' on' : ''}`} onClick={() => setSize(s)} aria-label={`Size ${s}`}>
          <span style={{ width: s * 2 + 2, height: s * 2 + 2 }} />
        </button>
      ))}
    </div>
  )
}

/** Any width from a hair to a broad brush (the slider's steps grow with the width). */
function SizeSlider() {
  const tool = useTools((s) => s.tool)
  const sizes = useTools((s) => s.sizes)
  const size = sizes[INK_TOOLS.includes(tool as Tool) ? (tool as Tool) : 'pen']
  return (
    <label className="ink-size-slider" title="Line width" onPointerDown={(e) => e.stopPropagation()}>
      <input type="range" min={0} max={100} value={Math.round((Math.log(size / 0.5) / Math.log(120)) * 100)} aria-label="Line width" onChange={(e) => setSize(Math.round(0.5 * 120 ** (Number(e.target.value) / 100) * 10) / 10)} />
      <span>{size}</span>
    </label>
  )
}

/** How dark the pencil shades when it's held on its side. */
export function ShadeSlider() {
  const level = useSettings((s) => s.shadeLevel ?? SHADE)
  return (
    <label className="ink-shade" title="How dark the pencil shades when you lean it" onPointerDown={(e) => e.stopPropagation()}>
      Shading
      <input type="range" min={0} max={100} step={5} value={Math.round(level * 100)} aria-label="Shading darkness" onChange={(e) => settings.set({ shadeLevel: Number(e.target.value) / 100 })} />
    </label>
  )
}
/** The pencil is in hand, and shades. */
export function useShades() {
  const on = useSettings((s) => s.tiltShading !== false)
  return useTools((s) => s.tool === 'pencil') && on
}

/** Puts the canvas's toolbar away; at its end, in sight however narrow the screen is. */
export function CloseBar({ onClose }: { onClose?: () => void }) {
  return (
    <button
      className="ink-bar-close"
      onClick={() => {
        toolState.set({ canvasBarClosed: true })
        onClose?.()
      }}
      aria-label="Hide the toolbar"
      title="Hide the toolbar"
    >
      <ChevronDown size={20} />
    </button>
  )
}
/** What's left of the canvas's toolbar once it's put away: the tool in use, in its colour, which brings it back; and Paste, when there's something to. */
export function OpenBar({ icon: Icon, color, ref, onPaste }: { icon: typeof PenLine; color?: string; ref?: RefObject<HTMLButtonElement | null>; onPaste?: () => void }) {
  return (
    <>
      <button ref={ref} className="pencil-tools-button ink-bar-open" onPointerDown={(e) => e.preventDefault()} onClick={() => toolState.set({ canvasBarClosed: false })} aria-label="Show the toolbar" title="Show the toolbar">
        <Icon size={22} />
        {color && <span style={{ background: color }} />}
      </button>
      {onPaste && (
        <button className="pencil-tools-button ink-bar-open paste" onPointerDown={(e) => e.preventDefault()} onClick={onPaste} aria-label="Paste" title="Paste (⌘V)">
          <ClipboardPaste size={20} />
        </button>
      )}
    </>
  )
}

/**
 * Toolbar shown at the bottom of the screen while drawing (like Apple Notes).
 * With `hideForPencil`, it stays out of the way once an Apple Pencil is in
 * use (its squeeze / double-tap, or Tools above the drawing, open the same
 * tools next to the pen) unless there's a lasso selection to act on, or the
 * "always show" setting is on. `convert`: selected writing can become text here.
 * `canvas`: in the full-screen canvas, with any line width. There it can be put away (CloseBar), and is
 * back while strokes are selected, for what can be done with them.
 */
export function InkToolbar({ hideForPencil = false, convert = true, canvas = false }: { hideForPencil?: boolean; convert?: boolean; canvas?: boolean }) {
  const activeDrawing = useInkUi((s) => s.activeDrawing)
  const pencilSeen = useInkUi((s) => s.pencilSeen)
  const alwaysShow = useSettings((s) => s.inkToolbar === 'always')
  const um = useUndoManager()
  const { canUndo, canRedo } = useUndoState(um)
  const [selCount, setSelCount] = useState(0)
  const clipCount = useInkClipboard()
  const lasso = useTools((s) => s.tool === 'lasso')
  const shapeTool = useTools((s) => s.tool === 'shape')
  const shades = useShades()
  const closed = useTools((s) => canvas && !!s.canvasBarClosed)
  const tool = useTools((s) => s.tool)
  const color = useTools((s) => (s.tool === 'shape' ? s.colors.pen : s.colors[s.tool as Tool]))

  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent).detail
      if (d.drawingId === inkUi.get().activeDrawing) setSelCount(d.count)
    }
    window.addEventListener('nodaro:ink-selection', on)
    return () => window.removeEventListener('nodaro:ink-selection', on)
  }, [])

  if (!activeDrawing) return null
  if (hideForPencil && pencilSeen && !alwaysShow && selCount === 0 && !(lasso && clipCount > 0)) return null
  const action = (a: string, extra: object = {}) =>
    window.dispatchEvent(new CustomEvent('nodaro:ink-action', { detail: { drawingId: activeDrawing, action: a, ...extra } }))
  if (closed && selCount === 0) return <OpenBar icon={TOOL_ICONS[tool]} color={color} onPaste={lasso && clipCount > 0 ? () => action('paste') : undefined} />

  return (
    <div className="ink-toolbar" role="toolbar" aria-label="Drawing tools" onPointerDown={(e) => e.preventDefault()}>
      <RootClass name="has-ink-toolbar" />
      <button onClick={() => um?.undo()} disabled={!canUndo} aria-label="Undo" title="Undo">
        <Undo2 size={20} />
      </button>
      <button onClick={() => um?.redo()} disabled={!canRedo} aria-label="Redo" title="Redo">
        <Redo2 size={20} />
      </button>
      <span className="sep" />
      <ToolButtons />
      <span className="sep" />
      {selCount > 0 ? (
        <>
          <span className="sel-label">{selCount} selected</span>
          <div className="ink-colors">
            {PALETTE.slice(0, 6).map((c) => (
              <button key={c} className="swatch" style={{ background: c }} onClick={() => action('recolor-selection', { color: c })} />
            ))}
          </div>
          <button onClick={() => action('copy-selection')} aria-label="Copy selection" title="Copy (⌘C) – paste it in this or another drawing">
            <Copy size={19} />
          </button>
          <button onClick={() => action('cut-selection')} aria-label="Cut selection" title="Cut (⌘X)">
            <Scissors size={19} />
          </button>
          <button onClick={() => action('duplicate-selection')} aria-label="Duplicate selection" title="Duplicate (⌘D)">
            <CopyPlus size={19} />
          </button>
          {convert && (
            <button onClick={() => action('convert-selection')} aria-label="Convert selection to text" title="Convert just this writing to text">
              <Type size={19} />
            </button>
          )}
          <button onClick={() => action('delete-selection')} aria-label="Delete selection" className="danger">
            <Trash2 size={20} />
          </button>
        </>
      ) : (
        <>
          {lasso && clipCount > 0 && (
            <button onClick={() => action('paste')} aria-label="Paste handwriting" title="Paste handwriting (⌘V)">
              <ClipboardPaste size={19} />
            </button>
          )}
          {shapeTool && <ShapeRow />}
          <ColorRow />
          <SizeRow />
          {canvas && <SizeSlider />}
          {shades && <ShadeSlider />}
        </>
      )}
      {canvas && selCount === 0 && <CloseBar />}
      {!canvas && (
        <>
          <span className="sep" />
          <button className="ink-bar-close" onClick={() => inkUi.set({ activeDrawing: null })} aria-label="Done drawing" title="Done">
            <X size={20} />
          </button>
        </>
      )}
    </div>
  )
}
