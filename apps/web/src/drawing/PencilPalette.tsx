import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Capacitor } from '@capacitor/core'
import { Palette, Redo2, Undo2 } from 'lucide-react'
import { ColorRow, SHAPES, ShadeSlider, ShapeRow, SizeRow, TOOL_LABELS, ToolButtons, useShades } from './InkToolbar'
import { inkUi, toolState, useInkUi, useTools } from './toolState'
import { useUndoManager, useUndoState } from '../editor/undo'
import { hideKeyboardIfTyping, useKeyboardOpen } from '../lib/keyboard'
import { useSettings } from '../lib/settings'

/** heights of the shapes row (the pencil's shading is no higher) and of a second row of colours (the highlighter has one), with their gaps (drawing.css) */
const SHAPE_ROW = 48
const COLOR_ROW = 44

/**
 * Apple Pencil side-button support.
 *
 * The iOS app forwards UIPencilInteraction events as a DOM event:
 *   window.dispatchEvent(new CustomEvent('nodaro:pencil', { detail }))
 * where detail = { kind: 'tap' | 'squeeze', action, x?, y? } and `action` is
 * the user's system preference (Settings › Apple Pencil):
 *   switchEraser | switchPrevious | showColorPalette | showInkAttributes | ignore
 *
 * Double-tap follows the system preference; squeeze (Pencil Pro) opens this
 * palette next to the pencil with undo/redo, tools, colours and sizes — the
 * same thing Apple Notes does.
 *
 * In a browser none of this arrives: Safari doesn't tell web pages about the
 * side button (iPadOS shows its own undo/redo for it). PencilToolsButton
 * stands in for it there.
 */
export function PencilPalette() {
  const palette = useInkUi((s) => s.palette)
  const um = useUndoManager()
  const { canUndo, canRedo } = useUndoState(um)
  const tool = useTools((s) => s.tool)
  const eraserMode = useTools((s) => s.eraserMode)
  const shape = useTools((s) => s.shape ?? 'rectangle')
  const shades = useShades()
  const ref = useRef<HTMLDivElement>(null)
  // its height, measured as it opens (it goes above the pen when there's no room
  // below), and how much another tool can still add: it then grows in place, so
  // the tools don't move under the pen
  const [{ h, grow }, setRoom] = useState({ h: 300, grow: SHAPE_ROW })
  useLayoutEffect(() => {
    if (!palette || !ref.current) return
    const { tool } = toolState.get()
    setRoom({ h: ref.current.offsetHeight, grow: (tool === 'shape' || ref.current.querySelector('.ink-shade') ? 0 : SHAPE_ROW) + (tool === 'highlighter' ? COLOR_ROW : 0) })
  }, [palette])
  if (!palette) return null
  const close = () => inkUi.set({ palette: null })
  const w = Math.min(340, innerWidth - 16)
  const left = Math.min(Math.max(8, palette.x - w / 2), innerWidth - w - 8)
  const lowest = innerHeight - 8 - h - grow
  const top = Math.max(8, palette.y + 24 > lowest ? Math.min(palette.y - h - 12, lowest) : palette.y + 24)
  const name =
    tool === 'eraser'
      ? `Eraser · ${eraserMode === 'object' ? 'whole strokes' : 'pixels'}`
      : tool === 'shape'
        ? (SHAPES.find((x) => x.kind === shape)?.label ?? 'Shapes')
        : TOOL_LABELS[tool]
  return (
    <>
      {/* Closed when the tap is over, not as it starts: with the backdrop gone
          already, the rest of the tap would land on the text below, put the
          cursor there and open the keyboard. */}
      <div
        className="palette-backdrop"
        onMouseDown={(e) => e.preventDefault()}
        onTouchEnd={(e) => {
          e.preventDefault()
          close()
        }}
        onTouchCancel={close}
        onClick={close}
      />
      <div ref={ref} className="pencil-palette" role="toolbar" aria-label="Drawing tools" style={{ left, top, width: w }} onPointerDown={(e) => e.stopPropagation()}>
        <div className="palette-head">
          <span className="palette-name">{name}</span>
          <div className="palette-undo">
            <button onClick={() => um?.undo()} disabled={!canUndo} aria-label="Undo" title="Undo">
              <Undo2 size={19} />
            </button>
            <button onClick={() => um?.redo()} disabled={!canRedo} aria-label="Redo" title="Redo">
              <Redo2 size={19} />
            </button>
          </div>
        </div>
        <ToolButtons drawn />
        <ColorRow />
        <div className="palette-foot">
          <SizeRow />
          {tool === 'shape' && <ShapeRow />}
          {shades && <ShadeSlider />}
        </div>
      </div>
    </>
  )
}

/**
 * The web version's stand-in for the Pencil's side button: a round button in
 * the corner that opens the same palette and puts the keyboard away. It also
 * stays while the keyboard is up after a stray touch on the text closed the
 * drawing, and then goes back to that drawing.
 */
export function PencilToolsButton({ drawingHere, hasDrawing }: { drawingHere: boolean; hasDrawing: (id: string) => boolean }) {
  const active = useInkUi((s) => s.activeDrawing)
  const pencilSeen = useInkUi((s) => s.pencilSeen)
  const alwaysShow = useSettings((s) => s.inkToolbar === 'always')
  const typing = useKeyboardOpen()
  const [last, setLast] = useState<string | null>(null)
  useEffect(() => {
    if (drawingHere) setLast(active)
  }, [active, drawingHere])

  if (Capacitor.isNativePlatform() || !pencilSeen || alwaysShow) return null
  const goBackTo = active === null && typing && last && hasDrawing(last) ? last : null
  if (!drawingHere && !goBackTo) return null
  return (
    <button
      className="pencil-tools-button"
      // don't take focus first: that would close the keyboard, and move this button, before the tap is over
      onPointerDown={(e) => e.preventDefault()}
      onClick={(e) => {
        const r = e.currentTarget.getBoundingClientRect()
        hideKeyboardIfTyping()
        inkUi.set({ activeDrawing: goBackTo ?? active, palette: { x: r.left + r.width / 2, y: r.top } })
      }}
      title="Pens, colours and sizes (also closes the keyboard)"
      aria-label="Drawing tools"
    >
      <Palette size={22} />
    </button>
  )
}
